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
  /** A changed path is not ignored by git. */
  worktree: boolean;
}

/** Typed wrappers around the Rust commands. */
export const fsApi = {
  listDir: (path: string) => invoke<DirEntry[]>("list_dir", { path }),
  listFiles: (root: string) => invoke<string[]>("list_files", { root }),
  readFile: (path: string) => invoke<FileContent>("read_file", { path }),
  /** Raw bytes of a file (images). */
  readBytes: (path: string) => invoke<ArrayBuffer>("read_bytes", { path }),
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
  /** Blob in HEAD (the original path for renames), if any. */
  headOid: string | null;
  /** Blob in the index, if any. */
  indexOid: string | null;
}

/** A blob read by id: `content` is null when missing, binary or too large. */
export interface GitBlob {
  content: string | null;
  binary: boolean;
  tooLarge: boolean;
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

/** A named revision or a commit hash. */
export type GitRev = "HEAD" | "INDEX" | "BASE" | "OURS" | "THEIRS" | (string & {});

/** local: not pushed yet; remote: fetched but not pulled yet; synced: in both. */
export type CommitSync = "local" | "remote" | "synced";

export interface CommitSummary {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  /** Author date in seconds since the epoch. */
  date: number;
  subject: string;
  /** "HEAD -> main", "origin/main", "tag: v1"... */
  refs: string[];
  sync: CommitSync;
}

export interface GitLog {
  commits: CommitSummary[];
  hasMore: boolean;
  upstream: string | null;
  hasRemote: boolean;
}

export interface CommitFile {
  /** Relative to the repository root. */
  path: string;
  oldPath: string | null;
  /** A, M, D, R, C or T. */
  status: string;
  /** null for binary files. */
  additions: number | null;
  deletions: number | null;
}

export interface CommitDetails {
  hash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: number;
  committerName: string;
  committerEmail: string;
  committerDate: number;
  refs: string[];
  subject: string;
  body: string;
  files: CommitFile[];
  sync: CommitSync;
  upstream: string | null;
}

export const gitApi = {
  status: (root: string) => invoke<GitStatus>("git_status", { root }),
  init: (root: string) => invoke<void>("git_init", { root }),
  fileAt: (root: string, path: string, rev: GitRev) => invoke<string | null>("git_file_at", { root, path, rev }),
  /** Raw bytes of a file at a revision; empty when it does not exist there. */
  fileBytes: (root: string, path: string, rev: GitRev) => invoke<ArrayBuffer>("git_file_bytes", { root, path, rev }),
  blobs: (root: string, oids: string[]) => invoke<GitBlob[]>("git_blobs", { root, oids }),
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
  findRepos: (root: string) => invoke<string[]>("git_find_repos", { root }),
  log: (root: string, skip: number, limit: number, query = "") => invoke<GitLog>("git_log", { root, skip, limit, query }),
  commitDetails: (root: string, hash: string) => invoke<CommitDetails>("git_commit_details", { root, hash }),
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
  setRecentMenu: (recent: string[]) => invoke<void>("set_recent_menu", { recent }),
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
