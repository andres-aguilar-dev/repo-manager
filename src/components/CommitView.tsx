import { useEffect, useRef, useState } from "react";
import { Allotment } from "allotment";
import { monaco, languageForPath, type IDiffEditor, type ITextModel } from "../lib/monaco";
import { errorMessage, gitApi, type CommitDetails, type CommitFile } from "../lib/ipc";
import { basename, dirname, join } from "../lib/paths";
import { longAge, fullDate } from "../lib/time";
import { useApp, type CommitTab } from "../store/app";
import { useGit } from "../store/git";
import { editorOptions } from "./CodeEditor";
import { FileStats, openHistory, statusColor, SyncMark } from "./History";
import { ArrowDownIcon, ArrowUpIcon, DiffIcon, FileIcon, FileTypeIcon, RowsIcon, SplitIcon } from "./Icons";
import { MultiDiff, type DiffEntry, type DiffSides } from "./MultiDiff";

/** Larger sides are not loaded into the editor. */
const MAX_DIFF_CHARS = 5_000_000;

/** All changes of a commit: changed files on the left, the selected file's diff on the right. */
export function CommitView({ tab }: { tab: CommitTab }) {
  const root = tab.repo;
  const [details, setDetails] = useState<CommitDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The file shown on the right; null shows every file's diff at once. */
  const [selected, setSelected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!root) return;
    let cancelled = false;
    gitApi
      .commitDetails(root, tab.hash)
      .then((d) => {
        if (cancelled) return;
        setDetails(d);
        if (!loaded) setSelected(d.files[0]?.path ?? null);
        setLoaded(true);
      })
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [root, tab.hash]);

  if (error) return <div className="editor-message">{error}</div>;
  if (!details) return <div className="editor-message">Loading…</div>;

  const file = details.files.find((f) => f.path === selected) ?? null;
  const index = file ? details.files.indexOf(file) : -1;
  const step = (delta: number) => {
    const next = details.files[index + delta];
    if (next) setSelected(next.path);
  };

  return (
    <div className="commit-view">
      <div className="commit-view-header">
        <SyncMark sync={details.sync} upstream={details.upstream} />
        <span className="commit-view-subject selectable" title={details.subject}>
          {details.subject}
        </span>
        <button
          className="link mono"
          title="Show commit details"
          onClick={() => {
            useGit.getState().selectRepo(tab.repo);
            openHistory(details.hash);
          }}
        >
          {details.hash.slice(0, 7)}
        </button>
        <span className="muted" title={fullDate(details.authorDate)}>
          {details.authorName} · {longAge(details.authorDate)}
        </span>
        {file && details.files.length > 1 && (
          <button className="btn view-all-btn" onClick={() => setSelected(null)} title="Show the changes of every file at once">
            <DiffIcon size={14} />
            View All Changes
          </button>
        )}
      </div>
      <div className="commit-view-body">
        <Allotment proportionalLayout={false}>
          <Allotment.Pane preferredSize={260} minSize={160} maxSize={520}>
            <div
              className="commit-view-files"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") step(1);
                else if (e.key === "ArrowUp") step(-1);
                else return;
                e.preventDefault();
              }}
            >
              {details.files.length === 0 && <div className="git-clean">No file changes.</div>}
              {details.files.map((f) => (
                <div
                  key={f.path}
                  className={"commit-file" + (f.path === selected ? " active" : "")}
                  onClick={() => setSelected(f.path)}
                  title={`${f.oldPath ? `${f.oldPath} → ` : ""}${f.path}`}
                >
                  <FileTypeIcon name={basename(f.path)} size={16} />
                  <span className={"commit-file-name" + (f.status === "D" ? " deleted" : "")}>{basename(f.path)}</span>
                  <span className="commit-file-dir">{dirname(f.path) === f.path ? "" : dirname(f.path)}</span>
                  <FileStats file={f} />
                  <span className="git-letter" style={{ color: statusColor(f.status) }}>
                    {f.status}
                  </span>
                </div>
              ))}
            </div>
          </Allotment.Pane>
          <Allotment.Pane minSize={300}>
            {file ? (
              <CommitFileDiff key={file.path} repo={tab.repo} details={details} file={file} />
            ) : (
              <MultiDiff entries={commitEntries(tab.repo, details)} version={0} emptyText="No file changes." />
            )}
          </Allotment.Pane>
        </Allotment>
      </div>
    </div>
  );
}

