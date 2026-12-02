import { monaco, type ITextModel } from "./monaco";
import { fsApi } from "./ipc";

/** An open text file backed by a Monaco model (one per path, shared by tabs and diffs). */
interface Doc {
  path: string;
  model: ITextModel;
  savedVersion: number;
  dirty: boolean;
}

export type OpenResult = { kind: "text"; model: ITextModel } | { kind: "binary" };

const docs = new Map<string, Doc>();
const pending = new Map<string, Promise<OpenResult>>();
const dirtyListeners = new Set<(path: string, dirty: boolean) => void>();
const savedListeners = new Set<(path: string, content: string) => void>();

/** Called after a file is written to disk from the editor. */
export function onSaved(fn: (path: string, content: string) => void) {
  savedListeners.add(fn);
  return () => {
    savedListeners.delete(fn);
  };
}

export function onDirtyChange(fn: (path: string, dirty: boolean) => void) {
  dirtyListeners.add(fn);
  return () => {
    dirtyListeners.delete(fn);
  };
}

function updateDirty(doc: Doc) {
  const dirty = doc.model.getAlternativeVersionId() !== doc.savedVersion;
  if (dirty !== doc.dirty) {
    doc.dirty = dirty;
    dirtyListeners.forEach((fn) => fn(doc.path, dirty));
  }
}

export function getModel(path: string): ITextModel | undefined {
  return docs.get(path)?.model;
}

export function isDirty(path: string): boolean {
  return docs.get(path)?.dirty ?? false;
}

export function openPaths(): string[] {
  return [...docs.keys()];
}

/** Loads a file into a model (or returns the existing one). */
export function openDoc(path: string): Promise<OpenResult> {
  const doc = docs.get(path);
  if (doc) return Promise.resolve({ kind: "text", model: doc.model });
  const inFlight = pending.get(path);
  if (inFlight) return inFlight;

  const p = (async (): Promise<OpenResult> => {
    try {
      const file = await fsApi.readFile(path);
      if (file.binary) return { kind: "binary" };
      const uri = monaco.Uri.file(path);
      const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(file.content, undefined, uri);
      const doc: Doc = { path, model, savedVersion: model.getAlternativeVersionId(), dirty: false };
      model.onDidChangeContent(() => updateDirty(doc));
      docs.set(path, doc);
      return { kind: "text", model };
    } finally {
      pending.delete(path);
    }
  })();
  pending.set(path, p);
  return p;
}

export async function saveDoc(path: string): Promise<boolean> {
  const doc = docs.get(path);
  if (!doc) return false;
  const version = doc.model.getAlternativeVersionId();
  const content = doc.model.getValue();
  await fsApi.writeFile(path, content);
  doc.savedVersion = version;
  updateDirty(doc);
  savedListeners.forEach((fn) => fn(path, content));
  return true;
}

/** Discards unsaved changes by reloading the file from disk. */
export async function revertDoc(path: string) {
  const doc = docs.get(path);
  if (!doc) return;
  const file = await fsApi.readFile(path);
  replaceContent(doc, file.content);
}

function replaceContent(doc: Doc, content: string) {
  if (doc.model.getValue() !== content) {
    // An edit (not setValue) keeps undo history, like VS Code.
    doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text: content }], () => null);
  }
  doc.savedVersion = doc.model.getAlternativeVersionId();
  updateDirty(doc);
}

/** Reloads files changed on disk unless they have unsaved edits. */
export async function reloadChanged(paths: string[] | "all") {
  const targets = paths === "all" ? [...docs.keys()] : paths.filter((p) => docs.has(p));
  await Promise.all(
    targets.map(async (path) => {
      const doc = docs.get(path);
      if (!doc || doc.dirty) return;
      try {
        const file = await fsApi.readFile(path);
        if (!file.binary) replaceContent(doc, file.content);
      } catch {
        // Deleted or unreadable: keep the model as it is.
      }
    }),
  );
}

export function closeDoc(path: string) {
  const doc = docs.get(path);
  if (!doc) return;
  docs.delete(path);
  doc.model.dispose();
  if (doc.dirty) dirtyListeners.forEach((fn) => fn(path, false));
}
