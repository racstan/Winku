// WINKU_DEBUG=1: every engine record the shell receives and every command it sends goes, one JSON
// line each, to engine-events.jsonl in the data dir (docs/TESTING.md). Off by default: one atomic
// load per call, nothing else.
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

const FILE_NAME: &str = "engine-events.jsonl";
/// When the file is this big it moves to `.1` (replacing an older one) and a new file starts.
const MAX_BYTES: u64 = 5 * 1024 * 1024;

static ON: AtomicBool = AtomicBool::new(false);
static LOG: Mutex<Option<Log>> = Mutex::new(None);

struct Log {
    path: PathBuf,
    file: File,
    bytes: u64,
}

/// Whether the variable asks for logging: set to anything but empty, `0` or `false`.
fn wanted(value: Option<&str>) -> bool {
    matches!(value, Some(v) if !v.is_empty() && v != "0" && !v.eq_ignore_ascii_case("false"))
}

/// Starts logging into `data_dir` if WINKU_DEBUG asks for it.
pub fn init(data_dir: &Path) {
    if !wanted(std::env::var("WINKU_DEBUG").ok().as_deref()) {
        return;
    }
    let _ = fs::create_dir_all(data_dir);
    let path = data_dir.join(FILE_NAME);
    match open(&path) {
        Ok(log) => {
            eprintln!("winku: logging engine events to {}", path.display());
            *LOG.lock().unwrap_or_else(|e| e.into_inner()) = Some(log);
            ON.store(true, Ordering::Relaxed);
        }
        Err(e) => eprintln!("winku: can't open {}: {e}", path.display()),
    }
}

fn open(path: &Path) -> std::io::Result<Log> {
    let file = OpenOptions::new().create(true).append(true).open(path)?;
    let bytes = file.metadata()?.len();
    Ok(Log {
        path: path.to_path_buf(),
        file,
        bytes,
    })
}

/// "in": a record from the engine. "out": a command to it.
pub fn record(direction: &str, message: &Value) {
    if !ON.load(Ordering::Relaxed) {
        return;
    }
    let line = json!({ "at": chrono::Local::now().to_rfc3339(), "dir": direction, "msg": message });
    let mut guard = LOG.lock().unwrap_or_else(|e| e.into_inner());
    let Some(log) = guard.as_mut() else { return };
    write_line(log, &line.to_string());
}

fn write_line(log: &mut Log, line: &str) {
    if log.bytes + line.len() as u64 + 1 > MAX_BYTES {
        let old = log.path.with_extension("jsonl.1");
        let _ = fs::remove_file(&old);
        if fs::rename(&log.path, &old).is_ok() {
            if let Ok(fresh) = open(&log.path) {
                *log = fresh;
            }
        }
    }
    if writeln!(log.file, "{line}").is_ok() {
        log.bytes += line.len() as u64 + 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_real_value_turns_it_on() {
        assert!(wanted(Some("1")));
        assert!(wanted(Some("yes")));
        for off in [None, Some(""), Some("0"), Some("false"), Some("FALSE")] {
            assert!(!wanted(off), "{off:?}");
        }
    }

    #[test]
    fn a_full_file_moves_to_dot_one() {
        let dir = std::env::temp_dir().join(format!("winku-eventlog-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        let mut log = open(&path).unwrap();
        write_line(&mut log, "first");
        log.bytes = MAX_BYTES;
        write_line(&mut log, "second");
        assert_eq!(fs::read_to_string(&path).unwrap().trim(), "second");
        assert_eq!(fs::read_to_string(dir.join("engine-events.jsonl.1")).unwrap().trim(), "first");
        let _ = fs::remove_dir_all(&dir);
    }
}
