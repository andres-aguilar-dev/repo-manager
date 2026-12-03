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

function buildDecorations(statuses: GitStatus[], appRoot: string | null): Map<string, Decoration> {
  const map = new Map<string, Decoration>();
  const folderKind = new Map<string, ChangeKind>();
  for (const status of statuses) {
    if (!status.isRepo) continue;
    // Folders are marked up to the repository root, or up to the open folder
    // for repositories nested inside it.
    const stop = appRoot && !isInside(status.repoRoot, appRoot) ? appRoot : status.repoRoot;
    for (const file of status.files) {
      const unstaged = file.worktree !== ".";
      const { letter, kind } = fileBadge(file, !unstaged && !file.conflict);
      map.set(file.path, { color: KIND_COLOR[kind], badge: letter });
      if (kind === "deleted") continue;
      for (let d = dirname(file.path); isInside(stop, d) && d !== stop; d = dirname(d)) {
        const prev = folderKind.get(d);
        if (!prev || PRIORITY[kind] > PRIORITY[prev]) folderKind.set(d, kind);
      }
    }
  }
  for (const [dir, kind] of folderKind) map.set(dir, { color: KIND_COLOR[kind], badge: "•" });
  return map;
}

interface GitState {
  /** Repositories in the open folder: the one containing it and nested ones. */
  repos: string[];
  /** Status of every repository, by root. */
  statuses: Record<string, GitStatus>;
  /** The repository the panel works on (commit box, branch, history...). */
  current: string | null;
  /** Status of the current repository. */
  status: GitStatus | null;
  /** False until the first search for repositories finishes. */
  discovered: boolean;
  decorations: Map<string, Decoration>;
  /** Increments when any repository's status changes, so views can reload. */
  version: number;
  /** Increments when a changed file is written on disk (see `touchStamp`). */
  touchVersion: number;
  busy: string | null;
  message: string;
  amend: boolean;

