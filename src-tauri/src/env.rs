//! Process environment helpers.
//!
//! Apps launched from Finder/Dock on macOS get a minimal `PATH`
//! (`/usr/bin:/bin:/usr/sbin:/sbin`), so tools installed with Homebrew, nvm,
//! etc. are invisible to git hooks and terminals. Like VS Code, we ask the
//! user's login shell for its `PATH` once (in the background) and use it for
//! every child process we spawn.

use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

struct ShellPath {
    started: AtomicBool,
    value: Mutex<Option<Option<String>>>,
    ready: Condvar,
}

fn shell_path_state() -> &'static ShellPath {
    static STATE: OnceLock<ShellPath> = OnceLock::new();
    STATE.get_or_init(|| ShellPath {
        started: AtomicBool::new(false),
        value: Mutex::new(None),
        ready: Condvar::new(),
    })
}

/// Starts resolving the login shell `PATH` in a background thread.
pub fn init() {
    shell_path_state().started.store(true, Ordering::SeqCst);
    std::thread::spawn(|| {
        let path = read_login_shell_path();
        let state = shell_path_state();
        *state.value.lock().unwrap() = Some(path);
        state.ready.notify_all();
    });
}

/// The user's login shell `PATH`, waiting up to 3 s for it the first time.
pub fn shell_path() -> Option<String> {
    let state = shell_path_state();
    if !state.started.load(Ordering::SeqCst) {
        return None;
    }
    let guard = state.value.lock().unwrap();
    let (guard, _) = state
        .ready
        .wait_timeout_while(guard, Duration::from_secs(3), |v| v.is_none())
        .unwrap();
    guard.clone().flatten()
}

/// The user's shell (`$SHELL`), falling back to the platform default.
pub fn user_shell() -> String {
    match std::env::var("SHELL") {
        Ok(s) if !s.is_empty() => s,
        _ if cfg!(target_os = "macos") => "/bin/zsh".into(),
        _ => "/bin/bash".into(),
    }
}

/// Environment variables every child process should get.
pub fn child_env() -> Vec<(String, String)> {
    let mut env = Vec::new();
    if let Some(path) = shell_path() {
        env.push(("PATH".into(), path));
    }
    if std::env::var("LANG").map(|v| v.is_empty()).unwrap_or(true) {
        env.push(("LANG".into(), "en_US.UTF-8".into()));
    }
    env
}

/// A `Command` with the login shell environment applied.
pub fn command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.envs(child_env());
    cmd
}

fn read_login_shell_path() -> Option<String> {
    if cfg!(windows) {
        return None;
    }
    const MARK: &str = "__REPO_MANAGER_PATH__";
    let script = format!("printf '%s%s%s' '{MARK}' \"$PATH\" '{MARK}'");
    let mut child = Command::new(user_shell())
        .args(["-ilc", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let deadline = Instant::now() + Duration::from_secs(4);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }

    let mut out = String::new();
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    let start = out.find(MARK)? + MARK.len();
    let end = start + out[start..].find(MARK)?;
    let path = out[start..end].trim().to_string();
    (!path.is_empty()).then_some(path)
}
