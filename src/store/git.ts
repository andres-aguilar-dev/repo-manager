import { create } from "zustand";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { errorMessage, gitApi, type GitFile, type GitStatus } from "../lib/ipc";
import { basename, dirname, isInside } from "../lib/paths";
import * as docs from "../lib/docs";
import { useApp } from "./app";

export interface GitGroups {
  conflicts: GitFile[];
  staged: GitFile[];
  changes: GitFile[];
}

export function groupFiles(status: GitStatus | null): GitGroups {
  const files = status?.files ?? [];
  return {
    conflicts: files.filter((f) => f.conflict),
    staged: files.filter((f) => !f.conflict && f.index !== "."),
    changes: files.filter((f) => !f.conflict && f.worktree !== "."),
  };
}

export type ChangeKind = "conflict" | "added" | "modified" | "deleted" | "renamed";

/** Letter and color used for a file in a group, like VS Code. */
export function fileBadge(file: GitFile, staged: boolean): { letter: string; kind: ChangeKind } {
  if (file.conflict) return { letter: "!", kind: "conflict" };
  const code = staged ? file.index : file.worktree;
  switch (code) {
    case "?":
      return { letter: "U", kind: "added" };
    case "A":
      return { letter: "A", kind: "added" };
    case "D":
      return { letter: "D", kind: "deleted" };
    case "R":
      return { letter: "R", kind: "renamed" };
    case "C":
      return { letter: "C", kind: "added" };
    case "T":
      return { letter: "T", kind: "modified" };
    default:
      return { letter: "M", kind: "modified" };
  }
}

export const KIND_COLOR: Record<ChangeKind, string> = {
  conflict: "var(--git-conflict)",
  added: "var(--git-added)",
  modified: "var(--git-modified)",
  deleted: "var(--git-deleted)",
  renamed: "var(--git-added)",
};

const PRIORITY: Record<ChangeKind, number> = { conflict: 4, deleted: 1, modified: 2, added: 3, renamed: 3 };

interface Decoration {
  color: string;
  badge?: string;
}

function buildDecorations(status: GitStatus | null): Map<string, Decoration> {
  const map = new Map<string, Decoration>();
  if (!status?.isRepo) return map;
  const folderKind = new Map<string, ChangeKind>();
  for (const file of status.files) {
    const unstaged = file.worktree !== ".";
    const { letter, kind } = fileBadge(file, !unstaged && !file.conflict);
    map.set(file.path, { color: KIND_COLOR[kind], badge: letter });
    if (kind === "deleted") continue;
    for (let d = dirname(file.path); isInside(status.repoRoot, d) && d !== status.repoRoot; d = dirname(d)) {
      const prev = folderKind.get(d);
      if (!prev || PRIORITY[kind] > PRIORITY[prev]) folderKind.set(d, kind);
    }
  }
  for (const [dir, kind] of folderKind) map.set(dir, { color: KIND_COLOR[kind], badge: "•" });
  return map;
}

interface GitState {
  status: GitStatus | null;
  decorations: Map<string, Decoration>;
  /** Increments after every refresh so diff views can reload. */
  version: number;
  busy: string | null;
  message: string;
  amend: boolean;

  refresh(): Promise<void>;
  scheduleRefresh(): void;
  reset(): void;
  setMessage(message: string): void;
  setAmend(amend: boolean): void;
  init(): Promise<void>;
  stage(files: GitFile[]): Promise<void>;
  unstage(files: GitFile[]): Promise<void>;
  discard(files: GitFile[]): Promise<void>;
  commit(): Promise<void>;
  push(): Promise<void>;
  pull(): Promise<void>;
  fetch(): Promise<void>;
  sync(): Promise<void>;
  operation(action: "continue" | "abort"): Promise<void>;
  checkout(branch: string, create: boolean): Promise<void>;
}

const draftKey = (root: string) => `rm.commitDraft:${root}`;

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshing = false;
let refreshAgain = false;

