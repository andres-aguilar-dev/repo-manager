import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useApp } from "../store/app";
import { useGit } from "../store/git";
import { errorMessage, gitApi, type CommitDetails, type CommitSummary, type CommitSync, type GitLog } from "../lib/ipc";
import { fullDate, longAge, shortAge } from "../lib/time";
import { basename, dirname } from "../lib/paths";
import { graphColor, layoutGraph, type GraphLine, type GraphRow } from "../lib/graph";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CloudIcon,
  CopyIcon,
  ExpandIcon,
  FileTypeIcon,
  GitBranchIcon,
  GitCommitIcon,
  SearchIcon,
  TagIcon,
} from "./Icons";

const SIDEBAR_LIMIT = 100;
const PAGE = 200;
const OPEN_KEY = "rm.historyOpen";

// ---- Shared pieces ---------------------------------------------------------------

export function syncLabel(sync: CommitSync, upstream: string | null): string {
  if (sync === "local") return upstream ? `Only local: not pushed to ${upstream} yet` : "Only local: not on any remote";
  if (sync === "remote") return `Only on ${upstream ?? "the remote"}: not pulled yet`;
  return upstream ? `Pushed to ${upstream}` : "Pushed";
}

/** Arrow up = outgoing (local only), arrow down = incoming (remote only), dot = in both. */
export function SyncMark({ sync, upstream }: { sync: CommitSync; upstream: string | null }) {
  return (
    <span className={`sync-mark ${sync}`} title={syncLabel(sync, upstream)}>
      {sync === "local" ? <ArrowUpIcon size={12} /> : sync === "remote" ? <ArrowDownIcon size={12} /> : <GitCommitIcon size={13} />}
    </span>
  );
}

/** Branch and tag labels, like `git log --decorate`. */
export function RefBadges({ refs, compact }: { refs: string[]; compact?: boolean }) {
  if (refs.length === 0) return null;
  const items = refs.flatMap((r) => {
    if (r === "HEAD") return [{ label: "HEAD", kind: "head" }];
    if (r.startsWith("HEAD -> ")) return [{ label: r.slice(8), kind: "head" }];
    if (r.startsWith("tag: ")) return [{ label: r.slice(5), kind: "tag" }];
    if (r.endsWith("/HEAD")) return [];
    return [{ label: r, kind: r.includes("/") ? "remote" : "branch" }];
  });
  const icon = (kind: string) =>
    kind === "remote" ? <CloudIcon size={11} /> : kind === "tag" ? <TagIcon size={11} /> : <GitBranchIcon size={11} />;
  // In the sidebar only the first ref keeps its name; the rest show as icons (hover for the name).
  const shown = compact ? items.slice(0, 1) : items;
  const rest = compact ? items.slice(1) : [];
  return (
    <span className="ref-badges">
      {shown.map((r) => (
        <span key={r.kind + r.label} className={`ref-badge ${r.kind}`} title={r.label}>
          {icon(r.kind)}
          <span>{r.label}</span>
        </span>
      ))}
      {rest.map((r) => (
        <span key={r.kind + r.label} className={`ref-badge icon-only ${r.kind}`} title={r.label}>
          {icon(r.kind)}
        </span>
      ))}
    </span>
  );
}

/** Opens a commit of the current repository in a tab. */
function openCommitIn(hash: string, title: string, opts: { preview?: boolean }) {
  const repo = useGit.getState().current;
  if (repo) useApp.getState().openCommit(repo, hash, title, opts);
}

const copy = (text: string, what: string) => {
  navigator.clipboard.writeText(text).then(() => useApp.getState().toast(`Copied ${what}.`));
};

function commitMenu(c: CommitSummary): MenuItem[] {
  return [
    { label: "Open Changes", onClick: () => openCommitIn(c.hash, `${c.shortHash} ${c.subject}`, { preview: false }) },
    { label: "View Details", onClick: () => openHistory(c.hash) },
    "separator",
    { label: "Copy Commit Hash", onClick: () => copy(c.hash, "commit hash") },
    { label: "Copy Commit Message", onClick: () => copy(c.subject, "commit message") },
  ];
}

