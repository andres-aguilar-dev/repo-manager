import { monaco, type ICodeEditor, type ITextModel } from "./monaco";

/** A merge conflict block. Line numbers are 1-based and inclusive. */
export interface Conflict {
  /** Line with `<<<<<<<`. */
  start: number;
  /** Line with `|||||||` (diff3 style), if present. */
  base: number | null;
  /** Line with `=======`. */
  separator: number;
  /** Line with `>>>>>>>`. */
  end: number;
  currentLabel: string;
  incomingLabel: string;
}

export type Resolution = "current" | "incoming" | "both";

const START = /^<{7}(?:\s(.*))?$/;
const BASE = /^\|{7}(?:\s.*)?$/;
const SEP = /^={7}$/;
const END = /^>{7}(?:\s(.*))?$/;

export function parseConflicts(lines: string[]): Conflict[] {
  const out: Conflict[] = [];
  let cur: Partial<Conflict> | null = null;
  lines.forEach((text, i) => {
    const line = i + 1;
    const startMatch = START.exec(text);
    if (startMatch) {
      cur = { start: line, base: null, currentLabel: startMatch[1] ?? "" };
      return;
    }
    if (!cur) return;
    if (cur.separator === undefined && BASE.test(text)) {
      cur.base = line;
    } else if (cur.separator === undefined && SEP.test(text)) {
      cur.separator = line;
    } else if (cur.separator !== undefined) {
      const endMatch = END.exec(text);
      if (endMatch) {
        out.push({ ...(cur as Conflict), end: line, incomingLabel: endMatch[1] ?? "" });
        cur = null;
      }
    }
  });
  return out;
}

export function hasConflictMarkers(text: string): boolean {
  return parseConflicts(text.split(/\r?\n/)).length > 0;
}

export function modelConflicts(model: ITextModel): Conflict[] {
  return parseConflicts(model.getLinesContent());
}

/** Lines kept for a resolution (without the markers). */
export function resolvedLines(lines: string[], c: Conflict, choice: Resolution): string[] {
  const current = lines.slice(c.start, (c.base ?? c.separator) - 1);
  const incoming = lines.slice(c.separator, c.end - 1);
  if (choice === "current") return current;
  if (choice === "incoming") return incoming;
  return [...current, ...incoming];
}

/** Replaces a conflict block with the chosen side (undoable). */
export function resolveConflict(model: ITextModel, c: Conflict, choice: Resolution) {
  const kept = resolvedLines(model.getLinesContent(), c, choice);
  const eol = model.getEOL();
  const lastLine = model.getLineCount();
  let range: monaco.Range;
  let text: string;
  if (c.end < lastLine) {
    range = new monaco.Range(c.start, 1, c.end + 1, 1);
    text = kept.length ? kept.join(eol) + eol : "";
  } else {
    range = new monaco.Range(c.start, 1, c.end, model.getLineMaxColumn(c.end));
    text = kept.join(eol);
  }
  model.pushEditOperations([], [{ range, text, forceMoveMarkers: true }], () => null);
  model.pushStackElement();
}

/** Resolves every conflict in the model the same way. */
export function resolveAll(model: ITextModel, choice: Resolution) {
  // Bottom-up so earlier line numbers stay valid.
  for (const c of modelConflicts(model).reverse()) resolveConflict(model, c, choice);
}

// ---- Code lenses ------------------------------------------------------------

let registered = false;

/** Adds "Accept Current | Accept Incoming | Accept Both" above every conflict. */
export function registerConflictLenses() {
  if (registered) return;
  registered = true;

  monaco.editor.registerCommand("conflict.resolve", (_accessor: unknown, uri: monaco.Uri, start: number, choice: Resolution) => {
    const model = monaco.editor.getModel(uri);
    if (!model) return;
    const conflict = modelConflicts(model).find((c) => c.start === start);
    if (conflict) resolveConflict(model, conflict, choice);
  });

  monaco.languages.registerCodeLensProvider("*", {
    provideCodeLenses(model) {
      if (model.uri.scheme !== "file") return { lenses: [], dispose() {} };
      const lenses = modelConflicts(model).flatMap((c) => {
        const range = new monaco.Range(c.start, 1, c.start, 1);
        const lens = (title: string, choice: Resolution) => ({
          range,
          command: { id: "conflict.resolve", title, arguments: [model.uri, c.start, choice] },
        });
        return [
          lens("Accept Current Change", "current"),
          lens("Accept Incoming Change", "incoming"),
          lens("Accept Both Changes", "both"),
        ];
      });
      return { lenses, dispose() {} };
    },
    resolveCodeLens(_model, lens) {
      return lens;
    },
  });
}

// ---- Decorations --------------------------------------------------------------

function decorationsFor(model: ITextModel): monaco.editor.IModelDeltaDecoration[] {
  const decorations: monaco.editor.IModelDeltaDecoration[] = [];
  const whole = (from: number, to: number, className: string, ruler?: string) => {
    if (to < from) return;
    decorations.push({
      range: new monaco.Range(from, 1, to, 1),
      options: {
        isWholeLine: true,
        className,
        overviewRuler: ruler ? { color: ruler, position: monaco.editor.OverviewRulerLane.Full } : undefined,
      },
    });
  };
  const label = (line: number, text: string) => {
    decorations.push({
      range: new monaco.Range(line, model.getLineMaxColumn(line), line, model.getLineMaxColumn(line)),
      options: { showIfCollapsed: true, after: { content: `  ${text}`, inlineClassName: "conflict-label" } },
    });
  };
  const styles = getComputedStyle(document.documentElement);
  const currentColor = styles.getPropertyValue("--git-added").trim() || "#5fb36b";
  const incomingColor = styles.getPropertyValue("--accent").trim() || "#4c9df3";

  for (const c of modelConflicts(model)) {
    whole(c.start, c.start, "conflict-current-header");
    label(c.start, "(Current Change)");
    whole(c.start + 1, (c.base ?? c.separator) - 1, "conflict-current", currentColor);
    if (c.base) whole(c.base, c.separator - 1, "conflict-base");
    whole(c.separator, c.separator, "conflict-separator");
    whole(c.separator + 1, c.end - 1, "conflict-incoming", incomingColor);
    whole(c.end, c.end, "conflict-incoming-header");
    label(c.end, "(Incoming Change)");
  }
  return decorations;
}

/** Keeps conflict highlighting in sync with an editor's model. Returns a disposer. */
export function attachConflictDecorations(editor: ICodeEditor): () => void {
  const collection = editor.createDecorationsCollection();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    const model = editor.getModel();
    collection.set(model && model.uri.scheme === "file" ? decorationsFor(model) : []);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(update, 80);
  };
  const subs = [editor.onDidChangeModel(update), editor.onDidChangeModelContent(schedule)];
  update();
  return () => {
    clearTimeout(timer);
    subs.forEach((s) => s.dispose());
    collection.clear();
  };
}

/** Moves the cursor to the next/previous conflict. Returns false if there is none. */
export function revealConflict(editor: ICodeEditor, direction: 1 | -1): boolean {
  const model = editor.getModel();
  if (!model) return false;
  const conflicts = modelConflicts(model);
  if (!conflicts.length) return false;
  const line = editor.getPosition()?.lineNumber ?? 0;
  const target =
    direction === 1
      ? (conflicts.find((c) => c.start > line) ?? conflicts[0])
      : ([...conflicts].reverse().find((c) => c.start < line) ?? conflicts[conflicts.length - 1]);
  editor.setPosition({ lineNumber: target.start, column: 1 });
  editor.revealLineInCenter(target.start);
  editor.focus();
  return true;
}
