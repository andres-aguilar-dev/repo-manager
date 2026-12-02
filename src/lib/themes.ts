import type { editor } from "monaco-esm/editor/editor.api.js";
import type { ITheme } from "@xterm/xterm";

/** A small palette from which UI, editor and terminal colors are derived. */
interface Palette {
  kind: "dark" | "light";
  // Surfaces
  bg: string; // editor
  side: string; // sidebar, tab bar, panels
  elev: string; // popups, inputs
  hover: string;
  active: string; // selected row
  border: string;
  // Text
  fg: string;
  muted: string;
  dim: string;
  accent: string;
  accentFg: string;
  selection: string;
  lineHighlight: string;
  // Syntax
  keyword: string;
  string: string;
  number: string;
  comment: string;
  type: string;
  func: string;
  variable: string;
  constant: string;
  tag: string;
  attr: string;
  operator: string;
  regexp: string;
  // Git / status
  added: string;
  modified: string;
  deleted: string;
  conflict: string;
  // Terminal ANSI colors: black red green yellow blue magenta cyan white (+ bright)
  ansi: [string, string, string, string, string, string, string, string];
  ansiBright: [string, string, string, string, string, string, string, string];
}

export interface AppTheme {
  id: string;
  name: string;
  kind: "dark" | "light";
  css: Record<string, string>;
  editor: editor.IStandaloneThemeData;
  terminal: ITheme;
}

const strip = (c: string) => c.replace("#", "");

function alpha(hex: string, a: number): string {
  const v = Math.round(a * 255)
    .toString(16)
    .padStart(2, "0");
  return hex.length === 7 ? hex + v : hex;
}

