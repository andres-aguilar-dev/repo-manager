import { linesDiffComputers } from "monaco-esm/editor/common/diff/linesDiffComputers.js";
import { monaco, type ICodeEditor, type ITextModel } from "./monaco";
import { gitApi } from "./ipc";
import { repoFor, useGit } from "../store/git";

// Gutter bars for unsaved-to-git changes, like VS Code's "dirty diff": the
// editor's text is compared with the file in the git index, so staged
// changes stop showing, and untracked or ignored files show nothing.

type Kind = "added" | "modified" | "deleted";

export interface QuickDiffChange {
  kind: Kind;
  start: number;
  end: number;
  /** A deletion before the first line: the mark goes on top of line 1. */
  top?: boolean;
}

/** Changed line ranges (1-based, inclusive) between `base` and `current`. */
export function quickDiff(base: string, current: string): QuickDiffChange[] {
  if (base === current) return [];
  const diff = linesDiffComputers.getDefault().computeDiff(base.split(/\r?\n/), current.split(/\r?\n/), {
    ignoreTrimWhitespace: false,
    maxComputationTimeMs: 200,
    computeMoves: false,
  });
  return diff.changes.map(({ original, modified }): QuickDiffChange => {
    if (original.isEmpty) return { kind: "added", start: modified.startLineNumber, end: modified.endLineNumberExclusive - 1 };
    if (modified.isEmpty) {
      // Nothing left to mark: point at the boundary where lines were removed.
      const line = Math.max(1, modified.startLineNumber - 1);
      return { kind: "deleted", start: line, end: line, top: modified.startLineNumber === 1 };
    }
    return { kind: "modified", start: modified.startLineNumber, end: modified.endLineNumberExclusive - 1 };
  });
}

function cssColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Base text of a model in the git index, or null when there is nothing to compare with. */
async function loadBase(model: ITextModel): Promise<string | null> {
  if (model.uri.scheme !== "file") return null;
  const path = model.uri.fsPath;
  const repo = repoFor(path);
  if (!repo) return null;
  const file = useGit.getState().statuses[repo]?.files.find((f) => f.path === path);
  // Untracked files have no base; conflicted ones have their own decorations.
  if (file && (file.worktree === "?" || file.conflict)) return null;
  try {
    return await gitApi.fileAt(repo, path, "INDEX");
  } catch {
    return null;
  }
}

export function attachQuickDiff(editor: ICodeEditor): () => void {
  const collection = editor.createDecorationsCollection();
  let base: string | null = null;
  let baseModel: ITextModel | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadId = 0;

  const render = () => {
    const model = editor.getModel();
    if (!model || model !== baseModel || base === null) {
      collection.clear();
      return;
    }
    const lane = monaco.editor.OverviewRulerLane.Left;
    collection.set(
      quickDiff(base, model.getValue()).map(({ kind, start, end, top }) => ({
        range: new monaco.Range(start, 1, end, 1),
        options: {
          isWholeLine: true,
          linesDecorationsClassName: `quick-diff quick-diff-${kind}${top ? " quick-diff-top" : ""}`,
          overviewRuler: { color: cssColor(`--git-${kind}`), position: lane },
          description: "quick-diff",
        },
      })),
    );
  };

  const reload = async () => {
    const model = editor.getModel();
    const id = ++loadId;
    const text = model ? await loadBase(model) : null;
    if (id !== loadId || editor.getModel() !== model) return;
    base = text;
    baseModel = model;
    render();
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(render, 150);
  };

  const subs = [editor.onDidChangeModel(() => void reload()), editor.onDidChangeModelContent(schedule)];
  // Staging, commits, checkouts... change the index: reload the base.
  const unsubscribe = useGit.subscribe((s, prev) => {
    if (s.version !== prev.version || s.statuses !== prev.statuses) void reload();
  });
  void reload();

  return () => {
    clearTimeout(timer);
    loadId++;
    subs.forEach((s) => s.dispose());
    unsubscribe();
    collection.clear();
  };
}
