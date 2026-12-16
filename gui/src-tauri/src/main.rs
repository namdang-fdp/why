// SPDX-License-Identifier: Apache-2.0
//
// The WHY window. The review itself is `why __review`, a stdio child per repo:
// one JSON object per line in, one per line out.
// This file starts it in the right place and scope, forwards its lines to the
// page, and answers the questions git, gh and rg answer faster than a child
// would: worktrees, every file, a search, pull requests, finishing a review.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashSet;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

/// The `__review` child of the review on screen. Dropping `stdin` ends it.
struct Sidecar {
    child: Child,
    stdin: ChildStdin,
}

#[derive(Default)]
struct Shared(Mutex<Option<Sidecar>>);

/// One line from the child, tagged with the review it came from so the page
/// can drop what a child said after the user moved on.
#[derive(Clone, Serialize)]
struct Wire {
    key: String,
    line: String,
}

#[derive(Serialize)]
struct Worktree {
    path: String,
    branch: String,
    head: String,
    available: bool,
    ahead: Option<u32>,
    dirty: Option<u32>,
}

/// One entry of `git worktree list --porcelain`. A detached HEAD has no branch.
#[derive(Debug, Default, PartialEq)]
struct Entry {
    path: String,
    head: String,
    branch: String,
    bare: bool,
    prunable: bool,
}

/// `git worktree list --porcelain`, main worktree first. Entries are blank-line
/// separated blocks that start with `worktree <path>`.
fn parse_worktrees(text: &str) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::new();
    for line in text.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            out.push(Entry { path: p.into(), ..Entry::default() });
        } else if let Some(e) = out.last_mut() {
            if let Some(b) = line.strip_prefix("branch refs/heads/") {
                e.branch = b.into();
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                e.head = h.into();
            } else if line == "bare" {
                e.bare = true;
            } else if line.starts_with("prunable") {
                e.prunable = true;
            }
        }
    }
    out
}

#[derive(Serialize)]
struct Trees {
    trees: Vec<Worktree>,
    /// The branch work is measured from: main or master, else the first worktree's.
    base: Option<String>,
}

#[derive(Serialize)]
struct Project {
    path: String,
    name: String,
}

#[derive(Serialize)]
struct Hit {
    path: String,
    line: u32,
    col: u32,
    text: String,
}

#[derive(Serialize)]
struct Dir {
    path: String,
    repo: bool,
}

#[derive(Serialize)]
struct Refs {
    base: String,
    target: String,
}

