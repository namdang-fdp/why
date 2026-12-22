// SPDX-License-Identifier: Apache-2.0
//
// The review child: `why __review`, one stdio child per repo, one JSON object per
// line in, one per line out. This module starts it in the right place and
// scope, checks its hello, and forwards its lines to the page.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, State};

/// The `__review` child of the review on screen. Dropping `stdin` ends it.
struct Sidecar {
    /// Which start this is: a reopened review has the same key.
    id: u64,
    child: Child,
    stdin: ChildStdin,
}

#[derive(Default, Clone)]
pub struct Shared(Arc<Mutex<Option<Sidecar>>>);

/// One line from the child, tagged with the review it came from so the page
/// can drop what a child said after the user moved on.
#[derive(Clone, Serialize)]
struct Wire {
    key: String,
    line: String,
}

/// The wire protocol this app speaks. `why __review` says which one it speaks
/// in its first line: `{"type":"hello","protocol":2,"version":"0.1.0"}`.
const PROTOCOL: u64 = 2;

/// The child's first line must be a hello in our protocol. A first line that
/// is not a hello is a core from before the handshake: protocol 0.
fn check_hello(first: &str) -> Result<(), String> {
    let v: serde_json::Value = serde_json::from_str(first).unwrap_or_default();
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

/// How many of the child's last stderr lines a death is reported with.
const STDERR_LINES: usize = 5;

/// The last lines of `r`, read to its end so the child never blocks on it.
fn tail(r: impl Read) -> String {
    let (mut last, mut trace) = (VecDeque::new(), false);
    for line in BufReader::new(r).split(b'\n').map_while(Result::ok) {
        let line = String::from_utf8_lossy(&line).trim_end().to_string();
        // A Go panic says what broke before its goroutine traces.
        trace |= line.starts_with("goroutine ");
        if trace || line.is_empty() {
            continue;
        }
        if last.len() == STDERR_LINES {
            last.pop_front();
        }
        last.push_back(line);
    }
    Vec::from(last).join("\n")
}

/// Runs `cmd` as the review child, replacing the one before it. `emit` gets
/// each line after the hello, and one error line if the child ends by itself;
/// a child that `stop` ended says nothing more.
fn start(shared: &Shared, mut cmd: Command, emit: impl Fn(String) + Send + 'static) -> Result<(), String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    stop(shared);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("could not start {}: {e}", cmd.get_program().to_string_lossy()))?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    // Before the threads start, so a child that dies at once is still found here.
    *shared.0.lock().unwrap() = Some(Sidecar { id, child, stdin });
    let errors = std::thread::spawn(move || tail(stderr));
    let shared = shared.clone();
    std::thread::spawn(move || {
        let mut lines = BufReader::new(stdout).lines().map_while(Result::ok);
        // The hello is checked here and never reaches the page.
        let mismatch = lines.next().and_then(|first| check_hello(&first).err());
        if mismatch.is_none() {
            lines.for_each(&emit);
        }
        // Gone from `shared`, or another start's: this child was stopped on purpose.
        let Some(Sidecar { mut child, stdin, .. }) = shared.0.lock().unwrap().take_if(|s| s.id == id) else { return };
        drop(stdin);
        let message = mismatch.unwrap_or_else(|| {
            let status = child.wait().map_or_else(|e| e.to_string(), |s| s.to_string());
            format!("The review backend stopped ({status})\n{}", errors.join().unwrap_or_default()).trim_end().to_string()
        });
        let _ = child.kill();
        let _ = child.wait();
        emit(json!({ "type": "error", "message": message }).to_string());
    });
    Ok(())
}

/// Starts a review in `cwd`, replacing the one on screen. `base` and `target`
/// are the TUI's `--base` and `--target`: neither is the working tree against
/// HEAD, only a base is the working tree against it, both is a static diff.
#[tauri::command(async)]
pub fn open_review(app: AppHandle, shared: State<Shared>, cwd: String, key: String, base: Option<String>, target: Option<String>) -> Result<(), String> {
    let mut cmd = Command::new(why_bin());
    cmd.args(["__review"]).current_dir(&cwd);
    if let Some(b) = base {
        cmd.env("WHY_REVIEW_BASE", b);
    }
    if let Some(t) = target {
        cmd.env("WHY_REVIEW_TARGET", t);
    }
    start(&shared, cmd, move |line| {
        let _ = app.emit("wire", Wire { key: key.clone(), line });
    })
}

/// One line to the child on screen; an error when it cannot have arrived.
#[tauri::command(async)]
pub fn send(shared: State<Shared>, line: String) -> Result<(), String> {
    write_line(&shared, &line)
}

fn write_line(shared: &Shared, line: &str) -> Result<(), String> {
    let mut running = shared.0.lock().unwrap();
    let s = running.as_mut().ok_or("Not sent: the review backend is not running")?;
    writeln!(s.stdin, "{line}").and_then(|()| s.stdin.flush()).map_err(|e| format!("Not sent: the review backend is not running ({e})"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn check_hello_wants_our_protocol() {
        assert!(check_hello(r#"{"type":"hello","protocol":2,"version":"0.1.1"}"#).is_ok());
        assert_eq!(check_hello(r#"{"type":"hello","protocol":1,"version":"0.1.0"}"#).unwrap_err(), "WHY app expects protocol 2, core speaks 1: update both");
        // A core from before the handshake starts with files.
        assert!(check_hello(r#"{"type":"files","repo":"/r","files":[]}"#).unwrap_err().contains("core speaks 0"));
        assert!(check_hello("not json").unwrap_err().contains("core speaks 0"));
    }

    /// A fake core: a hello, then `script`. The receiver ends with the child's thread.
    fn fake(shared: &Shared, script: &str) -> mpsc::Receiver<String> {
        let (tx, rx) = mpsc::channel();
        let mut cmd = Command::new("sh");
        cmd.args(["-c", &format!(r#"echo '{{"type":"hello","protocol":{PROTOCOL}}}'; {script}"#)]);
        start(shared, cmd, move |line| drop(tx.send(line))).unwrap();
        rx
    }

    #[test]
    fn a_core_that_dies_is_one_error_and_send_fails() {
        let shared = Shared::default();
        let said: Vec<String> = fake(&shared, "echo files; echo 'panic: boom' >&2; echo >&2; echo 'goroutine 1 [running]:' >&2; echo 'main.main()' >&2; exit 2").iter().collect();
        let error = json!({ "type": "error", "message": "The review backend stopped (exit status: 2)\npanic: boom" }).to_string();
        assert_eq!(said, ["files".to_string(), error]);
        assert!(write_line(&shared, "{}").is_err());
    }

    #[test]
    fn send_fails_when_the_core_no_longer_reads() {
        let shared = Shared::default();
        let rx = fake(&shared, "exec 0<&-; echo closed; exec sleep 60");
        assert_eq!(rx.recv().unwrap(), "closed");
        // Another test's child holds a copy of the pipe between its fork and exec.
        let fails = (0..200).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(5));
            write_line(&shared, "{}").is_err()
        });
        assert!(fails);
        stop(&shared);
    }

    #[test]
    fn a_replaced_core_says_nothing_and_leaves_the_new_one_running() {
        let shared = Shared::default();
        let old = fake(&shared, "exec cat");
        let new = fake(&shared, "exec cat");
        assert_eq!(old.iter().count(), 0);
        write_line(&shared, "hi").unwrap();
        assert_eq!(new.recv().unwrap(), "hi");
        stop(&shared);
        assert_eq!(new.iter().count(), 0);
    }

    #[test]
    fn a_core_of_another_protocol_is_the_mismatch_error() {
        let shared = Shared::default();
        let (tx, rx) = mpsc::channel();
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "echo old; exec cat"]);
        start(&shared, cmd, move |line| drop(tx.send(line))).unwrap();
        let said: Vec<String> = rx.iter().collect();
        assert!(said.len() == 1 && said[0].contains("core speaks 0"), "{said:?}");
    }

    #[test]
    fn tail_keeps_the_last_lines() {
        assert_eq!(tail("1\n2\n3\n4\n5\n6\n".as_bytes()), "2\n3\n4\n5\n6");
    }
}
