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

/// For a path inside a `.git` folder (the root's or a nested repository's),
/// whether the change can affect what the git panel shows. `None` when the
/// path is not inside a `.git` folder.
fn git_change(root: &Path, path: &Path) -> Option<bool> {
    let rel = path.strip_prefix(root).ok()?;
    let mut parts = rel.components().map(|c| c.as_os_str().to_string_lossy());
    parts.by_ref().find(|c| c == ".git")?;
    let inner: Vec<_> = parts.collect();
    let first = inner.first().map(|s| s.as_ref()).unwrap_or("");
    let last = inner.last().map(|s| s.as_ref()).unwrap_or("");
    Some(!(first == "objects" || first == "logs" || last.ends_with(".lock")))
}

#[tauri::command]
pub fn watch_root(app: AppHandle, state: State<WatchState>, path: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    let watched = root.clone();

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
                match git_change(&root, &event.path) {
                    Some(relevant) => git |= relevant,
                    None => paths.push(event.path.to_string_lossy().into_owned()),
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
        .watch(&watched, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    // Replacing the previous debouncer stops watching the old folder.
    *state.0.lock().unwrap() = Some(debouncer);
    Ok(())
}

#[tauri::command]
pub fn unwatch_root(state: State<WatchState>) {
    *state.0.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_changes_in_nested_repos() {
        let root = Path::new("/w");
        assert_eq!(git_change(root, Path::new("/w/src/a.ts")), None);
        assert_eq!(git_change(root, Path::new("/w/.git/index")), Some(true));
        assert_eq!(git_change(root, Path::new("/w/front/.git/HEAD")), Some(true));
        assert_eq!(git_change(root, Path::new("/w/front/.git/objects/ab/cd")), Some(false));
        assert_eq!(git_change(root, Path::new("/w/front/.git/index.lock")), Some(false));
    }
}
