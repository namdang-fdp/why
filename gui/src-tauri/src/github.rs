// SPDX-License-Identifier: Apache-2.0
//
// Pull requests and reviews, through `gh` and `git fetch`.

use std::io::Write;
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::git::{git, parse_worktrees, Entry};

#[derive(Serialize)]
pub struct Refs {
    base: String,
    target: String,
}

#[derive(Deserialize)]
pub struct Remark {
    path: String,
    line: u32,
    /// "RIGHT" for the new file, "LEFT" for a removed line.
    side: String,
    body: String,
}

#[tauri::command(async)]
pub fn list_prs(worktree: String) -> Result<String, String> {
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
pub fn pr_refs(repo: String, number: u32, base_ref: String, base_oid: String, head_oid: String) -> Result<Refs, String> {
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
pub fn finish_pr(repo: String, number: u32, head_oid: String, event: String, body: String, remarks: Vec<Remark>) -> Result<String, String> {
    finish("gh", &repo, number, &head_oid, &event, &body, &remarks)
}

/// The review, posted with the gh at `gh`. Only a 422 is sent again: GitHub
/// refused the whole review, so nothing is on the pull request yet. Any other
/// failure may come after GitHub took it, and a second post would double it.
fn finish(gh: &str, repo: &str, number: u32, head_oid: &str, event: &str, body: &str, remarks: &[Remark]) -> Result<String, String> {
    let post = |payload: serde_json::Value| -> Result<(), String> {
        let mut child = Command::new(gh)
            .args(["api", "--method", "POST", &format!("repos/{{owner}}/{{repo}}/pulls/{number}/reviews"), "--input", "-"])
            .current_dir(repo)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "gh is not installed".to_string())?;
        child.stdin.take().ok_or("no stdin")?.write_all(payload.to_string().as_bytes()).map_err(|e| e.to_string())?;
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
    };
    match post(review_payload(head_oid, event, body, remarks, true)) {
        Ok(()) => Ok(format!("{} inline", remarks.len())),
        // gh prints "gh: <message> (HTTP 422)" for a refused request.
        Err(e) if !remarks.is_empty() && e.contains("(HTTP 422)") => {
            post(review_payload(head_oid, event, body, remarks, false))?;
            Ok(IN_BODY.into())
        }
        Err(e) => Err(e),
    }
}

/// What finish_pr returns when the remarks went in the body; the page reads it.
const IN_BODY: &str = "in the body";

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
pub struct Stale {
    path: String,
    branch: String,
    /// "merged #12" or "closed #12": the pull request of exactly this commit is over.
    reason: String,
}

/// Worktrees whose pull request is over and whose branch has not moved since.
/// Never the main worktree, never one with changes in it. `git branch --merged`
/// is no help (this project squash-merges), so the pull request decides.
#[tauri::command(async)]
pub fn stale_worktrees(repo: String) -> Result<serde_json::Value, String> {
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

/// The inline remarks already on a pull request, one object each. Outdated ones
/// have no line; the page shows those at the top of their file.
#[tauri::command(async)]
pub fn pr_threads(repo: String, number: u32) -> Result<Vec<serde_json::Value>, String> {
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
pub fn reply_thread(repo: String, number: u32, root: u64, body: String) -> Result<String, String> {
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

#[cfg(test)]
mod tests {
    use super::*;

    /// A gh that logs each call to calls.log, then exits as `script` says.
    fn fake_gh(script: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("why-gh-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let gh = dir.join("gh");
        std::fs::write(&gh, format!("#!/bin/sh\ncat >> \"{}/calls.log\"\necho >> \"{}/calls.log\"\n{script}\n", dir.display(), dir.display())).unwrap();
        std::fs::set_permissions(&gh, std::fs::Permissions::from_mode(0o755)).unwrap();
        (gh, dir)
    }

    fn calls(dir: &std::path::Path) -> Vec<String> {
        std::fs::read_to_string(dir.join("calls.log")).unwrap_or_default().lines().map(String::from).collect()
    }

    fn remarks() -> Vec<Remark> {
        vec![Remark { path: "a.zig".into(), line: 7, side: "RIGHT".into(), body: "why?".into() }]
    }

    #[test]
    fn network_failure_after_post_is_not_posted_again() {
        let (gh, dir) = fake_gh("echo 'Post \"https://api.github.com\": read: connection reset' >&2; exit 1");
        let err = finish(gh.to_str().unwrap(), dir.to_str().unwrap(), 1, "abc", "APPROVE", "ok", &remarks()).unwrap_err();
        assert!(err.contains("connection reset"));
        assert_eq!(calls(&dir).len(), 1);
    }

    #[test]
    fn refused_review_goes_in_the_body_once() {
        // Refuses only the payload that carries inline comments.
        let (gh, dir) = fake_gh("tail -n 1 \"$(dirname \"$0\")/calls.log\" | grep -q '\"comments\"' && { echo 'gh: Unprocessable Entity (HTTP 422)' >&2; exit 1; }; exit 0");
        let how = finish(gh.to_str().unwrap(), dir.to_str().unwrap(), 1, "abc", "COMMENT", "sum", &remarks()).unwrap();
        assert_eq!(how, IN_BODY);
        let sent = calls(&dir);
        assert_eq!(sent.len(), 2);
        assert!(sent[0].contains("\"comments\"") && !sent[1].contains("\"comments\""));
    }

    #[test]
    fn refused_twice_reports_the_error() {
        let (gh, dir) = fake_gh("echo 'gh: Validation Failed (HTTP 422)' >&2; exit 1");
        assert!(finish(gh.to_str().unwrap(), dir.to_str().unwrap(), 1, "abc", "COMMENT", "", &remarks()).unwrap_err().contains("422"));
        assert_eq!(calls(&dir).len(), 2);
    }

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
}
