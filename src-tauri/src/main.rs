#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod dictionary;
mod storage;
use dictionary::Dictionary;
use storage::Database;
use ring::signature::{UnparsedPublicKey, ED25519};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{Manager, State};

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const UPDATE_TIMEOUT_SECS: u64 = 6;
const MAX_UPDATE_MANIFEST_BYTES: usize = 128 * 1024;
const MAX_INSTALLER_BYTES: u64 = 100 * 1024 * 1024;
const MAX_BACKUP_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Deserialize, Serialize, Clone)]
struct UpdateEndpoint {
    url: String,
    #[serde(default)]
    name: String,
}
#[derive(Debug, Deserialize, Serialize, Clone)]
struct UpdateConfig {
    endpoints: Vec<UpdateEndpoint>,
    #[serde(default, alias = "publicKey")]
    public_key: String,
}
#[derive(Debug, Deserialize, Serialize, Clone)]
struct UpdateManifest {
    version: String,
    notes: String,
    published_at: String,
    installer_url: String,
    sha256: String,
    size_bytes: u64,
    signature: String,
}
#[derive(Debug, Serialize)]
struct UpdateResult {
    status: String,
    current_version: String,
    version: Option<String>,
    notes: Option<String>,
    published_at: Option<String>,
    size_bytes: Option<u64>,
    source: Option<String>,
    error: Option<String>,
}
#[derive(Default)]
struct UpdateState(Mutex<Option<(UpdateManifest, String)>>);
struct Smoke(std::option::Option<std::path::PathBuf>);
struct DataDir(PathBuf);