/** Every file of the commit, for the all-changes view. */
function commitEntries(repo: string, details: CommitDetails): DiffEntry[] {
  const parent = details.parents[0];
  return details.files.map((f) => ({
    id: f.path,
    label: f.path,
    oldLabel: f.oldPath,
    letter: f.status,
    color: statusColor(f.status),
    additions: f.additions,
    deletions: f.deletions,
    openPath: f.status === "D" ? null : join(repo, f.path),
    async load(): Promise<DiffSides> {
      if (f.additions === null) return { message: "This file is binary and cannot be shown." };
      const [before, after] = await Promise.all([
        parent && f.status !== "A" ? gitApi.fileAt(repo, join(repo, f.oldPath ?? f.path), parent) : Promise.resolve(""),
        f.status !== "D" ? gitApi.fileAt(repo, join(repo, f.path), details.hash) : Promise.resolve(""),
      ]);
      return { original: before ?? "", modified: after ?? "" };
    },
  }));
}

function CommitFileDiff({ repo, details, file }: { repo: string; details: CommitDetails; file: CommitFile }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<IDiffEditor | null>(null);
  const root = repo;
  const repoRoot = useGit((s) => s.statuses[repo]?.repoRoot ?? repo);
  const settings = useApp((s) => s.settings);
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
      renderOverviewRuler: true,
      scrollBeyondLastLine: false,
      hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 3, revealLineCount: 20 },
      padding: { top: 8, bottom: 8 },
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      overviewRulerBorder: false,
      quickSuggestions: false,
      links: false,
      fixedOverflowWidgets: true,
    });
    editorRef.current = editor;
    const models: ITextModel[] = [];
    let cancelled = false;

    (async () => {
      if (file.additions === null) {
        setMessage("This file is binary and cannot be shown.");
        return;
      }
      try {
        const parent = details.parents[0];
        const oldPath = file.oldPath ?? file.path;
        const [before, after] = await Promise.all([
          parent && file.status !== "A" ? gitApi.fileAt(root ?? "", join(repoRoot, oldPath), parent) : Promise.resolve(""),
          file.status !== "D" ? gitApi.fileAt(root ?? "", join(repoRoot, file.path), details.hash) : Promise.resolve(""),
        ]);
        if (cancelled) return;
        if ((before ?? "").length + (after ?? "").length > MAX_DIFF_CHARS) {
          setMessage("This file is too large to show.");
          return;
        }
        const uri = (side: string, path: string) =>
          monaco.Uri.from({ scheme: "commit", path: `/${details.hash}/${path}`, query: side });
        const make = (side: string, path: string, text: string) => {
          const u = uri(side, path);
          monaco.editor.getModel(u)?.dispose();
          const m = monaco.editor.createModel(text, languageForPath(path), u);
          models.push(m);
          return m;
        };
        editor.setModel({ original: make("original", oldPath, before ?? ""), modified: make("modified", file.path, after ?? "") });
      } catch (e) {
        if (!cancelled) setMessage(errorMessage(e));
      }
    })();

    return () => {
      cancelled = true;
      editor.dispose();
      editorRef.current = null;
      models.forEach((m) => m.dispose());
    };
  }, [details.hash, file.path]);

  useEffect(() => {
    editorRef.current?.updateOptions({ ...editorOptions(settings), renderSideBySide: settings.diffSideBySide });
  }, [settings]);

  const go = (dir: "next" | "previous") => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.goToDiff(dir);
    editor.getModifiedEditor().focus();
  };

  return (
    <div className="diff-view">
      <div className="diff-toolbar">
        <span className="diff-label" title={file.path}>
          {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
          <span className="muted">
            {" "}
            · {details.parents[0]?.slice(0, 7) ?? "empty"} ↔ {details.hash.slice(0, 7)}
          </span>
        </span>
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
          {file.status !== "D" && (
            <button
              className="icon-btn"
              title="Open File (current version)"
              onClick={() => useApp.getState().openFile(join(repoRoot, file.path), { preview: false })}
            >
              <FileIcon size={14} />
            </button>
          )}
        </div>
      </div>
      {message && <div className="editor-message">{message}</div>}
      <div className="diff-host" ref={hostRef} style={message ? { display: "none" } : undefined} />
    </div>
  );
}
