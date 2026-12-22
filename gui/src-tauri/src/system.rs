// SPDX-License-Identifier: Apache-2.0
//
// The machine around the window: clipboard, editor, fonts, `rg`, and the
// folders repos live in.

use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

#[derive(Serialize)]
pub struct Project {
    path: String,
    name: String,
}

#[derive(Serialize)]
pub struct Hit {
    path: String,
    line: u32,
    col: u32,
    text: String,
}

#[derive(Serialize)]
pub struct Dir {
    path: String,
    repo: bool,
}

pub(crate) fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

/// A window opened from a dock has no shell's PATH, so git and gh may be
/// missing. Ask a login shell for its PATH once, only when they are.
pub(crate) fn fix_path() {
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

/// Git repos under ~/Code, ~/Projects and ~/work, one and two levels deep.
#[tauri::command(async)]
pub fn list_projects() -> Vec<Project> {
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
pub fn list_dirs(prefix: String) -> Vec<Dir> {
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

/// A file's text, for files the diff does not hold. Never outside the worktree.
#[tauri::command(async)]
pub fn read_file(worktree: String, path: String) -> Result<String, String> {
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
pub fn grep(worktree: String, query: String) -> Vec<Hit> {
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

/// Puts text on the clipboard. `wl-copy` forks and keeps the selection, so its
/// output is not captured: a pipe it holds would never close.
#[tauri::command(async)]
pub fn copy_text(text: String) -> Result<(), String> {
    copy_with(&[("wl-copy", &[]), ("xclip", &["-selection", "clipboard"]), ("xsel", &["--clipboard", "--input"]), ("pbcopy", &[])], &text)
}

/// The first tool that takes text and exits 0. One that is there but fails,
/// like `wl-copy` with no Wayland display, hands on to the next.
fn copy_with(tools: &[(&str, &[&str])], text: &str) -> Result<(), String> {
    let mut failed = Vec::new();
    for (bin, args) in tools {
        let Ok(mut child) = Command::new(bin).args(*args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { continue };
        let wrote = child.stdin.take().map(|mut stdin| stdin.write_all(text.as_bytes()));
        match child.wait() {
            Ok(status) if status.success() && matches!(wrote, Some(Ok(()))) => return Ok(()),
            Ok(status) => failed.push(format!("{bin} ({status})")),
            Err(e) => failed.push(format!("{bin} ({e})")),
        }
    }
    if failed.is_empty() {
        Err("no clipboard tool (wl-copy, xclip, xsel, pbcopy)".into())
    } else {
        Err(format!("could not copy: {}", failed.join(", ")))
    }
}

/// A file at a line in the owner's editor, in a terminal of its own. Arguments,
/// never a shell string. `WHY_TERMINAL` and `EDITOR` override kitty and nvim.
#[tauri::command(async)]
pub fn open_editor(worktree: String, path: String, line: u32) -> Result<(), String> {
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

/// Installed font families, for the settings page.
#[tauri::command(async)]
pub fn list_fonts() -> Vec<String> {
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
pub fn log(msg: String) {
    eprintln!("[ui] {msg}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_falls_through_a_failing_tool() {
        let out = std::env::temp_dir().join(format!("why-copy-{}", std::process::id()));
        let keep = format!("cat > {}", out.display());
        let fail: &[&str] = &["-c", "cat >/dev/null; exit 1"];
        let ok: &[&str] = &["-c", &keep];
        assert_eq!(copy_with(&[("sh", fail), ("sh", ok)], "hi"), Ok(()));
        assert_eq!(std::fs::read_to_string(&out).unwrap(), "hi");
        let err = copy_with(&[("why-no-such-tool", &[]), ("sh", fail)], "hi").unwrap_err();
        assert!(err.contains("sh (exit status: 1)"), "{err}");
        assert!(copy_with(&[("why-no-such-tool", &[])], "hi").unwrap_err().starts_with("no clipboard tool"));
    }
}
