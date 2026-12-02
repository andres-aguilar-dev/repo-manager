//! Git integration through the system `git` binary.
//!
//! Using the CLI (instead of libgit2) keeps behaviour identical to the
//! terminal: the user's config, credential helpers, SSH agent and hooks all
//! work as usual.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use crate::env;

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    /// Absolute path.
    pub path: String,
    /// Path relative to the repository root.
    pub rel_path: String,
    /// Original path for renames/copies (relative).
    pub orig_rel_path: Option<String>,
    /// Index (staged) status: '.', M, A, D, R, C, T.
    pub index: char,
    /// Working tree status: '.', M, A, D, T, or '?' for untracked.
    pub worktree: char,
    /// Unmerged path (merge conflict).
    pub conflict: bool,
    /// Conflict kind for unmerged paths: UU, AA, DU, UD, AU, UA, DD.
    pub conflict_kind: Option<String>,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub is_repo: bool,
    pub repo_root: String,
    pub branch: Option<String>,
    pub detached: bool,
    pub head_oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub has_remote: bool,
    /// In-progress operation: merge, rebase, cherry-pick or revert.
    pub operation: Option<String>,
    pub files: Vec<GitFile>,
}

struct Repo {
    root: PathBuf,
    git_dir: PathBuf,
}

fn git(cwd: &Path) -> Command {
    let mut cmd = env::command("git");
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

fn run(cmd: &mut Command) -> Result<Output, String> {
    let out = cmd.output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "git is not installed. On macOS run: xcode-select --install".to_string()
        } else {
            e.to_string()
        }
    })?;
    if out.status.success() {
        Ok(out)
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Err(if stderr.is_empty() { stdout } else { stderr })
    }
}

fn run_ok(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let out = run(git(cwd).args(args))?;
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn open_repo(dir: &Path) -> Result<Option<Repo>, String> {
    let out = git(dir)
        .args(["rev-parse", "--show-toplevel", "--absolute-git-dir"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Ok(None);
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut lines = text.lines();
    match (lines.next(), lines.next()) {
        (Some(root), Some(git_dir)) => Ok(Some(Repo {
            root: PathBuf::from(root),
            git_dir: PathBuf::from(git_dir),
        })),
        _ => Ok(None),
    }
}

fn require_repo(dir: &str) -> Result<Repo, String> {
    open_repo(Path::new(dir))?.ok_or_else(|| "Not a git repository".to_string())
}

fn operation(git_dir: &Path) -> Option<String> {
    let checks = [
        ("rebase-merge", "rebase"),
        ("rebase-apply", "rebase"),
        ("MERGE_HEAD", "merge"),
        ("CHERRY_PICK_HEAD", "cherry-pick"),
        ("REVERT_HEAD", "revert"),
    ];
    checks
        .iter()
        .find(|(file, _)| git_dir.join(file).exists())
        .map(|(_, op)| op.to_string())
}

/// Parses `git status --porcelain=v2 --branch -z` output.
fn parse_status(out: &str, root: &Path, status: &mut GitStatus) {
    let abs = |rel: &str| root.join(rel).to_string_lossy().into_owned();
    let mut records = out.split('\0');
    while let Some(rec) = records.next() {
        if rec.is_empty() {
            continue;
        }
        if let Some(header) = rec.strip_prefix("# ") {
            let (key, value) = header.split_once(' ').unwrap_or((header, ""));
            match key {
                "branch.oid" if value != "(initial)" => status.head_oid = Some(value.to_string()),
                "branch.head" => {
                    if value == "(detached)" {
                        status.detached = true;
                    } else {
                        status.branch = Some(value.to_string());
                    }
                }
                "branch.upstream" => status.upstream = Some(value.to_string()),
                "branch.ab" => {
                    for part in value.split(' ') {
                        if let Some(n) = part.strip_prefix('+') {
                            status.ahead = n.parse().unwrap_or(0);
                        } else if let Some(n) = part.strip_prefix('-') {
                            status.behind = n.parse().unwrap_or(0);
                        }
                    }
                }
                _ => {}
            }
            continue;
        }

        let kind = rec.as_bytes()[0];
        match kind {
            b'1' | b'2' => {
                // 1 XY sub mH mI mW hH hI path
                // 2 XY sub mH mI mW hH hI Xscore path  (+ NUL origPath)
                let fields = if kind == b'1' { 9 } else { 10 };
                let parts: Vec<&str> = rec.splitn(fields, ' ').collect();
                if parts.len() < fields {
                    continue;
                }
                let xy: Vec<char> = parts[1].chars().collect();
                let rel = parts[fields - 1];
                let orig = if kind == b'2' { records.next().map(str::to_string) } else { None };
                status.files.push(GitFile {
                    path: abs(rel),
                    rel_path: rel.to_string(),
                    orig_rel_path: orig,
                    index: xy[0],
                    worktree: xy[1],
                    conflict: false,
                    conflict_kind: None,
                });
            }
            b'u' => {
                // u XY sub m1 m2 m3 mW h1 h2 h3 path
                let parts: Vec<&str> = rec.splitn(11, ' ').collect();
                if parts.len() < 11 {
                    continue;
                }
                let rel = parts[10];
                status.files.push(GitFile {
                    path: abs(rel),
                    rel_path: rel.to_string(),
                    orig_rel_path: None,
                    index: 'U',
                    worktree: 'U',
                    conflict: true,
                    conflict_kind: Some(parts[1].to_string()),
                });
            }
            b'?' => {
                let rel = &rec[2..];
                status.files.push(GitFile {
                    path: abs(rel),
                    rel_path: rel.to_string(),
                    orig_rel_path: None,
                    index: '.',
                    worktree: '?',
                    conflict: false,
                    conflict_kind: None,
                });
            }
            _ => {}
        }
    }
}

fn read_status(dir: &str) -> Result<GitStatus, String> {
    let Some(repo) = open_repo(Path::new(dir))? else {
        return Ok(GitStatus::default());
    };
    let out = run_ok(
        &repo.root,
        &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"],
    )?;
    let mut status = GitStatus {
        is_repo: true,
        repo_root: repo.root.to_string_lossy().into_owned(),
        operation: operation(&repo.git_dir),
        ..Default::default()
    };
    parse_status(&out, &repo.root, &mut status);
    status.has_remote = !run_ok(&repo.root, &["remote"])?.trim().is_empty();
    Ok(status)
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_status(root: String) -> Result<GitStatus, String> {
    blocking(move || read_status(&root)).await
}

#[tauri::command]
pub async fn git_init(root: String) -> Result<(), String> {
    blocking(move || run_ok(Path::new(&root), &["init"]).map(|_| ())).await
}

/// Content of `path` at a revision: "HEAD", "INDEX", or a conflict stage
/// ("BASE", "OURS", "THEIRS"). `None` when the file does not exist there.
#[tauri::command]
pub async fn git_file_at(root: String, path: String, rev: String) -> Result<Option<String>, String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let rel = Path::new(&path)
            .strip_prefix(&repo.root)
            .map_err(|_| "File is outside the repository".to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        let spec = match rev.as_str() {
            "HEAD" => format!("HEAD:{rel}"),
            "INDEX" => format!(":{rel}"),
            "BASE" => format!(":1:{rel}"),
            "OURS" => format!(":2:{rel}"),
            "THEIRS" => format!(":3:{rel}"),
            other => return Err(format!("Unknown revision {other}")),
        };
        let out = git(&repo.root)
            .args(["show", &spec])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Ok(None);
        }
        Ok(Some(String::from_utf8_lossy(&out.stdout).into_owned()))
    })
    .await
}

fn with_paths<'a>(args: &[&'a str], paths: &'a [String]) -> Vec<&'a str> {
    let mut v: Vec<&str> = args.to_vec();
    v.push("--");
    v.extend(paths.iter().map(String::as_str));
    v
}

