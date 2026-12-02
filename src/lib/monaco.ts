import * as monaco from "./monaco-core";
import EditorWorker from "monaco-esm/editor/editor.worker.js?worker";
import { THEMES } from "./themes";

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
  }
  return undefined;
}
