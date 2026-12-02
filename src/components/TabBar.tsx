import { useApp, type Tab } from "../store/app";
import { useTree } from "../store/tree";
import { basename, dirname, relative } from "../lib/paths";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { CloseIcon, DiffIcon, FileTypeIcon, GitCommitIcon } from "./Icons";
import { openHistory } from "./History";
import { useGit } from "../store/git";

function tabTitle(tab: Tab): string {
  if (tab.kind === "commit") return tab.title.length > 40 ? tab.title.slice(0, 39) + "…" : tab.title;
  if (tab.kind === "changes") return `${tab.staged ? "Staged Changes" : "Changes"} (${basename(tab.repo)})`;
  const name = basename(tab.path);
  return tab.kind === "diff" ? `${name} (${tab.staged ? "Index" : "Working Tree"})` : name;
}

/** Parent folder shown next to tabs that share the same file name. */
function disambiguation(tab: Tab, tabs: Tab[]): string | null {
  if (tab.kind === "commit" || tab.kind === "changes") return null;
  const name = basename(tab.path);
  const clash = tabs.some((t) => basename(t.path) === name && t.path !== tab.path);
  return clash ? basename(dirname(tab.path)) : null;
}

export function TabBar() {
  const tabs = useApp((s) => s.tabs);
  const activeTabId = useApp((s) => s.activeTabId);
  const dirty = useApp((s) => s.dirty);
  const root = useApp((s) => s.root) ?? "";
  const showMenu = useContextMenu((s) => s.show);

  if (tabs.length === 0) return null;

  const closeMany = async (ids: string[]) => {
    for (const id of ids) if (!(await useApp.getState().closeTab(id))) break;
  };

  const menuFor = (tab: Tab): MenuItem[] => {
    const idx = tabs.findIndex((t) => t.id === tab.id);
    const close: MenuItem[] = [
      { label: "Close", onClick: () => useApp.getState().closeTab(tab.id) },
      { label: "Close Others", onClick: () => closeMany(tabs.filter((t) => t.id !== tab.id).map((t) => t.id)) },
      { label: "Close to the Right", onClick: () => closeMany(tabs.slice(idx + 1).map((t) => t.id)) },
      { label: "Close All", onClick: () => closeMany(tabs.map((t) => t.id)) },
    ];
    if (tab.kind === "changes") return close;
    if (tab.kind === "commit") {
      return [
        ...close,
        "separator",
        { label: "Copy Commit Hash", onClick: () => navigator.clipboard.writeText(tab.hash) },
        {
          label: "View Details",
          onClick: () => {
            useGit.getState().selectRepo(tab.repo);
            openHistory(tab.hash);
          },
        },
      ];
    }
    return [
      ...close,
      "separator",
      { label: "Copy Path", onClick: () => navigator.clipboard.writeText(tab.path) },
      { label: "Copy Relative Path", onClick: () => navigator.clipboard.writeText(relative(root, tab.path)) },
      {
        label: "Reveal in Files",
        onClick: () => {
          useApp.getState().setSidebar("files");
          useTree.getState().reveal(tab.path);
        },
      },
    ];
  };

  return (
    <div className="tabbar">
      {tabs.map((tab) => {
        const isDirty = !!dirty[tab.path];
        const extra = disambiguation(tab, tabs);
        return (
          <div
            key={tab.id}
            className={"tab" + (tab.id === activeTabId ? " active" : "") + (tab.preview ? " preview" : "")}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                useApp.getState().closeTab(tab.id);
              } else if (e.button === 0) {
                useApp.getState().activateTab(tab.id);
              }
            }}
            onDoubleClick={() => useApp.getState().pinTab(tab.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              showMenu(e.clientX, e.clientY, menuFor(tab));
            }}
            title={tab.kind === "commit" ? `Commit ${tab.hash}` : tab.kind === "changes" ? tab.repo : tab.path}
          >
            {tab.kind === "commit" ? (
              <GitCommitIcon size={14} />
            ) : tab.kind === "changes" ? (
              <DiffIcon size={14} />
            ) : (
              <FileTypeIcon name={basename(tab.path)} size={14} />
            )}
            <span className="tab-title">{tabTitle(tab)}</span>
            {extra && <span className="tab-extra">{extra}</span>}
            <button
              className={"tab-close" + (isDirty && !(tab.kind === "diff" && tab.staged) ? " dirty" : "")}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => useApp.getState().closeTab(tab.id)}
              title="Close"
            >
              <span className="dot" />
              <CloseIcon size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