function build(id: string, name: string, p: Palette): AppTheme {
  const css: Record<string, string> = {
    "--bg": p.bg,
    "--bg-side": p.side,
    "--bg-elev": p.elev,
    "--bg-hover": p.hover,
    "--bg-active": p.active,
    "--border": p.border,
    "--fg": p.fg,
    "--fg-muted": p.muted,
    "--fg-dim": p.dim,
    "--accent": p.accent,
    "--accent-fg": p.accentFg,
    "--selection": p.selection,
    "--git-added": p.added,
    "--git-modified": p.modified,
    "--git-deleted": p.deleted,
    "--git-conflict": p.conflict,
    "--conflict-current": alpha(p.added, 0.16),
    "--conflict-current-strong": alpha(p.added, 0.32),
    "--conflict-incoming": alpha(p.accent, 0.16),
    "--conflict-incoming-strong": alpha(p.accent, 0.32),
    "--shadow": p.kind === "dark" ? "0 8px 28px rgba(0,0,0,.45)" : "0 8px 28px rgba(0,0,0,.14)",
    "color-scheme": p.kind,
  };

  const rules: editor.ITokenThemeRule[] = [
    { token: "", foreground: strip(p.fg) },
    { token: "comment", foreground: strip(p.comment), fontStyle: "italic" },
    { token: "keyword", foreground: strip(p.keyword) },
    { token: "keyword.flow", foreground: strip(p.keyword) },
    { token: "storage", foreground: strip(p.keyword) },
    { token: "string", foreground: strip(p.string) },
    { token: "string.escape", foreground: strip(p.constant) },
    { token: "string.key.json", foreground: strip(p.variable) },
    { token: "string.value.json", foreground: strip(p.string) },
    { token: "number", foreground: strip(p.number) },
    { token: "regexp", foreground: strip(p.regexp) },
    { token: "type", foreground: strip(p.type) },
    { token: "type.identifier", foreground: strip(p.type) },
    { token: "identifier", foreground: strip(p.fg) },
    { token: "variable", foreground: strip(p.variable) },
    { token: "variable.predefined", foreground: strip(p.constant) },
    { token: "constant", foreground: strip(p.constant) },
    { token: "predefined", foreground: strip(p.func) },
    { token: "function", foreground: strip(p.func) },
    { token: "annotation", foreground: strip(p.func) },
    { token: "attribute", foreground: strip(p.attr) },
    { token: "attribute.name", foreground: strip(p.attr) },
    { token: "attribute.value", foreground: strip(p.string) },
    { token: "tag", foreground: strip(p.tag) },
    { token: "metatag", foreground: strip(p.tag) },
    { token: "delimiter", foreground: strip(p.muted) },
    { token: "delimiter.bracket", foreground: strip(p.fg) },
    { token: "operator", foreground: strip(p.operator) },
    { token: "key", foreground: strip(p.variable) },
    { token: "markup.heading", foreground: strip(p.func), fontStyle: "bold" },
    { token: "emphasis", fontStyle: "italic" },
    { token: "strong", fontStyle: "bold" },
  ];

  const editorTheme: editor.IStandaloneThemeData = {
    base: p.kind === "dark" ? "vs-dark" : "vs",
    inherit: true,
    rules,
    colors: {
      "editor.background": p.bg,
      "editor.foreground": p.fg,
      "editor.lineHighlightBackground": p.lineHighlight,
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": p.selection,
      "editor.inactiveSelectionBackground": alpha(p.selection.slice(0, 7), 0.5),
      "editorCursor.foreground": p.accent,
      "editorLineNumber.foreground": p.dim,
      "editorLineNumber.activeForeground": p.muted,
      "editorIndentGuide.background1": alpha(p.border, 0.9),
      "editorIndentGuide.activeBackground1": p.dim,
      "editorWhitespace.foreground": p.dim,
      "editorGutter.background": p.bg,
      "editorWidget.background": p.elev,
      "editorWidget.border": p.border,
      "editorSuggestWidget.background": p.elev,
      "editorHoverWidget.background": p.elev,
      "input.background": p.bg,
      "input.border": p.border,
      "focusBorder": alpha(p.accent, 0.6),
      "scrollbar.shadow": "#00000000",
      "scrollbarSlider.background": alpha(p.muted, 0.18),
      "scrollbarSlider.hoverBackground": alpha(p.muted, 0.3),
      "scrollbarSlider.activeBackground": alpha(p.muted, 0.4),
      "editorGutter.addedBackground": p.added,
      "editorGutter.modifiedBackground": p.modified,
      "editorGutter.deletedBackground": p.deleted,
      "diffEditor.insertedTextBackground": alpha(p.added, 0.18),
      "diffEditor.removedTextBackground": alpha(p.deleted, 0.18),
      "diffEditor.insertedLineBackground": alpha(p.added, 0.1),
      "diffEditor.removedLineBackground": alpha(p.deleted, 0.1),
      "diffEditor.diagonalFill": alpha(p.border, 0.6),
      "diffEditor.border": p.border,
      "diffEditorGutter.insertedLineBackground": alpha(p.added, 0.18),
      "diffEditorGutter.removedLineBackground": alpha(p.deleted, 0.18),
      "editorOverviewRuler.border": "#00000000",
      "editorBracketMatch.background": alpha(p.accent, 0.15),
      "editorBracketMatch.border": alpha(p.accent, 0.4),
      "editorCodeLens.foreground": p.muted,
      "minimap.background": p.bg,
    },
  };

  const [black, red, green, yellow, blue, magenta, cyan, white] = p.ansi;
  const [bBlack, bRed, bGreen, bYellow, bBlue, bMagenta, bCyan, bWhite] = p.ansiBright;
  const terminal: ITheme = {
    background: p.side,
    foreground: p.fg,
    cursor: p.accent,
    cursorAccent: p.side,
    selectionBackground: p.selection,
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack: bBlack,
    brightRed: bRed,
    brightGreen: bGreen,
    brightYellow: bYellow,
    brightBlue: bBlue,
    brightMagenta: bMagenta,
    brightCyan: bCyan,
    brightWhite: bWhite,
  };

  return { id, name, kind: p.kind, css, editor: editorTheme, terminal };
}

