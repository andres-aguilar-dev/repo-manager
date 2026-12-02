import { THEMES } from "./themes";

export interface Settings {
  /** Theme id: midnight, one-dark, github-light, solarized-light. */
  theme: string;
  /** Side of the window for the Files/Git sidebar. */
  sidebarSide: "left" | "right";
  /** Where the terminal panel opens. */
  terminalPosition: "bottom" | "right";
  /** Window zoom: 0 is 100%, each step is 10% (Cmd+= / Cmd+- / Cmd+0). */
  zoomLevel: number;
  editorFontSize: number;
  editorFontFamily: string;
  editorLineHeight: number;
  fontLigatures: boolean;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: boolean;
  minimap: boolean;
  renderWhitespace: "none" | "selection" | "all";
  terminalFontSize: number;
  terminalFontFamily: string;
  /** Shell for new terminals; empty uses $SHELL. */
  terminalShell: string;
  /** Show git diffs side by side (true) or inline (false). */
  diffSideBySide: boolean;
}

export const MIN_ZOOM_LEVEL = -5;
export const MAX_ZOOM_LEVEL = 10;

/** Webview scale factor for a zoom level. */
export const zoomFactor = (level: number) => Math.round(1.1 ** level * 100) / 100;

export const DEFAULT_SETTINGS: Settings = {
  theme: "midnight",
  sidebarSide: "left",
  terminalPosition: "bottom",
  zoomLevel: 0,
  editorFontSize: 13,
  editorFontFamily: 'Menlo, "SF Mono", Monaco, "Cascadia Code", "Fira Code", Consolas, monospace',
  editorLineHeight: 20,
  fontLigatures: false,
  tabSize: 2,
  insertSpaces: true,
  wordWrap: false,
  minimap: false,
  renderWhitespace: "selection",
  terminalFontSize: 12,
  terminalFontFamily: 'Menlo, "SF Mono", Monaco, "Cascadia Code", Consolas, monospace',
  terminalShell: "",
  diffSideBySide: true,
};

const num = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const oneOf = <T extends string>(v: unknown, options: readonly T[]) =>
  options.includes(v as T) ? (v as T) : undefined;

/** Merges a parsed settings.json with the defaults, ignoring invalid values. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    theme: THEMES.some((t) => t.id === r.theme) ? (r.theme as string) : d.theme,
    sidebarSide: oneOf(r.sidebarSide, ["left", "right"] as const) ?? d.sidebarSide,
    terminalPosition: oneOf(r.terminalPosition, ["bottom", "right"] as const) ?? d.terminalPosition,
    zoomLevel: num(r.zoomLevel, MIN_ZOOM_LEVEL, MAX_ZOOM_LEVEL) ?? d.zoomLevel,
    editorFontSize: num(r.editorFontSize, 8, 40) ?? d.editorFontSize,
    editorFontFamily: str(r.editorFontFamily) || d.editorFontFamily,
    editorLineHeight: num(r.editorLineHeight, 0, 80) ?? d.editorLineHeight,
    fontLigatures: bool(r.fontLigatures) ?? d.fontLigatures,
    tabSize: num(r.tabSize, 1, 16) ?? d.tabSize,
    insertSpaces: bool(r.insertSpaces) ?? d.insertSpaces,
    wordWrap: bool(r.wordWrap) ?? d.wordWrap,
    minimap: bool(r.minimap) ?? d.minimap,
    renderWhitespace: oneOf(r.renderWhitespace, ["none", "selection", "all"] as const) ?? d.renderWhitespace,
    terminalFontSize: num(r.terminalFontSize, 8, 40) ?? d.terminalFontSize,
    terminalFontFamily: str(r.terminalFontFamily) || d.terminalFontFamily,
    terminalShell: str(r.terminalShell) ?? d.terminalShell,
    diffSideBySide: bool(r.diffSideBySide) ?? d.diffSideBySide,
  };
}
