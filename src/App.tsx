import { useEffect } from "react";
import { Allotment } from "allotment";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { message } from "@tauri-apps/plugin-dialog";
import "allotment/dist/style.css";
import "./styles.css";
import { useApp } from "./store/app";
import { useTree } from "./store/tree";
import { fileStatus, touchPaths, useGit } from "./store/git";
import { monaco, toggleComment } from "./lib/monaco";
import { applyCssTheme, getTheme } from "./lib/themes";
import { basename, isMac } from "./lib/paths";
import { zoomFactor } from "./lib/settings";
import { hasConflictMarkers } from "./lib/conflicts";
import * as docs from "./lib/docs";
import type { FsChange } from "./lib/ipc";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { EditorArea, Welcome } from "./components/EditorArea";
import { StatusBar } from "./components/StatusBar";
import { ContextMenu } from "./components/ContextMenu";
import { SettingsModal } from "./components/SettingsModal";
import { Toasts } from "./components/Toasts";
import { BranchPicker } from "./components/BranchPicker";
import { QuickOpen } from "./components/QuickOpen";
import { HistoryModal } from "./components/History";
import { TerminalPanel } from "./components/TerminalPanel";
import { useTerminals } from "./store/terminal";
import { applyTerminalSettings, handlePtyExit, setExitHandler, setTerminalGpu } from "./lib/terminals";
import { appApi } from "./lib/ipc";

function useGlobalShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const app = useApp.getState();
      const key = e.key.toLowerCase();
      let handled = true;

      // On macOS the menu bar owns ⌘S, ⌘O, ⌘W and ⌘, (see useMenu).
      if (!isMac && mod && !e.shiftKey && key === "s") app.saveActive();
      else if (!isMac && mod && !e.shiftKey && key === "o") app.openFolder();
      else if (!isMac && mod && !e.shiftKey && key === "w") {
        if (app.activeTabId) app.closeTab(app.activeTabId);
      } else if (mod && !e.shiftKey && key === "b") app.toggleSidebar();
      else if ((mod && !e.shiftKey && key === "j") || (e.ctrlKey && !e.shiftKey && e.key === "`")) app.togglePanel();
      else if (e.ctrlKey && e.shiftKey && (e.key === "`" || e.key === "~")) {
        app.togglePanel(true);
        useTerminals.getState().newTerminal();
      } else if (mod && e.key === "\\" && document.activeElement?.closest(".terminal-panel")) {
        useTerminals.getState().split();
      }
      // ⌘/ toggles comments. "/" is Shift+7 on Spanish layouts, where Monaco's own
      // binding (the US "/" key) never fires.
      else if (mod && !e.altKey && (e.key === "/" || (e.shiftKey && e.code === "Digit7" && (e.key === "7" || e.key === "/")))) {
        handled = toggleComment();
      }
      else if (mod && e.shiftKey && key === "e") app.setSidebar("files");
      else if (mod && e.shiftKey && key === "g") app.setSidebar("git");
      else if (!isMac && mod && key === ",") app.setModal(app.modal === "settings" ? null : "settings");
      else if (mod && !e.shiftKey && key === "p") app.setModal(app.modal === "quickOpen" ? null : "quickOpen");
      // "+" and "=" share a key on US layouts; "+" has its own key on Spanish ones.
      else if (mod && !e.altKey && (e.key === "=" || e.key === "+")) app.zoom(1);
      else if (mod && !e.altKey && (e.key === "-" || e.key === "_")) app.zoom(-1);
      else if (mod && !e.altKey && !e.shiftKey && e.key === "0") app.zoom(0);
      else if ((mod && e.shiftKey && e.key === "]") || (e.ctrlKey && e.key === "Tab" && !e.shiftKey)) app.cycleTab(1);
      else if ((mod && e.shiftKey && e.key === "[") || (e.ctrlKey && e.key === "Tab" && e.shiftKey)) app.cycleTab(-1);
      else handled = false;

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    // Capture phase: runs before Monaco and xterm handle the key.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}

/** Applies the zoom level to the webview. */
function useZoom(level: number) {
  useEffect(() => {
    getCurrentWebview()
      .setZoom(zoomFactor(level))
      .catch(() => {});
    setTerminalGpu(level === 0);
  }, [level]);
}

/** Folders listed in File > Open Recent, in menu order (ids are "recent-<index>"). */
let menuRecent: string[] = [];

