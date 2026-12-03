//! Git integration through the system `git` binary.
//!
//! Using the CLI (instead of libgit2) keeps behaviour identical to the
//! terminal: the user's config, credential helpers, SSH agent and hooks all
//! work as usual.

use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Mutex, OnceLock};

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
    /// Blob of the file in HEAD (the original path for renames), if any.
    pub head_oid: Option<String>,
    /// Blob of the file in the index, if any.
    pub index_oid: Option<String>,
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

#[derive(Clone)]
struct Repo {
    root: PathBuf,
    git_dir: PathBuf,
}

/// Repositories already looked up, by the folder they were asked for.
fn repo_cache() -> &'static Mutex<HashMap<PathBuf, Repo>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Repo>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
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

/// Like `open_repo`, but remembers the answer so most git commands do not
/// spawn `git rev-parse` first. An entry is dropped once its git dir is gone.
fn require_repo(dir: &str) -> Result<Repo, String> {
    let key = PathBuf::from(dir);
    if let Some(repo) = repo_cache().lock().unwrap().get(&key) {
        if repo.git_dir.exists() {
            return Ok(repo.clone());
        }
    }
    let repo = open_repo(&key)?.ok_or_else(|| "Not a git repository".to_string())?;
    repo_cache().lock().unwrap().insert(key, repo.clone());
    Ok(repo)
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

/// An object id from porcelain output; all zeros means "not there".
fn blob_oid(oid: &str) -> Option<String> {
    (!oid.is_empty() && oid.bytes().any(|b| b != b'0')).then(|| oid.to_string())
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
                    head_oid: blob_oid(parts[6]),
                    index_oid: blob_oid(parts[7]),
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
                    ..Default::default()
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
                    ..Default::default()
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
    repo_cache().lock().unwrap().clear();
    blocking(move || run_ok(Path::new(&root), &["init"]).map(|_| ())).await
}

/// Blobs larger than this are not sent to the UI.
const MAX_BLOB_SIZE: usize = 2_000_000;

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Blob {
    /// Text of the blob; `None` when missing, binary or too large.
    pub content: Option<String>,
    pub binary: bool,
    pub too_large: bool,
}

/// Reads several blobs by object id with a single `git cat-file --batch`.
fn read_blobs(root: &Path, oids: &[String]) -> Result<Vec<Blob>, String> {
    if oids.is_empty() {
        return Ok(Vec::new());
    }
    let mut child = git(root)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut input = String::new();
    for oid in oids {
        // Object ids only: anything else could be read as a revision.
        if !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(format!("Invalid object id {oid}"));
        }
        input.push_str(oid);
        input.push('\n');
    }
    let mut stdin = child.stdin.take().ok_or("git cat-file has no stdin")?;
    // Written from another thread so a full stdout pipe cannot block it.
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let mut out = BufReader::new(child.stdout.take().ok_or("git cat-file has no stdout")?);
    let mut blobs = Vec::with_capacity(oids.len());
    for _ in oids {
        let mut header = String::new();
        if out.read_line(&mut header).map_err(|e| e.to_string())? == 0 {
            break;
        }
        // "<oid> <type> <size>" or "<oid> missing".
        let size = match header.trim_end().rsplit_once(' ') {
            Some((_, size)) => size.parse::<usize>().ok(),
            None => None,
        };
        let Some(size) = size else {
            blobs.push(Blob::default());
            continue;
        };
        if size > MAX_BLOB_SIZE {
            // Skip the content (and its trailing newline) without keeping it.
            std::io::copy(&mut (&mut out).take(size as u64 + 1), &mut std::io::sink()).map_err(|e| e.to_string())?;
            blobs.push(Blob { too_large: true, ..Default::default() });
            continue;
        }
        let mut bytes = vec![0; size + 1]; // content + trailing newline
        out.read_exact(&mut bytes).map_err(|e| e.to_string())?;
        bytes.pop();
        blobs.push(if bytes.iter().take(8000).any(|b| *b == 0) {
            Blob { binary: true, ..Default::default() }
        } else {
            Blob { content: Some(String::from_utf8_lossy(&bytes).into_owned()), ..Default::default() }
        });
    }
    let _ = writer.join();
    let _ = child.wait();
    if blobs.len() != oids.len() {
        return Err("git cat-file ended early".to_string());
    }
    Ok(blobs)
}

