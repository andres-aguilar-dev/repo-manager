//! Watches the open folder and notifies the UI about changes.

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, DebouncedEventBatch, Debouncer};
use serde::Serialize;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use ignore::Match;
use std::collections::{HashMap, HashSet};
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
    /// A changed path is not ignored by git, so the git status may differ.
    worktree: bool,
}

/// Tells whether a path under the watched folder is ignored by git, reading
/// each folder's `.gitignore` (and a repository's `info/exclude`) once.
struct IgnoreRules {
    root: PathBuf,
    global: Gitignore,
    dirs: HashMap<PathBuf, Option<Gitignore>>,
    /// Per repository, tracked files that match an ignore rule anyway
    /// (force-added): git still reports their changes.
    tracked: HashMap<PathBuf, HashSet<PathBuf>>,
}

impl IgnoreRules {
    fn new(root: PathBuf) -> Self {
        IgnoreRules { root, global: Gitignore::global().0, dirs: HashMap::new(), tracked: HashMap::new() }
    }

    fn rules_in(&mut self, dir: &Path) -> Option<&Gitignore> {
        self.dirs
            .entry(dir.to_path_buf())
            .or_insert_with(|| {
                let mut builder = GitignoreBuilder::new(dir);
                let mut any = false;
                for file in [dir.join(".git/info/exclude"), dir.join(".gitignore")] {
                    if file.is_file() {
                        any |= builder.add(&file).is_none();
                    }
                }
                if any { builder.build().ok() } else { None }
            })
            .as_ref()
    }

    /// The first rule that matches `path` or one of its folders up to `base`.
    fn matched(rules: &Gitignore, path: &Path, is_dir: bool, base: &Path) -> Match<()> {
        let mut current = Some(path);
        let mut dir = is_dir;
        while let Some(p) = current {
            if p == base || !p.starts_with(base) {
                break;
            }
            match rules.matched(p, dir) {
                Match::None => {}
                Match::Ignore(_) => return Match::Ignore(()),
                Match::Whitelist(_) => return Match::Whitelist(()),
            }
            current = p.parent();
            dir = true;
        }
        Match::None
    }

    fn is_ignored(&mut self, path: &Path) -> bool {
        let (ignored, repo) = self.matches_rules(path);
        ignored && !self.tracked_in(&repo).contains(path)
    }

