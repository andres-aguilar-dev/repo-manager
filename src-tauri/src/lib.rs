mod env;
mod fs;
mod git;
mod pty;
mod settings;
mod watcher;

/// Folder passed on the command line (`repo-manager path/to/project`), if any.
#[tauri::command]
fn initial_folder() -> Option<String> {
    std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter_map(|a| std::fs::canonicalize(a).ok())
        .find(|p| p.is_dir())
        .map(|p| p.to_string_lossy().into_owned())
}

pub fn run() {
    env::init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(watcher::WatchState::default())
        .manage(pty::PtyState::default())
        .invoke_handler(tauri::generate_handler![
            initial_folder,
            fs::list_dir,
            fs::list_files,
            fs::read_file,
            fs::write_file,
            fs::create_file,
            fs::create_dir,
            fs::rename_path,
            fs::delete_path,
            watcher::watch_root,
            watcher::unwatch_root,
            settings::load_settings,
            settings::save_settings,
            settings::settings_file_path,
            git::git_status,
            git::git_init,
            git::git_file_at,
            git::git_stage,
            git::git_unstage,
            git::git_discard,
            git::git_commit,
            git::git_push,
            git::git_pull,
            git::git_fetch,
            git::git_operation,
            git::git_branches,
            git::git_checkout,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Repo Manager");
}
