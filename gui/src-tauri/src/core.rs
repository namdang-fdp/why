// SPDX-License-Identifier: Apache-2.0
//
// The review child: `why __review`, one stdio child per repo, one JSON object per
// line in, one per line out. This module starts it in the right place and
// scope, checks its hello, and forwards its lines to the page.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, State};

/// The `__review` child of the review on screen. Dropping `stdin` ends it.
struct Sidecar {
    child: Child,
    stdin: ChildStdin,
}

#[derive(Default)]
pub struct Shared(Mutex<Option<Sidecar>>);

/// One line from the child, tagged with the review it came from so the page
/// can drop what a child said after the user moved on.
#[derive(Clone, Serialize)]
struct Wire {
    key: String,
    line: String,
}

/// The wire protocol this app speaks. `why __review` says which one it speaks
/// in its first line: `{"type":"hello","protocol":1,"version":"0.1.0"}`.
const PROTOCOL: u64 = 1;

/// The child's first line must be a hello in our protocol. No line, or a first
/// line that is not a hello, is a core from before the handshake: protocol 0.
fn check_hello(first: Option<&str>) -> Result<(), String> {
    let v: serde_json::Value = first.and_then(|l| serde_json::from_str(l).ok()).unwrap_or_default();
    let got = if v["type"] == "hello" { v["protocol"].as_u64().unwrap_or(0) } else { 0 };
    if got == PROTOCOL {
        Ok(())
    } else {
        Err(format!("WHY app expects protocol {PROTOCOL}, core speaks {got}: update both"))
    }
}

/// The `why` that has `__review`: `why-core` beside this binary (installed
/// under that name so it never shadows or is shadowed by another `why` on PATH),
/// the repo's own build (development), then PATH.
fn why_bin() -> PathBuf {
    if let Ok(p) = std::env::var("WHY_BIN") {
        return p.into();
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        let beside = dir.join("why-core");
        if beside.exists() {
            return beside;
        }
    }
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../bin/why");
    if dev.exists() {
        return dev;
    }
    "why".into()
}

/// `why risk` over the same scope as the review. Its words depend on the
/// owner's language and glyphs, so the page matches lines against the paths it
/// already holds and uses nothing else from the text; the verdict is the code.
#[tauri::command(async)]
pub fn risk(cwd: String, base: Option<String>, target: Option<String>) -> serde_json::Value {
    let mut cmd = Command::new(why_bin());
    cmd.arg("risk").current_dir(&cwd).stdin(Stdio::null());
    if let Some(b) = base {
        cmd.args(["--base", &b]);
    }
    if let Some(t) = target {
        cmd.args(["--target", &t]);
    }
    match cmd.output() {
        Ok(o) => json!({ "code": o.status.code().unwrap_or(-1), "text": String::from_utf8_lossy(&o.stdout) }),
        Err(_) => json!({ "code": -1, "text": "" }),
    }
}

pub(crate) fn stop(shared: &Shared) {
    if let Some(mut s) = shared.0.lock().unwrap().take() {
        drop(s.stdin);
        let _ = s.child.kill();
        let _ = s.child.wait();
    }
}

/// Starts a review in `cwd`, replacing the one on screen. `base` and `target`
/// are the TUI's `--base` and `--target`: neither is the working tree against
/// HEAD, only a base is the working tree against it, both is a static diff.
#[tauri::command(async)]
pub fn open_review(app: AppHandle, shared: State<Shared>, cwd: String, key: String, base: Option<String>, target: Option<String>) -> Result<(), String> {
    stop(&shared);
    let mut cmd = Command::new(why_bin());
    cmd.args(["__review", "why-gui"]).current_dir(&cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    if let Some(b) = base {
        cmd.env("WHY_REVIEW_BASE", b);
    }
    if let Some(t) = target {
        cmd.env("WHY_REVIEW_TARGET", t);
    }
    let mut child = cmd.spawn().map_err(|e| format!("could not start {}: {e}", why_bin().display()))?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    std::thread::spawn(move || {
        let mut lines = BufReader::new(stdout).lines().map_while(Result::ok);
        // The hello is checked here and never reaches the page; a mismatch is the page's one error line.
        if let Err(message) = check_hello(lines.next().as_deref()) {
            let _ = app.emit("wire", Wire { key, line: json!({ "type": "error", "message": message }).to_string() });
            return;
        }
        for line in lines {
            let _ = app.emit("wire", Wire { key: key.clone(), line });
        }
    });
    *shared.0.lock().unwrap() = Some(Sidecar { child, stdin });
    Ok(())
}

/// One line to the child on screen. Dropped when there is none.
#[tauri::command(async)]
pub fn send(shared: State<Shared>, line: String) {
    if let Some(s) = shared.0.lock().unwrap().as_mut() {
        let _ = writeln!(s.stdin, "{line}");
        let _ = s.stdin.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_hello_wants_our_protocol() {
        assert!(check_hello(Some(r#"{"type":"hello","protocol":1,"version":"0.1.0"}"#)).is_ok());
        assert_eq!(check_hello(Some(r#"{"type":"hello","protocol":2,"version":"0.9.0"}"#)).unwrap_err(), "WHY app expects protocol 1, core speaks 2: update both");
        // A core from before the handshake starts with files, or says nothing at all.
        assert!(check_hello(Some(r#"{"type":"files","repo":"/r","files":[]}"#)).unwrap_err().contains("core speaks 0"));
        assert!(check_hello(Some("not json")).unwrap_err().contains("core speaks 0"));
        assert!(check_hello(None).unwrap_err().contains("core speaks 0"));
    }
}
