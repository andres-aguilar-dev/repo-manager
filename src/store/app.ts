import { create } from "zustand";
import { message, open as openDialog } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import * as docs from "../lib/docs";
import { appApi, errorMessage, fsApi, settingsApi } from "../lib/ipc";
import { basename, dirname, isInside } from "../lib/paths";
import { isImagePath } from "../lib/images";
import { DEFAULT_SETTINGS, MAX_ZOOM_LEVEL, MIN_ZOOM_LEVEL, normalizeSettings, type Settings } from "../lib/settings";
import { useTree } from "./tree";

export interface FileTab {
  kind: "file";
  id: string;
  path: string;
  /** Preview tabs (single click) are replaced by the next preview, like VS Code. */
  preview: boolean;
  binary?: boolean;
  error?: string;
}

/** A git diff: working tree vs index (staged=false) or index vs HEAD (staged=true). */
export interface DiffTab {
  kind: "diff";
  id: string;
  path: string;
  staged: boolean;
  preview: boolean;
  binary?: boolean;
  error?: string;
}

/** All changes of a commit (against its first parent). */
export interface CommitTab {
  kind: "commit";
  id: string;
  /** Synthetic, never a real file: "commit:<hash>". */
  path: string;
  hash: string;
  /** Root of the repository the commit belongs to. */
  repo: string;
  title: string;
  preview: boolean;
  binary?: boolean;
  error?: string;
}

/** Every staged (or every unstaged) change of a repository, in one view. */
export interface ChangesTab {
  kind: "changes";
  id: string;
  /** Synthetic, never a real file: "changes:<repo>:<staged|wt>". */
  path: string;
  repo: string;
  staged: boolean;
  preview: boolean;
  binary?: boolean;
  error?: string;
}

export type Tab = FileTab | DiffTab | CommitTab | ChangesTab;

export const commitTabPath = (repo: string, hash: string) => `commit:${repo}:${hash}`;

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "error";
}

export type SidebarView = "files" | "git";
export type Modal = null | "settings" | "quickOpen" | "branches" | "history";

interface AppState {
  settings: Settings;
  settingsPath: string;
  root: string | null;
  recent: string[];
  sidebarVisible: boolean;
  sidebarView: SidebarView;
  panelVisible: boolean;
  tabs: Tab[];
  activeTabId: string | null;
  dirty: Record<string, boolean>;
  cursor: { line: number; column: number } | null;
  language: string;
  modal: Modal;
  toasts: Toast[];

  init(): Promise<void>;
  updateSettings(patch: Partial<Settings>): Promise<void>;
  /** +1 zooms in, -1 zooms out, 0 resets to 100%. */
  zoom(direction: 1 | -1 | 0): void;
  reloadSettings(): Promise<void>;
  openFolder(path?: string): Promise<void>;
  closeFolder(): Promise<void>;
  openFile(path: string, opts?: { preview?: boolean }): Promise<void>;
  /** File > Open File…: picks a file; with no folder open, opens its folder too. */
  pickFile(): Promise<void>;
  clearRecent(): void;
  openDiff(path: string, staged: boolean, opts?: { preview?: boolean }): void;
  openCommit(repo: string, hash: string, title: string, opts?: { preview?: boolean }): void;
  openChanges(repo: string, staged: boolean): void;
  pinTab(id: string): void;
  activateTab(id: string): void;
  cycleTab(delta: number): void;
  closeTab(id: string): Promise<boolean>;
  closeTabsForPath(path: string): void;
  saveActive(): Promise<void>;
  setSidebar(view: SidebarView): void;
  toggleSidebar(): void;
  togglePanel(force?: boolean): void;
  setModal(modal: Modal): void;
  setCursor(cursor: AppState["cursor"], language: string): void;
  toast(text: string, kind?: Toast["kind"]): void;
  dismissToast(id: number): void;
}

const LS = {
  recent: "rm.recent",
  lastRoot: "rm.lastRoot",
  layout: "rm.layout",
  session: (root: string) => `rm.session:${root}`,
};

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLS(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: nothing to persist.
  }
}

interface Session {
  files: string[];
  active: string | null;
}

let nextId = 1;
const tabId = () => `tab-${nextId++}`;
let toastId = 1;

