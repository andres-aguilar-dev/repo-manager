import { useEffect, useRef, useState } from "react";
import { monaco, languageForPath, type IDiffEditor, type ITextModel } from "../lib/monaco";
import * as docs from "../lib/docs";
import { gitApi } from "../lib/ipc";
import { useApp, type DiffTab } from "../store/app";
import { fileStatus, repoFor, useGit } from "../store/git";
import { editorOptions } from "./CodeEditor";
import { ArrowDownIcon, ArrowUpIcon, FileIcon, MinusIcon, PlusIcon, RowsIcon, SplitIcon } from "./Icons";

/** Read-only models for the "before" side (and for staged/deleted "after" sides). */
function scratchModel(tab: DiffTab, side: string, text: string): ITextModel {
  const uri = monaco.Uri.from({ scheme: "git", path: tab.path, query: `${side}-${tab.staged ? "index" : "wt"}` });
  const existing = monaco.editor.getModel(uri);
  if (existing) {
    if (existing.getValue() !== text) existing.setValue(text);
    return existing;
  }
  return monaco.editor.createModel(text, languageForPath(tab.path), uri);
}

export function DiffView({ tab }: { tab: DiffTab }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<IDiffEditor | null>(null);
  const settings = useApp((s) => s.settings);
  const gitVersion = useGit((s) => s.version);
  const root = useGit((s) => (s.repos.length ? repoFor(tab.path) : null));
  const file = useGit((s) => fileStatus(s.statuses, tab.path));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const s = useApp.getState().settings;
    const editor = monaco.editor.createDiffEditor(hostRef.current!, {
      ...editorOptions(s),
      theme: s.theme,
      automaticLayout: true,
      renderSideBySide: s.diffSideBySide,
      useInlineViewWhenSpaceIsLimited: true,
      originalEditable: false,
      readOnly: tab.staged,
      ignoreTrimWhitespace: false,
      renderOverviewRuler: true,
      scrollBeyondLastLine: false,
      padding: { top: 8, bottom: 8 },
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      overviewRulerBorder: false,
      quickSuggestions: false,
      links: false,
      fixedOverflowWidgets: true,
    });
    editorRef.current = editor;
    return () => {
      const model = editor.getModel();
      editor.dispose();
      editorRef.current = null;
      for (const m of [model?.original, model?.modified]) {
        if (m && m.uri.scheme === "git") m.dispose();
      }
    };
  }, [tab.id, tab.staged]);

  useEffect(() => {
    editorRef.current?.updateOptions({ ...editorOptions(settings), renderSideBySide: settings.diffSideBySide });
  }, [settings]);

  // (Re)load both sides whenever git state changes.
  useEffect(() => {
    if (!root) return;
    let cancelled = false;
    (async () => {
      try {
        let originalText: string;
        let modified: ITextModel;
        if (tab.staged) {
          originalText = (await gitApi.fileAt(root, tab.path, "HEAD")) ?? "";
          const indexText = (await gitApi.fileAt(root, tab.path, "INDEX")) ?? "";
          if (cancelled) return;
          modified = scratchModel(tab, "modified", indexText);
        } else {
          originalText = (await gitApi.fileAt(root, tab.path, "INDEX")) ?? "";
          let working: ITextModel | null = null;
          try {
            const res = await docs.openDoc(tab.path);
            working = res.kind === "text" ? res.model : null;
          } catch {
            working = null; // deleted in the working tree
          }
          if (cancelled) return;
          modified = working ?? scratchModel(tab, "modified", "");
        }
        if (cancelled) return;
        const original = scratchModel(tab, "original", originalText);
        const editor = editorRef.current;
        if (!editor) return;
        const current = editor.getModel();
        if (current?.original !== original || current?.modified !== modified) {
          editor.setModel({ original, modified });
        }
        setError(null);
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [root, tab, gitVersion]);

  const go = (dir: "next" | "previous") => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.goToDiff(dir);
    editor.getModifiedEditor().focus();
  };

  const git = useGit.getState();
  return (
    <div className="diff-view">
      <div className="diff-toolbar">
        <span className="diff-label">{tab.staged ? "HEAD ↔ Index" : "Index ↔ Working Tree"}</span>
        <div className="diff-actions">
          <button className="icon-btn" title="Previous Change" onClick={() => go("previous")}>
            <ArrowUpIcon size={14} />
          </button>
          <button className="icon-btn" title="Next Change" onClick={() => go("next")}>
            <ArrowDownIcon size={14} />
          </button>
          <button
            className="icon-btn"
            title={settings.diffSideBySide ? "Inline View" : "Side by Side View"}
            onClick={() => useApp.getState().updateSettings({ diffSideBySide: !settings.diffSideBySide })}
          >
            {settings.diffSideBySide ? <RowsIcon size={14} /> : <SplitIcon size={14} />}
          </button>
          <button className="icon-btn" title="Open File" onClick={() => useApp.getState().openFile(tab.path, { preview: false })}>
            <FileIcon size={14} />
          </button>
          {file &&
            (tab.staged ? (
              <button className="icon-btn" title="Unstage Changes" onClick={() => git.unstage([file])}>
                <MinusIcon size={14} />
              </button>
            ) : (
              <button className="icon-btn" title="Stage Changes" onClick={() => git.stage([file])}>
                <PlusIcon size={14} />
              </button>
            ))}
        </div>
      </div>
      {error && <div className="editor-message">{error}</div>}
      <div className="diff-host" ref={hostRef} />
    </div>
  );
}