/// Contents of the given blobs (ids from `git_status`), in the same order.
#[tauri::command]
pub async fn git_blobs(root: String, oids: Vec<String>) -> Result<Vec<Blob>, String> {
    blocking(move || read_blobs(Path::new(&root), &oids)).await
}

/// `git show` argument for `path` at `rev` (see `git_file_at`).
fn rev_spec(repo: &Repo, path: &str, rev: &str) -> Result<String, String> {
    let rel = Path::new(path)
        .strip_prefix(&repo.root)
        .map_err(|_| "File is outside the repository".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    Ok(match rev {
        "HEAD" => format!("HEAD:{rel}"),
        "INDEX" => format!(":{rel}"),
        "BASE" => format!(":1:{rel}"),
        "OURS" => format!(":2:{rel}"),
        "THEIRS" => format!(":3:{rel}"),
        other if is_hash(other) => format!("{other}:{rel}"),
        other => return Err(format!("Unknown revision {other}")),
    })
}

fn show(repo: &Repo, spec: &str) -> Result<Option<Vec<u8>>, String> {
    let out = git(&repo.root)
        .args(["show", spec])
        .output()
        .map_err(|e| e.to_string())?;
    Ok(out.status.success().then_some(out.stdout))
}

/// Content of `path` at a revision: "HEAD", "INDEX", a conflict stage
/// ("BASE", "OURS", "THEIRS") or a commit hash. `None` when the file does not
/// exist there.
#[tauri::command]
pub async fn git_file_at(root: String, path: String, rev: String) -> Result<Option<String>, String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let spec = rev_spec(&repo, &path, &rev)?;
        Ok(show(&repo, &spec)?.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
    })
    .await
}

