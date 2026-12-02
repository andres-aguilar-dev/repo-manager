import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { useApp, useActiveTab } from "../store/app";
import { useTree } from "../store/tree";
import { errorMessage, fsApi, type DirEntry } from "../lib/ipc";
import { basename, dirname, isInside, join, relative } from "../lib/paths";
import * as docs from "../lib/docs";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { ChevronDownIcon, ChevronRightIcon, FileTypeIcon, FolderIcon, FolderOpenIcon } from "./Icons";

export interface TreeDecoration {
  color: string;
  badge?: string;
}

/** Git status colors for files and folders, provided by the git panel. */
export type DecorationFn = (path: string, isDir: boolean) => TreeDecoration | undefined;

type Row =
  | { kind: "entry"; entry: DirEntry; depth: number }
  | { kind: "input"; parent: string; depth: number; mode: "new-file" | "new-folder" };

function flatten(
  dir: string,
  depth: number,
  children: Record<string, DirEntry[]>,
  expanded: Record<string, boolean>,
  editing: ReturnType<typeof useTree.getState>["editing"],
  out: Row[],
) {
  if (editing && editing.mode !== "rename" && editing.parent === dir) {
    out.push({ kind: "input", parent: dir, depth, mode: editing.mode });
  }
  for (const entry of children[dir] ?? []) {
    out.push({ kind: "entry", entry, depth });
    if (entry.isDir && expanded[entry.path]) flatten(entry.path, depth + 1, children, expanded, editing, out);
  }
}

function anyDirtyInside(path: string): boolean {
  return docs.openPaths().some((p) => isInside(path, p) && docs.isDirty(p));
}

export function FileTree({ decorate }: { decorate?: DecorationFn }) {
  const root = useTree((s) => s.root);
  const children = useTree((s) => s.children);
  const expanded = useTree((s) => s.expanded);
  const editing = useTree((s) => s.editing);
  const selected = useTree((s) => s.selected);
  const activeTab = useActiveTab();
  const containerRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const out: Row[] = [];
    if (root) flatten(root, 0, children, expanded, editing, out);
    return out;
  }, [root, children, expanded, editing]);

  // Follow the active editor in the tree, like VS Code.
  const activePath = activeTab?.kind === "commit" || activeTab?.kind === "changes" ? undefined : activeTab?.path;
  useEffect(() => {
    if (activePath) useTree.getState().reveal(activePath);
  }, [activePath]);

  useEffect(() => {
    if (!selected) return;
    const el = containerRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(selected)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selected, rows]);

  if (!root) return null;

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (editing) return;
    const entries = rows.filter((r): r is Extract<Row, { kind: "entry" }> => r.kind === "entry");
    const idx = entries.findIndex((r) => r.entry.path === selected);
    const current = entries[idx]?.entry;
    const tree = useTree.getState();
    switch (e.key) {
      case "ArrowDown":
        tree.select(entries[Math.min(idx + 1, entries.length - 1)]?.entry.path ?? null);
        break;
      case "ArrowUp":
        tree.select(entries[Math.max(idx - 1, 0)]?.entry.path ?? null);
        break;
      case "ArrowRight":
        if (current?.isDir && !expanded[current.path]) tree.toggle(current.path);
        break;
      case "ArrowLeft":
        if (current?.isDir && expanded[current.path]) tree.toggle(current.path);
        else if (current && dirname(current.path) !== root) tree.select(dirname(current.path));
        break;
      case "Enter":
        if (!current) break;
        if (current.isDir) tree.toggle(current.path);
        else useApp.getState().openFile(current.path, { preview: false });
        break;
      case "F2":
        if (current) tree.setEditing({ mode: "rename", path: current.path });
        break;
      case "Backspace":
      case "Delete":
        if (current && (e.metaKey || e.key === "Delete")) deleteEntry(current);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div className="tree" ref={containerRef} tabIndex={0} onKeyDown={onKeyDown}>
      {rows.map((row) =>
        row.kind === "input" ? (
          <NameInput
            key={`input-${row.parent}`}
            depth={row.depth}
            icon={row.mode === "new-folder" ? "folder" : "file"}
            initial=""
            onCommit={(name) => createEntry(row.parent, name, row.mode)}
          />
        ) : editing?.mode === "rename" && editing.path === row.entry.path ? (
          <NameInput
            key={`rename-${row.entry.path}`}
            depth={row.depth}
            icon={row.entry.isDir ? "folder" : "file"}
            initial={row.entry.name}
            onCommit={(name) => renameEntry(row.entry, name)}
          />
        ) : (
          <TreeRow
            key={row.entry.path}
            entry={row.entry}
            depth={row.depth}
            open={!!expanded[row.entry.path]}
            selected={selected === row.entry.path}
            active={activePath === row.entry.path}
            decoration={decorate?.(row.entry.path, row.entry.isDir)}
          />
        ),
      )}
    </div>
  );
}