/** Asks what to do with unsaved changes. Returns false if the user cancels. */
async function confirmUnsaved(paths: string[]): Promise<boolean> {
  const dirty = paths.filter((p) => docs.isDirty(p));
  if (dirty.length === 0) return true;
  const what =
    dirty.length === 1
      ? `Do you want to save the changes you made to ${basename(dirty[0])}?`
      : `Do you want to save the changes to ${dirty.length} files?`;
  const answer = await message(`${what}\n\nYour changes will be lost if you don't save them.`, {
    title: "Unsaved changes",
    kind: "warning",
    buttons: { yes: "Save", no: "Don't Save", cancel: "Cancel" },
  });
  if (answer === "Save" || answer === "Yes") {
    for (const p of dirty) await docs.saveDoc(p);
    return true;
  }
  return answer === "Don't Save" || answer === "No";
}

export const useApp = create<AppState>((set, get) => {
  const persistLayout = () => {
    const { sidebarVisible, sidebarView, panelVisible } = get();
    writeLS(LS.layout, { sidebarVisible, sidebarView, panelVisible });
  };

  const persistSession = () => {
    const { root, tabs, activeTabId } = get();
    if (!root) return;
    const files = tabs.filter((t) => t.kind === "file" && !t.preview).map((t) => t.path);
    const active = tabs.find((t) => t.id === activeTabId)?.path ?? null;
    writeLS(LS.session(root), { files, active } satisfies Session);
  };

  const setWindowTitle = (root: string | null) => {
    getCurrentWindow()
      .setTitle(root ? basename(root) : "Repo Manager")
      .catch(() => {});
  };

  const loadTab = async (tab: FileTab) => {
    if (isImagePath(tab.path)) return; // shown by ImageView, no text model
    try {
      const res = await docs.openDoc(tab.path);
      if (res.kind === "binary") {
        set((s) => ({ tabs: s.tabs.map((t) => (t.id === tab.id ? { ...t, binary: true } : t)) }));
      }
    } catch (e) {
      set((s) => ({ tabs: s.tabs.map((t) => (t.id === tab.id ? { ...t, error: errorMessage(e) } : t)) }));
    }
  };

  /** Inserts a new tab, reusing the current preview tab slot when possible. */
  const placeTab = (tab: Tab) => {
    const { tabs, activeTabId } = get();
    const next = [...tabs];
    const previewIdx = tab.preview ? next.findIndex((t) => t.preview && !docs.isDirty(t.path)) : -1;
    let replaced: Tab | undefined;
    if (previewIdx >= 0) {
      replaced = next[previewIdx];
      next[previewIdx] = tab;
    } else {
      const activeIdx = next.findIndex((t) => t.id === activeTabId);
      next.splice(activeIdx >= 0 ? activeIdx + 1 : next.length, 0, tab);
    }
    set({ tabs: next, activeTabId: tab.id });
    if (replaced) releaseDoc(replaced.path);
    persistSession();
  };

  /** Activates an existing tab, pinning it unless opened as preview. */
  const focusTab = (existing: Tab, preview: boolean) => {
    set((s) => ({
      activeTabId: existing.id,
      tabs: preview ? s.tabs : s.tabs.map((t) => (t.id === existing.id ? { ...t, preview: false } : t)),
    }));
    persistSession();
  };

  /** Disposes the model of `path` when no tab uses it anymore. */
  const releaseDoc = (path: string) => {
    // Deferred so editors showing the model are unmounted first (Monaco's diff
    // editor errors if its model is disposed while still attached).
    setTimeout(() => {
      if (!get().tabs.some((t) => t.path === path)) docs.closeDoc(path);
    }, 100);
  };

  docs.onDirtyChange((path, dirty) => {
    set((s) => {
      const next = { ...s.dirty };
      if (dirty) next[path] = true;
      else delete next[path];
      // Editing a preview tab keeps it open.
      const tabs = dirty ? s.tabs.map((t) => (t.path === path && t.preview ? { ...t, preview: false } : t)) : s.tabs;
      return { dirty: next, tabs };
    });
  });

  return {
    settings: DEFAULT_SETTINGS,
    settingsPath: "",
    root: null,
    recent: readLS<string[]>(LS.recent, []),
    ...readLS(LS.layout, { sidebarVisible: true, sidebarView: "files" as SidebarView, panelVisible: false }),
    tabs: [],
    activeTabId: null,
    dirty: {},
    cursor: null,
    language: "",
    modal: null,
    toasts: [],

    async init() {
      try {
        set({ settingsPath: await settingsApi.filePath() });
        await get().reloadSettings();
      } catch (e) {
        get().toast(errorMessage(e), "error");
      }
      const fromArgs = await appApi.initialFolder().catch(() => null);
      if (fromArgs) {
        await get().openFolder(fromArgs);
        return;
      }
      const last = localStorage.getItem(LS.lastRoot);
      if (last) {
        try {
          await fsApi.listDir(last);
          await get().openFolder(last);
        } catch {
          localStorage.removeItem(LS.lastRoot);
        }
      }
    },

    async updateSettings(patch) {
      const settings = { ...get().settings, ...patch };
      set({ settings });
      try {
        await settingsApi.save(settings);
        await docs.reloadChanged([get().settingsPath]);
      } catch (e) {
        get().toast(`Could not save settings: ${errorMessage(e)}`, "error");
      }
    },

    zoom(direction) {
      const current = get().settings.zoomLevel;
      const next = direction === 0 ? 0 : Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, Math.round(current) + direction));
      if (next !== current) get().updateSettings({ zoomLevel: next });
    },

    async reloadSettings() {
      try {
        const raw = await settingsApi.load();
        set({ settings: normalizeSettings(raw) });
        if (raw === null) await settingsApi.save(get().settings);
      } catch (e) {
        get().toast(errorMessage(e), "error");
      }
    },

    async openFolder(path) {
      let target = path;
      if (!target) {
        const picked = await openDialog({ directory: true, multiple: false, title: "Open Folder" });
        if (typeof picked !== "string") return;
        target = picked;
      }
      const { root, tabs } = get();
      if (root === target) return;
      if (!(await confirmUnsaved(tabs.map((t) => t.path)))) return;

      persistSession();
      const recent = [target, ...get().recent.filter((r) => r !== target)].slice(0, 12);
      writeLS(LS.recent, recent);
      localStorage.setItem(LS.lastRoot, target);
      const oldDocs = docs.openPaths();
      set({ root: target, recent, tabs: [], activeTabId: null, dirty: {}, cursor: null, language: "" });
      setTimeout(() => oldDocs.forEach((p) => docs.closeDoc(p)), 100);
      setWindowTitle(target);
      useTree.getState().reset(target);
      fsApi.watchRoot(target).catch((e) => get().toast(`File watching unavailable: ${errorMessage(e)}`, "error"));

      // Restore the files that were open last time.
      const session = readLS<Session>(LS.session(target), { files: [], active: null });
      for (const file of session.files) {
        if (isInside(target, file)) await get().openFile(file, { preview: false });
      }
      const active = get().tabs.find((t) => t.path === session.active);
      if (active) set({ activeTabId: active.id });
    },

    async closeFolder() {
      const { tabs } = get();
      if (!(await confirmUnsaved(tabs.map((t) => t.path)))) return;
      persistSession();
      localStorage.removeItem(LS.lastRoot);
      await fsApi.unwatchRoot().catch(() => {});
      const oldDocs = docs.openPaths();
      set({ root: null, tabs: [], activeTabId: null, dirty: {} });
      setTimeout(() => oldDocs.forEach((p) => docs.closeDoc(p)), 100);
      setWindowTitle(null);
    },

    async openFile(path, opts = {}) {
      const preview = opts.preview ?? true;
      const existing = get().tabs.find((t) => t.kind === "file" && t.path === path);
      if (existing) return focusTab(existing, preview);
      const tab: FileTab = { kind: "file", id: tabId(), path, preview };
      placeTab(tab);
      await loadTab(tab);
    },

    async pickFile() {
      const picked = await openDialog({ directory: false, multiple: false, title: "Open File" });
      if (typeof picked !== "string") return;
      if (!get().root) await get().openFolder(dirname(picked));
      await get().openFile(picked, { preview: false });
    },

    clearRecent() {
      const root = get().root;
      const recent = root ? [root] : [];
      writeLS(LS.recent, recent);
      set({ recent });
    },

    openDiff(path, staged, opts = {}) {
      const preview = opts.preview ?? true;
      const existing = get().tabs.find((t) => t.kind === "diff" && t.path === path && t.staged === staged);
      if (existing) return focusTab(existing, preview);
      placeTab({ kind: "diff", id: tabId(), path, staged, preview });
    },

    openCommit(repo, hash, title, opts = {}) {
      const preview = opts.preview ?? true;
      const existing = get().tabs.find((t) => t.kind === "commit" && t.hash === hash && t.repo === repo);
      if (existing) return focusTab(existing, preview);
      placeTab({ kind: "commit", id: tabId(), path: commitTabPath(repo, hash), hash, repo, title, preview });
    },

    openChanges(repo, staged) {
      const existing = get().tabs.find((t) => t.kind === "changes" && t.repo === repo && t.staged === staged);
      if (existing) return focusTab(existing, false);
      placeTab({ kind: "changes", id: tabId(), path: `changes:${repo}:${staged ? "staged" : "wt"}`, repo, staged, preview: false });
    },

    pinTab(id) {
      set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, preview: false } : t)) }));
      persistSession();
    },

    activateTab(id) {
      set({ activeTabId: id });
      persistSession();
    },

    cycleTab(delta) {
      const { tabs, activeTabId } = get();
      if (tabs.length < 2) return;
      const i = tabs.findIndex((t) => t.id === activeTabId);
      const next = tabs[(i + delta + tabs.length) % tabs.length];
      set({ activeTabId: next.id });
    },

    async closeTab(id) {
      const { tabs } = get();
      const tab = tabs.find((t) => t.id === id);
      if (!tab) return true;
      const lastForPath = tabs.filter((t) => t.path === tab.path).length === 1;
      if (lastForPath && !(await confirmUnsaved([tab.path]))) return false;

      const s = get();
      const idx = s.tabs.findIndex((t) => t.id === id);
      const remaining = s.tabs.filter((t) => t.id !== id);
      let activeTabId = s.activeTabId;
      if (activeTabId === id) {
        activeTabId = remaining[Math.min(idx, remaining.length - 1)]?.id ?? null;
      }
      set({ tabs: remaining, activeTabId });
      if (lastForPath) {
        if (docs.isDirty(tab.path)) await docs.revertDoc(tab.path).catch(() => {});
        releaseDoc(tab.path);
      }
      persistSession();
      return true;
    },

    closeTabsForPath(path) {
      const { tabs, activeTabId } = get();
      const remaining = tabs.filter((t) => !isInside(path, t.path));
      if (remaining.length === tabs.length) return;
      const removed = tabs.filter((t) => isInside(path, t.path));
      const active = remaining.some((t) => t.id === activeTabId) ? activeTabId : (remaining[remaining.length - 1]?.id ?? null);
      set({ tabs: remaining, activeTabId: active });
      for (const t of removed) releaseDoc(t.path);
      persistSession();
    },

    async saveActive() {
      const { tabs, activeTabId, settingsPath } = get();
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || tab.kind === "commit" || tab.kind === "changes" || tab.binary || (tab.kind === "diff" && tab.staged)) return;
      try {
        if (!(await docs.saveDoc(tab.path))) return;
        if (tab.preview) get().pinTab(tab.id);
        if (tab.path === settingsPath) await get().reloadSettings();
      } catch (e) {
        get().toast(`Could not save ${basename(tab.path)}: ${errorMessage(e)}`, "error");
      }
    },

    setSidebar(view) {
      const { sidebarVisible, sidebarView } = get();
      if (sidebarVisible && sidebarView === view) return;
      set({ sidebarView: view, sidebarVisible: true });
      persistLayout();
    },

    toggleSidebar() {
      set((s) => ({ sidebarVisible: !s.sidebarVisible }));
      persistLayout();
    },

    togglePanel(force) {
      set((s) => ({ panelVisible: force ?? !s.panelVisible }));
      persistLayout();
    },

    setModal(modal) {
      set({ modal });
    },

    setCursor(cursor, language) {
      set({ cursor, language });
    },

    toast(text, kind = "info") {
      const id = toastId++;
      set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
      setTimeout(() => get().dismissToast(id), kind === "error" ? 7000 : 3500);
    },

    dismissToast(id) {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
  };
});

/** The tab currently shown in the editor area. */
export function useActiveTab(): Tab | undefined {
  return useApp((s) => s.tabs.find((t) => t.id === s.activeTabId));
}
