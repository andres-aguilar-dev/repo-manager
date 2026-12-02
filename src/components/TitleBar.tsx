import { useApp } from "../store/app";
import { basename, isMac, tildify } from "../lib/paths";
import { zoomFactor } from "../lib/settings";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { PanelBottomIcon, PanelLeftIcon, PanelRightIcon, SettingsIcon } from "./Icons";

export function TitleBar() {
  const root = useApp((s) => s.root);
  const recent = useApp((s) => s.recent);
  const settings = useApp((s) => s.settings);
  const sidebarVisible = useApp((s) => s.sidebarVisible);
  const panelVisible = useApp((s) => s.panelVisible);
  const showMenu = useContextMenu((s) => s.show);

  const folderMenu = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items: MenuItem[] = [
      { label: "Open Folder…", onClick: () => useApp.getState().openFolder() },
      { label: "Open File…", onClick: () => useApp.getState().pickFile() },
      ...(root ? [{ label: "Close Folder", onClick: () => useApp.getState().closeFolder() }] : []),
    ];
    const others = recent.filter((r) => r !== root).slice(0, 8);
    if (others.length) {
      items.push("separator");
      for (const path of others) items.push({ label: tildify(path), onClick: () => useApp.getState().openFolder(path) });
    }
    showMenu(r.left, r.bottom + 4, items);
  };

  const SidebarIcon = settings.sidebarSide === "left" ? PanelLeftIcon : PanelRightIcon;
  const PanelIcon = settings.terminalPosition === "bottom" ? PanelBottomIcon : PanelRightIcon;

  return (
    // Counter-zoomed so it keeps its size (and stays aligned with the native
    // traffic lights) whatever the window zoom is.
    <div className={"titlebar" + (isMac ? " mac" : "")} data-tauri-drag-region style={{ zoom: 1 / zoomFactor(settings.zoomLevel) }}>
      <div className="titlebar-side" data-tauri-drag-region />
      <button className="titlebar-folder" onClick={folderMenu} title={root ?? undefined}>
        {root ? basename(root) : "Repo Manager"}
      </button>
      <div className="titlebar-side right" data-tauri-drag-region>
        <button
          className={"icon-btn" + (sidebarVisible ? " on" : "")}
          title="Toggle Sidebar"
          onClick={() => useApp.getState().toggleSidebar()}
        >
          <SidebarIcon size={15} />
        </button>
        <button
          className={"icon-btn" + (panelVisible ? " on" : "")}
          title="Toggle Terminal"
          onClick={() => useApp.getState().togglePanel()}
        >
          <PanelIcon size={15} />
        </button>
        <button className="icon-btn" title="Settings" onClick={() => useApp.getState().setModal("settings")}>
          <SettingsIcon size={15} />
        </button>
      </div>
    </div>
  );
}