  refresh(): Promise<void>;
  /** `rediscover` also looks for added or removed repositories. */
  scheduleRefresh(rediscover?: boolean): void;
  reset(): void;
  discover(): Promise<void>;
  selectRepo(repo: string): void;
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
const selectedKey = (appRoot: string) => `rm.gitRepo:${appRoot}`;

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let rediscoverPending = false;
let refreshing = false;
let refreshAgain = false;
/** Status of the last refresh, to skip updates when nothing changed. */
let lastStatuses = "";
/** Something in a `.git` folder changed (refs, tags...): bump `version` anyway. */
let gitChanged = false;

/** Per changed file, how many times it was written since it appeared. */
const touches = new Map<string, number>();
let touchEpoch = 0;

/**
 * Records writes to working-tree files. Only files with git changes are
 * tracked: the others have no diff open, and a new one loads fresh anyway.
 */
export function touchPaths(paths: string[] | "all") {
  const { statuses } = useGit.getState();
  if (paths === "all") {
    touchEpoch++;
  } else {
    const changed = new Set(Object.values(statuses).flatMap((s) => s.files.map((f) => f.path)));
    paths = paths.filter((p) => changed.has(p));
    if (!paths.length) return;
    for (const p of paths) touches.set(p, (touches.get(p) ?? 0) + 1);
  }
  useGit.setState((s) => ({ touchVersion: s.touchVersion + 1 }));
}

/** Changes whenever the working-tree file at `path` is written. */
export function touchStamp(path: string): string {
  return `${touchEpoch}.${touches.get(path) ?? 0}`;
}

/** The repository containing `path` (the innermost one for nested repositories). */
export function repoFor(path: string): string | null {
  let best: string | null = null;
  for (const repo of useGit.getState().repos) {
    if (isInside(repo, path) && (!best || repo.length > best.length)) best = repo;
  }
  return best;
}

/** Git status of a file in whichever repository it belongs to. */
export function fileStatus(statuses: Record<string, GitStatus>, path: string): GitFile | undefined {
  const repo = repoFor(path);
  return repo ? statuses[repo]?.files.find((f) => f.path === path) : undefined;
}

export const useGit = create<GitState>((set, get) => {
  const root = () => get().current;

  /** Runs a git action with a busy label, shows errors and refreshes after. */
  const action = async (label: string, fn: (root: string) => Promise<void>, repo?: string | null): Promise<boolean> => {
    const r = repo ?? root();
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

  /**
   * Repository the files come from. Files listed by the current repository
   * stay there (a nested repository shows up in its parent as an untracked
   * folder); otherwise the innermost repository containing them.
   */
  const repoOf = (files: GitFile[]) => {
    const { current, statuses } = get();
    if (current && files.every((f) => statuses[current]?.files.some((x) => x.path === f.path))) return current;
    return (files[0] ? repoFor(files[0].path) : null) ?? current;
  };

  return {
    repos: [],
    statuses: {},
    current: null,
    status: null,
    discovered: false,
    decorations: new Map(),
    version: 0,
    touchVersion: 0,
    busy: null,
    message: "",
    amend: false,

    async refresh() {
      const appRoot = useApp.getState().root;
      const repos = get().repos;
      if (!appRoot) return;
      if (refreshing) {
        refreshAgain = true;
        return;
      }
      refreshing = true;
      try {
        const results = await Promise.all(
          repos.map((r) =>
            gitApi.status(r).catch((e) => {
              console.warn("git status failed", r, e);
              return null;
            }),
          ),
        );
        if (useApp.getState().root !== appRoot || get().repos !== repos) return;
        const statuses: Record<string, GitStatus> = {};
        repos.forEach((r, i) => {
          const status = results[i];
          if (status?.isRepo) statuses[r] = status;
        });
        const key = JSON.stringify(statuses);
        if (key === lastStatuses && !gitChanged) return;
        lastStatuses = key;
        gitChanged = false;
        const paths = new Set(Object.values(statuses).flatMap((s) => s.files.map((f) => f.path)));
        for (const p of touches.keys()) if (!paths.has(p)) touches.delete(p);
        set((s) => ({
          statuses,
          status: s.current ? (statuses[s.current] ?? null) : null,
          decorations: buildDecorations(Object.values(statuses), appRoot),
          version: s.version + 1,
        }));
      } finally {
        refreshing = false;
        if (refreshAgain) {
          refreshAgain = false;
          get().scheduleRefresh();
        }
      }
    },

    scheduleRefresh(rediscover = false) {
      rediscoverPending ||= rediscover;
      gitChanged ||= rediscover;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (rediscoverPending) {
          rediscoverPending = false;
          get().discover();
        } else {
          get().refresh();
        }
      }, 250);
    },

    async discover() {
      const appRoot = useApp.getState().root;
      if (!appRoot) return;
      let repos: string[];
      try {
        repos = await gitApi.findRepos(appRoot);
      } catch (e) {
        console.warn("git repository search failed", e);
        repos = [];
      }
      if (useApp.getState().root !== appRoot) return;
      const same = repos.length === get().repos.length && repos.every((r, i) => r === get().repos[i]);
      if (!same) {
        // Keep the selection if it still exists, else the remembered one, else the first.
        const remembered = localStorage.getItem(selectedKey(appRoot));
        const current = [get().current, remembered].find((r): r is string => !!r && repos.includes(r)) ?? repos[0] ?? null;
        set({ repos, discovered: true });
        if (current !== get().current) get().selectRepo(current ?? "");
      } else {
        set({ discovered: true });
      }
      await get().refresh();
    },

    selectRepo(repo) {
      const appRoot = useApp.getState().root;
      const current = repo && get().repos.includes(repo) ? repo : null;
      set((s) => ({
        current,
        status: current ? (s.statuses[current] ?? null) : null,
        message: current ? (localStorage.getItem(draftKey(current)) ?? "") : "",
        amend: false,
        version: s.version + 1,
      }));
      if (appRoot && current) {
        try {
          localStorage.setItem(selectedKey(appRoot), current);
        } catch {
          // Not remembered.
        }
      }
    },

    reset() {
      lastStatuses = "";
      touches.clear();
      set({
        repos: [],
        statuses: {},
        current: null,
        status: null,
        discovered: false,
        decorations: new Map(),
        message: "",
        amend: false,
      });
      get().discover();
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
      const appRoot = useApp.getState().root;
      if (!appRoot) return;
      const ok = await action("Initializing…", (r) => gitApi.init(r), appRoot);
      if (ok) await get().discover();
    },

    async stage(files) {
      await action("Staging…", (r) => gitApi.stage(r, files.map((f) => f.path)), repoOf(files));
    },

    async unstage(files) {
      await action("Unstaging…", (r) => gitApi.unstage(r, files.map((f) => f.path)), repoOf(files));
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
      await action(
        "Discarding…",
        (r) =>
          gitApi.discard(
            r,
            tracked.map((f) => f.path),
            untracked.map((f) => f.path),
          ),
        repoOf(files),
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