#[tauri::command]
pub async fn git_stage(root: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        run_ok(&repo.root, &with_paths(&["add", "-A"], &paths)).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_unstage(root: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let has_head = run_ok(&repo.root, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
        let args: &[&str] = if has_head {
            &["restore", "--staged"]
        } else {
            &["rm", "--cached", "-r", "-q"]
        };
        run_ok(&repo.root, &with_paths(args, &paths)).map(|_| ())
    })
    .await
}

/// Discards working tree changes. Untracked files are moved to the Trash.
#[tauri::command]
pub async fn git_discard(root: String, tracked: Vec<String>, untracked: Vec<String>) -> Result<(), String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        if !tracked.is_empty() {
            run_ok(&repo.root, &with_paths(&["restore", "--worktree"], &tracked))?;
        }
        for path in untracked {
            trash::delete(&path).map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn git_commit(root: String, message: String, amend: bool) -> Result<(), String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let mut args = vec!["commit"];
        if message.trim().is_empty() {
            // Merges and amends can reuse the prepared message.
            args.push("--no-edit");
        } else {
            args.extend(["-m", message.as_str()]);
        }
        if amend {
            args.push("--amend");
        }
        run_ok(&repo.root, &args).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_push(root: String) -> Result<(), String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let status = read_status(&root)?;
        if status.upstream.is_some() {
            return run_ok(&repo.root, &["push"]).map(|_| ());
        }
        // First push of a branch: publish it and set the upstream.
        let branch = status.branch.ok_or("Cannot push a detached HEAD")?;
        let remotes = run_ok(&repo.root, &["remote"])?;
        let remote = remotes
            .lines()
            .find(|r| *r == "origin")
            .or_else(|| remotes.lines().next())
            .ok_or("This repository has no remote")?
            .to_string();
        run_ok(&repo.root, &["push", "-u", &remote, &branch]).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn git_pull(root: String) -> Result<(), String> {
    blocking(move || run_ok(&require_repo(&root)?.root, &["pull"]).map(|_| ())).await
}

#[tauri::command]
pub async fn git_fetch(root: String) -> Result<(), String> {
    blocking(move || run_ok(&require_repo(&root)?.root, &["fetch", "--all", "--prune"]).map(|_| ())).await
}

/// Continues or aborts the in-progress merge/rebase/cherry-pick/revert.
#[tauri::command]
pub async fn git_operation(root: String, action: String) -> Result<(), String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let op = operation(&repo.git_dir).ok_or("No merge or rebase in progress")?;
        let flag = match action.as_str() {
            "continue" => "--continue",
            "abort" => "--abort",
            other => return Err(format!("Unknown action {other}")),
        };
        if op == "merge" && flag == "--continue" {
            return run_ok(&repo.root, &["commit", "--no-edit"]).map(|_| ());
        }
        // core.editor=true accepts the default message without opening an editor.
        run_ok(&repo.root, &["-c", "core.editor=true", &op, flag]).map(|_| ())
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    name: String,
    current: bool,
    remote: bool,
}

