import { useApp, useActiveTab } from "../store/app";
import { isMac } from "../lib/paths";
import { TabBar } from "./TabBar";
import { CodeEditor } from "./CodeEditor";
import { DiffView } from "./DiffView";
import { CommitView } from "./CommitView";
import { ChangesView } from "./ChangesView";
import { ConflictBar } from "./ConflictBar";
import { fileStatus, useGit } from "../store/git";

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
        {tab?.kind === "file" && !tab.error && !tab.binary && <CodeEditor path={tab.path} />}
        {tab?.kind === "diff" && <DiffView key={tab.id} tab={tab} />}
        {tab?.kind === "commit" && <CommitView key={tab.id} tab={tab} />}
        {tab?.kind === "changes" && <ChangesView key={tab.id} tab={tab} />}
      </div>
    </div>
  );
}

function EmptyEditor() {
  const hints: [string, string][] = [
    ["Go to File", `${mod}P`],
    ["Files", `${mod}⇧E`],
    ["Source Control", `${mod}⇧G`],
    ["Toggle Terminal", `${mod}J`],
    ["Toggle Sidebar", `${mod}B`],
    ["Settings", `${mod},`],
  ];
  return (
    <div className="empty-editor">
      <div className="shortcut-list">
        {hints.map(([label, keys]) => (
          <div key={label} className="shortcut">
            <span>{label}</span>
            <kbd>{keys}</kbd>
          </div>
        ))}
      </div>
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