/** Reloads when git state changes; drops responses that arrive after a newer request. */
function useLog(root: string | null, enabled: boolean, query: string, pageSize: number) {
  const version = useGit((s) => s.version);
  const [log, setLog] = useState<GitLog | null>(null);
  /** The query the current `log` answers. */
  const [logQuery, setLogQuery] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);
  const count = useRef(pageSize);

  useEffect(() => {
    count.current = pageSize;
  }, [root, query, pageSize]);

  // Another repository: drop the previous list right away.
  useEffect(() => {
    setLog(null);
    setLogQuery(null);
    setError(null);
  }, [root]);

  useEffect(() => {
    if (!root || !enabled) return;
    const id = ++request.current;
    gitApi
      .log(root, 0, Math.max(count.current, pageSize), query)
      .then((res) => {
        if (id !== request.current) return;
        setLog(res);
        setLogQuery(query);
        setError(null);
      })
      .catch((e) => id === request.current && setError(errorMessage(e)));
  }, [root, enabled, query, version, pageSize]);

  const loadMore = useCallback(() => {
    if (!root || !log?.hasMore || loadingMore) return;
    const id = ++request.current;
    setLoadingMore(true);
    gitApi
      .log(root, log.commits.length, pageSize, query)
      .then((res) => {
        if (id !== request.current) return;
        setLog({ ...res, commits: [...log.commits, ...res.commits] });
        count.current = log.commits.length + res.commits.length;
      })
      .catch((e) => id === request.current && setError(errorMessage(e)))
      .finally(() => setLoadingMore(false));
  }, [root, log, loadingMore, pageSize, query]);

  return { log, logQuery, error, loadingMore, loadMore };
}

// ---- Sidebar section --------------------------------------------------------------

const HEIGHT_KEY = "rm.graphHeight";
const DEFAULT_HEIGHT = 280;
const HEADER_H = 24;
const LANE_W = 11;
const ROW_H = 22;

function readHeight(): number {
  const n = Number(localStorage.getItem(HEIGHT_KEY));
  return Number.isFinite(n) && n >= HEADER_H + 40 ? n : DEFAULT_HEIGHT;
}

function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not persisted.
  }
}

/**
 * The commit graph docked at the bottom of the Git panel, with its own scroll.
 * Drag the edge above its header to resize it; collapsed, only the header stays.
 */
