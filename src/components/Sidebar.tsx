import { useApp, type SidebarView } from "../store/app";
import { useTree } from "../store/tree";
import { basename } from "../lib/paths";
import { FileTree, startCreate } from "./FileTree";
import { useContextMenu } from "./ContextMenu";
import { CollapseIcon, FilePlusIcon, FilesIcon, FolderPlusIcon, GitBranchIcon, RefreshIcon } from "./Icons";
import { GitPanel } from "./GitPanel";
import { useGit } from "../store/git";
import type { ReactNode } from "react";

export function Sidebar() {
  const view = useApp((s) => s.sidebarView);
  const changes = useGit((s) => Object.values(s.statuses).reduce((n, st) => n + st.files.length, 0));
  return (
    <div className="sidebar">
      <div className="sidebar-tabs">
        <SidebarTab view="files" label="Files" icon={<FilesIcon size={15} />} />
        <SidebarTab view="git" label="Git" icon={<GitBranchIcon size={15} />} badge={changes} />
      </div>
      <div className="sidebar-body">{view === "files" ? <FilesView /> : <GitPanel />}</div>
    </div>
  );
}

function SidebarTab(props: { view: SidebarView; label: string; icon: ReactNode; badge?: number }) {
  const active = useApp((s) => s.sidebarView === props.view);
  return (
    <button
      className={"sidebar-tab" + (active ? " active" : "")}
      onClick={() => useApp.getState().setSidebar(props.view)}
      title={props.label}
    >
      {props.icon}
      <span>{props.label}</span>
      {!!props.badge && <span className="badge">{props.badge}</span>}
    </button>
  );
}

function FilesView() {
  const root = useTree((s) => s.root);
  const showMenu = useContextMenu((s) => s.show);
  const decorations = useGit((s) => s.decorations);
  if (!root) return null;

  const onEmptyContextMenu = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY, [
      { label: "New File…", onClick: () => startCreate(root, "new-file") },
      { label: "New Folder…", onClick: () => startCreate(root, "new-folder") },
    ]);
  };

  return (
    <div className="files-view">
      <div className="section-header">
        <span className="section-title" title={root}>
          {basename(root)}
        </span>
        <div className="section-actions">
          <button className="icon-btn" title="New File" onClick={() => startCreate(root, "new-file")}>
            <FilePlusIcon size={15} />
          </button>
          <button className="icon-btn" title="New Folder" onClick={() => startCreate(root, "new-folder")}>
            <FolderPlusIcon size={15} />
          </button>
          <button className="icon-btn" title="Refresh" onClick={() => useTree.getState().refresh("all")}>
            <RefreshIcon size={14} />
          </button>
          <button className="icon-btn" title="Collapse All" onClick={() => useTree.getState().collapseAll()}>
            <CollapseIcon size={15} />
          </button>
        </div>
      </div>
      <div className="files-scroll" onContextMenu={onEmptyContextMenu}>
        <FileTree decorate={(path) => decorations.get(path)} />
      </div>
    </div>
  );
}