fn decode_hex(raw: &str) -> Result<Vec<u8>, String> {
    if raw.len() % 2 != 0 || !raw.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("签名格式无效".into());
    }
    (0..raw.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(&raw[index..index + 2], 16).map_err(|_| "签名格式无效".into()))
        .collect()
}
fn signed_payload(manifest: &UpdateManifest) -> Vec<u8> {
    format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        manifest.version,
        manifest.published_at,
        manifest.sha256.to_lowercase(),
        manifest.size_bytes,
        manifest.installer_url,
        manifest.notes
    )
    .into_bytes()
}
fn verify_manifest(manifest: &UpdateManifest, public_key: &str) -> Result<(), String> {
    let key = decode_hex(public_key)?;
    let signature = decode_hex(&manifest.signature)?;
    if key.len() != 32 || signature.len() != 64 {
        return Err("更新签名格式无效".into());
    }
    UnparsedPublicKey::new(&ED25519, key)
        .verify(&signed_payload(manifest), &signature)
        .map_err(|_| "更新签名校验失败".to_string())
}
fn validate_manifest(manifest: &UpdateManifest, public_key: &str) -> Result<(), String> {
    Version::parse(manifest.version.trim()).map_err(|_| "更新版本号无效".to_string())?;
    if manifest.published_at.len() > 64
        || manifest.notes.len() > 12_000
        || manifest.installer_url.len() > 2_048
        || manifest.sha256.len() != 64
        || !manifest.sha256.chars().all(|character| character.is_ascii_hexdigit())
    {
        return Err("更新信息格式无效".into());
    }
    if manifest.size_bytes == 0 || manifest.size_bytes > MAX_INSTALLER_BYTES {
        return Err("更新文件大小无效".into());
    }
    let url = reqwest::Url::parse(&manifest.installer_url).map_err(|_| "更新地址无效".to_string())?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("更新必须使用公开 HTTPS 地址".into());
    }
    verify_manifest(manifest, public_key)
}
async fn fetch_update_manifest(
    endpoint: &UpdateEndpoint,
    public_key: &str,
) -> Result<UpdateManifest, String> {
    let url = reqwest::Url::parse(&endpoint.url).map_err(|_| "更新源地址格式无效".to_string())?;
    if url.scheme() != "https" || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err("更新源必须使用 HTTPS".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(UPDATE_TIMEOUT_SECS))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "更新网络客户端初始化失败".to_string())?;
    let response = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|_| "网络连接超时或不可用".to_string())?;
    if !response.status().is_success() {
        return Err(format!("服务器返回 HTTP {}", response.status()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "更新信息读取失败".to_string())?;
    if bytes.len() > MAX_UPDATE_MANIFEST_BYTES {
        return Err("更新信息过大".into());
    }
    let manifest: UpdateManifest =
        serde_json::from_slice(&bytes).map_err(|_| "更新信息格式无效".to_string())?;
    validate_manifest(&manifest, public_key)?;
    Ok(manifest)
}
fn update_result(
    status: &str,
    manifest: Option<&UpdateManifest>,
    source: Option<String>,
    error: Option<String>,
) -> UpdateResult {
    UpdateResult {
        status: status.into(),
        current_version: APP_VERSION.into(),
        version: manifest.map(|value| value.version.clone()),
        notes: manifest.map(|value| value.notes.clone()),
        published_at: manifest.map(|value| value.published_at.clone()),
        size_bytes: manifest.map(|value| value.size_bytes),
        source,
        error,
    }
}

#[tauri::command]
async fn check_update(state: State<'_, UpdateState>) -> Result<UpdateResult, String> {
    let config: UpdateConfig = serde_json::from_str(include_str!("../../update-config.json"))
        .map_err(|_| "更新配置格式无效".to_string())?;
    if config.endpoints.len() > 3 {
        *state.0.lock().map_err(|_| "更新状态暂不可用".to_string())? = None;
        return Ok(update_result("error", None, None, Some("更新源配置无效".into())));
    }
    if config.endpoints.is_empty() || config.public_key.is_empty() {
        *state.0.lock().map_err(|_| "更新状态暂不可用".to_string())? = None;
        return Ok(update_result(
            "unconfigured",
            None,
            None,
            Some("更新服务尚未配置。当前版本可继续离线使用；配置发布地址后即可检查。".into()),
        ));
    }
    if decode_hex(&config.public_key).map_or(true, |key| key.len() != 32) {
        *state.0.lock().map_err(|_| "更新状态暂不可用".to_string())? = None;
        return Ok(update_result("error", None, None, Some("更新公钥配置无效".into())));
    }
    let mut errors = Vec::new();
    for endpoint in config.endpoints {
        match fetch_update_manifest(&endpoint, &config.public_key).await {
            Ok(manifest) => {
                let version = Version::parse(manifest.version.trim()).map_err(|_| "更新版本号无效".to_string())?;
                let current = Version::parse(APP_VERSION).map_err(|_| "当前版本号无效".to_string())?;
                let source = if endpoint.name.is_empty() { endpoint.url } else { endpoint.name };
                let available = version > current;
                *state.0.lock().map_err(|_| "更新状态暂不可用".to_string())? = if available {
                    Some((manifest.clone(), source.clone()))
                } else {
                    None
                };
                return Ok(update_result(
                    if available { "available" } else { "current" },
                    Some(&manifest),
                    Some(source),
                    None,
                ));
            }
            Err(error) => errors.push(error),
        }
    }
    *state.0.lock().map_err(|_| "更新状态暂不可用".to_string())? = None;
    Ok(update_result(
        "error",
        None,
        None,
        Some(format!(
            "暂时无法检查更新（已尝试 {} 个地址）：{}。学习数据和离线学习不受影响。",
            errors.len(),
            errors.join("；")
        )),
    ))
}

#[tauri::command]
async fn download_update(state: State<'_, UpdateState>) -> Result<String, String> {
    let (manifest, _source) = state
        .0
        .lock()
        .map_err(|_| "更新状态暂不可用".to_string())?
        .clone()
        .ok_or("请先成功检查到新版，再下载")?;
    let config: UpdateConfig = serde_json::from_str(include_str!("../../update-config.json"))
        .map_err(|_| "更新配置格式无效".to_string())?;
    validate_manifest(&manifest, &config.public_key)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "下载网络客户端初始化失败".to_string())?;
    let response = client
        .get(&manifest.installer_url)
        .send()
        .await
        .map_err(|_| "下载安装包失败；可重试或稍后换网络".to_string())?;
    if !response.status().is_success() {
        return Err(format!("安装包服务器返回 HTTP {}", response.status()));
    }
    if response.content_length().is_some_and(|length| length > MAX_INSTALLER_BYTES) {
        return Err("更新文件超过允许大小".into());
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "下载安装包中断；本机原有文件不受影响".to_string())?;
    if bytes.len() as u64 != manifest.size_bytes {
        return Err("安装包大小不符，已取消保存".into());
    }
    let digest: String = Sha256::digest(&bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if digest != manifest.sha256.to_lowercase() {
        return Err("安装包完整性校验失败，已取消保存".into());
    }
    let filename = format!("边贝边记_{}_x64-setup.exe", manifest.version);
    let dialog_name = filename.clone();
    let output = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("保存边贝边记更新安装包")
            .set_file_name(dialog_name)
            .add_filter("Windows 安装程序", &["exe"])
            .save_file()
    })
    .await
    .map_err(|_| "安装包保存窗口无法打开".to_string())?
    .ok_or("已取消保存")?;
    let path = output.clone();
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(path, &bytes).map_err(|_| "安装包保存失败，请选择有写入权限的目录".to_string())
    })
    .await
    .map_err(|_| "安装包保存失败".to_string())??;
    Ok(output.to_string_lossy().into_owned())
}