/** Handles the macOS menu bar and keeps File > Open Recent up to date. */
function useMenu() {
  const recent = useApp((s) => s.recent);
  const root = useApp((s) => s.root);

  useEffect(() => {
    menuRecent = recent.filter((r) => r !== root).slice(0, 10);
    appApi.setRecentMenu(menuRecent).catch(() => {});
  }, [recent, root]);

  useEffect(() => {
    const unlisten = listen<string>("menu", ({ payload: id }) => {
      const app = useApp.getState();
      if (id.startsWith("recent-")) {
        const path = menuRecent[Number(id.slice(7))];
        if (path) app.openFolder(path);
        return;
      }
      switch (id) {
        case "quit":
          quit();
          break;
        case "settings":
          app.setModal(app.modal === "settings" ? null : "settings");
          break;
        case "open-folder":
          app.openFolder();
          break;
        case "open-file":
          app.pickFile();
          break;
        case "clear-recent":
          app.clearRecent();
          break;
        case "save":
          app.saveActive();
          break;
        case "close-tab":
          if (app.activeTabId) app.closeTab(app.activeTabId);
          break;
        case "close-folder":
          app.closeFolder();
          break;
        case "zoom-in":
          app.zoom(1);
          break;
        case "zoom-out":
          app.zoom(-1);
          break;
        case "zoom-reset":
          app.zoom(0);
          break;
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);
}

/** True when there is nothing unsaved, or the user chose to quit anyway. */
async function confirmQuit(): Promise<boolean> {
  const dirty = docs.openPaths().filter((p) => docs.isDirty(p));
  if (dirty.length === 0) return true;
  const answer = await message(`You have unsaved changes in ${dirty.length} file(s). Quit anyway?`, {
    title: "Unsaved changes",
    kind: "warning",
    buttons: { ok: "Quit", cancel: "Cancel" },
  });
  return answer === "Quit" || answer === "Ok";
}

/** Cmd+Q: closing the only window ends the app. */
async function quit() {
  if (await confirmQuit()) await getCurrentWindow().destroy();
}

function useTerminalEvents() {
  useEffect(() => {
    setExitHandler((id) => useTerminals.getState().close(id));
    const unlisten = listen<{ id: number }>("pty-exit", ({ payload }) => handlePtyExit(payload.id));
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);
}

/** Saving a conflicted file without markers left marks it as resolved (git add). */
function useAutoResolve() {
  useEffect(
    () =>
      docs.onSaved((path, content) => {
        const git = useGit.getState();
        const file = fileStatus(git.statuses, path);
        if (file?.conflict && !hasConflictMarkers(content)) {
          git.stage([file]).then(() => useApp.getState().toast(`Marked ${basename(path)} as resolved.`));
        }
      }),
    [],
  );
}

function useFsEvents() {
  useEffect(() => {
    const unlisten = listen<FsChange>("fs-change", ({ payload }) => {
      const target = payload.overflow ? "all" : payload.paths;
      if (payload.overflow || payload.paths.length) {
        useTree.getState().refresh(target);
        const reload = docs.reloadChanged(target);
        // After open editors have the new text, which diffs read.
        if (payload.worktree || payload.git) reload.finally(() => touchPaths(target));
      }
      // Writes to ignored files (builds, node_modules...) cannot change git status.
      // Changes inside a .git folder may mean a repository was added or removed.
      if (payload.git || payload.worktree) useGit.getState().scheduleRefresh(payload.git || payload.overflow);
    });
    const onFocus = () => useGit.getState().scheduleRefresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      unlisten.then((fn) => fn());
    };
  }, []);
}

/** Asks before closing the window with unsaved changes. */
function useCloseGuard() {
  useEffect(() => {
    const win = getCurrentWindow();
    const unlisten = win.onCloseRequested(async (event) => {
      if (!docs.openPaths().some((p) => docs.isDirty(p))) return;
      event.preventDefault();
      if (await confirmQuit()) await win.destroy();
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);
}

export default function App() {
  const root = useApp((s) => s.root);
  const themeId = useApp((s) => s.settings.theme);
  const sidebarSide = useApp((s) => s.settings.sidebarSide);
  const sidebarVisible = useApp((s) => s.sidebarVisible);
  const modal = useApp((s) => s.modal);
  const settings = useApp((s) => s.settings);
  const panelVisible = useApp((s) => s.panelVisible);
  const terminalPosition = settings.terminalPosition;

  useEffect(() => {
    useApp.getState().init();
  }, []);

  useEffect(() => {
    applyCssTheme(getTheme(themeId));
    monaco.editor.setTheme(getTheme(themeId).id);
  }, [themeId]);

  useEffect(() => {
    if (root) useGit.getState().reset();
    // Terminals belong to the folder they were opened in.
    return () => useTerminals.getState().closeAll();
  }, [root]);

  useEffect(() => {
    applyTerminalSettings(settings);
  }, [settings]);

  useGlobalShortcuts();
  useZoom(settings.zoomLevel);
  useMenu();
  useFsEvents();
  useAutoResolve();
  useTerminalEvents();
  useCloseGuard();

  const sidebar = (
    <Allotment.Pane key="sidebar" preferredSize={260} minSize={180} maxSize={640} visible={sidebarVisible && !!root}>
      <Sidebar />
    </Allotment.Pane>
  );
  const main = (
    <Allotment.Pane key="main" minSize={320}>
      {root ? (
        <Allotment key={terminalPosition} vertical={terminalPosition === "bottom"} proportionalLayout={false} separator>
          <Allotment.Pane minSize={160}>
            <EditorArea />
          </Allotment.Pane>
          <Allotment.Pane preferredSize={terminalPosition === "bottom" ? 280 : 460} minSize={120} visible={panelVisible}>
            {panelVisible && <TerminalPanel />}
          </Allotment.Pane>
        </Allotment>
      ) : (
        <Welcome />
      )}
    </Allotment.Pane>
  );

  return (
    <div className="app">
      <TitleBar />
      <div className="workbench">
        <Allotment key={sidebarSide} proportionalLayout={false} separator={false}>
          {sidebarSide === "left" ? [sidebar, main] : [main, sidebar]}
        </Allotment>
      </div>
      <StatusBar />
      <ContextMenu />
      {modal === "settings" && <SettingsModal />}
      {modal === "branches" && <BranchPicker />}
      {modal === "quickOpen" && root && <QuickOpen />}
      {modal === "history" && root && <HistoryModal />}
      <Toasts />
    </div>
  );
}
