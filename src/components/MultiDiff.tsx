import { useEffect, useRef, useState } from "react";
import { monaco, languageForPath, type IDiffEditor, type ITextModel } from "../lib/monaco";
import { errorMessage } from "../lib/ipc";
import { basename, dirname } from "../lib/paths";
import { useApp } from "../store/app";
import { editorOptions } from "./CodeEditor";
import { FileStats } from "./History";
import { ChevronDownIcon, ChevronRightIcon, FileIcon, FileTypeIcon, RowsIcon, SplitIcon } from "./Icons";

/** Both sides of one file, or why it cannot be shown. */
export type DiffSides = { original: string; modified: string } | { message: string };

export interface DiffEntry {
  /** Stable and unique within the list. */
  id: string;
  /** Path shown in the header (relative to the repository). */
  label: string;
  /** Previous path for renames. */
  oldLabel?: string | null;
  /** Status letter (M, A, D, R, U...) and its color. */
  letter: string;
  color: string;
  additions?: number | null;
  deletions?: number | null;
  /** Absolute path of the file in the working tree, to open it. Null when deleted. */
  openPath?: string | null;
  load(): Promise<DiffSides>;
}

/** Larger files are not loaded into the editor. */
const MAX_DIFF_CHARS = 2_000_000;

const isBinary = (text: string) => text.slice(0, 8000).includes("\u0000");

/**
 * Every file's diff one under the other, like Cursor's "all changes" view:
 * only the changed parts with a few lines around them, the rest folded.
 * Editors are created as their section scrolls into view.
 */
