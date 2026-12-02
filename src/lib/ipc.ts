import { invoke } from "@tauri-apps/api/core";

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
