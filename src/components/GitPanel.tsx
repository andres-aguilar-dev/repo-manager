import { useState, type ReactNode } from "react";
import { useApp } from "../store/app";
import { fileBadge, groupFiles, KIND_COLOR, useGit } from "../store/git";
import type { GitFile } from "../lib/ipc";
import { basename, dirname, isMac, relative } from "../lib/paths";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { GraphPane, openHistory } from "./History";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  DiffIcon,
  FileIcon,
  FileTypeIcon,
  GitBranchIcon,
  MinusIcon,
  MoreIcon,
  PlusIcon,
  RefreshIcon,
  FolderTypeIcon,
  UndoIcon,
} from "./Icons";

type Group = "conflicts" | "staged" | "changes";

export function GitPanel() {
  const status = useGit((s) => s.status);
  const busy = useGit((s) => s.busy);
  const discovered = useGit((s) => s.discovered);
  const repos = useGit((s) => s.repos);
  const root = useApp((s) => s.root);

  if (!root) return null;
  if (!discovered) return <div className="git-empty">Loading…</div>;
  if (repos.length === 0) {
    return (
      <div className="git-empty">
        <p>No git repositories in this folder.</p>
        <button className="btn primary" onClick={() => useGit.getState().init()} disabled={!!busy}>
          Initialize Repository
        </button>
      </div>
    );
  }
  if (!status) {
    return (
      <div className="git-panel">
        {repos.length > 1 && <RepoList />}
        <div className="git-empty">Loading…</div>
      </div>
    );
  }

  const groups = groupFiles(status);
  return (
    <div className="git-panel">
      {/* Changes scroll on their own; the graph stays docked below. */}
      <div className="changes-pane">
        {repos.length > 1 && <RepoList />}
        <BranchHeader />
        {status.operation && <OperationBanner conflicts={groups.conflicts.length} />}
        <CommitBox stagedCount={groups.staged.length} changesCount={groups.changes.length} />
        <div className="git-groups">
          {groups.conflicts.length > 0 && <FileGroup group="conflicts" title="Merge Changes" files={groups.conflicts} />}
          {groups.staged.length > 0 && <FileGroup group="staged" title="Staged Changes" files={groups.staged} />}
          <FileGroup group="changes" title="Changes" files={groups.changes} />
          {status.files.length === 0 && <div className="git-clean">No changes. Working tree clean.</div>}
        </div>
      </div>
      <GraphPane />
    </div>
  );
}