    /// Tracked files of the repository at `repo` that its ignore rules match.
    fn tracked_in(&mut self, repo: &Path) -> &HashSet<PathBuf> {
        self.tracked.entry(repo.to_path_buf()).or_insert_with(|| {
            let out = crate::env::command("git")
                .args(["ls-files", "-z", "--cached", "--ignored", "--exclude-standard"])
                .current_dir(repo)
                .env("GIT_OPTIONAL_LOCKS", "0")
                .output();
            match out {
                Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout)
                    .split('\0')
                    .filter(|p| !p.is_empty())
                    .map(|p| repo.join(p))
                    .collect(),
                _ => HashSet::new(),
            }
        })
    }

    /// Whether the ignore rules match `path`, and the folder of the
    /// repository holding it (the watched folder when none is below it).
    fn matches_rules(&mut self, path: &Path) -> (bool, PathBuf) {
        let Ok(rel) = path.strip_prefix(&self.root) else { return (false, self.root.clone()) };
        let is_dir = path.is_dir();
        // Folders from the root down to the path's parent; deeper rules win.
        let mut dirs = vec![self.root.clone()];
        let mut dir = self.root.clone();
        let parts: Vec<_> = rel.components().collect();
        for part in parts.iter().take(parts.len().saturating_sub(1)) {
            dir.push(part);
            dirs.push(dir.clone());
        }
        // A nested repository has its own rules: stop at its root.
        let repo = dirs.iter().rev().find(|d| d.join(".git").exists()).unwrap_or(&self.root).clone();
        for dir in dirs.iter().rev() {
            if let Some(rules) = self.rules_in(dir) {
                match Self::matched(rules, path, is_dir, dir) {
                    Match::Ignore(_) => return (true, repo),
                    Match::Whitelist(_) => return (false, repo),
                    Match::None => {}
                }
            }
            if *dir == repo {
                break;
            }
        }
        (Self::matched(&self.global, path, is_dir, &repo).is_ignore(), repo)
    }

    /// Forgets cached rules when an ignore file itself changed, and the
    /// tracked-but-ignored lists when an index did.
    fn note_change(&mut self, path: &Path) {
        let name = path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default();
        if name == ".gitignore" || name == "exclude" {
            self.dirs.clear();
            self.tracked.clear();
        } else if name == "index" {
            self.tracked.clear();
        }
    }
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
    let mut rules = IgnoreRules::new(root.clone());

    let mut debouncer = new_debouncer(
        Duration::from_millis(200),
        move |res: DebounceEventResult| {
            let events = match res {
                Ok(DebouncedEventBatch::Events(events)) => events,
                // The OS dropped events: ask the UI to refresh everything.
                Ok(DebouncedEventBatch::Rescan) => {
                    let _ = app.emit("fs-change", FsChange { paths: vec![], overflow: true, git: true, worktree: true });
                    return;
                }
                _ => return,
            };
            let mut paths = Vec::new();
            let mut git = false;
            let mut worktree = false;
            for event in events {
                rules.note_change(&event.path);
                match git_change(&root, &event.path) {
                    Some(relevant) => git |= relevant,
                    None => {
                        worktree = worktree || !rules.is_ignored(&event.path);
                        paths.push(event.path.to_string_lossy().into_owned());
                    }
                }
            }
            if paths.is_empty() && !git {
                return;
            }
            let overflow = paths.len() > MAX_PATHS_PER_EVENT;
            if overflow {
                paths.clear();
            }
            let _ = app.emit("fs-change", FsChange { paths, overflow, git, worktree });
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
    fn ignore_rules_follow_gitignore_files() {
        let root = std::env::temp_dir().join(format!("rm-watch-ignore-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("app/dist")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join(".gitignore"), "node_modules/\n*.log\n").unwrap();
        std::fs::write(root.join("app/.gitignore"), "dist/\n!keep.log\n").unwrap();
        let mut rules = IgnoreRules::new(root.clone());
        assert!(rules.is_ignored(&root.join("node_modules/pkg/index.js")));
        assert!(rules.is_ignored(&root.join("debug.log")));
        assert!(rules.is_ignored(&root.join("app/dist/main.js")));
        assert!(!rules.is_ignored(&root.join("app/keep.log")));
        assert!(!rules.is_ignored(&root.join("app/src/main.ts")));
        assert!(!rules.is_ignored(&root.join("README.md")));
        std::fs::write(root.join(".gitignore"), "").unwrap();
        rules.note_change(&root.join(".gitignore"));
        assert!(!rules.is_ignored(&root.join("debug.log")));
        let _ = std::fs::remove_dir_all(&root);
    }

    fn git(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    #[test]
    fn nested_repos_and_force_added_files_are_not_ignored() {
        let root = std::env::temp_dir().join(format!("rm-watch-nested-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("inner/src")).unwrap();
        std::fs::write(root.join(".gitignore"), "inner/\n*.log\n").unwrap();
        git(&root, &["init", "-q"]);
        git(&root.join("inner"), &["init", "-q"]);
        std::fs::write(root.join("forced.log"), "x").unwrap();
        std::fs::write(root.join("other.log"), "x").unwrap();
        git(&root, &["add", "-f", "forced.log"]);
        let mut rules = IgnoreRules::new(root.clone());
        // The parent's "inner/" rule does not apply inside the nested repository.
        assert!(!rules.is_ignored(&root.join("inner/src/main.rs")));
        assert!(rules.is_ignored(&root.join("other.log")));
        assert!(!rules.is_ignored(&root.join("forced.log")));
        let _ = std::fs::remove_dir_all(&root);
    }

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