function TreeRow(props: {
  entry: DirEntry;
  depth: number;
  open: boolean;
  selected: boolean;
  active: boolean;
  decoration?: TreeDecoration;
}) {
  const { entry, depth, open, selected, active, decoration } = props;
  const showMenu = useContextMenu((s) => s.show);

  const onClick = () => {
    const tree = useTree.getState();
    tree.select(entry.path);
    if (entry.isDir) tree.toggle(entry.path);
    else useApp.getState().openFile(entry.path, { preview: true });
  };

  const onDoubleClick = () => {
    if (!entry.isDir) useApp.getState().openFile(entry.path, { preview: false });
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    useTree.getState().select(entry.path);
    showMenu(e.clientX, e.clientY, entryMenu(entry));
  };

  return (
    <div
      className={"tree-row" + (selected ? " selected" : "") + (active ? " active" : "") + (entry.ignored ? " ignored" : "")}
      style={{ paddingLeft: 8 + depth * 12 }}
      data-path={entry.path}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      title={entry.path}
    >
      <span className="tree-chevron">
        {entry.isDir ? open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} /> : null}
      </span>
      {entry.isDir ? (
        open ? (
          <FolderOpenIcon size={15} className="tree-folder" />
        ) : (
          <FolderIcon size={15} className="tree-folder" />
        )
      ) : (
        <FileTypeIcon name={entry.name} />
      )}
      <span className="tree-name" style={decoration ? { color: decoration.color } : undefined}>
        {entry.name}
      </span>
      {decoration?.badge && (
        <span className="tree-badge" style={{ color: decoration.color }}>
          {decoration.badge}
        </span>
      )}
    </div>
  );
}

function NameInput(props: { depth: number; icon: "file" | "folder"; initial: string; onCommit(name: string): void }) {
  const [value, setValue] = useState(props.initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    input.focus();
    const dot = props.initial.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : props.initial.length);
  }, [props.initial]);

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = value.trim();
    if (commit && name && name !== props.initial) props.onCommit(name);
    else useTree.getState().setEditing(null);
  };

  return (
    <div className="tree-row editing" style={{ paddingLeft: 8 + props.depth * 12 }}>
      <span className="tree-chevron" />
      {props.icon === "folder" ? <FolderIcon size={15} className="tree-folder" /> : <FileTypeIcon name={value} />}
      <input
        ref={ref}
        className="tree-input"
        value={value}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(true);
          if (e.key === "Escape") finish(false);
        }}
        onBlur={() => finish(true)}
      />
    </div>
  );
}

// ---- Actions ---------------------------------------------------------------

function toastError(e: unknown) {
  useApp.getState().toast(errorMessage(e), "error");
}

export async function startCreate(parent: string, mode: "new-file" | "new-folder") {
  const tree = useTree.getState();
  if (parent !== tree.root) await tree.expand(parent);
  tree.setEditing({ mode, parent });
}

async function createEntry(parent: string, name: string, mode: "new-file" | "new-folder") {
  const tree = useTree.getState();
  tree.setEditing(null);
  const path = join(parent, name);
  try {
    if (mode === "new-folder") await fsApi.createDir(path);
    else await fsApi.createFile(path);
    await tree.load(dirname(path));
    tree.select(path);
    if (mode === "new-file") await useApp.getState().openFile(path, { preview: false });
  } catch (e) {
    toastError(e);
  }
}

async function renameEntry(entry: DirEntry, name: string) {
  const tree = useTree.getState();
  tree.setEditing(null);
  if (anyDirtyInside(entry.path)) {
    useApp.getState().toast("Save or discard your changes before renaming.", "error");
    return;
  }
  const target = join(dirname(entry.path), name);
  const app = useApp.getState();
  const wasOpen = app.tabs.filter((t) => isInside(entry.path, t.path)).map((t) => t.path);
  try {
    await fsApi.renamePath(entry.path, target);
    app.closeTabsForPath(entry.path);
    await tree.load(dirname(entry.path));
    if (tree.children[entry.path]) await tree.load(target);
    tree.select(target);
    for (const p of wasOpen) {
      await app.openFile(target + p.slice(entry.path.length), { preview: false });
    }
  } catch (e) {
    toastError(e);
  }
}

async function deleteEntry(entry: DirEntry) {
  const ok = await ask(`Move "${entry.name}" to the Trash?`, { title: "Delete", kind: "warning" });
  if (!ok) return;
  try {
    await fsApi.deletePath(entry.path);
    useApp.getState().closeTabsForPath(entry.path);
    await useTree.getState().load(dirname(entry.path));
  } catch (e) {
    toastError(e);
  }
}

function copy(text: string) {
  navigator.clipboard.writeText(text).catch(toastError);
}

function entryMenu(entry: DirEntry): MenuItem[] {
  const root = useTree.getState().root ?? "";
  const parent = entry.isDir ? entry.path : dirname(entry.path);
  return [
    ...(!entry.isDir
      ? [{ label: "Open", onClick: () => useApp.getState().openFile(entry.path, { preview: false }) }, "separator" as const]
      : []),
    { label: "New File…", onClick: () => startCreate(parent, "new-file") },
    { label: "New Folder…", onClick: () => startCreate(parent, "new-folder") },
    "separator",
    { label: "Copy Path", onClick: () => copy(entry.path) },
    { label: "Copy Relative Path", onClick: () => copy(relative(root, entry.path)) },
    { label: "Copy Name", onClick: () => copy(basename(entry.path)) },
    "separator",
    { label: "Rename…", onClick: () => useTree.getState().setEditing({ mode: "rename", path: entry.path }) },
    { label: "Delete", danger: true, onClick: () => deleteEntry(entry) },
  ];
}
