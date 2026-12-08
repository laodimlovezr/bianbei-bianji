#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod dictionary;
mod storage;
use dictionary::Dictionary;
use storage::Database;
use tauri::{Manager, State};
struct Smoke(std::option::Option<std::path::PathBuf>);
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
async fn export_file(name: String, body: String) -> Result<bool, String> {
    if body.len() > 64 * 1024 * 1024 {
        return Err("备份文件过大".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let file = rfd::FileDialog::new()
            .set_title("保存边贝边记备份")
            .set_file_name(
                std::path::Path::new(&name)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("backup.json"),
            )
            .add_filter("JSON备份", &["json"])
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
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}
fn main() {
    let args = std::env::args().collect::<Vec<_>>();
    let smoke_dir = args
        .iter()
        .position(|a| a == "--smoke-test")
        .and_then(|i| args.get(i + 1))
        .map(std::path::PathBuf::from);
    let mut context = tauri::generate_context!();
    if let Some(dir) = &smoke_dir {
        let window = &mut context.config_mut().app.windows[0];
        window.visible = false;
        window.data_directory = Some(dir.join("webview"));
    }
    tauri::Builder::default()
        .manage(Smoke(smoke_dir.as_ref().map(|p| p.join("result.json"))))
        .on_page_load(|window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && window.state::<Smoke>().0.is_some()
            {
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
            export_file,
            data_directory,
            finish_smoke
        ])
        .run(context)
        .expect("无法启动边贝边记客户端");
}
