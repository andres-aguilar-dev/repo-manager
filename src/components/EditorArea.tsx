import type { ReactNode } from "react";
import type { GitStatus } from "../lib/ipc";
import { useApp, useActiveTab } from "../store/app";
import { basename, isMac } from "../lib/paths";
import { TabBar } from "./TabBar";
import { CodeEditor } from "./CodeEditor";
import { DiffView } from "./DiffView";
import { CommitView } from "./CommitView";
import { ChangesView } from "./ChangesView";
import { ConflictBar } from "./ConflictBar";
import { DiffImage, FILE_ONLY, ImageView } from "./ImageView";
import { isImagePath } from "../lib/images";
import { fileStatus, useGit } from "../store/git";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircleIcon,
  FileIcon,
  FolderIcon,
  GearIcon,
  GitBranchIcon,
  PanelLeftIcon,
  SquareTerminalIcon,
} from "./Icons";

const mod = isMac ? "⌘" : "Ctrl+";

export function EditorArea() {
  const tab = useActiveTab();
  const inConflict = useGit((s) => !!tab && tab.kind === "file" && !!fileStatus(s.statuses, tab.path)?.conflict);
  return (
    <div className="editor-area">
      <TabBar />
      {inConflict && tab && <ConflictBar path={tab.path} />}
      <div className="editor-content">
        {!tab && <EmptyEditor />}
        {tab?.error && <div className="editor-message">{tab.error}</div>}
        {tab && !tab.error && tab.binary && <div className="editor-message">This file is binary and cannot be shown.</div>}
        {tab?.kind === "file" && !tab.error && !tab.binary &&
          (isImagePath(tab.path) ? <ImageView key={tab.id} path={tab.path} sources={FILE_ONLY} /> : <CodeEditor path={tab.path} />)}
        {tab?.kind === "diff" && (isImagePath(tab.path) ? <DiffImage key={tab.id} tab={tab} /> : <DiffView key={tab.id} tab={tab} />)}
        {tab?.kind === "commit" && <CommitView key={tab.id} tab={tab} />}
        {tab?.kind === "changes" && <ChangesView key={tab.id} tab={tab} />}
      </div>
    </div>
  );
}

function EmptyEditor() {
  const root = useApp((s) => s.root);
  const repo = useGit((s) => s.current);
  const status = useGit((s) => s.status);
  const app = useApp.getState();
  const hints: [string, string, ReactNode, () => void][] = [
    ["Go to File", `${mod}P`, <FileIcon size={16} />, () => app.setModal("quickOpen")],
    ["Files", `${mod}⇧E`, <FolderIcon size={16} />, () => app.setSidebar("files")],
    ["Source Control", `${mod}⇧G`, <GitBranchIcon size={16} />, () => app.setSidebar("git")],
    ["Toggle Terminal", `${mod}J`, <SquareTerminalIcon size={16} />, () => app.togglePanel()],
    ["Toggle Sidebar", `${mod}B`, <PanelLeftIcon size={16} />, () => app.toggleSidebar()],
    ["Settings", `${mod},`, <GearIcon size={16} />, () => app.setModal("settings")],
  ];
  const name = basename(repo ?? root ?? "");
  return (
    <div className="empty-editor">
      <div className="empty-inner">
        <div className="empty-logo">
          <GitBranchIcon size={40} strokeWidth={2} />
        </div>
        {name && <div className="empty-name">{name}</div>}
        {status && status.repoRoot === repo && <SyncState status={status} />}
        <div className="shortcut-list">
          {hints.map(([label, keys, icon, run]) => (
            <button key={label} className="shortcut" onClick={run}>
              <span className="shortcut-icon">{icon}</span>
              <span className="shortcut-label">{label}</span>
              <kbd>{keys}</kbd>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Where the current branch stands against its remote. */
function SyncState({ status }: { status: GitStatus }) {
  if (!status.hasRemote) return <div className="empty-sync muted">No remote</div>;
  if (!status.upstream) return <div className="empty-sync muted">Branch not published</div>;
  if (status.ahead === 0 && status.behind === 0) {
    return (
      <div className="empty-sync">
        <CheckCircleIcon size={16} />
        Synced with remote
      </div>
    );
  }
  const parts = [
    status.ahead > 0 && `${status.ahead} to push`,
    status.behind > 0 && `${status.behind} to pull`,
  ].filter(Boolean);
  return (
    <div className="empty-sync pending">
      {status.ahead > 0 ? <ArrowUpIcon size={15} /> : <ArrowDownIcon size={15} />}
      {parts.join(" · ")}
    </div>
  );
}

export function Welcome() {
  const recent = useApp((s) => s.recent);
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <h1>Repo Manager</h1>
        <p className="welcome-sub">Files, git and terminals. Nothing else.</p>
        <button className="btn primary" onClick={() => useApp.getState().openFolder()}>
          Open Folder… <kbd>{mod}O</kbd>
        </button>
        {recent.length > 0 && (
          <div className="recent">
            <div className="recent-title">Recent</div>
            {recent.map((path) => (
              <button key={path} className="recent-item" onClick={() => useApp.getState().openFolder(path)} title={path}>
                <span className="recent-name">{path.split("/").filter(Boolean).pop()}</span>
                <span className="recent-path">{path}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
