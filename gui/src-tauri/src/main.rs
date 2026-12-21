// SPDX-License-Identifier: Apache-2.0
//
// The WHY window. The review itself is `why __review`, a stdio child per repo;
// each module here owns one kind of work the page asks for.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod core;
mod git;
mod github;
mod state;
mod system;

use tauri::Manager;

fn main() {
    system::fix_path();
    tauri::Builder::default()
        .manage(core::Shared::default())
        .invoke_handler(tauri::generate_handler![
            state::startup, state::save_state,
            git::repo_of, git::list_worktrees, git::fork_point, git::list_files, git::remove_worktree,
            system::list_projects, system::list_dirs, system::read_file, system::grep, system::list_fonts, system::copy_text, system::open_editor, system::log,
            github::list_prs, github::pr_refs, github::finish_pr, github::stale_worktrees, github::pr_threads, github::reply_thread,
            core::open_review, core::send, core::risk
        ])
        .build(tauri::generate_context!())
        .expect("could not build the WHY window")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                core::stop(&app.state::<core::Shared>());
            }
        });
}