/** Nested repositories found in the open folder; the selected one drives the panel. */
function RepoList() {
  const repos = useGit((s) => s.repos);
  const statuses = useGit((s) => s.statuses);
  const current = useGit((s) => s.current);
  const root = useApp((s) => s.root) ?? "";
  const [open, setOpen] = useState(true);

  return (
    <div className="git-group repo-list">
      <div className="git-group-header" onClick={() => setOpen(!open)}>
        {open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
        <span className="git-group-title">Repositories</span>
        <div className="git-group-actions">
          <button
            className="icon-btn"
            title="Search for Repositories Again"
            onClick={(e) => {
              e.stopPropagation();
              useGit.getState().discover();
            }}
          >
            <RefreshIcon size={13} />
          </button>
        </div>
        <span className="git-count">{repos.length}</span>
      </div>
      {open &&
        repos.map((repo) => {
          const st = statuses[repo];
          const rel = relative(root, repo);
          const name = rel && !rel.startsWith("/") ? rel : basename(repo);
          const branch = st ? (st.detached ? (st.headOid?.slice(0, 7) ?? "detached") : (st.branch ?? "")) : "";
          return (
            <div
              key={repo}
              className={"repo-row" + (repo === current ? " active" : "")}
              onClick={() => useGit.getState().selectRepo(repo)}
              title={`${repo}${branch ? ` (${branch})` : ""}`}
            >
              <FolderTypeIcon name={name} open={false} size={16} />
              <span className="repo-name">{name}</span>
              <span className="repo-branch">
                <GitBranchIcon size={11} />
                {branch}
              </span>
              {st && st.behind > 0 && (
                <span className="repo-sync" title={`${st.behind} to pull`}>
                  ↓{st.behind}
                </span>
              )}
              {st && st.ahead > 0 && (
                <span className="repo-sync" title={`${st.ahead} to push`}>
                  ↑{st.ahead}
                </span>
              )}
              {st && st.files.length > 0 && <span className="git-count">{st.files.length}</span>}
            </div>
          );
        })}
    </div>
  );
}

function BranchHeader() {
  const status = useGit((s) => s.status)!;
  const busy = useGit((s) => s.busy);
  const amend = useGit((s) => s.amend);
  const showMenu = useContextMenu((s) => s.show);
  const git = useGit.getState();
  const branch = status.detached ? `(detached ${status.headOid?.slice(0, 7) ?? ""})` : (status.branch ?? "");

  const more = (e: React.MouseEvent) => {
    const groups = groupFiles(status);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items: MenuItem[] = [
      { label: "Pull", onClick: () => git.pull(), disabled: !status.upstream },
      { label: "Push", onClick: () => git.push(), disabled: !status.hasRemote },
      { label: "Fetch", onClick: () => git.fetch(), disabled: !status.hasRemote },
      "separator",
      { label: "Stage All Changes", onClick: () => git.stage(groups.changes), disabled: !groups.changes.length },
      { label: "Unstage All Changes", onClick: () => git.unstage(groups.staged), disabled: !groups.staged.length },
      {
        label: "Discard All Changes",
        danger: true,
        onClick: () => git.discard(groups.changes),
        disabled: !groups.changes.length,
      },
      "separator",
      {
        label: "Amend Last Commit",
        checked: amend,
        onClick: () => git.setAmend(!amend),
        disabled: !!status.operation || !status.headOid,
      },
      "separator",
      { label: "Switch Branch…", onClick: () => useApp.getState().setModal("branches") },
      { label: "Commit History…", onClick: () => openHistory(null) },
    ];
    showMenu(r.right - 190, r.bottom + 4, items);
  };

  return (
    <div className="git-header">
      <button className="git-branch" title="Switch Branch" onClick={() => useApp.getState().setModal("branches")}>
        <GitBranchIcon size={14} />
        <span>{branch}</span>
        <ChevronDownIcon size={12} />
      </button>
      <div className="git-header-actions">
        {busy && <span className="git-busy">{busy}</span>}
        <button className="icon-btn" title="Refresh" onClick={() => git.discover()}>
          <RefreshIcon size={14} />
        </button>
        <button
          className="icon-btn sync"
          title={status.upstream ? `Pull from ${status.upstream}` : "No upstream branch"}
          disabled={!!busy || !status.upstream}
          onClick={() => git.pull()}
        >
          <ArrowDownIcon size={14} />
          {status.behind > 0 && <span>{status.behind}</span>}
        </button>
        <button
          className="icon-btn sync"
          title={status.upstream ? `Push to ${status.upstream}` : "Publish branch"}
          disabled={!!busy || !status.hasRemote}
          onClick={() => git.push()}
        >
          <ArrowUpIcon size={14} />
          {status.ahead > 0 && <span>{status.ahead}</span>}
        </button>
        <button className="icon-btn" title="More Actions" onClick={more}>
          <MoreIcon size={14} />
        </button>
      </div>
    </div>
  );
}

function OperationBanner({ conflicts }: { conflicts: number }) {
  const status = useGit((s) => s.status)!;
  const busy = useGit((s) => s.busy);
  const op = status.operation!;
  const label = { merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-pick", revert: "Revert" }[op];
  return (
    <div className={"git-operation" + (conflicts ? " has-conflicts" : "")}>
      <div className="git-operation-text">
        <strong>{label} in progress</strong>
        <span>
          {conflicts > 0
            ? `${conflicts} file${conflicts === 1 ? "" : "s"} with conflicts. Resolve them, then continue.`
            : "No conflicts left. You can continue."}
        </span>
      </div>
      <div className="git-operation-actions">
        <button className="btn primary" disabled={!!busy || conflicts > 0} onClick={() => useGit.getState().operation("continue")}>
          Continue
        </button>
        <button className="btn" disabled={!!busy} onClick={() => useGit.getState().operation("abort")}>
          Abort
        </button>
      </div>
    </div>
  );
}

function CommitBox({ stagedCount, changesCount }: { stagedCount: number; changesCount: number }) {
  const message = useGit((s) => s.message);
  const amend = useGit((s) => s.amend);
  const busy = useGit((s) => s.busy);
  const status = useGit((s) => s.status)!;
  const multi = useGit((s) => s.repos.length > 1);
  const git = useGit.getState();
  const op = status.operation;

  const label = op
    ? `Commit ${op === "merge" ? "Merge" : "& Continue"}`
    : amend
      ? "Amend Commit"
      : stagedCount > 0
        ? "Commit"
        : changesCount > 0
          ? "Commit All"
          : "Commit";

  return (
    <div className="commit-box">
      <textarea
        value={message}
        placeholder={`Message (${isMac ? "⌘↵" : "Ctrl+Enter"} to commit${multi ? ` on "${basename(status.repoRoot)}"` : ""})`}
        rows={Math.min(8, Math.max(2, message.split("\n").length))}
        onChange={(e) => git.setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (isMac ? e.metaKey : e.ctrlKey)) {
            e.preventDefault();
            git.commit();
          }
        }}
        spellCheck={false}
      />
      <div className="commit-actions">
        <button
          className="btn primary commit-btn"
          disabled={!!busy}
          onClick={() => git.commit()}
          title={stagedCount === 0 && !op && !amend ? "Stages all changes and commits them" : undefined}
        >
          <CheckIcon size={14} />
          {label}
        </button>
        {amend && (
          <button className="icon-btn" title="Stop amending (back to a normal commit)" onClick={() => git.setAmend(false)}>
            <CloseIcon size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

function FileGroup({ group, title, files }: { group: Group; title: string; files: GitFile[] }) {
  const [open, setOpen] = useState(true);
  const git = useGit.getState();

  const repo = useGit((s) => s.current);
  const viewAll = repo && group !== "conflicts" && (
    <button
      className="icon-btn"
      title={group === "staged" ? "View All Staged Changes" : "View All Changes"}
      onClick={(e) => {
        e.stopPropagation();
        useApp.getState().openChanges(repo, group === "staged");
      }}
    >
      <DiffIcon size={14} />
    </button>
  );

  const actions: ReactNode =
    group === "staged" ? (
      <>
        {viewAll}
        <button className="icon-btn" title="Unstage All" onClick={(e) => (e.stopPropagation(), git.unstage(files))}>
          <MinusIcon size={14} />
        </button>
      </>
    ) : group === "changes" ? (
      <>
        {viewAll}
        <button className="icon-btn" title="Discard All" onClick={(e) => (e.stopPropagation(), git.discard(files))}>
          <UndoIcon size={14} />
        </button>
        <button className="icon-btn" title="Stage All" onClick={(e) => (e.stopPropagation(), git.stage(files))}>
          <PlusIcon size={14} />
        </button>
      </>
    ) : (
      <button className="icon-btn" title="Mark All as Resolved" onClick={(e) => (e.stopPropagation(), git.stage(files))}>
        <PlusIcon size={14} />
      </button>
    );

  return (
    <div className="git-group">
      <div className="git-group-header" onClick={() => setOpen(!open)}>
        {open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
        <span className="git-group-title">{title}</span>
        <div className="git-group-actions">{files.length > 0 && actions}</div>
        <span className="git-count">{files.length}</span>
      </div>
      {open && files.map((f) => <FileRow key={f.path} file={f} group={group} />)}
    </div>
  );
}

function FileRow({ file, group }: { file: GitFile; group: Group }) {
  const git = useGit.getState();
  const showMenu = useContextMenu((s) => s.show);
  const active = useApp((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab || tab.path !== file.path) return false;
    if (group === "conflicts") return tab.kind === "file";
    return tab.kind === "diff" && tab.staged === (group === "staged");
  });
  const { letter, kind } = fileBadge(file, group === "staged");
  const repoRoot = useGit((s) => s.status?.repoRoot ?? "");
  const dir = dirname(file.relPath) === file.relPath ? "" : dirname(file.relPath);
  const deleted = kind === "deleted";

  const open = (preview: boolean) => {
    const app = useApp.getState();
    if (group === "conflicts") app.openFile(file.path, { preview });
    else app.openDiff(file.path, group === "staged", { preview });
  };

  const openFile = () => useApp.getState().openFile(file.path, { preview: false });

  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    const items: MenuItem[] = [
      { label: group === "conflicts" ? "Open File" : "Open Changes", onClick: () => open(false) },
      ...(group !== "conflicts" ? [{ label: "Open File", onClick: openFile, disabled: deleted && group === "changes" }] : []),
      "separator",
      group === "staged"
        ? { label: "Unstage Changes", onClick: () => git.unstage([file]) }
        : { label: group === "conflicts" ? "Mark as Resolved" : "Stage Changes", onClick: () => git.stage([file]) },
      ...(group === "changes" ? [{ label: "Discard Changes", danger: true, onClick: () => git.discard([file]) }] : []),
      "separator",
      { label: "Copy Path", onClick: () => navigator.clipboard.writeText(file.path) },
      { label: "Copy Relative Path", onClick: () => navigator.clipboard.writeText(file.relPath) },
    ];
    showMenu(e.clientX, e.clientY, items);
  };

  return (
    <div
      className={"git-file" + (active ? " active" : "")}
      onClick={() => open(true)}
      onDoubleClick={() => open(false)}
      onContextMenu={menu}
      title={`${file.relPath}${file.origRelPath ? ` ← ${file.origRelPath}` : ""}`}
      data-root={repoRoot}
    >
      <FileTypeIcon name={basename(file.path)} size={16} />
      <span className={"git-file-name" + (deleted ? " deleted" : "")}>{basename(file.path)}</span>
      <span className="git-file-dir">{dir}</span>
      <div className="git-file-actions" onClick={(e) => e.stopPropagation()}>
        {!(deleted && group === "changes") && (
          <button className="icon-btn" title="Open File" onClick={openFile}>
            <FileIcon size={14} />
          </button>
        )}
        {group === "changes" && (
          <button className="icon-btn" title="Discard Changes" onClick={() => git.discard([file])}>
            <UndoIcon size={14} />
          </button>
        )}
        {group === "staged" ? (
          <button className="icon-btn" title="Unstage Changes" onClick={() => git.unstage([file])}>
            <MinusIcon size={14} />
          </button>
        ) : (
          <button
            className="icon-btn"
            title={group === "conflicts" ? "Mark as Resolved" : "Stage Changes"}
            onClick={() => git.stage([file])}
          >
            <PlusIcon size={14} />
          </button>
        )}
      </div>
      <span className="git-letter" style={{ color: KIND_COLOR[kind] }}>
        {letter}
      </span>
    </div>
  );
}
