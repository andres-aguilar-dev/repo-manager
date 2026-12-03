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
  /** When given, the diff reloads only when this changes (else on every `version`). */
  stamp?: string;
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
  /** Last measured height of each file's diff, kept while its editor is unmounted. */
  const heights = useRef(new Map<string, number>()).current;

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
              <FileTypeIcon name={basename(entry.label)} size={16} />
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
            {!collapsed[entry.id] && <LazyDiff entry={entry} version={version} scrollRoot={scrollRef} heights={heights} />}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Sticky file header height (28px + border). */
const HEADER_H = 29;
/** Placeholder height before a file's diff has been measured. */
const ESTIMATE = 240;

// Diff editors are created one per frame, so opening the view never blocks.
const mountQueue: (() => void)[] = [];
let mountRunning = false;
function scheduleMount(fn: () => void): () => void {
  mountQueue.push(fn);
  if (!mountRunning) {
    mountRunning = true;
    requestAnimationFrame(runMount);
  }
  return () => {
    const i = mountQueue.indexOf(fn);
    if (i >= 0) mountQueue.splice(i, 1);
  };
}
function runMount() {
  mountQueue.shift()?.();
  if (mountQueue.length) setTimeout(() => requestAnimationFrame(runMount), 0);
  else mountRunning = false;
}

/**
 * Keeps an editor only while its section is near the visible area: mounted
 * within 400px, unmounted beyond 2000px. Unmounted sections keep their last
 * height so the scroll position does not jump.
 */
function LazyDiff(props: {
  entry: DiffEntry;
  version: number;
  scrollRoot: React.RefObject<HTMLDivElement | null>;
  heights: Map<string, number>;
}) {
  const { entry, scrollRoot, heights } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const el = ref.current;
    const root = scrollRoot.current;
    if (!el || !root) return;
    let cancel: (() => void) | null = null;
    const near = new IntersectionObserver(
      (items) => {
        if (items.some((i) => i.isIntersecting) && !cancel) {
          cancel = scheduleMount(() => {
            cancel = null;
            setMounted(true);
          });
        }
      },
      { root, rootMargin: "400px 0px" },
    );
    const far = new IntersectionObserver(
      (items) => {
        if (items.every((i) => !i.isIntersecting)) {
          cancel?.();
          cancel = null;
          setMounted(false);
        }
      },
      { root, rootMargin: "2000px 0px" },
    );
    near.observe(el);
    far.observe(el);
    return () => {
      near.disconnect();
      far.disconnect();
      cancel?.();
    };
  }, [scrollRoot]);

  const height = heights.get(entry.id) ?? ESTIMATE;
  return (
    <div ref={ref} className="multi-diff-slot" style={mounted ? undefined : { height }}>
      {mounted && (
        <DiffBlock
          entry={entry}
          version={props.version}
          scrollRoot={scrollRoot}
          initialHeight={height}
          onHeight={(h) => heights.set(entry.id, h)}
        />
      )}
    </div>
  );
}

/**
 * One file's diff. The editor is only as tall as the visible area and sticks
 * to the top while its section scrolls past; the page scroll drives the
 * editor's own scroll, so Monaco renders just the visible lines however long
 * the diff is (the same trick as VS Code's multi-diff editor).
 */
function DiffBlock(props: {
  entry: DiffEntry;
  version: number;
  scrollRoot: React.RefObject<HTMLDivElement | null>;
  initialHeight: number;
  onHeight(height: number): void;
}) {
  const { entry, version, scrollRoot } = props;
  const bodyRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<IDiffEditor | null>(null);
  const modelsRef = useRef<{ original: ITextModel; modified: ITextModel } | null>(null);
  const settings = useApp((s) => s.settings);
  const [height, setHeight] = useState(props.initialHeight);
  const [viewHeight, setViewHeight] = useState(() => Math.max(120, (scrollRoot.current?.clientHeight ?? 800) - HEADER_H));
  const [message, setMessage] = useState<string | null>(null);
  const onHeight = useRef(props.onHeight);
  onHeight.current = props.onHeight;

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
      // The page scrolls, not each editor: wheel events go to the page.
      scrollbar: { vertical: "hidden", handleMouseWheel: false, horizontalScrollbarSize: 8, useShadows: false, alwaysConsumeMouseWheel: false },
      overviewRulerLanes: 0,
      quickSuggestions: false,
      links: false,
      fixedOverflowWidgets: true,
      folding: false,
      stickyScroll: { enabled: false },
      maxComputationTime: 2000,
    });
    editorRef.current = editor;

    const root = scrollRoot.current;
    const body = bodyRef.current;
    // Page scroll -> editor scroll: how far the section's top has gone under the header.
    const sync = () => {
      if (!root || !body) return;
      const offset = Math.max(0, root.getBoundingClientRect().top + HEADER_H - body.getBoundingClientRect().top);
      editor.getModifiedEditor().setScrollTop(offset);
      editor.getOriginalEditor().setScrollTop(offset);
    };
    // Until the first diff arrives the full file would be laid out; keep the estimate.
    let ready = false;
    const fit = () => {
      if (!ready) return;
      const h = Math.max(40, editor.getOriginalEditor().getContentHeight(), editor.getModifiedEditor().getContentHeight());
      setHeight(h);
      onHeight.current(h);
      sync();
    };
    const subs = [
      editor.getOriginalEditor().onDidContentSizeChange(fit),
      editor.getModifiedEditor().onDidContentSizeChange(fit),
      editor.onDidUpdateDiff(() => {
        ready = true;
        fit();
      }),
    ];
    root?.addEventListener("scroll", sync, { passive: true });
    const resize = new ResizeObserver(() => root && setViewHeight(Math.max(120, root.clientHeight - HEADER_H)));
    if (root) resize.observe(root);
    // Horizontal wheel still scrolls the editor sideways.
    const host = hostRef.current!;
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const m = editor.getModifiedEditor();
      m.setScrollLeft(m.getScrollLeft() + e.deltaX);
      e.preventDefault();
    };
    host.addEventListener("wheel", wheel, { passive: false });

    return () => {
      root?.removeEventListener("scroll", sync);
      resize.disconnect();
      host.removeEventListener("wheel", wheel);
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
  }, [entry.id, entry.stamp ?? version]);

  useEffect(() => {
    editorRef.current?.updateOptions({ ...editorOptions(settings), minimap: { enabled: false }, renderSideBySide: settings.diffSideBySide });
  }, [settings]);

  return (
    <>
      {message && <div className="multi-diff-message">{message}</div>}
      <div className="multi-diff-body" ref={bodyRef} style={{ height, display: message ? "none" : undefined }}>
        <div className="multi-diff-host" ref={hostRef} style={{ height: Math.min(height, viewHeight) }} />
      </div>
    </>
  );
}
