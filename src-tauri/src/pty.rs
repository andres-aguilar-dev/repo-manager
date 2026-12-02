//! Pseudo-terminals for the integrated terminal panel.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, State};

use crate::env;

struct Session {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct PtyState {
    sessions: Mutex<HashMap<u32, Session>>,
    next_id: AtomicU32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PtyExit {
    id: u32,
}

/// Splits `buf` into the longest valid UTF-8 prefix and an incomplete tail
/// (a multi-byte character cut by the read boundary).
fn split_utf8(buf: &[u8]) -> (&[u8], &[u8]) {
    match std::str::from_utf8(buf) {
        Ok(_) => (buf, &[]),
        Err(e) if e.error_len().is_none() => buf.split_at(e.valid_up_to()),
        Err(_) => (buf, &[]),
    }
}

fn shell_args(shell: &str) -> Vec<&'static str> {
    let name = std::path::Path::new(shell)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    match name {
        "zsh" | "bash" | "fish" | "sh" | "ksh" | "tcsh" | "nu" => vec!["-l"],
        _ => vec![],
    }
}

#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<PtyState>,
    cwd: String,
    shell: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<String>,
) -> Result<u32, String> {
    let size = PtySize {
        rows: rows.max(2),
        cols: cols.max(2),
        pixel_width: 0,
        pixel_height: 0,
    };
    let pair = native_pty_system()
        .openpty(size)
        .map_err(|e| e.to_string())?;

    let shell = shell.filter(|s| !s.trim().is_empty()).unwrap_or_else(env::user_shell);
    let mut cmd = CommandBuilder::new(&shell);
    cmd.args(shell_args(&shell));
    cmd.cwd(&cwd);
    for (k, v) in env::child_env() {
        cmd.env(k, v);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "RepoManager");
    cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Could not start {shell}: {e}"))?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;

    state.sessions.lock().unwrap().insert(
        id,
        Session {
            writer,
            master: pair.master,
            child,
        },
    );

    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        let mut pending: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let (valid, rest) = split_utf8(&pending);
                    if !valid.is_empty() {
                        // `valid` is checked UTF-8 (or lossily replaced if invalid).
                        let text = String::from_utf8_lossy(valid).into_owned();
                        if on_data.send(text).is_err() {
                            break;
                        }
                    }
                    pending = rest.to_vec();
                }
            }
        }
        let _ = app.emit("pty-exit", PtyExit { id });
    });

    Ok(id)
}

#[tauri::command]
pub fn pty_write(state: State<PtyState>, id: u32, data: String) -> Result<(), String> {
    let mut sessions = state.sessions.lock().unwrap();
    let session = sessions.get_mut(&id).ok_or("Terminal not found")?;
    session
        .writer
        .write_all(data.as_bytes())
        .and_then(|_| session.writer.flush())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<PtyState>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = state.sessions.lock().unwrap();
    let session = sessions.get(&id).ok_or("Terminal not found")?;
    session
        .master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_kill(state: State<PtyState>, id: u32) {
    if let Some(mut session) = state.sessions.lock().unwrap().remove(&id) {
        let _ = session.child.kill();
        let _ = session.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_incomplete_utf8_for_next_read() {
        let bytes = "añ".as_bytes(); // ñ is 2 bytes
        let (valid, rest) = split_utf8(&bytes[..2]);
        assert_eq!(valid, b"a");
        assert_eq!(rest, &bytes[1..2]);
        let (valid, rest) = split_utf8(bytes);
        assert_eq!(valid, bytes);
        assert!(rest.is_empty());
    }

    #[test]
    fn login_shell_args() {
        assert_eq!(shell_args("/bin/zsh"), vec!["-l"]);
        assert!(shell_args("/usr/bin/python3").is_empty());
    }
}