#[derive(Deserialize)]
struct Remark {
    path: String,
    line: u32,
    /// "RIGHT" for the new file, "LEFT" for a removed line.
    side: String,
    body: String,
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

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

fn git(dir: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .args(["--no-optional-locks", "-C", dir])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

fn state_file() -> PathBuf {
    let base = std::env::var("XDG_STATE_HOME").map(PathBuf::from).unwrap_or_else(|_| home().join(".local/state"));
    base.join("why/gui.json")
}

/// A window opened from a dock has no shell's PATH, so git and gh may be
/// missing. Ask a login shell for its PATH once, only when they are.
fn fix_path() {
    let has = |bin: &str| {
        std::env::var_os("PATH").map(|p| std::env::split_paths(&p).any(|d| d.join(bin).exists())).unwrap_or(false)
    };
    if has("git") && has("gh") {
        return;
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    if let Ok(out) = Command::new(shell).args(["-lc", "printf %s \"$PATH\""]).output() {
        let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !path.is_empty() {
            std::env::set_var("PATH", path);
        }
    }
}

/// The saved state, and the path the app was started with, if any. A dock
/// launch starts in $HOME, so the working directory is never a hint.
#[tauri::command(async)]
fn startup() -> serde_json::Value {
    let state = std::fs::read_to_string(state_file())
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .unwrap_or(json!({}));
    let arg = std::env::args().nth(1).filter(|a| !a.starts_with('-'));
    json!({ "arg": arg, "state": state })
}

#[tauri::command(async)]
fn save_state(state: serde_json::Value) {
    let path = state_file();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, state.to_string());
}

/// The repo a path is in: its main worktree, and the worktree the path is in.
#[tauri::command(async)]
fn repo_of(path: String) -> Option<serde_json::Value> {
    let path = match path.strip_prefix('~') {
        Some(rest) => format!("{}{}", home().display(), rest),
        None => path,
    };
    let top = git(&path, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    let main = parse_worktrees(&git(&top, &["worktree", "list", "--porcelain"])?).into_iter().next()?.path;
    Some(json!({ "repo": main, "worktree": top }))
}

/// Git repos under ~/Code, ~/Projects and ~/work, one and two levels deep.
#[tauri::command(async)]
fn list_projects() -> Vec<Project> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut add = |p: PathBuf| {
        if p.join(".git").exists() && seen.insert(p.clone()) {
            let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            out.push(Project { path: p.to_string_lossy().into_owned(), name });
        }
    };
    for root in ["Code", "Projects", "work"] {
        let Ok(level1) = std::fs::read_dir(home().join(root)) else { continue };
        for e in level1.flatten().map(|e| e.path()).filter(|p| p.is_dir()) {
            add(e.clone());
            if let Ok(level2) = std::fs::read_dir(&e) {
                level2.flatten().map(|e| e.path()).filter(|p| p.is_dir()).for_each(&mut add);
            }
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

/// Directories completing a typed path, for the folder box.
#[tauri::command(async)]
fn list_dirs(prefix: String) -> Vec<Dir> {
    let expanded = match prefix.strip_prefix('~') {
        Some(rest) => format!("{}{}", home().display(), rest),
        None => prefix,
    };
    let (dir, part) = match expanded.rfind('/') {
        Some(i) => (&expanded[..=i], &expanded[i + 1..]),
        None => return Vec::new(),
    };
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<Dir> = rd
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            (name.starts_with(part) && (part.starts_with('.') || !name.starts_with('.'))).then(|| Dir {
                repo: e.path().join(".git").exists(),
                path: e.path().to_string_lossy().into_owned(),
            })
        })
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out.truncate(60);
    out
}

#[tauri::command(async)]
fn list_worktrees(repo: String) -> Result<Trees, String> {
    let text = git(&repo, &["worktree", "list", "--porcelain"]).ok_or("git worktree list failed")?;
    let mut trees: Vec<Worktree> = parse_worktrees(&text)
        .into_iter()
        .map(|e| Worktree { available: !e.bare && !e.prunable, head: e.head.chars().take(7).collect(), path: e.path, branch: e.branch, ahead: None, dirty: None })
        .collect();
    let base = ["main", "master"]
        .into_iter()
        .find(|b| git(&repo, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{b}")]).is_some())
        .map(String::from)
        .or_else(|| trees.first().map(|t| t.branch.clone()).filter(|b| !b.is_empty()));
    for t in trees.iter_mut().filter(|t| t.available) {
        if let Some(b) = &base {
            t.ahead = git(&t.path, &["rev-list", "--count", &format!("refs/heads/{b}..HEAD")]).and_then(|s| s.trim().parse().ok());
        }
        t.dirty = git(&t.path, &["status", "--porcelain=v1", "--untracked-files=all"]).map(|s| s.lines().count() as u32);
    }
    Ok(Trees { trees, base })
}

/// Where a branch's own work starts: its merge-base with the base branch. None
/// on the base branch itself, which has no work of its own to measure.
#[tauri::command(async)]
fn fork_point(worktree: String, base: String) -> Option<String> {
    let head = git(&worktree, &["rev-parse", "HEAD"])?.trim().to_string();
    let mb = git(&worktree, &["merge-base", &format!("refs/heads/{base}"), "HEAD"])?.trim().to_string();
    (mb != head).then_some(mb)
}

/// Every file git would show in an editor: tracked plus untracked, minus ignored.
#[tauri::command(async)]
fn list_files(worktree: String) -> Result<Vec<String>, String> {
    let text = git(&worktree, &["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).ok_or("git ls-files failed")?;
    Ok(text.split('\0').filter(|s| !s.is_empty()).map(String::from).collect())
}

/// A file's text, for files the diff does not hold. Never outside the worktree.
#[tauri::command(async)]
fn read_file(worktree: String, path: String) -> Result<String, String> {
    let root = std::fs::canonicalize(&worktree).map_err(|e| e.to_string())?;
    let full = std::fs::canonicalize(root.join(&path)).map_err(|e| e.to_string())?;
    if !full.starts_with(&root) {
        return Err("outside the worktree".into());
    }
    let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
    if bytes.len() > (2 << 20) {
        return Err("too large to show".into());
    }
    if bytes.contains(&0) {
        return Err("binary file".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// `rg` with the flags of the owner's telescope, capped.
#[tauri::command(async)]
fn grep(worktree: String, query: String) -> Vec<Hit> {
    if query.trim().is_empty() {
        return Vec::new();
    }
    let Ok(out) = Command::new("rg")
        .args(["--vimgrep", "--smart-case", "--hidden", "--max-columns=240", "--max-count=40", "--glob=!.git/", "--glob=!node_modules/", "--glob=!target/", "--glob=!zig-out/", "--glob=!.zig-cache/", "--"])
        .arg(&query)
        .arg(".")
        .current_dir(&worktree)
        .stdin(Stdio::null())
        .output()
    else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .take(300)
        .filter_map(|l| {
            let mut p = l.splitn(4, ':');
            let path = p.next()?.trim_start_matches("./").to_string();
            Some(Hit { path, line: p.next()?.parse().ok()?, col: p.next()?.parse().ok()?, text: p.next()?.trim().to_string() })
        })
        .collect()
}

#[tauri::command(async)]
fn list_prs(worktree: String) -> Result<String, String> {
    let out = Command::new("gh")
        .args(["pr", "list", "--limit", "30", "--json", "number,title,author,headRefName,baseRefName,baseRefOid,headRefOid,isDraft,reviewDecision,statusCheckRollup"])
        .current_dir(&worktree)
        .output()
        .map_err(|_| "gh is not installed".to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

fn has_commit(dir: &str, oid: &str) -> bool {
    git(dir, &["cat-file", "-e", &format!("{oid}^{{commit}}")]).is_some()
}

fn fetch(dir: &str, remote: &str, spec: &str) -> Result<(), String> {
    git(dir, &["fetch", "-q", remote, spec]).map(|_| ()).ok_or_else(|| format!("could not fetch {spec} from {remote}"))
}

/// What a pull request is read between: its merge-base and its head, with the
/// objects fetched, the way the TUI does it (`gh.refsOf`).
#[tauri::command(async)]
fn pr_refs(repo: String, number: u32, base_ref: String, base_oid: String, head_oid: String) -> Result<Refs, String> {
    let remotes = git(&repo, &["remote"]).unwrap_or_default();
    let remote = if remotes.lines().any(|r| r == "origin") { "origin" } else { remotes.lines().next().unwrap_or("origin") };
    if !has_commit(&repo, &head_oid) {
        fetch(&repo, remote, &format!("pull/{number}/head"))?;
    }
    // The base branch first; its exact commit only if the branch has moved past it.
    if !has_commit(&repo, &base_oid) && (fetch(&repo, remote, &base_ref).is_err() || !has_commit(&repo, &base_oid)) {
        fetch(&repo, remote, &base_oid)?;
    }
    let base = git(&repo, &["merge-base", &base_oid, &head_oid]).ok_or("no common ancestor with the base")?;
    Ok(Refs { base: base.trim().to_string(), target: head_oid })
}

/// Posts the review. Inline remarks first; if GitHub refuses one of them (a
/// line outside the diff refuses the whole review) they go in the body instead.
#[tauri::command(async)]
fn finish_pr(repo: String, number: u32, head_oid: String, event: String, body: String, remarks: Vec<Remark>) -> Result<String, String> {
    let post = |payload: serde_json::Value| -> Result<(), String> {
        let mut child = Command::new("gh")
            .args(["api", "--method", "POST", &format!("repos/{{owner}}/{{repo}}/pulls/{number}/reviews"), "--input", "-"])
            .current_dir(&repo)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "gh is not installed".to_string())?;
        child.stdin.take().ok_or("no stdin")?.write_all(payload.to_string().as_bytes()).map_err(|e| e.to_string())?;
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
    };
    let first = post(review_payload(&head_oid, &event, &body, &remarks, true));
    if first.is_ok() {
        return Ok(format!("{} inline", remarks.len()));
    }
    post(review_payload(&head_oid, &event, &body, &remarks, false))?;
    Ok("in the body".into())
}

/// The request GitHub's review endpoint takes. Inline, each remark hangs on its
/// line and side; otherwise every remark is appended to the body with its place.
fn review_payload(head_oid: &str, event: &str, body: &str, remarks: &[Remark], inline: bool) -> serde_json::Value {
    if inline {
        let comments: Vec<_> = remarks.iter().map(|r| json!({ "path": r.path, "line": r.line, "side": r.side, "body": r.body })).collect();
        return json!({ "commit_id": head_oid, "event": event, "body": body, "comments": comments });
    }
    let mut full = body.to_string();
    for r in remarks {
        full.push_str(&format!("\n\n`{}:{}`\n{}", r.path, r.line, r.body));
    }
    json!({ "commit_id": head_oid, "event": event, "body": full })
}

#[derive(Serialize)]
struct Stale {
    path: String,
    branch: String,
    /// "merged #12" or "closed #12": the pull request of exactly this commit is over.
    reason: String,
}

/// Worktrees whose pull request is over and whose branch has not moved since.
/// Never the main worktree, never one with changes in it. `git branch --merged`
/// is no help (this project squash-merges), so the pull request decides.
#[tauri::command(async)]
fn stale_worktrees(repo: String) -> Result<serde_json::Value, String> {
    let out = Command::new("gh")
        .args(["pr", "list", "--state", "all", "--limit", "500", "--json", "number,headRefName,headRefOid,state"])
        .current_dir(&repo)
        .output()
        .map_err(|_| "gh is not installed".to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let prs: Vec<serde_json::Value> = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let text = git(&repo, &["worktree", "list", "--porcelain"]).ok_or("git worktree list failed")?;
    let mut found = Vec::new();
    let mut dirty = 0;
    for Entry { path, branch, .. } in parse_worktrees(&text).into_iter().skip(1).filter(|e| !e.branch.is_empty()) {
        let Some(head) = git(&path, &["rev-parse", "HEAD"]).map(|h| h.trim().to_string()) else { continue };
        let Some(pr) = prs.iter().find(|p| p["headRefName"] == branch && p["headRefOid"] == head && p["state"] != "OPEN") else { continue };
        if git(&path, &["status", "--porcelain=v1", "--untracked-files=all"]).map(|s| !s.trim().is_empty()).unwrap_or(true) {
            dirty += 1;
            continue;
        }
        let state = if pr["state"] == "MERGED" { "merged" } else { "closed" };
        found.push(Stale { path, branch, reason: format!("{state} #{}", pr["number"]) });
    }
    Ok(json!({ "stale": found, "dirty": dirty }))
}

/// Removes one worktree, without force: git refuses if there is anything in it.
/// The branch stays.
#[tauri::command(async)]
fn remove_worktree(repo: String, path: String) -> Result<(), String> {
    let text = git(&repo, &["worktree", "list", "--porcelain"]).ok_or("git worktree list failed")?;
    let paths: Vec<String> = parse_worktrees(&text).into_iter().map(|e| e.path).collect();
    if paths.first() == Some(&path) {
        return Err("that is the main worktree".into());
    }
    if !paths.contains(&path) {
        return Err("not a worktree of this repo".into());
    }
    let out = Command::new("git").args(["-C", &repo, "worktree", "remove", &path]).output().map_err(|e| e.to_string())?;
    if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
}

/// Puts text on the clipboard. `wl-copy` forks and keeps the selection, so its
/// output is not captured: a pipe it holds would never close.
#[tauri::command(async)]
fn copy_text(text: String) -> Result<(), String> {
    for (bin, args) in [("wl-copy", vec![]), ("xclip", vec!["-selection", "clipboard"]), ("pbcopy", vec![])] {
        let Ok(mut child) = Command::new(bin).args(args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { continue };
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(text.as_bytes());
        }
        let _ = child.wait();
        return Ok(());
    }
    Err("no clipboard tool (wl-copy, xclip, pbcopy)".into())
}

/// A file at a line in the owner's editor, in a terminal of its own. Arguments,
/// never a shell string. `WHY_TERMINAL` and `EDITOR` override kitty and nvim.
#[tauri::command(async)]
fn open_editor(worktree: String, path: String, line: u32) -> Result<(), String> {
    let root = std::fs::canonicalize(&worktree).map_err(|e| e.to_string())?;
    let full = std::fs::canonicalize(root.join(&path)).map_err(|e| e.to_string())?;
    if !full.starts_with(&root) {
        return Err("outside the worktree".into());
    }
    let on_path = |b: &str| std::env::var_os("PATH").map(|p| std::env::split_paths(&p).any(|d| d.join(b).exists())).unwrap_or(false);
    let term = std::env::var("WHY_TERMINAL")
        .ok()
        .or_else(|| std::env::var("TERMINAL").ok().filter(|t| !t.is_empty()))
        .or_else(|| ["kitty", "foot", "alacritty", "wezterm", "ghostty"].into_iter().find(|t| on_path(t)).map(String::from))
        .ok_or("no terminal found; set WHY_TERMINAL")?;
    let editor = std::env::var("EDITOR").ok().filter(|e| !e.is_empty()).unwrap_or_else(|| "nvim".into());
    let lead: &[&str] = match Path::new(&term).file_name().and_then(|n| n.to_str()).unwrap_or("") {
        "alacritty" | "ghostty" => &["-e"],
        "wezterm" => &["start", "--"],
        _ => &[],
    };
    Command::new(&term)
        .current_dir(&root)
        .args(lead)
        .arg(&editor)
        .arg(format!("+{line}"))
        .arg(&full)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("could not start {term}: {e}"))?;
    Ok(())
}

/// The inline remarks already on a pull request, one object each. Outdated ones
/// have no line; the page shows those at the top of their file.
#[tauri::command(async)]
fn pr_threads(repo: String, number: u32) -> Result<Vec<serde_json::Value>, String> {
    let q = ".[] | {id, path, line, original_line, side, in_reply_to_id, user: .user.login, body, created_at}";
    let out = Command::new("gh")
        .args(["api", &format!("repos/{{owner}}/{{repo}}/pulls/{number}/comments"), "--paginate", "--jq", q])
        .current_dir(&repo)
        .output()
        .map_err(|_| "gh is not installed".to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).lines().filter_map(|l| serde_json::from_str(l).ok()).collect())
}

/// Answers a thread. Posts at once, so only a person's Enter in the page calls it.
#[tauri::command(async)]
fn reply_thread(repo: String, number: u32, root: u64, body: String) -> Result<String, String> {
    let mut child = Command::new("gh")
        .args(["api", "--method", "POST", &format!("repos/{{owner}}/{{repo}}/pulls/{number}/comments/{root}/replies"), "--input", "-", "--jq", ".id"])
        .current_dir(&repo)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "gh is not installed".to_string())?;
    child.stdin.take().ok_or("no stdin")?.write_all(json!({ "body": body }).to_string().as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() { Ok(String::from_utf8_lossy(&out.stdout).trim().to_string()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
}

/// `why risk` over the same scope as the review. Its words depend on the
/// owner's language and glyphs, so the page matches lines against the paths it
/// already holds and uses nothing else from the text; the verdict is the code.
#[tauri::command(async)]
fn risk(cwd: String, base: Option<String>, target: Option<String>) -> serde_json::Value {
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

fn stop(shared: &Shared) {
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
fn open_review(app: AppHandle, shared: State<Shared>, cwd: String, key: String, base: Option<String>, target: Option<String>) -> Result<(), String> {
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
fn send(shared: State<Shared>, line: String) {
    if let Some(s) = shared.0.lock().unwrap().as_mut() {
        let _ = writeln!(s.stdin, "{line}");
        let _ = s.stdin.flush();
    }
}

/// Installed font families, for the settings page.
#[tauri::command(async)]
fn list_fonts() -> Vec<String> {
    let Ok(out) = Command::new("fc-list").args([":spacing=mono", "family"]).output() else { return Vec::new() };
    let mut set: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| l.split(',').next())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    set.sort();
    set
}

#[tauri::command]
fn log(msg: String) {
    eprintln!("[ui] {msg}");
}

fn main() {
    fix_path();
    tauri::Builder::default()
        .manage(Shared::default())
        .invoke_handler(tauri::generate_handler![
            startup, save_state, repo_of, list_projects, list_dirs, list_worktrees, fork_point, list_files, read_file, grep,
            list_prs, pr_refs, finish_pr, open_review, send, list_fonts, stale_worktrees, remove_worktree, copy_text, open_editor, pr_threads, reply_thread, risk, log
        ])
        .build(tauri::generate_context!())
        .expect("could not build the WHY window")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                stop(&app.state::<Shared>());
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(dir: &Path, args: &[&str]) {
        let ok = Command::new("git").arg("-C").arg(dir).args(args).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@t").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@t").status().unwrap().success();
        assert!(ok, "git {args:?}");
    }

    /// Removal is the one destructive thing the window does: the main worktree
    /// and strangers are refused, a dirty one is refused by git, a clean one goes.
    #[test]
    fn review_payload_shapes() {
        let rs = vec![Remark { path: "a.zig".into(), line: 7, side: "LEFT".into(), body: "why?".into() }];
        let inline = review_payload("abc", "REQUEST_CHANGES", "sum", &rs, true);
        assert_eq!(inline["event"], "REQUEST_CHANGES");
        assert_eq!(inline["commit_id"], "abc");
        assert_eq!(inline["comments"][0], json!({ "path": "a.zig", "line": 7, "side": "LEFT", "body": "why?" }));
        let body = review_payload("abc", "COMMENT", "sum", &rs, false);
        assert!(body.get("comments").is_none());
        assert_eq!(body["body"], "sum\n\n`a.zig:7`\nwhy?");
    }

    #[test]
    fn parse_worktrees_reads_every_kind() {
        let text = "worktree /r\nbare\n\n\
worktree /r/main\nHEAD 1111111aaaa\nbranch refs/heads/main\n\n\
worktree /r/detached\nHEAD 2222222bbbb\ndetached\n\n\
worktree /r/gone\nHEAD 3333333cccc\nbranch refs/heads/feat/gone\nlocked\nprunable gitdir file points to non-existent location\n";
        let e = parse_worktrees(text);
        assert_eq!(e.len(), 4);
        assert_eq!(e[0], Entry { path: "/r".into(), bare: true, ..Entry::default() });
        assert_eq!(e[1], Entry { path: "/r/main".into(), head: "1111111aaaa".into(), branch: "main".into(), ..Entry::default() });
        assert_eq!(e[2], Entry { path: "/r/detached".into(), head: "2222222bbbb".into(), ..Entry::default() });
        assert_eq!(e[3], Entry { path: "/r/gone".into(), head: "3333333cccc".into(), branch: "feat/gone".into(), prunable: true, ..Entry::default() });
        assert!(parse_worktrees("").is_empty());
        // A path with spaces is kept whole.
        assert_eq!(parse_worktrees("worktree /a b/c\n")[0].path, "/a b/c");
    }

    #[test]
    fn check_hello_wants_our_protocol() {
        assert!(check_hello(Some(r#"{"type":"hello","protocol":1,"version":"0.1.0"}"#)).is_ok());
        assert_eq!(check_hello(Some(r#"{"type":"hello","protocol":2,"version":"0.9.0"}"#)).unwrap_err(), "WHY app expects protocol 1, core speaks 2: update both");
        // A core from before the handshake starts with files, or says nothing at all.
        assert!(check_hello(Some(r#"{"type":"files","repo":"/r","files":[]}"#)).unwrap_err().contains("core speaks 0"));
        assert!(check_hello(Some("not json")).unwrap_err().contains("core speaks 0"));
        assert!(check_hello(None).unwrap_err().contains("core speaks 0"));
    }

    #[test]
    fn remove_worktree_refuses_what_it_should() {
        let base = std::env::temp_dir().join(format!("why-gui-test-{}", std::process::id()));
        let main = base.join("main");
        let side = base.join("side");
        std::fs::create_dir_all(&main).unwrap();
        sh(&main, &["init", "-q", "-b", "main"]);
        std::fs::write(main.join("a"), "1").unwrap();
        sh(&main, &["add", "."]);
        sh(&main, &["commit", "-q", "-m", "one"]);
        sh(&main, &["worktree", "add", "-q", "-b", "side", side.to_str().unwrap()]);
        let (m, s) = (main.to_str().unwrap().to_string(), side.to_str().unwrap().to_string());

        assert!(remove_worktree(m.clone(), m.clone()).unwrap_err().contains("main worktree"));
        assert!(remove_worktree(m.clone(), "/tmp".into()).is_err());
        std::fs::write(side.join("dirty"), "x").unwrap();
        assert!(remove_worktree(m.clone(), s.clone()).is_err());
        assert!(side.exists());
        std::fs::remove_file(side.join("dirty")).unwrap();
        remove_worktree(m.clone(), s).unwrap();
        assert!(!side.exists());
        // The branch is kept.
        assert!(git(&m, &["rev-parse", "--verify", "refs/heads/side"]).is_some());
        let _ = std::fs::remove_dir_all(&base);
    }
}
