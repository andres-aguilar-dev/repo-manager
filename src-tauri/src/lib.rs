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

/// macOS menu bar. Kept minimal on purpose: no "Close Window" (Cmd+W closes
/// editor tabs) and no Undo/Redo/Select All (Monaco and xterm handle those).
/// Cut/Copy/Paste must exist for clipboard shortcuts to work in the webview.
#[cfg(target_os = "macos")]
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};

    let quit = MenuItem::with_id(app, "quit", "Quit Repo Manager", true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(
        app,
        "Repo Manager",
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(AboutMetadata::default()))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "zoom-in", "Zoom In", true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, "zoom-out", "Zoom Out", true, Some("CmdOrCtrl+-"))?,
            &MenuItem::with_id(app, "zoom-reset", "Actual Size", true, Some("CmdOrCtrl+0"))?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, Some("Zoom"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &view, &window])
}

pub fn run() {
    env::init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(watcher::WatchState::default())
        .manage(pty::PtyState::default())
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            {
                let menu = build_menu(_app.handle())?;
                _app.set_menu(menu)?;
                _app.on_menu_event(|app, event| {
                    use tauri::Emitter;
                    let _ = match event.id().as_ref() {
                        "quit" => app.emit("quit-requested", ()),
                        "zoom-in" => app.emit("zoom", "in"),
                        "zoom-out" => app.emit("zoom", "out"),
                        "zoom-reset" => app.emit("zoom", "reset"),
                        _ => Ok(()),
                    };
                });
            }
            Ok(())
        })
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
            git::git_log,
            git::git_commit_details,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Repo Manager");
}