#[tauri::command]
pub async fn git_branches(root: String) -> Result<Vec<Branch>, String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let out = run_ok(
            &repo.root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(HEAD)%00%(refname)%00%(refname:short)",
                "refs/heads",
                "refs/remotes",
            ],
        )?;
        Ok(out
            .lines()
            .filter_map(|line| {
                let mut parts = line.split('\0');
                let head = parts.next()?;
                let full = parts.next()?;
                let short = parts.next()?;
                if full.ends_with("/HEAD") {
                    return None;
                }
                Some(Branch {
                    name: short.to_string(),
                    current: head == "*",
                    remote: full.starts_with("refs/remotes/"),
                })
            })
            .collect())
    })
    .await
}

/// Checks out a branch. Remote branches create a local tracking branch.
#[tauri::command]
pub async fn git_checkout(root: String, branch: String, create: bool) -> Result<(), String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        if create {
            run_ok(&repo.root, &["switch", "-c", &branch])
        } else {
            run_ok(&repo.root, &["switch", "--guess", &branch])
        }
        .map(|_| ())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_v2() {
        let out = [
            "# branch.oid 1234567890abcdef",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "1 .M N... 100644 100644 100644 aaa bbb src/main.ts",
            "1 A. N... 000000 100644 100644 000 ccc new file.ts",
            "2 R. N... 100644 100644 100644 ddd eee R100 src/renamed.ts",
            "src/old.ts",
            "u UU N... 100644 100644 100644 100644 a b c conflict.txt",
            "? notes.md",
            "",
        ]
        .join("\0");
        let mut status = GitStatus::default();
        parse_status(&out, Path::new("/repo"), &mut status);

        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.upstream.as_deref(), Some("origin/main"));
        assert_eq!((status.ahead, status.behind), (2, 1));
        assert_eq!(status.files.len(), 5);

        let f = &status.files[0];
        assert_eq!((f.index, f.worktree), ('.', 'M'));
        assert_eq!(f.path, "/repo/src/main.ts");

        assert_eq!(status.files[1].rel_path, "new file.ts");
        assert_eq!(status.files[1].index, 'A');

        let renamed = &status.files[2];
        assert_eq!(renamed.rel_path, "src/renamed.ts");
        assert_eq!(renamed.orig_rel_path.as_deref(), Some("src/old.ts"));

        assert!(status.files[3].conflict);
        assert_eq!(status.files[3].conflict_kind.as_deref(), Some("UU"));
        assert_eq!(status.files[4].worktree, '?');
    }

    #[test]
    fn detached_and_initial() {
        let out = "# branch.oid (initial)\0# branch.head (detached)\0";
        let mut status = GitStatus::default();
        parse_status(out, Path::new("/r"), &mut status);
        assert!(status.detached);
        assert!(status.head_oid.is_none());
        assert!(status.branch.is_none());
    }

    #[test]
    fn status_of_real_repo_with_conflict() {
        let dir = std::env::temp_dir().join(format!("rm-git-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let sh = |args: &[&str]| {
            let ok = Command::new("git")
                .args(["-c", "user.name=t", "-c", "user.email=t@t"])
                .args(args)
                .current_dir(&dir)
                .output()
                .unwrap();
            ok.status.success()
        };
        assert!(sh(&["init", "-q", "-b", "main"]));
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        assert!(sh(&["add", "."]));
        assert!(sh(&["commit", "-qm", "init"]));
        assert!(sh(&["checkout", "-qb", "feature"]));
        std::fs::write(dir.join("a.txt"), "feature\n").unwrap();
        assert!(sh(&["commit", "-qam", "feature"]));
        assert!(sh(&["checkout", "-q", "main"]));
        std::fs::write(dir.join("a.txt"), "main\n").unwrap();
        assert!(sh(&["commit", "-qam", "main"]));
        assert!(!sh(&["merge", "feature"])); // conflicts

        let status = read_status(dir.to_str().unwrap()).unwrap();
        assert!(status.is_repo);
        assert_eq!(status.operation.as_deref(), Some("merge"));
        assert_eq!(status.files.len(), 1);
        assert!(status.files[0].conflict);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