#[tauri::command]
fn finish_smoke(
    app: tauri::AppHandle,
    smoke: State<'_, Smoke>,
    result: serde_json::Value,
) -> Result<(), String> {
    let path = smoke.0.as_ref().ok_or("不是测试模式")?;
    std::fs::write(
        path,
        serde_json::to_vec_pretty(&result).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    app.exit(if result["ok"].as_bool() == Some(true) {
        0
    } else {
        1
    });
    Ok(())
}

#[tauri::command]
fn load_database(db: State<'_, Database>) -> Result<Option<String>, String> {
    db.read()
}
#[tauri::command]
fn save_database(
    db: State<'_, Database>,
    body: String,
    expected_revision: u64,
) -> Result<(), String> {
    db.write(&body, expected_revision)
}
#[tauri::command]
fn reset_database(db: State<'_, Database>, expected_raw: String) -> Result<(), String> {
    db.reset(&expected_raw)
}
#[tauri::command]
async fn lookup_word(
    dict: State<'_, Dictionary>,
    term: String,
) -> Result<dictionary::Lookup, String> {
    dict.lookup(&term).await
}
#[tauri::command]
async fn confirm_action(message: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::MessageDialog::new()
            .set_title("边贝边记")
            .set_description(message)
            .set_buttons(rfd::MessageButtons::YesNo)
            .set_level(rfd::MessageLevel::Warning)
            .show()
            == rfd::MessageDialogResult::Yes
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
async fn show_reminder(app: tauri::AppHandle, title: String, body: String) -> Result<bool, String> {
    let title: String = title.chars().take(80).collect();
    let body: String = body.chars().take(400).collect();
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    tauri::async_runtime::spawn_blocking(move || {
        rfd::MessageDialog::new()
            .set_title(title)
            .set_description(body)
            .set_buttons(rfd::MessageButtons::OkCancel)
            .set_level(rfd::MessageLevel::Info)
            .show()
            == rfd::MessageDialogResult::Ok
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
async fn export_file(name: String, body: String) -> Result<bool, String> {
    if body.len() > MAX_BACKUP_BYTES {
        return Err("导出文件超过 64 MiB".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let file_name = std::path::Path::new(&name)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("backup.json")
            .to_string();
        let lower = file_name.to_lowercase();
        let (title, filter_name, extensions): (&str, &str, &[&str]) = if lower.ends_with(".csv") {
            ("导出边贝边记词表", "CSV 表格", &["csv"])
        } else if lower.ends_with(".tsv") {
            ("导出边贝边记词表", "Anki TSV 卡片", &["tsv", "txt"])
        } else {
            ("保存边贝边记备份", "JSON备份", &["json"])
        };
        let file = rfd::FileDialog::new()
            .set_title(title)
            .set_file_name(&file_name)
            .add_filter(filter_name, extensions)
            .save_file();
        match file {
            Some(path) => {
                std::fs::write(path, body).map_err(|e| e.to_string())?;
                Ok(true)
            }
            None => Ok(false),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
fn data_directory(app: tauri::AppHandle) -> Result<String, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

const AUTO_BACKUP_PREFIX: &str = "边贝边记自动备份-";
const AUTO_BACKUP_KEEP_DEFAULT: usize = 7;
const AUTO_BACKUP_KEEP_MAX: usize = 30;

#[derive(Debug, Deserialize, Serialize, Clone)]
struct BackupConfig {
    #[serde(default)]
    directory: String,
    #[serde(default = "default_backup_keep")]
    keep: usize,
}
fn default_backup_keep() -> usize {
    AUTO_BACKUP_KEEP_DEFAULT
}
#[derive(Debug, Serialize)]
struct BackupStatus {
    enabled: bool,
    directory: String,
    last_on: String,
    keep: usize,
}
#[derive(Debug, Serialize)]
struct BackupResult {
    path: String,
    removed: usize,
}
fn backup_config_path(dir: &DataDir) -> PathBuf {
    dir.0.join("auto-backup.json")
}
fn valid_backup_day(day: &str) -> bool {
    let bytes = day.as_bytes();
    bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit())
}
fn backup_keep(keep: usize) -> usize {
    if keep == 0 || keep > AUTO_BACKUP_KEEP_MAX {
        AUTO_BACKUP_KEEP_DEFAULT
    } else {
        keep
    }
}
fn read_backup_config(path: &Path) -> BackupConfig {
    let mut cfg: BackupConfig = std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or(BackupConfig {
            directory: String::new(),
            keep: AUTO_BACKUP_KEEP_DEFAULT,
        });
    cfg.keep = backup_keep(cfg.keep);
    cfg
}
fn write_backup_config(path: &Path, cfg: &BackupConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(
        path,
        serde_json::to_vec_pretty(cfg).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}
fn backup_prefix(account: &str) -> String {
    let tag: String = Sha256::digest(account.as_bytes())[..12]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("{AUTO_BACKUP_PREFIX}{tag}-")
}
fn backup_status(cfg: &BackupConfig, account: &str) -> BackupStatus {
    let enabled = !cfg.directory.trim().is_empty();
    let prefix = backup_prefix(account);
    let last_on = if enabled {
        backup_names(Path::new(&cfg.directory), &prefix)
            .ok()
            .and_then(|names| names.into_iter().max())
            .map(|name| name[prefix.len()..prefix.len() + 10].to_string())
            .unwrap_or_default()
    } else {
        String::new()
    };
    BackupStatus {
        enabled,
        directory: cfg.directory.clone(),
        last_on,
        keep: backup_keep(cfg.keep),
    }
}
fn backup_names(dir: &Path, prefix: &str) -> Result<Vec<String>, String> {
    let names = std::fs::read_dir(dir)
        .map_err(|_| "自动备份文件夹不可读取，请重新选择".to_string())?
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_type().map(|kind| kind.is_file()).unwrap_or(false))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| {
            name.strip_prefix(prefix)
                .and_then(|rest| rest.strip_suffix(".json"))
                .is_some_and(valid_backup_day)
        })
        .collect();
    Ok(names)
}
fn rotate_auto_backups(dir: &Path, prefix: &str, keep: usize) -> Result<usize, String> {
    let keep = backup_keep(keep);
    let mut names = backup_names(dir, prefix)?;
    names.sort();
    let mut removed = 0;
    while names.len() > keep {
        let oldest = names.remove(0);
        if std::fs::remove_file(dir.join(&oldest)).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}
fn perform_auto_backup(
    dir: &Path,
    account: &str,
    body: &str,
    today: &str,
    keep: usize,
) -> Result<(PathBuf, usize), String> {
    if !valid_backup_day(today) {
        return Err("日期格式错误".into());
    }
    if account.trim().is_empty() {
        return Err("请选择本地账号".into());
    }
    if body.len() > MAX_BACKUP_BYTES {
        return Err("JSON 备份超过 64 MiB".into());
    }
    if !dir.is_dir() {
        return Err("自动备份文件夹不存在，请重新选择".into());
    }
    let prefix = backup_prefix(account);
    let target = dir.join(format!("{prefix}{today}.json"));
    let temporary = target.with_extension("json.tmp");
    std::fs::write(&temporary, body)
        .and_then(|_| std::fs::rename(&temporary, &target))
        .map_err(|_| "自动备份写入失败，请检查文件夹权限".to_string())?;
    let removed = rotate_auto_backups(dir, &prefix, keep)?;
    Ok((target, removed))
}

#[tauri::command]
fn auto_backup_status(dir: State<'_, DataDir>, account: String) -> Result<BackupStatus, String> {
    let cfg = read_backup_config(&backup_config_path(&dir));
    Ok(backup_status(&cfg, &account))
}
#[tauri::command]
async fn choose_backup_directory(dir: State<'_, DataDir>, account: String) -> Result<Option<BackupStatus>, String> {
    let config_path = backup_config_path(&dir);
    let picked = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("选择自动备份文件夹")
            .pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(dir) = picked else {
        return Ok(None);
    };
    let mut cfg = read_backup_config(&config_path);
    cfg.directory = dir.to_string_lossy().into_owned();
    cfg.keep = backup_keep(cfg.keep);
    write_backup_config(&config_path, &cfg)?;
    Ok(Some(backup_status(&cfg, &account)))
}
#[tauri::command]
fn disable_auto_backup(dir: State<'_, DataDir>) -> Result<(), String> {
    let config_path = backup_config_path(&dir);
    let mut cfg = read_backup_config(&config_path);
    cfg.directory.clear();
    write_backup_config(&config_path, &cfg)
}
#[tauri::command]
async fn run_auto_backup(
    dir: State<'_, DataDir>,
    account: String,
    body: String,
    today: String,
) -> Result<BackupResult, String> {
    let config_path = backup_config_path(&dir);
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = read_backup_config(&config_path);
        if cfg.directory.trim().is_empty() {
            return Err("尚未设置自动备份文件夹".to_string());
        }
        let (saved, removed) =
            perform_auto_backup(Path::new(&cfg.directory), &account, &body, &today, cfg.keep)?;
        Ok(BackupResult {
            path: saved.to_string_lossy().into_owned(),
            removed,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    let args = std::env::args().collect::<Vec<_>>();
    let smoke_dir = args
        .iter()
        .position(|arg| arg == "--smoke-test")
        .and_then(|index| args.get(index + 1))
        .map(std::path::PathBuf::from);
    let mut context = tauri::generate_context!();
    if let Some(dir) = &smoke_dir {
        let window = &mut context.config_mut().app.windows[0];
        window.visible = false;
        window.data_directory = Some(dir.join("webview"));
    }
    tauri::Builder::default()
        .manage(Smoke(smoke_dir.as_ref().map(|dir| dir.join("result.json"))))
        .manage(UpdateState::default())
        .on_page_load(|window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && window.state::<Smoke>().0.is_some()
            {
                let _ = window.eval(format!("window.__APP_VERSION={:?};", APP_VERSION));
                let _ = window.eval(include_str!("smoke.js"));
            }
        })
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(move |app| {
            let dir = match &smoke_dir {
                Some(dir) => dir.clone(),
                None => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&dir)?;
            app.manage(DataDir(dir.clone()));
            app.manage(
                Database::open(&dir.join("learning.sqlite3")).map_err(std::io::Error::other)?,
            );
            app.manage(Dictionary::new()?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_database,
            save_database,
            reset_database,
            lookup_word,
            confirm_action,
            show_reminder,
            export_file,
            data_directory,
            check_update,
            download_update,
            auto_backup_status,
            choose_backup_directory,
            disable_auto_backup,
            run_auto_backup,
            finish_smoke
        ])
        .run(context)
        .expect("无法启动边贝边记客户端");
}

#[cfg(test)]
mod update_tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn test_manifest() -> UpdateManifest {
        UpdateManifest {
            version: "0.4.5".into(),
            notes: "国内下载源与断网兼容".into(),
            published_at: "2026-12-09T00:00:00Z".into(),
            installer_url: "https://downloads.example.cn/app.exe".into(),
            sha256: "a".repeat(64),
            size_bytes: 1024,
            signature: String::new(),
        }
    }
    #[test]
    fn manifest_signature_and_https_url_are_verified() {
        let key_pair = Ed25519KeyPair::from_seed_unchecked(&[7u8; 32]).unwrap();
        let mut manifest = test_manifest();
        manifest.signature = key_pair.sign(&signed_payload(&manifest)).as_ref().iter().map(|byte|format!("{byte:02x}")).collect();
        let public_key: String = key_pair.public_key().as_ref().iter().map(|byte|format!("{byte:02x}")).collect();
        assert!(validate_manifest(&manifest, &public_key).is_ok());
        manifest.notes.push('!');
        assert_eq!(validate_manifest(&manifest, &public_key).unwrap_err(), "更新签名校验失败");
        manifest.installer_url = "http://downloads.example.cn/app.exe".into();
        assert_eq!(validate_manifest(&manifest, &public_key).unwrap_err(), "更新必须使用公开 HTTPS 地址");
    }
    #[test]
    fn invalid_sizes_signatures_and_versions_fail_closed() {
        let mut manifest = test_manifest();
        manifest.version = "not-a-version".into();
        assert_eq!(validate_manifest(&manifest, &"00".repeat(32)).unwrap_err(), "更新版本号无效");
        manifest.version = "0.4.5".into();
        manifest.size_bytes = 0;
        assert_eq!(validate_manifest(&manifest, &"00".repeat(32)).unwrap_err(), "更新文件大小无效");
        manifest.size_bytes = 1024;
        assert!(verify_manifest(&manifest, &"00".repeat(32)).is_err());
        assert!(decode_hex("xyz").is_err());
    }
    #[tokio::test]
    async fn missing_service_config_is_nonfatal() {
        let result = update_result("unconfigured", None, None, Some("服务未配置".into()));
        assert_eq!(result.status, "unconfigured");
        assert_eq!(result.current_version, APP_VERSION);
    }
    #[test]
    fn update_config_reads_snake_case_and_camel_case_public_key() {
        let snake: UpdateConfig =
            serde_json::from_str(r#"{"endpoints":[],"public_key":"ab"}"#).unwrap();
        let camel: UpdateConfig =
            serde_json::from_str(r#"{"endpoints":[],"publicKey":"ab"}"#).unwrap();
        assert_eq!(snake.public_key, "ab");
        assert_eq!(camel.public_key, "ab");
    }
}

#[cfg(test)]
mod backup_tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bianbei-backup-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    #[test]
    fn rotates_auto_backups_and_keeps_newest() {
        let dir = temp_dir("rotate");
        let prefix = backup_prefix("first");
        let cfg = BackupConfig { directory: dir.to_string_lossy().into_owned(), keep: 7 };
        let legacy = dir.join("边贝边记自动备份-2026-12-01.json");
        std::fs::write(&legacy, "old").unwrap();
        let (other, _) = perform_auto_backup(&dir, "second", "other", "2026-12-01", 7).unwrap();
        assert_eq!(backup_status(&cfg, "first").last_on, "");
        for day in [
            "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06",
            "2026-12-07", "2026-12-08",
        ] {
            perform_auto_backup(&dir, "first", "{}", day, 7).unwrap();
        }
        let (saved, removed) =
            perform_auto_backup(&dir, "first", "{\"ok\":true}", "2026-12-09", 7).unwrap();
        assert_eq!(removed, 1);
        assert!(saved.ends_with(format!("{prefix}2026-12-09.json")));
        assert!(!dir.join(format!("{prefix}2026-12-01.json")).exists());
        assert!(!dir.join(format!("{prefix}2026-12-02.json")).exists());
        assert!(dir.join(format!("{prefix}2026-12-03.json")).exists());
        assert_eq!(std::fs::read_to_string(other).unwrap(), "other");
        assert_eq!(std::fs::read_to_string(legacy).unwrap(), "old");
        assert_eq!(backup_status(&cfg, "first").last_on, "2026-12-09");
        assert_eq!(backup_status(&cfg, "second").last_on, "2026-12-01");
        perform_auto_backup(&dir, "first", "updated", "2026-12-09", 7).unwrap();
        assert_eq!(std::fs::read_to_string(saved).unwrap(), "updated");
        std::fs::write(dir.join("notes.json"), "keep").unwrap();
        perform_auto_backup(&dir, "first", "{}", "2026-12-10", 7).unwrap();
        assert!(dir.join("notes.json").exists());
        let count = std::fs::read_dir(&dir)
            .unwrap()
            .filter(|entry| {
                entry
                    .as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(&prefix)
            })
            .count();
        assert_eq!(count, 7);
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn rejects_bad_day_missing_directory_and_normalizes_config() {
        let dir = temp_dir("reject");
        assert!(perform_auto_backup(&dir, "first", "{}", "2026-12-9", 7).is_err());
        assert!(perform_auto_backup(&dir, "first", "{}", "../evil", 7).is_err());
        assert!(perform_auto_backup(&dir.join("missing"), "first", "{}", "2026-12-09", 7).is_err());
        let cfg_path = dir.join("auto-backup.json");
        std::fs::write(&cfg_path, "{bad json").unwrap();
        let cfg = read_backup_config(&cfg_path);
        assert_eq!(cfg.keep, 7);
        assert!(cfg.directory.is_empty());
        assert!(!backup_status(&cfg, "first").enabled);
        let cfg = BackupConfig {
            directory: dir.to_string_lossy().into_owned(),
            keep: 0,
        };
        write_backup_config(&cfg_path, &cfg).unwrap();
        let reloaded = read_backup_config(&cfg_path);
        assert_eq!(reloaded.keep, 7);
        assert_eq!(reloaded.directory, cfg.directory);
        assert!(backup_status(&reloaded, "first").enabled);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
