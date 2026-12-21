// SPDX-License-Identifier: Apache-2.0
//
// The app's own saved state, and the path it was started with.

use std::path::PathBuf;

use serde_json::json;

use crate::system::home;

fn state_file() -> PathBuf {
    let base = std::env::var("XDG_STATE_HOME").map(PathBuf::from).unwrap_or_else(|_| home().join(".local/state"));
    base.join("why/gui.json")
}

/// The saved state, and the path the app was started with, if any. A dock
/// launch starts in $HOME, so the working directory is never a hint.
#[tauri::command(async)]
pub fn startup() -> serde_json::Value {
    let state = std::fs::read_to_string(state_file())
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .unwrap_or(json!({}));
    let arg = std::env::args().nth(1).filter(|a| !a.starts_with('-'));
    json!({ "arg": arg, "state": state })
}

#[tauri::command(async)]
pub fn save_state(state: serde_json::Value) {
    let path = state_file();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, state.to_string());
}
