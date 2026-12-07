import { useEffect, useRef } from "react";
import { monaco, languageName, type ICodeEditor } from "../lib/monaco";
import * as docs from "../lib/docs";
import { useApp } from "../store/app";
import type { Settings } from "../lib/settings";
import { attachConflictDecorations, registerConflictLenses } from "../lib/conflicts";
import { attachQuickDiff } from "../lib/quickDiff";

registerConflictLenses();

let activeEditor: ICodeEditor | null = null;

/** The text editor currently on screen, if any. */
export function getActiveEditor(): ICodeEditor | null {
  return activeEditor;
}

const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>();

export function editorOptions(s: Settings): monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions {
  return {
    fontSize: s.editorFontSize,
    fontFamily: s.editorFontFamily,
    lineHeight: s.editorLineHeight,
    fontLigatures: s.fontLigatures,
    tabSize: s.tabSize,
    insertSpaces: s.insertSpaces,
    wordWrap: s.wordWrap ? "on" : "off",
    minimap: { enabled: s.minimap, renderCharacters: false, scale: 1 },
    renderWhitespace: s.renderWhitespace,
  };
}

const BASE_OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: true,
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  cursorBlinking: "smooth",
  cursorSmoothCaretAnimation: "on",
  padding: { top: 8, bottom: 8 },
  bracketPairColorization: { enabled: true },
  guides: { bracketPairs: false, indentation: true },
  renderLineHighlight: "line",
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
  scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
  stickyScroll: { enabled: true },
  fixedOverflowWidgets: true,
  // No language services are bundled: keep only text-based features.
  quickSuggestions: false,
  wordBasedSuggestions: "currentDocument",
  suggestOnTriggerCharacters: false,
  links: false,
  contextmenu: true,
};

/** A single Monaco editor that swaps models as tabs change. */
export function CodeEditor({ path }: { path: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ICodeEditor | null>(null);
  const currentPath = useRef<string | null>(null);
  const settings = useApp((s) => s.settings);

  useEffect(() => {
    const editor = monaco.editor.create(hostRef.current!, {
      ...BASE_OPTIONS,
      ...editorOptions(useApp.getState().settings),
      model: null,
      theme: useApp.getState().settings.theme,
    });
    editorRef.current = editor;
    activeEditor = editor;
    const detachConflicts = attachConflictDecorations(editor);
    const detachQuickDiff = attachQuickDiff(editor);
    const report = () => {
      const pos = editor.getPosition();
      useApp.getState().setCursor(pos ? { line: pos.lineNumber, column: pos.column } : null, languageName(editor.getModel()));
    };
    const subs = [editor.onDidChangeCursorPosition(report), editor.onDidChangeModel(report)];
    return () => {
      if (currentPath.current) viewStates.set(currentPath.current, editor.saveViewState());
      subs.forEach((s) => s.dispose());
      detachConflicts();
      detachQuickDiff();
      editor.dispose();
      editorRef.current = null;
      if (activeEditor === editor) activeEditor = null;
      useApp.getState().setCursor(null, "");
    };
  }, []);

  useEffect(() => {
    editorRef.current?.updateOptions(editorOptions(settings));
  }, [settings]);

  useEffect(() => {
    let cancelled = false;
    const editor = editorRef.current;
    if (!editor) return;
    if (currentPath.current && currentPath.current !== path) {
      viewStates.set(currentPath.current, editor.saveViewState());
    }
    docs.openDoc(path).then((res) => {
      if (cancelled || res.kind !== "text" || editor !== editorRef.current) return;
      if (editor.getModel() !== res.model) {
        editor.setModel(res.model);
        const state = viewStates.get(path);
        if (state) editor.restoreViewState(state);
      }
      currentPath.current = path;
      editor.focus();
    });
    return () => {
      cancelled = true;
    };
  }, [path]);

  return <div className="code-editor" ref={hostRef} />;
}

/** Forgets the scroll/cursor state of a closed file. */
export function forgetViewState(path: string) {
  viewStates.delete(path);
}
