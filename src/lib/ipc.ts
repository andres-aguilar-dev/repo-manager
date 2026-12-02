import { Channel, invoke } from "@tauri-apps/api/core";

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
  ignored: boolean;
}

export interface FileContent {
  content: string;
  binary: boolean;
  size: number;
}

export interface FsChange {
  paths: string[];
  overflow: boolean;
  git: boolean;
}

/** Typed wrappers around the Rust commands. */
export const fsApi = {
  listDir: (path: string) => invoke<DirEntry[]>("list_dir", { path }),
  listFiles: (root: string) => invoke<string[]>("list_files", { root }),
  readFile: (path: string) => invoke<FileContent>("read_file", { path }),
  writeFile: (path: string, content: string) => invoke<void>("write_file", { path, content }),
  createFile: (path: string) => invoke<void>("create_file", { path }),
  createDir: (path: string) => invoke<void>("create_dir", { path }),
  renamePath: (from: string, to: string) => invoke<void>("rename_path", { from, to }),
  deletePath: (path: string) => invoke<void>("delete_path", { path }),
  watchRoot: (path: string) => invoke<void>("watch_root", { path }),
  unwatchRoot: () => invoke<void>("unwatch_root"),
};

export interface GitFile {
  path: string;
  relPath: string;
  origRelPath: string | null;
  /** Staged status: ".", M, A, D, R, C, T. */
  index: string;
  /** Working tree status: ".", M, A, D, T or "?" (untracked). */
  worktree: string;
  conflict: boolean;
  conflictKind: string | null;
}

export interface GitStatus {
  isRepo: boolean;
  repoRoot: string;
  branch: string | null;
  detached: boolean;
  headOid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  hasRemote: boolean;
  operation: "merge" | "rebase" | "cherry-pick" | "revert" | null;
  files: GitFile[];
}

export interface GitBranch {
  name: string;
  current: boolean;
  remote: boolean;
}

export type GitRev = "HEAD" | "INDEX" | "BASE" | "OURS" | "THEIRS";

export const gitApi = {
  status: (root: string) => invoke<GitStatus>("git_status", { root }),
  init: (root: string) => invoke<void>("git_init", { root }),
  fileAt: (root: string, path: string, rev: GitRev) => invoke<string | null>("git_file_at", { root, path, rev }),
  stage: (root: string, paths: string[]) => invoke<void>("git_stage", { root, paths }),
  unstage: (root: string, paths: string[]) => invoke<void>("git_unstage", { root, paths }),
  discard: (root: string, tracked: string[], untracked: string[]) => invoke<void>("git_discard", { root, tracked, untracked }),
  commit: (root: string, message: string, amend: boolean) => invoke<void>("git_commit", { root, message, amend }),
  push: (root: string) => invoke<void>("git_push", { root }),
  pull: (root: string) => invoke<void>("git_pull", { root }),
  fetch: (root: string) => invoke<void>("git_fetch", { root }),
  operation: (root: string, action: "continue" | "abort") => invoke<void>("git_operation", { root, action }),
  branches: (root: string) => invoke<GitBranch[]>("git_branches", { root }),
  checkout: (root: string, branch: string, create: boolean) => invoke<void>("git_checkout", { root, branch, create }),
};

export const ptyApi = {
  spawn: (cwd: string, shell: string | null, cols: number, rows: number, onData: (data: string) => void) => {
    const channel = new Channel<string>();
    channel.onmessage = onData;
    return invoke<number>("pty_spawn", { cwd, shell, cols, rows, onData: channel });
  },
  write: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  resize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  kill: (id: number) => invoke<void>("pty_kill", { id }),
};

export const appApi = {
  initialFolder: () => invoke<string | null>("initial_folder"),
};

export const settingsApi = {
  load: () => invoke<unknown>("load_settings"),
  save: (settings: unknown) => invoke<void>("save_settings", { settings }),
  filePath: () => invoke<string>("settings_file_path"),
};

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}
