import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { ptyApi, errorMessage } from "./ipc";
import { getTheme } from "./themes";
import { isMac } from "./paths";
import type { Settings } from "./settings";

/**
 * Terminal instances live outside React so they survive layout changes
 * (moving the panel, toggling it, splitting): components only attach the
 * terminal's DOM element where it should be shown.
 */
export interface TermInstance {
  id: string;
  ptyId: number | null;
  term: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
  opened: boolean;
  webgl?: WebglAddon;
  title: string;
  cwd: string;
  shell: string;
}

const instances = new Map<string, TermInstance>();
let counter = 0;
/**
 * The WebGL renderer draws to a canvas at the screen's pixel density, so the
 * webview zoom stretches it and text looks blurry. Zoomed in or out, the DOM
 * renderer is used instead (sharp at any zoom).
 */
let gpu = true;
let onExit: (id: string) => void = () => {};

export function setExitHandler(fn: (id: string) => void) {
  onExit = fn;
}

function termOptions(settings: Settings) {
  return {
    fontFamily: settings.terminalFontFamily,
    fontSize: settings.terminalFontSize,
    lineHeight: 1.2,
    theme: getTheme(settings.theme).terminal,
  };
}

export function createTerminal(settings: Settings, cwd: string): TermInstance {
  const id = `term-${++counter}`;
  const term = new Terminal({
    ...termOptions(settings),
    cursorBlink: true,
    cursorStyle: "bar",
    allowProposedApi: true,
    scrollback: 10000,
    macOptionIsMeta: false,
    macOptionClickForcesSelection: true,
    drawBoldTextInBrightColors: false,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const el = document.createElement("div");
  el.className = "xterm-host";
  const inst: TermInstance = {
    id,
    ptyId: null,
    term,
    fit,
    el,
    opened: false,
    title: "",
    cwd,
    shell: settings.terminalShell,
  };
  instances.set(id, inst);

  // Cmd+K clears the terminal, like in most macOS terminals.
  term.attachCustomKeyEventHandler((e) => {
    const mod = isMac ? e.metaKey : e.ctrlKey && e.shiftKey;
    if (e.type === "keydown" && mod && e.key.toLowerCase() === "k") {
      term.clear();
      return false;
    }
    return true;
  });

  term.onData((data) => {
    if (inst.ptyId !== null) ptyApi.write(inst.ptyId, data).catch(() => {});
  });
  term.onResize(({ cols, rows }) => {
    if (inst.ptyId !== null) ptyApi.resize(inst.ptyId, cols, rows).catch(() => {});
  });
  term.onTitleChange((title) => {
    inst.title = title;
  });

  return inst;
}

/** Shows the terminal inside `host`, starting its shell on first use. */
export function attachTerminal(id: string, host: HTMLElement) {
  const inst = instances.get(id);
  if (!inst) return;
  if (inst.el.parentElement !== host) host.appendChild(inst.el);
  if (!inst.opened) {
    inst.opened = true;
    inst.term.open(inst.el);
    if (gpu) enableWebgl(inst);
    fitTerminal(id);
    const { cwd, shell } = inst;
    ptyApi
      .spawn(cwd, shell || null, inst.term.cols, inst.term.rows, (data) => inst.term.write(data))
      .then((ptyId) => {
        inst.ptyId = ptyId;
        ptyApi.resize(ptyId, inst.term.cols, inst.term.rows).catch(() => {});
      })
      .catch((e) => inst.term.write(`\x1b[31m${errorMessage(e)}\x1b[0m\r\n`));
  } else {
    fitTerminal(id);
  }
}

function enableWebgl(inst: TermInstance) {
  if (inst.webgl) return;
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => disableWebgl(inst));
    inst.term.loadAddon(webgl);
    inst.webgl = webgl;
  } catch {
    // WebGL unavailable: the default DOM renderer is used.
  }
}

function disableWebgl(inst: TermInstance) {
  inst.webgl?.dispose();
  inst.webgl = undefined;
}

/** Uses the WebGL renderer (true) or the DOM renderer (false) in all terminals. */
export function setTerminalGpu(enabled: boolean) {
  if (gpu === enabled) return;
  gpu = enabled;
  for (const inst of instances.values()) {
    if (!inst.opened) continue;
    if (enabled) enableWebgl(inst);
    else disableWebgl(inst);
    fitTerminal(inst.id);
  }
}

export function fitTerminal(id: string) {
  const inst = instances.get(id);
  if (!inst?.opened || !inst.el.isConnected || inst.el.clientWidth === 0) return;
  try {
    inst.fit.fit();
    // Re-attached or resized canvases may come back blank until repainted.
    inst.term.refresh(0, inst.term.rows - 1);
  } catch {
    // Not measurable yet.
  }
}

export function focusTerminal(id: string) {
  instances.get(id)?.term.focus();
}

export function getTerminal(id: string) {
  return instances.get(id);
}

export function disposeTerminal(id: string) {
  const inst = instances.get(id);
  if (!inst) return;
  instances.delete(id);
  if (inst.ptyId !== null) ptyApi.kill(inst.ptyId).catch(() => {});
  inst.term.dispose();
  inst.el.remove();
}

export function disposeAll() {
  for (const id of [...instances.keys()]) disposeTerminal(id);
}

export function applyTerminalSettings(settings: Settings) {
  const opts = termOptions(settings);
  for (const inst of instances.values()) {
    inst.term.options.theme = opts.theme;
    inst.term.options.fontFamily = opts.fontFamily;
    inst.term.options.fontSize = opts.fontSize;
    fitTerminal(inst.id);
  }
}

/** Called when a shell exits: the terminal is closed, like in VS Code. */
export function handlePtyExit(ptyId: number) {
  for (const inst of instances.values()) {
    if (inst.ptyId === ptyId) {
      inst.ptyId = null;
      onExit(inst.id);
    }
  }
}