export const THEMES: AppTheme[] = [
  build("midnight", "Midnight", {
    kind: "dark",
    bg: "#181818",
    side: "#141414",
    elev: "#1f1f1f",
    hover: "#232323",
    active: "#2a2d34",
    border: "#262626",
    fg: "#d6d6dd",
    muted: "#8b8b93",
    dim: "#505057",
    accent: "#4c9df3",
    accentFg: "#ffffff",
    selection: "#2d4a6e",
    lineHighlight: "#1f1f1f",
    keyword: "#83d6c5",
    string: "#e394dc",
    number: "#ebc88d",
    comment: "#6d6d73",
    type: "#87c3ff",
    func: "#efb080",
    variable: "#d6d6dd",
    constant: "#f8c762",
    tag: "#87c3ff",
    attr: "#aaa0fa",
    operator: "#d6d6dd",
    regexp: "#d6a5e8",
    added: "#5fb36b",
    modified: "#d6a14b",
    deleted: "#e5534b",
    conflict: "#e07b53",
    ansi: ["#2b2b2b", "#f14c4c", "#5fb36b", "#e5c07b", "#4c9df3", "#c586c0", "#56c2c6", "#cccccc"],
    ansiBright: ["#666666", "#f47272", "#7fd18b", "#f0d58a", "#75b6f7", "#d7a0d2", "#7fd8db", "#ffffff"],
  }),
  build("one-dark", "One Dark", {
    kind: "dark",
    bg: "#282c34",
    side: "#21252b",
    elev: "#2c313a",
    hover: "#2c313a",
    active: "#323843",
    border: "#181a1f",
    fg: "#abb2bf",
    muted: "#7f848e",
    dim: "#4b5263",
    accent: "#61afef",
    accentFg: "#1e2127",
    selection: "#3e4451",
    lineHighlight: "#2c313c",
    keyword: "#c678dd",
    string: "#98c379",
    number: "#d19a66",
    comment: "#5c6370",
    type: "#e5c07b",
    func: "#61afef",
    variable: "#e06c75",
    constant: "#d19a66",
    tag: "#e06c75",
    attr: "#d19a66",
    operator: "#56b6c2",
    regexp: "#56b6c2",
    added: "#98c379",
    modified: "#e5c07b",
    deleted: "#e06c75",
    conflict: "#d19a66",
    ansi: ["#3f4451", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#d7dae0"],
    ansiBright: ["#5c6370", "#ef7a84", "#a9d68a", "#f0d38f", "#79bdf5", "#d58ce8", "#6cc8d3", "#ffffff"],
  }),
  build("github-light", "GitHub Light", {
    kind: "light",
    bg: "#ffffff",
    side: "#f6f8fa",
    elev: "#ffffff",
    hover: "#eaeef2",
    active: "#dde4ec",
    border: "#d8dee4",
    fg: "#1f2328",
    muted: "#656d76",
    dim: "#a3abb5",
    accent: "#0969da",
    accentFg: "#ffffff",
    selection: "#b6d7ff",
    lineHighlight: "#f6f8fa",
    keyword: "#cf222e",
    string: "#0a3069",
    number: "#0550ae",
    comment: "#6e7781",
    type: "#953800",
    func: "#8250df",
    variable: "#953800",
    constant: "#0550ae",
    tag: "#116329",
    attr: "#0550ae",
    operator: "#cf222e",
    regexp: "#116329",
    added: "#1a7f37",
    modified: "#9a6700",
    deleted: "#cf222e",
    conflict: "#bc4c00",
    ansi: ["#24292f", "#cf222e", "#116329", "#4d2d00", "#0969da", "#8250df", "#1b7c83", "#6e7781"],
    ansiBright: ["#57606a", "#a40e26", "#1a7f37", "#633c01", "#218bff", "#a475f9", "#3192aa", "#8c959f"],
  }),
  build("solarized-light", "Solarized Light", {
    kind: "light",
    bg: "#fdf6e3",
    side: "#f5efdc",
    elev: "#fdf6e3",
    hover: "#ede7d3",
    active: "#e4ddc8",
    border: "#e0d9c4",
    fg: "#586e75",
    muted: "#839496",
    dim: "#b3b9ae",
    accent: "#268bd2",
    accentFg: "#ffffff",
    selection: "#e6dfc8",
    lineHighlight: "#f5efdc",
    keyword: "#859900",
    string: "#2aa198",
    number: "#d33682",
    comment: "#93a1a1",
    type: "#b58900",
    func: "#268bd2",
    variable: "#268bd2",
    constant: "#cb4b16",
    tag: "#268bd2",
    attr: "#93a1a1",
    operator: "#859900",
    regexp: "#dc322f",
    added: "#859900",
    modified: "#b58900",
    deleted: "#dc322f",
    conflict: "#cb4b16",
    ansi: ["#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5"],
    ansiBright: ["#586e75", "#cb4b16", "#859900", "#b58900", "#268bd2", "#6c71c4", "#2aa198", "#fdf6e3"],
  }),
];

export function getTheme(id: string): AppTheme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** Applies the UI part of a theme as CSS variables on <html>. */
export function applyCssTheme(theme: AppTheme) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.css)) root.style.setProperty(k, v);
  root.dataset.theme = theme.kind;
}