export const useGit = create<GitState>((set, get) => {
  const root = () => useApp.getState().root;

  /** Runs a git action with a busy label, shows errors and refreshes after. */
  const action = async (label: string, fn: (root: string) => Promise<void>): Promise<boolean> => {
    const r = root();
    if (!r || get().busy) return false;
    set({ busy: label });
    try {
      await fn(r);
      return true;
    } catch (e) {
      await message(errorMessage(e), { title: `Git: ${label.replace(/…$/, "")} failed`, kind: "error" });
      return false;
    } finally {
      set({ busy: null });
      await get().refresh();
      docs.reloadChanged("all");
    }
  };

  return {
    status: null,
    decorations: new Map(),
    version: 0,
    busy: null,
    message: "",
    amend: false,

    async refresh() {
      const r = root();
      if (!r) return;
      if (refreshing) {
        refreshAgain = true;
        return;
      }
      refreshing = true;
      try {
        const status = await gitApi.status(r);
        if (root() === r) set((s) => ({ status, decorations: buildDecorations(status), version: s.version + 1 }));
      } catch (e) {
        set({ status: null, decorations: new Map() });
        console.warn("git status failed", e);
      } finally {
        refreshing = false;
        if (refreshAgain) {
          refreshAgain = false;
          get().scheduleRefresh();
        }
      }
    },

    scheduleRefresh() {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => get().refresh(), 250);
    },

    reset() {
      const r = root();
      set({
        status: null,
        decorations: new Map(),
        message: r ? (localStorage.getItem(draftKey(r)) ?? "") : "",
        amend: false,
      });
      get().refresh();
    },

    setMessage(msg) {
      set({ message: msg });
      const r = root();
      if (r) localStorage.setItem(draftKey(r), msg);
    },

    setAmend(amend) {
      set({ amend });
    },

    async init() {
      await action("Initializing…", (r) => gitApi.init(r));
    },

    async stage(files) {
      await action("Staging…", (r) => gitApi.stage(r, files.map((f) => f.path)));
    },

    async unstage(files) {
      await action("Unstaging…", (r) => gitApi.unstage(r, files.map((f) => f.path)));
    },

    async discard(files) {
      if (files.length === 0) return;
      const untracked = files.filter((f) => f.worktree === "?");
      const tracked = files.filter((f) => f.worktree !== "?");
      const what = files.length === 1 ? `"${basename(files[0].path)}"` : `${files.length} files`;
      const detail =
        untracked.length > 0
          ? "Untracked files will be moved to the Trash. Changes in tracked files cannot be undone."
          : "This cannot be undone.";
      const ok = await ask(`Discard changes in ${what}?\n\n${detail}`, { title: "Discard changes", kind: "warning" });
      if (!ok) return;
      await action("Discarding…", (r) =>
        gitApi.discard(
          r,
          tracked.map((f) => f.path),
          untracked.map((f) => f.path),
        ),
      );
      for (const f of untracked) useApp.getState().closeTabsForPath(f.path);
    },

    async commit() {
      const { status, amend } = get();
      if (!status?.isRepo || get().busy) return;
      const msg = get().message.trim();
      const groups = groupFiles(status);
      const op = status.operation;

      if (groups.conflicts.length > 0) {
        await message("Resolve all merge conflicts before committing.", { title: "Commit", kind: "warning" });
        return;
      }
      if (!msg && !amend && !op) {
        useApp.getState().toast("Write a commit message first.");
        return;
      }

      // Unsaved editors inside the repo would be left out of the commit.
      const dirty = docs.openPaths().filter((p) => docs.isDirty(p) && isInside(status.repoRoot, p));
      if (dirty.length > 0) {
        const answer = await message(`${dirty.length} file(s) have unsaved changes. Save them before committing?`, {
          title: "Commit",
          kind: "warning",
          buttons: { yes: "Save All & Commit", no: "Commit Anyway", cancel: "Cancel" },
        });
        if (answer === "Save All & Commit" || answer === "Yes") {
          for (const p of dirty) await docs.saveDoc(p);
          await get().refresh();
        } else if (answer !== "Commit Anyway" && answer !== "No") {
          return;
        }
      }

      const current = groupFiles(get().status);
      const stageAll = current.staged.length === 0 && !amend && !op;
      if (stageAll && current.changes.length === 0) {
        useApp.getState().toast("There are no changes to commit.");
        return;
      }

      const ok = await action("Committing…", async (r) => {
        if (stageAll) await gitApi.stage(r, current.changes.map((f) => f.path));
        if (op && op !== "merge") await gitApi.operation(r, "continue");
        else await gitApi.commit(r, msg, amend);
      });
      if (ok) {
        get().setMessage("");
        set({ amend: false });
      }
    },

    async push() {
      await action("Pushing…", (r) => gitApi.push(r));
    },

    async pull() {
      await action("Pulling…", (r) => gitApi.pull(r));
    },

    async fetch() {
      await action("Fetching…", (r) => gitApi.fetch(r));
    },

    async sync() {
      await action("Syncing…", async (r) => {
        await gitApi.pull(r);
        await gitApi.push(r);
      });
    },

    async operation(act) {
      const op = get().status?.operation ?? "merge";
      if (act === "abort") {
        const ok = await ask(`Abort the ${op}? Your working tree will go back to how it was before it started.`, {
          title: `Abort ${op}`,
          kind: "warning",
        });
        if (!ok) return;
      }
      await action(act === "abort" ? "Aborting…" : "Continuing…", (r) => gitApi.operation(r, act));
    },

    async checkout(branch, createBranch) {
      await action(createBranch ? "Creating branch…" : "Switching branch…", (r) => gitApi.checkout(r, branch, createBranch));
    },
  };
});
