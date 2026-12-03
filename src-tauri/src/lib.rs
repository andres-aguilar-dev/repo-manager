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

/// macOS menu bar. Kept minimal on purpose: no Undo/Redo/Select All (Monaco
/// and xterm handle those). Cut/Copy/Paste must exist for clipboard shortcuts
/// to work in the webview. Items send a "menu" event with their id to the UI,
/// which owns the shortcuts shown here (Cmd+O, Cmd+S, Cmd+W...).
#[cfg(target_os = "macos")]
fn build_menu(app: &tauri::AppHandle, recent: &[String]) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};

    let item = |id: &str, label: &str, accel: Option<&str>| MenuItem::with_id(app, id, label, true, accel);
    let app_menu = Submenu::with_items(
        app,
        "Repo Manager",
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(AboutMetadata::default()))?,
            &PredefinedMenuItem::separator(app)?,
            &item("settings", "Settings…", Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "Quit Repo Manager", Some("CmdOrCtrl+Q"))?,
        ],
    )?;

    let open_recent = Submenu::with_id(app, "open-recent", "Open Recent", true)?;
    if recent.is_empty() {
        open_recent.append(&MenuItem::with_id(app, "recent-none", "No Recent Folders", false, None::<&str>)?)?;
    } else {
        for (i, path) in recent.iter().enumerate() {
            open_recent.append(&item(&format!("recent-{i}"), &tildify(path), None)?)?;
        }
        open_recent.append(&PredefinedMenuItem::separator(app)?)?;
        open_recent.append(&item("clear-recent", "Clear Recent", None)?)?;
    }
    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("open-folder", "Open Folder…", Some("CmdOrCtrl+O"))?,
            &item("open-file", "Open File…", None)?,
            &open_recent,
            &PredefinedMenuItem::separator(app)?,
            &item("save", "Save", Some("CmdOrCtrl+S"))?,
            &PredefinedMenuItem::separator(app)?,
            &item("close-tab", "Close Tab", Some("CmdOrCtrl+W"))?,
            &item("close-folder", "Close Folder", None)?,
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
            &item("zoom-in", "Zoom In", Some("CmdOrCtrl+="))?,
            &item("zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?,
            &item("zoom-reset", "Actual Size", Some("CmdOrCtrl+0"))?,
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
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

#[cfg(target_os = "macos")]
fn tildify(path: &str) -> String {
    match std::env::var("HOME") {
        Ok(home) if !home.is_empty() && path.starts_with(&home) => format!("~{}", &path[home.len()..]),
        _ => path.to_string(),
    }
}

/// Rebuilds the menu bar with the given recent folders (File > Open Recent).
#[tauri::command]
fn set_recent_menu(app: tauri::AppHandle, recent: Vec<String>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let menu = build_menu(&app, &recent).map_err(|e| e.to_string())?;
        app.set_menu(menu).map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, recent);
    Ok(())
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
                let menu = build_menu(_app.handle(), &[])?;
                _app.set_menu(menu)?;
                _app.on_menu_event(|app, event| {
                    use tauri::Emitter;
                    let _ = app.emit("menu", event.id().as_ref());
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initial_folder,
            set_recent_menu,
            fs::list_dir,
            fs::list_files,
            fs::read_file,
            fs::read_bytes,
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
            git::git_file_bytes,
            git::git_blobs,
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
            git::git_find_repos,
            git::git_commit_details,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Repo Manager");
}