/// Raw bytes of `path` at `rev` (images). Empty when the file does not exist there.
#[tauri::command]
pub async fn git_file_bytes(root: String, path: String, rev: String) -> Result<tauri::ipc::Response, String> {
    blocking(move || {
        let repo = require_repo(&root)?;
        let spec = rev_spec(&repo, &path, &rev)?;
        Ok(tauri::ipc::Response::new(show(&repo, &spec)?.unwrap_or_default()))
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

// ---- Repository discovery ------------------------------------------------------

/// Folders never searched for nested repositories.
const SKIP_DIRS: &[&str] = &[
    "node_modules", "target", "dist", "build", "out", "vendor", "Pods", "venv", "__pycache__", "bower_components",
];
const MAX_REPO_DEPTH: usize = 4;
const MAX_REPOS: usize = 50;

fn find_nested_repos(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > MAX_REPO_DEPTH || out.len() >= MAX_REPOS {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut dirs: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter(|e| {
            let name = e.file_name();
            let name = name.to_string_lossy();
            !name.starts_with('.') && !SKIP_DIRS.contains(&name.as_ref())
        })
        .map(|e| e.path())
        .collect();
    dirs.sort();
    for sub in dirs {
        // `.git` is a folder in normal repos and a file in submodules and worktrees.
        if sub.join(".git").exists() {
            out.push(sub.clone());
        }
        find_nested_repos(&sub, depth + 1, out);
    }
}

/// Repositories in `root`: the one containing it (if any) plus nested ones
/// (subfolders with their own `.git`, like submodules or separate projects).
fn find_repos(root: &Path) -> Vec<String> {
    let mut repos = Vec::new();
    if let Ok(Some(repo)) = open_repo(root) {
        repos.push(repo.root);
    }
    let mut nested = Vec::new();
    find_nested_repos(root, 1, &mut nested);
    for dir in nested {
        if !repos.contains(&dir) {
            repos.push(dir);
        }
    }
    repos.into_iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

#[tauri::command]
pub async fn git_find_repos(root: String) -> Result<Vec<String>, String> {
    blocking(move || Ok(find_repos(Path::new(&root)))).await
}

// ---- History -------------------------------------------------------------------

/// A full or abbreviated commit hash. Anything else is rejected so user input
/// can never be read as a git option or a revision expression.
fn is_hash(s: &str) -> bool {
    (4..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Where a commit exists relative to the upstream branch.
#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Sync {
    /// Only in the local branch: not pushed yet.
    Local,
    /// Only in the upstream branch: fetched but not pulled yet.
    Remote,
    /// In both.
    Synced,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommitSummary {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    /// Author date, seconds since the epoch.
    pub date: i64,
    pub subject: String,
    /// Branches and tags pointing at the commit ("HEAD -> main", "origin/main", "tag: v1").
    pub refs: Vec<String>,
    pub sync: Sync,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GitLog {
    pub commits: Vec<CommitSummary>,
    pub has_more: bool,
    /// Upstream branch the sync state is compared against ("origin/main").
    pub upstream: Option<String>,
    /// The repository has at least one remote.
    pub has_remote: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    /// Path relative to the repository root (the new path for renames).
    pub path: String,
    /// Previous path for renames and copies.
    pub old_path: Option<String>,
    /// A, M, D, R, C or T.
    pub status: char,
    /// Line counts; `None` for binary files.
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetails {
    pub hash: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub author_date: i64,
    pub committer_name: String,
    pub committer_email: String,
    pub committer_date: i64,
    pub refs: Vec<String>,
    pub subject: String,
    /// Message without the subject line.
    pub body: String,
    /// Changes against the first parent (or the empty tree for a root commit).
    pub files: Vec<CommitFile>,
    pub sync: Sync,
    pub upstream: Option<String>,
}

/// Which commits are only local or only on the upstream branch.
struct SyncInfo {
    upstream: Option<String>,
    has_remote: bool,
    local: std::collections::HashSet<String>,
    remote: std::collections::HashSet<String>,
}

impl SyncInfo {
    fn read(root: &Path) -> SyncInfo {
        let has_remote = run_ok(root, &["remote"]).map(|r| !r.trim().is_empty()).unwrap_or(false);
        // The upstream may be configured but gone (deleted remote branch):
        // only use it when it resolves to a commit.
        let upstream = run_ok(root, &["rev-parse", "--verify", "-q", "@{upstream}^{commit}"])
            .ok()
            .and_then(|_| run_ok(root, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let set = |args: &[&str]| -> std::collections::HashSet<String> {
            run_ok(root, args)
                .map(|out| out.lines().map(str::to_string).collect())
                .unwrap_or_default()
        };
        let (local, remote) = if upstream.is_some() {
            (set(&["rev-list", "HEAD", "^@{upstream}"]), set(&["rev-list", "@{upstream}", "^HEAD"]))
        } else if has_remote {
            // No upstream (new branch, detached HEAD): anything not on any
            // remote branch has not been pushed.
            (set(&["rev-list", "HEAD", "--not", "--remotes"]), Default::default())
        } else {
            Default::default()
        };
        SyncInfo { upstream, has_remote, local, remote }
    }

    fn of(&self, hash: &str) -> Sync {
        if !self.has_remote || self.local.contains(hash) {
            Sync::Local
        } else if self.remote.contains(hash) {
            Sync::Remote
        } else {
            Sync::Synced
        }
    }
}

fn split_refs(refs: &str) -> Vec<String> {
    refs.split(", ").map(str::trim).filter(|r| !r.is_empty()).map(str::to_string).collect()
}

fn split_parents(parents: &str) -> Vec<String> {
    parents.split_whitespace().map(str::to_string).collect()
}

const LOG_FIELDS: usize = 9;

/// Parses `git log -z --format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1f%b`.
fn parse_log(out: &str, sync: &SyncInfo) -> Vec<(CommitSummary, String)> {
    out.split('\0')
        .filter_map(|rec| {
            let rec = rec.trim_start_matches('\n');
            let f: Vec<&str> = rec.splitn(LOG_FIELDS, '\x1f').collect();
            if f.len() < LOG_FIELDS - 1 || f[0].is_empty() {
                return None;
            }
            let hash = f[0].to_string();
            Some((
                CommitSummary {
                    sync: sync.of(&hash),
                    hash,
                    short_hash: f[1].to_string(),
                    parents: split_parents(f[2]),
                    author_name: f[3].to_string(),
                    author_email: f[4].to_string(),
                    date: f[5].parse().unwrap_or(0),
                    refs: split_refs(f[6]),
                    subject: f[7].to_string(),
                },
                f.get(8).map(|b| b.to_string()).unwrap_or_default(),
            ))
        })
        .collect()
}

/// Every word must appear in the message, author or refs, or be a prefix of the hash.
fn matches_query(c: &CommitSummary, body: &str, words: &[String]) -> bool {
    let hay = format!("{}\n{}\n{}\n{}\n{}", c.subject, body, c.author_name, c.author_email, c.refs.join(" ")).to_lowercase();
    words.iter().all(|w| hay.contains(w.as_str()) || c.hash.starts_with(w.as_str()))
}

fn read_log(root: &str, skip: usize, limit: usize, query: &str) -> Result<GitLog, String> {
    let repo = require_repo(root)?;
    let sync = SyncInfo::read(&repo.root);
    let empty = |sync: SyncInfo| GitLog {
        commits: vec![],
        has_more: false,
        upstream: sync.upstream,
        has_remote: sync.has_remote,
    };
    // A repository without commits has nothing to show (not an error).
    if run_ok(&repo.root, &["rev-parse", "--verify", "-q", "HEAD^{commit}"]).is_err() {
        return Ok(empty(sync));
    }

    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    let searching = !words.is_empty();
    let format = if searching {
        "--format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1f%b"
    } else {
        "--format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s"
    };
    let mut args: Vec<String> = vec!["log".into(), "--date-order".into(), "-z".into(), format.into()];
    if !searching {
        // Without a search git can page for us. One extra tells if there is more.
        args.push(format!("--skip={skip}"));
        args.push(format!("--max-count={}", limit + 1));
    }
    args.push("HEAD".into());
    if sync.upstream.is_some() {
        // Include incoming commits (fetched, not pulled yet).
        args.push("@{upstream}".into());
    }
    args.push("--".into());
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = run_ok(&repo.root, &arg_refs)?;

    let mut commits: Vec<CommitSummary> = parse_log(&out, &sync)
        .into_iter()
        .filter(|(c, body)| !searching || matches_query(c, body, &words))
        .map(|(c, _)| c)
        .collect();
    if searching {
        commits = commits.into_iter().skip(skip).collect();
    }
    let has_more = commits.len() > limit;
    commits.truncate(limit);
    Ok(GitLog {
        commits,
        has_more,
        upstream: sync.upstream,
        has_remote: sync.has_remote,
    })
}

/// Parses `--name-status -z` and `--numstat -z` of the same diff.
fn parse_commit_files(name_status: &str, numstat: &str) -> Vec<CommitFile> {
    let mut files = Vec::new();
    let mut ns = name_status.split('\0').filter(|s| !s.is_empty());
    while let Some(code) = ns.next() {
        let status = code.chars().next().unwrap_or('M');
        let renamed = matches!(status, 'R' | 'C');
        let first = ns.next().unwrap_or_default().to_string();
        let (old_path, path) = if renamed {
            (Some(first), ns.next().unwrap_or_default().to_string())
        } else {
            (None, first)
        };
        files.push(CommitFile {
            path,
            old_path,
            status,
            additions: None,
            deletions: None,
        });
    }

    // numstat: "add\tdel\tpath\0", or for renames "add\tdel\t\0old\0new\0".
    let mut parts = numstat.split('\0');
    let mut i = 0;
    while let Some(entry) = parts.next() {
        if entry.is_empty() {
            continue;
        }
        let mut cols = entry.splitn(3, '\t');
        let (add, del, path) = (cols.next(), cols.next(), cols.next().unwrap_or(""));
        if path.is_empty() {
            parts.next();
            parts.next();
        }
        if let Some(file) = files.get_mut(i) {
            file.additions = add.and_then(|a| a.parse().ok());
            file.deletions = del.and_then(|d| d.parse().ok());
        }
        i += 1;
    }
    files
}

fn read_commit(root: &str, hash: &str) -> Result<CommitDetails, String> {
    if !is_hash(hash) {
        return Err(format!("Invalid commit {hash}"));
    }
    let repo = require_repo(root)?;
    let spec = format!("{hash}^{{commit}}");
    let out = run_ok(
        &repo.root,
        &[
            "show",
            "-s",
            "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%D%x00%B",
            &spec,
            "--",
        ],
    )?;
    let f: Vec<&str> = out.splitn(10, '\0').collect();
    if f.len() < 10 {
        return Err("Could not read the commit".into());
    }
    let full = f[0].trim().to_string();
    let parents = split_parents(f[1]);
    let message = f[9].trim_end();
    let (subject, body) = match message.split_once('\n') {
        Some((s, b)) => (s.trim().to_string(), b.trim().to_string()),
        None => (message.trim().to_string(), String::new()),
    };

    let diff = |kind: &str| -> Result<String, String> {
        match parents.first() {
            Some(parent) => run_ok(&repo.root, &["diff", "--no-ext-diff", "-M", "-z", kind, parent, &full, "--"]),
            None => run_ok(&repo.root, &["diff-tree", "--root", "--no-commit-id", "-r", "-M", "-z", kind, &full, "--"]),
        }
    };
    let files = parse_commit_files(&diff("--name-status")?, &diff("--numstat")?);
    let sync = SyncInfo::read(&repo.root);

    Ok(CommitDetails {
        sync: sync.of(&full),
        upstream: sync.upstream,
        hash: full,
        parents,
        author_name: f[2].to_string(),
        author_email: f[3].to_string(),
        author_date: f[4].parse().unwrap_or(0),
        committer_name: f[5].to_string(),
        committer_email: f[6].to_string(),
        committer_date: f[7].parse().unwrap_or(0),
        refs: split_refs(f[8]),
        subject,
        body,
        files,
    })
}

/// Commits reachable from HEAD and its upstream, newest first. `query`
/// filters by message, author, ref or hash (all words must match).
#[tauri::command]
pub async fn git_log(root: String, skip: usize, limit: usize, query: String) -> Result<GitLog, String> {
    blocking(move || read_log(&root, skip, limit.clamp(1, 100_000), &query)).await
}

#[tauri::command]
pub async fn git_commit_details(root: String, hash: String) -> Result<CommitDetails, String> {
    blocking(move || read_commit(&root, &hash)).await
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
        assert_eq!((f.head_oid.as_deref(), f.index_oid.as_deref()), (Some("aaa"), Some("bbb")));
        assert_eq!(status.files[1].head_oid, None);
        assert_eq!(status.files[2].index_oid.as_deref(), Some("eee"));
        assert_eq!(status.files[3].index_oid, None);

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
    fn reads_blobs_by_id() {
        let repo = TempRepo::new("blobs");
        repo.git(&["init", "-q"]);
        repo.commit("a.txt", "hello\n", "first");
        let status = read_status(repo.path()).unwrap();
        assert!(status.files.is_empty());
        std::fs::write(Path::new(repo.path()).join("a.txt"), "changed\n").unwrap();
        let status = read_status(repo.path()).unwrap();
        let oid = status.files[0].index_oid.clone().unwrap();
        let blobs = read_blobs(Path::new(repo.path()), &[oid, "0123456789abcdef0123456789abcdef01234567".into()]).unwrap();
        assert_eq!(blobs[0].content.as_deref(), Some("hello\n"));
        assert_eq!(blobs[1], Blob::default());
        assert!(read_blobs(Path::new(repo.path()), &["HEAD:a.txt".into()]).is_err());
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

    /// A throwaway repository driven with the git CLI.
    struct TempRepo(PathBuf);

    impl TempRepo {
        fn new(name: &str) -> TempRepo {
            let dir = std::env::temp_dir().join(format!("rm-git-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TempRepo(dir)
        }
        fn path(&self) -> &str {
            self.0.to_str().unwrap()
        }
        fn git(&self, args: &[&str]) -> String {
            let out = Command::new("git")
                .args(["-c", "user.name=Test", "-c", "user.email=t@t", "-c", "init.defaultBranch=main"])
                .args(args)
                .current_dir(&self.0)
                .output()
                .unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        }
        fn commit(&self, file: &str, content: &str, message: &str) -> String {
            std::fs::write(self.0.join(file), content).unwrap();
            self.git(&["add", "-A"]);
            self.git(&["commit", "-qm", message]);
            self.git(&["rev-parse", "HEAD"])
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn finds_nested_repos() {
        let top = TempRepo::new("multi");
        for name in ["frontend", "backend", "libs/shared", "node_modules/dep"] {
            std::fs::create_dir_all(top.0.join(name)).unwrap();
            let out = Command::new("git").args(["init", "-q"]).current_dir(top.0.join(name)).output().unwrap();
            assert!(out.status.success());
        }
        std::fs::create_dir_all(top.0.join("docs")).unwrap();
        let repos = find_repos(&top.0);
        let rel: Vec<String> = repos
            .iter()
            .map(|r| Path::new(r).strip_prefix(&top.0).unwrap().to_string_lossy().into_owned())
            .collect();
        // The parent folder is not a repo; node_modules is skipped.
        assert_eq!(rel, ["backend", "frontend", "libs/shared"]);

        // When the folder itself is a repo it comes first.
        top.git(&["init", "-q"]);
        let repos = find_repos(&top.0);
        assert_eq!(repos.len(), 4);
        assert_eq!(Path::new(&repos[0]).canonicalize().unwrap(), top.0.canonicalize().unwrap());
    }

    #[test]
    fn hashes_only() {
        assert!(is_hash("1b8806b"));
        assert!(is_hash("1b8806bd2a52bf0b0c7c3c5f0d0b6f3c4f6b8c9d"));
        assert!(!is_hash("abc"));
        assert!(!is_hash("--output=x"));
        assert!(!is_hash("HEAD~1"));
        assert!(!is_hash("1b8806b^"));
    }

    #[test]
    fn log_of_empty_repo() {
        let repo = TempRepo::new("empty");
        repo.git(&["init", "-q"]);
        let log = read_log(repo.path(), 0, 50, "").unwrap();
        assert!(log.commits.is_empty());
        assert!(!log.has_more);
    }

    #[test]
    fn log_without_remote_is_all_local() {
        let repo = TempRepo::new("noremote");
        repo.git(&["init", "-q"]);
        repo.commit("a.txt", "1\n", "first");
        repo.commit("a.txt", "2\n", "second\n\nLonger body\nwith lines");
        let log = read_log(repo.path(), 0, 50, "").unwrap();
        assert_eq!(log.commits.len(), 2);
        assert_eq!(log.commits[0].subject, "second");
        assert_eq!(log.commits[1].parents.len(), 0);
        assert!(log.commits.iter().all(|c| c.sync == Sync::Local));
        assert!(log.upstream.is_none());

        // Paging.
        let page = read_log(repo.path(), 0, 1, "").unwrap();
        assert_eq!(page.commits.len(), 1);
        assert!(page.has_more);
        let page2 = read_log(repo.path(), 1, 1, "").unwrap();
        assert_eq!(page2.commits[0].subject, "first");
        assert!(!page2.has_more);

        // Search covers the body and is case-insensitive.
        let found = read_log(repo.path(), 0, 50, "LONGER body").unwrap();
        assert_eq!(found.commits.len(), 1);
        assert_eq!(found.commits[0].subject, "second");
        assert!(read_log(repo.path(), 0, 50, "nothing-like-this").unwrap().commits.is_empty());

        // Hashes match by prefix, not anywhere inside.
        let hash = &log.commits[1].hash;
        let by_hash = read_log(repo.path(), 0, 50, &hash[..7]).unwrap();
        assert_eq!(by_hash.commits.len(), 1);
        assert_eq!(&by_hash.commits[0].hash, hash);
        assert!(read_log(repo.path(), 0, 50, &hash[1..8]).unwrap().commits.is_empty());
    }

    #[test]
    fn log_marks_local_remote_and_synced() {
        let remote = TempRepo::new("bare");
        remote.git(&["init", "-q", "--bare"]);
        let a = TempRepo::new("clone-a");
        a.git(&["init", "-q"]);
        a.git(&["remote", "add", "origin", remote.path()]);
        let shared = a.commit("f.txt", "1\n", "shared");
        a.git(&["push", "-q", "-u", "origin", "main"]);

        // Someone else pushes a commit.
        let b = TempRepo::new("clone-b");
        b.git(&["clone", "-q", remote.path(), "."]);
        let incoming = b.commit("g.txt", "x\n", "incoming");
        b.git(&["push", "-q"]);

        // A commits without pushing, then fetches.
        let outgoing = a.commit("f.txt", "2\n", "outgoing");
        a.git(&["fetch", "-q"]);

        let log = read_log(a.path(), 0, 50, "").unwrap();
        assert_eq!(log.upstream.as_deref(), Some("origin/main"));
        let sync_of = |h: &str| log.commits.iter().find(|c| c.hash == h).map(|c| c.sync);
        assert_eq!(sync_of(&shared), Some(Sync::Synced));
        assert_eq!(sync_of(&outgoing), Some(Sync::Local));
        assert_eq!(sync_of(&incoming), Some(Sync::Remote));
        assert!(log.commits.iter().any(|c| c.refs.iter().any(|r| r == "origin/main")));

        // A new branch without upstream: commits not on any remote are local.
        a.git(&["switch", "-qc", "feature"]);
        let feature = a.commit("h.txt", "y\n", "feature work");
        let log = read_log(a.path(), 0, 50, "").unwrap();
        assert!(log.upstream.is_none());
        let sync_of = |h: &str| log.commits.iter().find(|c| c.hash == h).map(|c| c.sync);
        assert_eq!(sync_of(&feature), Some(Sync::Local));
        assert_eq!(sync_of(&outgoing), Some(Sync::Local));
        assert_eq!(sync_of(&shared), Some(Sync::Synced));
    }

    #[test]
    fn commit_details_with_files() {
        let repo = TempRepo::new("details");
        repo.git(&["init", "-q"]);
        let root_commit = repo.commit("a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n", "root");
        std::fs::write(repo.0.join("bin.dat"), [0u8, 1, 2, 3]).unwrap();
        std::fs::write(repo.0.join("a.txt"), "1\n2\n3\n4\n5\n6\n7\nseven\neight\n").unwrap();
        repo.git(&["mv", "a.txt", "b.txt"]);
        repo.git(&["add", "-A"]);
        repo.git(&["commit", "-qm", "rename and binary\n\nDetails here."]);
        let head = repo.git(&["rev-parse", "HEAD"]);

        let root = read_commit(repo.path(), &root_commit).unwrap();
        assert!(root.parents.is_empty());
        assert_eq!(root.files.len(), 1);
        assert_eq!(root.files[0].status, 'A');
        assert_eq!(root.files[0].additions, Some(8));

        let c = read_commit(repo.path(), &head[..10]).unwrap();
        assert_eq!(c.hash, head);
        assert_eq!(c.subject, "rename and binary");
        assert_eq!(c.body, "Details here.");
        assert_eq!(c.author_name, "Test");
        assert_eq!(c.sync, Sync::Local);
        let bin = c.files.iter().find(|f| f.path == "bin.dat").unwrap();
        assert_eq!(bin.status, 'A');
        assert_eq!(bin.additions, None);
        let renamed = c.files.iter().find(|f| f.path == "b.txt").unwrap();
        assert_eq!(renamed.status, 'R');
        assert_eq!(renamed.old_path.as_deref(), Some("a.txt"));
        assert_eq!((renamed.additions, renamed.deletions), (Some(2), Some(1)));

        assert!(read_commit(repo.path(), "HEAD").is_err());
    }
}
