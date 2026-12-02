//! Watches the open folder and notifies the UI about changes.

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, DebouncedEventBatch, Debouncer};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

const MAX_PATHS_PER_EVENT: usize = 500;

#[derive(Default)]
pub struct WatchState(Mutex<Option<Debouncer<RecommendedWatcher>>>);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FsChange {
    /// Changed paths in the working tree.
    paths: Vec<String>,
    /// Too many changes to list: the UI should refresh everything.
    overflow: bool,
    /// Something changed inside `.git` (index, HEAD, refs...).
    git: bool,
}

/// Whether a change inside `.git` can affect what the git panel shows.
fn is_relevant_git_change(git_dir: &Path, path: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(git_dir) else {
        return false;
    };
    let rel = rel.to_string_lossy();
    !(rel.starts_with("objects") || rel.starts_with("logs") || rel.ends_with(".lock"))
}

#[tauri::command]
pub fn watch_root(app: AppHandle, state: State<WatchState>, path: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    let git_dir = root.join(".git");

    let mut debouncer = new_debouncer(
        Duration::from_millis(200),
        move |res: DebounceEventResult| {
            let events = match res {
                Ok(DebouncedEventBatch::Events(events)) => events,
                // The OS dropped events: ask the UI to refresh everything.
                Ok(DebouncedEventBatch::Rescan) => {
                    let _ = app.emit("fs-change", FsChange { paths: vec![], overflow: true, git: true });
                    return;
                }
                _ => return,
            };
            let mut paths = Vec::new();
            let mut git = false;
            for event in events {
                if event.path.starts_with(&git_dir) {
                    git |= is_relevant_git_change(&git_dir, &event.path);
                } else {
                    paths.push(event.path.to_string_lossy().into_owned());
                }
            }
            if paths.is_empty() && !git {
                return;
            }
            let overflow = paths.len() > MAX_PATHS_PER_EVENT;
            if overflow {
                paths.clear();
            }
            let _ = app.emit("fs-change", FsChange { paths, overflow, git });
        },
    )
    .map_err(|e| e.to_string())?;

    debouncer
        .watcher()
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    // Replacing the previous debouncer stops watching the old folder.
    *state.0.lock().unwrap() = Some(debouncer);
    Ok(())
}

#[tauri::command]
pub fn unwatch_root(state: State<WatchState>) {
    *state.0.lock().unwrap() = None;
}