export function GraphPane() {
  const root = useGit((s) => s.current);
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) !== "0");
  const [height, setHeight] = useState(readHeight);
  const { log, error, loadMore, loadingMore } = useLog(root, open, "", SIDEBAR_LIMIT);
  const activeHash = useApp((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab?.kind === "commit" && tab.repo === root ? tab.hash : null;
  });
  const showMenu = useContextMenu((s) => s.show);
  const paneRef = useRef<HTMLDivElement>(null);

  const setOpenSaved = (value: boolean) => {
    setOpen(value);
    saveSetting(OPEN_KEY, value ? "1" : "0");
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const pane = paneRef.current;
    const panel = pane?.parentElement;
    if (!pane || !panel) return;
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = pane.getBoundingClientRect().height;
    const maxH = panel.getBoundingClientRect().height - 90;
    let last = startH;
    const move = (ev: PointerEvent) => {
      last = Math.round(Math.min(maxH, Math.max(HEADER_H + 60, startH + startY - ev.clientY)));
      setHeight(last);
      if (!open) setOpenSaved(true);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      saveSetting(HEIGHT_KEY, String(last));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const commits = log?.commits ?? [];
  const graph = useMemo(() => layoutGraph(log?.commits ?? []), [log]);
  const lanes = Math.min(graph.width, 6);
  const openCommit = (c: CommitSummary, preview: boolean) => openCommitIn(c.hash, `${c.shortHash} ${c.subject}`, { preview });

  return (
    <div
      ref={paneRef}
      className={"graph-pane" + (open ? " open" : "")}
      style={open ? { height } : undefined}
    >
      <div className="pane-sash" onPointerDown={startResize} onDoubleClick={() => (setHeight(DEFAULT_HEIGHT), saveSetting(HEIGHT_KEY, String(DEFAULT_HEIGHT)))} />
      <div className="git-group-header pane-header" onClick={() => setOpenSaved(!open)}>
        {open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
        <span className="git-group-title">Graph</span>
        <div className="git-group-actions">
          <button
            className="icon-btn history-expand"
            title="Open Commit History"
            onClick={(e) => {
              e.stopPropagation();
              openHistory(null);
            }}
          >
            <ExpandIcon size={13} />
          </button>
        </div>
      </div>
      {open && (
        <div
          className="graph-scroll"
          onScroll={(e) => {
            const el = e.currentTarget;
            if (log?.hasMore && el.scrollTop + el.clientHeight > el.scrollHeight - 200) loadMore();
          }}
        >
          {error && <div className="git-clean">{error}</div>}
          {!error && log && commits.length === 0 && <div className="git-clean">No commits yet.</div>}
          {commits.map((c, i) => (
            <div
              key={c.hash}
              className={"commit-row" + (c.hash === activeHash ? " active" : "")}
              onClick={() => openCommit(c, true)}
              onDoubleClick={() => openCommit(c, false)}
              onContextMenu={(e) => {
                e.preventDefault();
                showMenu(e.clientX, e.clientY, commitMenu(c));
              }}
              title={`${c.subject}\n\n${c.shortHash} · ${c.authorName} · ${fullDate(c.date)}\n${syncLabel(c.sync, log!.upstream)}`}
            >
              <GraphCell row={graph.rows[i]} lanes={lanes} head={c.refs.some((r) => r === "HEAD" || r.startsWith("HEAD -> "))} />
              <span className="commit-subject">{c.subject}</span>
              <RefBadges refs={c.refs} compact />
              {c.sync !== "synced" && <SyncMark sync={c.sync} upstream={log!.upstream} />}
              <span className="commit-age">{shortAge(c.date)}</span>
            </div>
          ))}
          {loadingMore && <div className="git-clean">Loading…</div>}
        </div>
      )}
    </div>
  );
}

function GraphCell({ row, lanes, head }: { row: GraphRow | undefined; lanes: number; head: boolean }) {
  if (!row) return null;
  const x = (lane: number) => LANE_W / 2 + lane * LANE_W + 2;
  const mid = ROW_H / 2;
  const path = (l: GraphLine) => {
    const x1 = x(l.from);
    const x2 = x(l.to);
    if (l.part === "full") return `M${x1} 0V${ROW_H}`;
    const [y1, y2] = l.part === "top" ? [0, mid] : [mid, ROW_H];
    if (x1 === x2) return `M${x1} ${y1}V${y2}`;
    const c = (y1 + y2) / 2;
    return `M${x1} ${y1}C${x1} ${c} ${x2} ${c} ${x2} ${y2}`;
  };
  const cx = x(row.lane);
  const color = graphColor(row.color);
  return (
    <svg className="graph-cell" width={lanes * LANE_W + 4} height={ROW_H} aria-hidden>
      {row.lines.map((l, i) => (
        <path key={i} d={path(l)} stroke={graphColor(l.color)} strokeWidth={1.6} fill="none" />
      ))}
      {head ? (
        <>
          <circle cx={cx} cy={mid} r={5} fill="var(--bg-side)" stroke={color} strokeWidth={2} />
          <circle cx={cx} cy={mid} r={2} fill={color} />
        </>
      ) : row.merge ? (
        <circle cx={cx} cy={mid} r={3.6} fill="var(--bg-side)" stroke={color} strokeWidth={1.8} />
      ) : (
        <circle cx={cx} cy={mid} r={3.8} fill={color} stroke="var(--bg-side)" strokeWidth={1} />
      )}
    </svg>
  );
}

// ---- Modal --------------------------------------------------------------------------

const useHistoryModal = create<{ selected: string | null }>(() => ({ selected: null }));

/** Opens the history modal, optionally with a commit selected. */
export function openHistory(hash: string | null) {
  useHistoryModal.setState({ selected: hash });
  useApp.getState().setModal("history");
}

export function HistoryModal() {
  const root = useGit((s) => s.current);
  const selected = useHistoryModal((s) => s.selected);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const { log, logQuery, error, loadingMore, loadMore } = useLog(root, true, query, PAGE);
  const listRef = useRef<HTMLDivElement>(null);
  const handledQuery = useRef<string | null>(null);
  const close = () => useApp.getState().setModal(null);
  const select = (hash: string | null) => useHistoryModal.setState({ selected: hash });

  // Debounced search.
  useEffect(() => {
    const t = setTimeout(() => setQuery(input.trim()), 200);
    return () => clearTimeout(t);
  }, [input]);

  // When results for a new search arrive, select the first match. The first
  // load keeps a commit passed to openHistory(hash), and git refreshes or
  // parent links never reset the selection.
  useEffect(() => {
    if (!log || logQuery === null || logQuery === handledQuery.current) return;
    const first = handledQuery.current === null;
    handledQuery.current = logQuery;
    if (first && useHistoryModal.getState().selected) return;
    select(log.commits[0]?.hash ?? null);
  }, [log, logQuery]);

  useEffect(() => {
    listRef.current?.querySelector(".history-item.selected")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const commits = log?.commits ?? [];
  const move = (delta: number) => {
    if (commits.length === 0) return;
    const i = commits.findIndex((c) => c.hash === selected);
    // Nothing (or a commit outside the list) selected: start from the top.
    const next = i < 0 ? commits[0] : commits[Math.min(commits.length - 1, Math.max(0, i + delta))];
    select(next.hash);
    if (i + delta >= commits.length - 5) loadMore();
  };

  // On the window, so keys keep working after clicking rows (which take no focus).
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    const inText = e.target instanceof HTMLElement && e.target.closest("input, textarea") && !e.target.closest(".history-search");
    if (inText) return;
    if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal history-modal">
        <div className="modal-header">
          <span>Commit History</span>
          <span className="history-legend">
            <span>
              <SyncMark sync="local" upstream={log?.upstream ?? null} /> only local
            </span>
            <span>
              <SyncMark sync="remote" upstream={log?.upstream ?? null} /> only on remote
            </span>
            <span>
              <SyncMark sync="synced" upstream={log?.upstream ?? null} /> pushed
            </span>
            {log?.upstream && <span className="history-upstream">compared with {log.upstream}</span>}
          </span>
          <button className="icon-btn" onClick={close} title="Close">
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="history-body">
          <div className="history-list-pane">
            <div className="history-search">
              <SearchIcon size={14} />
              <input
                autoFocus
                value={input}
                placeholder="Search by message, author, branch or hash"
                spellCheck={false}
                onChange={(e) => setInput(e.target.value)}
              />
            </div>
            <div
              className="history-list"
              ref={listRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.scrollTop + el.clientHeight > el.scrollHeight - 200) loadMore();
              }}
            >
              {error && <div className="pick-empty">{error}</div>}
              {!error && !log && <div className="pick-empty">Loading…</div>}
              {!error && log && commits.length === 0 && <div className="pick-empty">{query ? "No commits match." : "No commits yet."}</div>}
              {commits.map((c) => (
                <div
                  key={c.hash}
                  className={"history-item" + (c.hash === selected ? " selected" : "")}
                  onClick={() => select(c.hash)}
                  onDoubleClick={() => {
                    close();
                    openCommitIn(c.hash, `${c.shortHash} ${c.subject}`, { preview: false });
                  }}
                >
                  <SyncMark sync={c.sync} upstream={log?.upstream ?? null} />
                  <div className="history-item-main">
                    <div className="history-item-top">
                      <span className="commit-subject">{c.subject}</span>
                      <RefBadges refs={c.refs} compact />
                    </div>
                    <div className="history-item-meta">
                      <span className="mono">{c.shortHash}</span>
                      <span>{c.authorName}</span>
                      <span title={fullDate(c.date)}>{shortAge(c.date)}</span>
                    </div>
                  </div>
                </div>
              ))}
              {loadingMore && <div className="pick-empty">Loading…</div>}
            </div>
          </div>
          <div className="history-detail-pane">
            {selected ? <CommitInfo key={selected} hash={selected} onSelect={select} /> : <div className="pick-empty">Select a commit.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { A: "Added", M: "Modified", D: "Deleted", R: "Renamed", C: "Copied", T: "Type changed" };
const STATUS_COLOR: Record<string, string> = {
  A: "var(--git-added)",
  M: "var(--git-modified)",
  D: "var(--git-deleted)",
  R: "var(--git-added)",
  C: "var(--git-added)",
  T: "var(--git-modified)",
};

export function statusColor(status: string) {
  return STATUS_COLOR[status] ?? "var(--git-modified)";
}

/** Commit metadata and changed files, without diffs. */
function CommitInfo({ hash, onSelect }: { hash: string; onSelect(hash: string): void }) {
  const root = useGit((s) => s.current);
  const version = useGit((s) => s.version);
  const [details, setDetails] = useState<CommitDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!root) return;
    let cancelled = false;
    gitApi
      .commitDetails(root, hash)
      .then((d) => !cancelled && (setDetails(d), setError(null)))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [root, hash, version]);

  if (error) return <div className="pick-empty">{error}</div>;
  if (!details) return <div className="pick-empty">Loading…</div>;

  const d = details;
  const additions = d.files.reduce((n, f) => n + (f.additions ?? 0), 0);
  const deletions = d.files.reduce((n, f) => n + (f.deletions ?? 0), 0);
  const committerDiffers = d.committerName !== d.authorName || d.committerEmail !== d.authorEmail;

  return (
    <div className="commit-info">
      <div className="commit-info-head">
        <h2 className="selectable">{d.subject}</h2>
        <button
          className="btn"
          onClick={() => {
            useApp.getState().setModal(null);
            openCommitIn(d.hash, `${d.hash.slice(0, 7)} ${d.subject}`, { preview: false });
          }}
        >
          Open Changes
        </button>
      </div>
      {d.body && <pre className="commit-body selectable">{d.body}</pre>}

      <div className="commit-meta">
        <span>Status</span>
        <span className="commit-sync">
          <SyncMark sync={d.sync} upstream={d.upstream} />
          {syncLabel(d.sync, d.upstream)}
        </span>

        <span>Commit</span>
        <span className="mono selectable commit-hash">
          {d.hash}
          <button className="icon-btn" title="Copy Commit Hash" onClick={() => copy(d.hash, "commit hash")}>
            <CopyIcon size={13} />
          </button>
        </span>

        <span>{d.parents.length > 1 ? "Parents" : "Parent"}</span>
        <span className="mono">
          {d.parents.length === 0 && <span className="muted">none (first commit)</span>}
          {d.parents.map((p) => (
            <button key={p} className="link" onClick={() => onSelect(p)} title="Show this commit">
              {p.slice(0, 7)}
            </button>
          ))}
        </span>

        <span>Author</span>
        <span className="selectable">
          {d.authorName} <span className="muted">&lt;{d.authorEmail}&gt;</span>
        </span>

        <span>Date</span>
        <span className="selectable">
          {fullDate(d.authorDate)} <span className="muted">({longAge(d.authorDate)})</span>
        </span>

        {committerDiffers && (
          <>
            <span>Committer</span>
            <span className="selectable">
              {d.committerName} <span className="muted">&lt;{d.committerEmail}&gt;</span>
            </span>
          </>
        )}
        {d.committerDate !== d.authorDate && (
          <>
            <span>Committed</span>
            <span className="selectable">{fullDate(d.committerDate)}</span>
          </>
        )}

        {d.refs.length > 0 && (
          <>
            <span>Refs</span>
            <span>
              <RefBadges refs={d.refs} />
            </span>
          </>
        )}
      </div>

      <div className="commit-files-title">
        {d.files.length} {d.files.length === 1 ? "file" : "files"} changed
        <span className="added">+{additions}</span>
        <span className="deleted">−{deletions}</span>
        {d.parents.length > 1 && <span className="muted">(against the first parent)</span>}
      </div>
      <div className="commit-files">
        {d.files.map((f) => (
          <div key={f.path} className="commit-file" title={`${STATUS_LABEL[f.status] ?? f.status}: ${f.oldPath ? `${f.oldPath} → ` : ""}${f.path}`}>
            <FileTypeIcon name={basename(f.path)} size={16} />
            <span className="commit-file-name">{basename(f.path)}</span>
            <span className="commit-file-dir">{f.oldPath ? `${f.oldPath} →` : dirname(f.path) === f.path ? "" : dirname(f.path)}</span>
            <FileStats file={f} />
            <span className="git-letter" style={{ color: statusColor(f.status) }}>
              {f.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FileStats({ file }: { file: { additions: number | null; deletions: number | null } }) {
  if (file.additions === null) return <span className="file-stats muted">binary</span>;
  return (
    <span className="file-stats">
      {file.additions > 0 && <span className="added">+{file.additions}</span>}
      {(file.deletions ?? 0) > 0 && <span className="deleted">−{file.deletions}</span>}
    </span>
  );
}
