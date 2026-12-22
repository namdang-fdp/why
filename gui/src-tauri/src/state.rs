// SPDX-License-Identifier: Apache-2.0
//
// The app's own saved state, and the path it was started with.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::json;

use crate::system::home;

/// Saves come from the page one after another, but each runs on its own
/// thread: one at a time, so two never share the temporary file.
static SAVING: Mutex<()> = Mutex::new(());

fn state_file() -> PathBuf {
    let base = std::env::var("XDG_STATE_HOME").map(PathBuf::from).unwrap_or_else(|_| home().join(".local/state"));
    base.join("why/gui.json")
}

/// The saved state, and the path the app was started with, if any. A dock
/// launch starts in $HOME, so the working directory is never a hint.
#[tauri::command(async)]
pub fn startup() -> serde_json::Value {
    let (state, warning) = load(&state_file());
    let arg = std::env::args().nth(1).filter(|a| !a.starts_with('-'));
    json!({ "arg": arg, "state": state, "warning": warning })
}

#[tauri::command(async)]
pub fn save_state(state: serde_json::Value) -> Result<(), String> {
    store(&state_file(), &state).map_err(|e| format!("could not save the app state: {e}"))
}

/// The state at path, or `{}`. A file that does not parse is moved aside to
/// `.bad`, so the next save cannot write over the drafts still in it.
fn load(path: &Path) -> (serde_json::Value, Option<String>) {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (json!({}), None),
        Err(e) => return (json!({}), Some(format!("could not read {}: {e}", path.display()))),
    };
    if let Ok(state) = serde_json::from_slice(&bytes) {
        return (state, None);
    }
    let bad = path.with_extension("json.bad");
    let warning = match std::fs::rename(path, &bad) {
        Ok(()) => format!("the saved state was damaged and was moved to {}", bad.display()),
        Err(e) => format!("the saved state at {} is damaged and could not be moved aside: {e}", path.display()),
    };
    (json!({}), Some(warning))
}

/// Writes a temporary file next to path and renames it over: a crash or a
/// full disk leaves the old file whole.
fn store(path: &Path, state: &serde_json::Value) -> std::io::Result<()> {
    let _one = SAVING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let written = std::fs::File::create(&tmp).and_then(|mut f| {
        f.write_all(state.to_string().as_bytes())?;
        f.sync_all()
    });
    if let Err(e) = written.and_then(|()| std::fs::rename(&tmp, path)) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("why-state-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn store_then_load() {
        let path = dir().join("why/gui.json");
        store(&path, &json!({ "drafts": { "k": "x" } })).unwrap();
        assert_eq!(load(&path), (json!({ "drafts": { "k": "x" } }), None));
        assert!(!path.with_extension("json.tmp").exists());
        assert_eq!(load(&path.with_file_name("none.json")), (json!({}), None));
    }

    #[test]
    fn damaged_state_is_moved_aside_not_overwritten() {
        let path = dir().join("gui.json");
        std::fs::write(&path, "{\"drafts\":{\"k\":\"half").unwrap();
        let (state, warning) = load(&path);
        assert_eq!(state, json!({}));
        assert!(warning.unwrap().contains("gui.json.bad"));
        store(&path, &json!({})).unwrap();
        assert_eq!(std::fs::read_to_string(path.with_extension("json.bad")).unwrap(), "{\"drafts\":{\"k\":\"half");
    }

    #[test]
    fn failed_write_keeps_the_old_file_and_reports() {
        let d = dir();
        let path = d.join("gui.json");
        store(&path, &json!({ "a": 1 })).unwrap();
        // The temporary file's name is taken by a directory, so creating it fails.
        std::fs::create_dir(path.with_extension("json.tmp")).unwrap();
        assert!(store(&path, &json!({})).is_err());
        assert_eq!(load(&path).0, json!({ "a": 1 }));
    }
}