export function MultiDiff({ entries, version, emptyText }: { entries: DiffEntry[]; version: number; emptyText?: string }) {
  const settings = useApp((s) => s.settings);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  return (
    <div className="multi-diff">
      <div className="diff-toolbar">
        <span className="diff-label">
          {entries.length} {entries.length === 1 ? "file" : "files"} changed
        </span>
        <div className="diff-actions">
          <button className="link-btn" onClick={() => setCollapsed(Object.fromEntries(entries.map((e) => [e.id, true])))}>
            Collapse All
          </button>
          <button className="link-btn" onClick={() => setCollapsed({})}>
            Expand All
          </button>
          <button
            className="icon-btn"
            title={settings.diffSideBySide ? "Inline View" : "Side by Side View"}
            onClick={() => useApp.getState().updateSettings({ diffSideBySide: !settings.diffSideBySide })}
          >
            {settings.diffSideBySide ? <RowsIcon size={14} /> : <SplitIcon size={14} />}
          </button>
        </div>
      </div>
      <div className="multi-diff-scroll" ref={scrollRef}>
        {entries.length === 0 && <div className="editor-message">{emptyText ?? "No changes."}</div>}
        {entries.map((entry) => (
          <section key={entry.id} className="multi-diff-file">
            <div
              className="multi-diff-header"
              onClick={() => setCollapsed((c) => ({ ...c, [entry.id]: !c[entry.id] }))}
              title={entry.oldLabel ? `${entry.oldLabel} → ${entry.label}` : entry.label}
            >
              {collapsed[entry.id] ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
              <FileTypeIcon name={basename(entry.label)} size={14} />
              <span className={"commit-file-name" + (entry.letter === "D" ? " deleted" : "")}>{basename(entry.label)}</span>
              <span className="commit-file-dir">
                {entry.oldLabel ? `${entry.oldLabel} →` : dirname(entry.label) === entry.label ? "" : dirname(entry.label)}
              </span>
              {entry.additions !== undefined && <FileStats file={{ additions: entry.additions ?? null, deletions: entry.deletions ?? null }} />}
              {entry.openPath && (
                <button
                  className="icon-btn"
                  title="Open File"
                  onClick={(e) => {
                    e.stopPropagation();
                    useApp.getState().openFile(entry.openPath!, { preview: false });
                  }}
                >
                  <FileIcon size={14} />
                </button>
              )}
              <span className="git-letter" style={{ color: entry.color }}>
                {entry.letter}
              </span>
            </div>
            {!collapsed[entry.id] && <LazyDiff entry={entry} version={version} scrollRoot={scrollRef} />}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Mounts the diff editor once the section is close to the visible area. */
function LazyDiff({ entry, version, scrollRoot }: { entry: DiffEntry; version: number; scrollRoot: React.RefObject<HTMLDivElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible || !ref.current) return;
    const observer = new IntersectionObserver((items) => items.some((i) => i.isIntersecting) && setVisible(true), {
      root: scrollRoot.current,
      rootMargin: "800px 0px",
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible, scrollRoot]);

  if (!visible) {
    const lines = (entry.additions ?? 0) + (entry.deletions ?? 0);
    return <div ref={ref} className="multi-diff-placeholder" style={{ height: Math.min(400, 60 + lines * 19) }} />;
  }
  return <DiffBlock entry={entry} version={version} />;
}

function DiffBlock({ entry, version }: { entry: DiffEntry; version: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<IDiffEditor | null>(null);
  const modelsRef = useRef<{ original: ITextModel; modified: ITextModel } | null>(null);
  const settings = useApp((s) => s.settings);
  const [height, setHeight] = useState(120);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const s = useApp.getState().settings;
    const editor = monaco.editor.createDiffEditor(hostRef.current!, {
      ...editorOptions(s),
      theme: s.theme,
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      renderSideBySide: s.diffSideBySide,
      useInlineViewWhenSpaceIsLimited: true,
      ignoreTrimWhitespace: false,
      renderOverviewRuler: false,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
      hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 3, revealLineCount: 20 },
      padding: { top: 4, bottom: 4 },
      // The page scrolls, not each editor.
      scrollbar: { vertical: "hidden", horizontalScrollbarSize: 8, useShadows: false, alwaysConsumeMouseWheel: false },
      overviewRulerLanes: 0,
      quickSuggestions: false,
      links: false,
      fixedOverflowWidgets: true,
      folding: false,
    });
    editorRef.current = editor;

    const fit = () => {
      const h = Math.max(editor.getOriginalEditor().getContentHeight(), editor.getModifiedEditor().getContentHeight());
      setHeight(Math.max(40, h));
    };
    const subs = [
      editor.getOriginalEditor().onDidContentSizeChange(fit),
      editor.getModifiedEditor().onDidContentSizeChange(fit),
      editor.onDidUpdateDiff(fit),
    ];
    return () => {
      subs.forEach((d) => d.dispose());
      editor.dispose();
      editorRef.current = null;
      modelsRef.current?.original.dispose();
      modelsRef.current?.modified.dispose();
      modelsRef.current = null;
    };
  }, []);

  // (Re)load the content; existing models are updated in place.
  useEffect(() => {
    let cancelled = false;
    entry
      .load()
      .then((sides) => {
        if (cancelled || !editorRef.current) return;
        if ("message" in sides) return setMessage(sides.message);
        if (sides.original.length + sides.modified.length > MAX_DIFF_CHARS) return setMessage("This file is too large to show.");
        if (isBinary(sides.original) || isBinary(sides.modified)) return setMessage("This file is binary and cannot be shown.");
        setMessage(null);
        const current = modelsRef.current;
        if (current) {
          if (current.original.getValue() !== sides.original) current.original.setValue(sides.original);
          if (current.modified.getValue() !== sides.modified) current.modified.setValue(sides.modified);
          return;
        }
        const language = languageForPath(entry.label);
        const original = monaco.editor.createModel(sides.original, language);
        const modified = monaco.editor.createModel(sides.modified, language);
        modelsRef.current = { original, modified };
        editorRef.current.setModel({ original, modified });
      })
      .catch((e) => !cancelled && setMessage(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [entry.id, version]);

  useEffect(() => {
    editorRef.current?.updateOptions({ ...editorOptions(settings), minimap: { enabled: false }, renderSideBySide: settings.diffSideBySide });
  }, [settings]);

  return (
    <>
      {message && <div className="multi-diff-message">{message}</div>}
      <div className="multi-diff-host" ref={hostRef} style={{ height, display: message ? "none" : undefined }} />
    </>
  );
}
