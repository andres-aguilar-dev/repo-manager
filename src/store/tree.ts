import { create } from "zustand";
import { fsApi, type DirEntry } from "../lib/ipc";
import { dirname, isInside } from "../lib/paths";

/** File explorer state: loaded directory listings and expanded folders. */
interface TreeState {
  root: string | null;
  children: Record<string, DirEntry[]>;
  expanded: Record<string, boolean>;
  /** Path being renamed, or the parent of a new file/folder being created. */
  editing: null | { mode: "rename"; path: string } | { mode: "new-file" | "new-folder"; parent: string };
  selected: string | null;

  reset(root: string): Promise<void>;
  load(dir: string): Promise<void>;
  toggle(dir: string): void;
  expand(dir: string): Promise<void>;
  collapseAll(): void;
  refresh(paths: string[] | "all"): Promise<void>;
  setEditing(editing: TreeState["editing"]): void;
  select(path: string | null): void;
  reveal(path: string): Promise<void>;
}

export const useTree = create<TreeState>((set, get) => ({
  root: null,
  children: {},
  expanded: {},
  editing: null,
  selected: null,

  async reset(root) {
    set({ root, children: {}, expanded: { [root]: true }, editing: null, selected: null });
    await get().load(root);
  },

  async load(dir) {
    try {
      const entries = await fsApi.listDir(dir);
      set((s) => ({ children: { ...s.children, [dir]: entries } }));
    } catch {
      // Folder no longer exists: forget it.
      set((s) => {
        const children = { ...s.children };
        delete children[dir];
        return { children };
      });
    }
  },

  toggle(dir) {
    const open = !get().expanded[dir];
    set((s) => ({ expanded: { ...s.expanded, [dir]: open } }));
    if (open && !get().children[dir]) get().load(dir);
  },

  async expand(dir) {
    set((s) => ({ expanded: { ...s.expanded, [dir]: true } }));
    if (!get().children[dir]) await get().load(dir);
  },

  collapseAll() {
    const { root } = get();
    set({ expanded: root ? { [root]: true } : {} });
  },

  async refresh(paths) {
    const { children } = get();
    const loaded = Object.keys(children);
    let dirs: string[];
    if (paths === "all") {
      dirs = loaded;
    } else {
      const wanted = new Set<string>();
      for (const p of paths) {
        wanted.add(dirname(p));
        if (children[p]) wanted.add(p);
      }
      dirs = loaded.filter((d) => wanted.has(d));
    }
    await Promise.all(dirs.map((d) => get().load(d)));
  },

  setEditing(editing) {
    set({ editing });
  },

  select(path) {
    set({ selected: path });
  },

  /** Expands every folder from the root down to `path` and selects it. */
  async reveal(path) {
    const { root } = get();
    if (!root || !isInside(root, path)) return;
    const chain: string[] = [];
    for (let d = dirname(path); isInside(root, d) && d !== root; d = dirname(d)) chain.unshift(d);
    for (const d of chain) await get().expand(d);
    set({ selected: path });
  },
}));
