import * as monaco from "./monaco-core";
import EditorWorker from "monaco-esm/editor/editor.worker.js?worker";
import { THEMES } from "./themes";
import "./languages";

declare global {
  interface Window {
    MonacoEnvironment?: { getWorker(workerId: string, label: string): Worker };
  }
}

// Only the generic editor worker (diff computation, word suggestions...).
// Language-service workers are intentionally not bundled.
window.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

for (const theme of THEMES) {
  monaco.editor.defineTheme(theme.id, theme.editor);
}

export { monaco };
export type ITextModel = monaco.editor.ITextModel;
export type ICodeEditor = monaco.editor.IStandaloneCodeEditor;
export type IDiffEditor = monaco.editor.IStandaloneDiffEditor;

/** Human-readable language name for a model. */
export function languageName(model: ITextModel | null | undefined): string {
  if (!model) return "";
  const id = model.getLanguageId();
  const info = monaco.languages.getLanguages().find((l) => l.id === id);
  return info?.aliases?.[0] ?? id;
}

/** Guesses the language id for a path (used for models that are not files). */
export function languageForPath(path: string): string | undefined {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  for (const lang of monaco.languages.getLanguages()) {
    if (lang.filenames?.some((f) => f.toLowerCase() === name)) return lang.id;
    if (lang.extensions?.some((ext) => name.endsWith(ext.toLowerCase()))) return lang.id;
    if (lang.filenamePatterns?.some((p) => globToRegExp(p).test(name))) return lang.id;
  }
  return undefined;
}

/** Turns a simple file-name glob (only `*` and `?`) into a case-insensitive RegExp. */
function globToRegExp(glob: string): RegExp {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${body}$`, "i");
}

/** Toggles a line comment (or a block comment where the language has no line comment) in the focused editor. */
export function toggleComment(): boolean {
  const editor = monaco.editor.getEditors().find((e) => e.hasTextFocus());
  if (!editor) return false;
  editor.getAction("editor.action.commentLine")?.run();
  return true;
}
