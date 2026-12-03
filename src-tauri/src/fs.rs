//! File system commands: listing, reading, writing and managing files.

use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_FILE_SIZE: u64 = 20 * 1024 * 1024;
const MAX_LISTED_FILES: usize = 100_000;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
    /// Matched by .gitignore (shown dimmed, like VS Code).
    ignored: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    content: String,
    binary: bool,
    size: u64,
}

fn walker(root: &Path) -> ignore::WalkBuilder {
    let mut builder = ignore::WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_exclude(true)
        .git_global(true)
        .parents(true)
        .filter_entry(|e| e.file_name() != ".git");
    builder
}

/// Lists one directory level: folders first, then files, case-insensitive.
#[tauri::command]
pub fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let dir = PathBuf::from(&path);
    let visible: HashSet<PathBuf> = walker(&dir)
        .max_depth(Some(1))
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.depth() == 1)
        .map(|e| e.into_path())
        .collect();

    let mut entries = Vec::new();
    for item in fs::read_dir(&dir).map_err(err)? {
        let Ok(item) = item else { continue };
        let name = item.file_name().to_string_lossy().into_owned();
        if name == ".git" || name == ".DS_Store" {
            continue;
        }
        let p = item.path();
        let is_dir = fs::metadata(&p).map(|m| m.is_dir()).unwrap_or(false);
        entries.push(DirEntry {
            ignored: !visible.contains(&p),
            path: p.to_string_lossy().into_owned(),
            name,
            is_dir,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

/// All non-ignored files under `root`, relative to it (for quick open).
#[tauri::command]
pub async fn list_files(root: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(root);
    let files = walker(&root)
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter_map(|e| {
            e.path()
                .strip_prefix(&root)
                .ok()
                .map(|p| p.to_string_lossy().into_owned())
        })
        .take(MAX_LISTED_FILES)
        .collect();
    Ok(files)
}

#[tauri::command]
pub fn read_file(path: String) -> Result<FileContent, String> {
    let size = fs::metadata(&path).map_err(err)?.len();
    if size > MAX_FILE_SIZE {
        return Err(format!(
            "File is too large to open ({} MB)",
            size / 1024 / 1024
        ));
    }
    let bytes = fs::read(&path).map_err(err)?;
    if bytes.iter().take(8000).any(|b| *b == 0) {
        return Ok(FileContent {
            content: String::new(),
            binary: true,
            size,
        });
    }
    let content = match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
    };
    Ok(FileContent {
        content,
        binary: false,
        size,
    })
}

/// Raw bytes of a file (images), sent as a binary IPC response, not JSON.
#[tauri::command]
pub fn read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let size = fs::metadata(&path).map_err(err)?.len();
    if size > MAX_FILE_SIZE {
        return Err(format!(
            "File is too large to open ({} MB)",
            size / 1024 / 1024
        ));
    }
    fs::read(&path).map(tauri::ipc::Response::new).map_err(err)
}

#[tauri::command]
pub fn write_file(path: String, content: String) -> Result<(), String> {
    fs::write(path, content).map_err(err)
}

#[tauri::command]
pub fn create_file(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    fs::File::create_new(&p).map(|_| ()).map_err(err)
}

#[tauri::command]
pub fn create_dir(path: String) -> Result<(), String> {
    if Path::new(&path).exists() {
        return Err("A file or folder with that name already exists".into());
    }
    fs::create_dir_all(path).map_err(err)
}

#[tauri::command]
pub fn rename_path(from: String, to: String) -> Result<(), String> {
    if Path::new(&to).exists() {
        return Err("A file or folder with that name already exists".into());
    }
    fs::rename(from, to).map_err(err)
}

/// Moves a file or folder to the system trash.
#[tauri::command]
pub fn delete_path(path: String) -> Result<(), String> {
    trash::delete(path).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rm-fs-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn list_dir_sorts_and_marks_ignored() {
        let dir = temp_dir("list");
        std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(&dir)
            .status()
            .unwrap();
        fs::write(dir.join(".gitignore"), "target/\n*.log\n").unwrap();
        fs::create_dir(dir.join("target")).unwrap();
        fs::create_dir(dir.join("src")).unwrap();
        fs::write(dir.join("b.txt"), "b").unwrap();
        fs::write(dir.join("A.txt"), "a").unwrap();
        fs::write(dir.join("debug.log"), "x").unwrap();

        let entries = list_dir(dir.to_string_lossy().into_owned()).unwrap();
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["src", "target", ".gitignore", "A.txt", "b.txt", "debug.log"]);
        let ignored: Vec<_> = entries.iter().filter(|e| e.ignored).map(|e| e.name.as_str()).collect();
        assert_eq!(ignored, ["target", "debug.log"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn read_file_detects_binary() {
        let dir = temp_dir("read");
        let text = dir.join("t.txt");
        let bin = dir.join("b.bin");
        fs::write(&text, "hola").unwrap();
        fs::write(&bin, [0u8, 1, 2]).unwrap();
        let t = read_file(text.to_string_lossy().into_owned()).unwrap();
        assert!(!t.binary);
        assert_eq!(t.content, "hola");
        assert!(read_file(bin.to_string_lossy().into_owned()).unwrap().binary);
        fs::remove_dir_all(dir).unwrap();
    }
}
