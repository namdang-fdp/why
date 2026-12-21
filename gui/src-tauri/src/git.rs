// SPDX-License-Identifier: Apache-2.0
//
// Worktrees and files, as `git` answers them.

use std::process::Command;

use serde::Serialize;
use serde_json::json;

use crate::system::home;

#[derive(Serialize)]
pub struct Worktree {
    path: String,
    branch: String,
    head: String,
    available: bool,
    ahead: Option<u32>,
    dirty: Option<u32>,
}

/// One entry of `git worktree list --porcelain`. A detached HEAD has no branch.
#[derive(Debug, Default, PartialEq)]
pub struct Entry {
    pub path: String,
    head: String,
    pub branch: String,
    bare: bool,
    prunable: bool,
}

/// `git worktree list --porcelain`, main worktree first. Entries are blank-line
/// separated blocks that start with `worktree <path>`.
pub(crate) fn parse_worktrees(text: &str) -> Vec<Entry> {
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
pub struct Trees {
    trees: Vec<Worktree>,
    /// The branch work is measured from: main or master, else the first worktree's.
    base: Option<String>,
}

pub(crate) fn git(dir: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .args(["--no-optional-locks", "-C", dir])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The repo a path is in: its main worktree, and the worktree the path is in.
#[tauri::command(async)]
pub fn repo_of(path: String) -> Option<serde_json::Value> {
    let path = match path.strip_prefix('~') {
        Some(rest) => format!("{}{}", home().display(), rest),
        None => path,
    };
    let top = git(&path, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    let main = parse_worktrees(&git(&top, &["worktree", "list", "--porcelain"])?).into_iter().next()?.path;
    Some(json!({ "repo": main, "worktree": top }))
}

#[tauri::command(async)]
pub fn list_worktrees(repo: String) -> Result<Trees, String> {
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
pub fn fork_point(worktree: String, base: String) -> Option<String> {
    let head = git(&worktree, &["rev-parse", "HEAD"])?.trim().to_string();
    let mb = git(&worktree, &["merge-base", &format!("refs/heads/{base}"), "HEAD"])?.trim().to_string();
    (mb != head).then_some(mb)
}

/// Every file git would show in an editor: tracked plus untracked, minus ignored.
#[tauri::command(async)]
pub fn list_files(worktree: String) -> Result<Vec<String>, String> {
    let text = git(&worktree, &["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).ok_or("git ls-files failed")?;
    Ok(text.split('\0').filter(|s| !s.is_empty()).map(String::from).collect())
}

/// Removes one worktree, without force: git refuses if there is anything in it.
/// The branch stays.
#[tauri::command(async)]
pub fn remove_worktree(repo: String, path: String) -> Result<(), String> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn sh(dir: &Path, args: &[&str]) {
        let ok = Command::new("git").arg("-C").arg(dir).args(args).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@t").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@t").status().unwrap().success();
        assert!(ok, "git {args:?}");
    }

    /// Removal is the one destructive thing the window does: the main worktree
    /// and strangers are refused, a dirty one is refused by git, a clean one goes.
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
}
