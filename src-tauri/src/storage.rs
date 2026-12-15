use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::Value;
use std::{path::Path, sync::Mutex};

pub struct Database(pub Mutex<Connection>);
/// 恢复副本的最小间隔（秒）：5 分钟内的连续保存共用上一份恢复副本。
const SNAPSHOT_INTERVAL_SECS: i64 = 300;
impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        let db = Connection::open(path).map_err(|e| e.to_string())?;
        db.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| e.to_string())?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS recovery(id INTEGER PRIMARY KEY, body TEXT NOT NULL, saved_at TEXT DEFAULT CURRENT_TIMESTAMP);")
            .map_err(|e| e.to_string())?;
        Ok(Self(Mutex::new(db)))
    }
    pub fn read(&self) -> Result<Option<String>, String> {
        self.0
            .lock()
            .map_err(|e| e.to_string())?
            .query_row("SELECT body FROM documents WHERE id=1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(|e| e.to_string())
    }
    pub fn write(&self, body: &str, expected_revision: u64) -> Result<(), String> {
        if body.len() > 64 * 1024 * 1024 {
            return Err("数据库超过64MB，请先导出备份".into());
        }
        let value: Value = serde_json::from_str(body).map_err(|_| "数据库 JSON 格式错误")?;
        if value.get("v").and_then(Value::as_u64) != Some(5) {
            return Err("数据库版本错误".into());
        }
        if value.get("revision").and_then(Value::as_u64) != Some(expected_revision + 1) {
            return Err("数据库修订号错误".into());
        }
        let mut db = self.0.lock().map_err(|e| e.to_string())?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let old: Option<String> = tx
            .query_row("SELECT body FROM documents WHERE id=1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(|e| e.to_string())?;
        let revision = match &old {
            Some(raw) => serde_json::from_str::<Value>(raw)
                .map_err(|_| "原始数据损坏，请先恢复")?
                .get("revision")
                .and_then(Value::as_u64)
                .unwrap_or(0),
            None => 0,
        };
        if revision != expected_revision {
            return Err("数据已在其他窗口更新，请重新打开客户端".into());
        }
        if let Some(raw) = old {
            // 大词库每次保存都整库写入；恢复副本最多每 5 分钟保留一份，避免每次答题都写两份整库。
            let recent: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM recovery WHERE CAST(strftime('%s', saved_at) AS INTEGER) > CAST(strftime('%s','now') AS INTEGER) - ?1)",
                    params![SNAPSHOT_INTERVAL_SECS],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            if !recent {
                tx.execute("INSERT INTO recovery(body) VALUES (?1)", params![raw])
                    .map_err(|e| e.to_string())?;
                tx.execute("DELETE FROM recovery WHERE id NOT IN (SELECT id FROM recovery ORDER BY id DESC LIMIT 3)",[]).map_err(|e|e.to_string())?;
            }
        }
        tx.execute("INSERT INTO documents(id,body) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET body=excluded.body",params![body]).map_err(|e|e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }
    pub fn reset(&self, expected_raw: &str) -> Result<(), String> {
        let mut db = self.0.lock().map_err(|e| e.to_string())?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let raw: Option<String> = tx
            .query_row("SELECT body FROM documents WHERE id=1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(|e| e.to_string())?;
        if raw.as_deref() != Some(expected_raw) {
            return Err("数据已变更，请重新打开客户端".into());
        }
        tx.execute(
            "INSERT INTO recovery(body) VALUES(?1)",
            params![expected_raw],
        )
        .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM documents WHERE id=1", [])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn db() -> Database {
        Database::open(Path::new(":memory:")).unwrap()
    }
    #[test]
    fn persists_and_rejects_stale_write() {
        let d = db();
        d.write(r#"{"v":5,"revision":1}"#, 0).unwrap();
        assert!(d.write(r#"{"v":5,"revision":1}"#, 0).is_err());
        assert!(d.read().unwrap().unwrap().contains("1"));
    }
    #[test]
    fn failed_write_preserves_original() {
        let d = db();
        let raw = r#"{"v":5,"revision":1}"#;
        d.write(raw, 0).unwrap();
        assert!(d.write("broken", 1).is_err());
        assert_eq!(d.read().unwrap().as_deref(), Some(raw));
    }
    #[test]
    fn recovery_snapshots_are_throttled_and_trimmed() {
        let d = db();
        for (i, rev) in [1u64, 2, 3].into_iter().enumerate() {
            d.write(&format!(r#"{{"v":5,"revision":{rev}}}"#), i as u64)
                .unwrap();
        }
        let count = || -> i64 {
            d.0.lock()
                .unwrap()
                .query_row("SELECT count(*) FROM recovery", [], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(count(), 1, "5 分钟内的连续保存只保留一份恢复副本");
        // 把现有快照时间拨回 10 分钟前，下一次保存应新增快照，且最多保留 3 份
        for _ in 0..4 {
            d.0.lock()
                .unwrap()
                .execute(
                    "UPDATE recovery SET saved_at = datetime('now','-10 minutes')",
                    [],
                )
                .unwrap();
            let rev = d.read().unwrap().unwrap();
            let current: u64 = serde_json::from_str::<Value>(&rev).unwrap()["revision"]
                .as_u64()
                .unwrap();
            d.write(&format!(r#"{{"v":5,"revision":{}}}"#, current + 1), current)
                .unwrap();
        }
        assert_eq!(count(), 3, "恢复副本上限为 3 份");
    }
    #[test]
    fn reset_archives_before_deleting() {
        let d = db();
        d.write(r#"{"v":5,"revision":1}"#, 0).unwrap();
        let raw = d.read().unwrap().unwrap();
        assert!(d.reset("wrong").is_err());
        d.reset(&raw).unwrap();
        assert_eq!(d.read().unwrap(), None);
        let n: i64 =
            d.0.lock()
                .unwrap()
                .query_row("SELECT count(*) FROM recovery", [], |r| r.get(0))
                .unwrap();
        assert_eq!(n, 1);
    }
}
