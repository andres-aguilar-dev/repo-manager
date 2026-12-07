# repo-manager

A lightweight desktop code editor for macOS. It does three things: browse and edit files, review git changes before committing, and run terminals. No extensions, no built-in browser, no AI panel.

Built with [Tauri 2](https://tauri.app) (Rust) + React + TypeScript, using [Monaco](https://microsoft.github.io/monaco-editor/) (the VS Code editor) and [xterm.js](https://xtermjs.org) (the VS Code terminal).

## Features

**Files**
- File tree that respects `.gitignore` (ignored files shown dimmed), git status colors
- Preview tabs (single click) and pinned tabs (double click or edit), like VS Code
- Create, rename, delete (to Trash), copy path; keyboard navigation (arrows, Enter, F2, ⌘⌫)
- Go to file with fuzzy search (⌘P)
- Reloads files changed on disk; restores the last folder and open tabs
- Change bars in the gutter, like VS Code: green for added lines, orange for modified ones and a red mark where lines were removed, compared with the file in git (staged changes stop showing)
- Toggle comments with ⌘/ (⌘⇧7 on Spanish keyboards too), using each language's own syntax: line comments (`//`, `#`, `--`…) or block comments where there are none (`<!-- -->`, `/* */`)
- `.env` files are highlighted: commented-out variables are dimmed, active ones show key and value colors. JSON, TOML, Makefile and ignore files get highlighting and comments as well

**Git**
- Staged / Changes / Merge Changes groups; stage, unstage and discard per file or all at once
- Diff viewer (side by side or inline) with the working tree side editable
- Commit with ⌘↵. If nothing is staged, **Commit All** stages everything first
- Pull, push (publishes new branches), fetch, sync; ahead/behind counters
- Switch or create branches (click the branch name)
- **Commits** section with the recent history: each commit shows if it is only local (↑ not pushed), only on the remote (↓ not pulled) or in both, plus branch and tag labels. Click a commit to open its changes in a tab (changed files + diff)
- **Commit history** window (expand button or ⋯ → Commit History): search by message, author, branch or hash, and see each commit's details and changed files
- Amend the last commit from ⋯ → Amend Last Commit
- **Merge conflicts**: *Accept Current / Accept Incoming / Accept Both* above each conflict, a conflict bar with accept-all and next/previous, and the file is marked as resolved automatically when you save it with no conflict markers left. Continue or abort merges, rebases and cherry-picks from the panel

**Terminal**
- Your login shell (zsh) in the project folder
- Multiple terminals, each one splittable; panel at the bottom or right

**Look and feel**
- Minimal UI with four themes: Midnight and One Dark (dark), GitHub Light and Solarized Light (light)
- Sidebar on the left or right; settings UI plus an editable `settings.json`
- Zoom the whole window with ⌘+ / ⌘− (⌘0 resets); the level is remembered

## Keyboard shortcuts

| Action | Shortcut |
|---|---|
| Open folder | ⌘O |
| Go to file | ⌘P |
| Save | ⌘S |
| Toggle comment | ⌘/ (or ⌘⇧7) |
| Close tab | ⌘W |
| Next / previous tab | ⌃Tab / ⌃⇧Tab (or ⌘⇧] / ⌘⇧[) |
| Files / Git sidebar | ⌘⇧E / ⌘⇧G |
| Toggle sidebar | ⌘B |
| Zoom in / out / reset | ⌘+ (or ⌘=) / ⌘− / ⌘0 |
| Toggle terminal | ⌘J or ⌃\` |
| New terminal | ⌃⇧\` |
| Split terminal (terminal focused) | ⌘\\ |
| Clear terminal | ⌘K |
| Commit (in message box) | ⌘↵ |
| Settings | ⌘, |

Editor shortcuts are Monaco's (the same as VS Code: ⌘F, ⌘D, ⌥↑/↓, ⇧⌥A, ⌃G…).

## Build and install on macOS

Requirements (once):

```bash
xcode-select --install                                         # git + compilers
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh # Rust
# Node.js 22 LTS or newer (e.g. brew install node)
```

Build the installer:

```bash
npm install
npm run build:mac
```

The installer ends up in `src-tauri/target/release/bundle/dmg/` (for example `Repo Manager_0.1.4_aarch64.dmg`), and the app itself in `src-tauri/target/release/bundle/macos/Repo Manager.app`. Open the `.dmg` and drag the app to Applications.

The app is not signed with an Apple Developer certificate (it uses an ad-hoc signature). Since you build it on your own Mac, macOS will normally open it without complaint. If macOS blocks it anyway, right-click the app → **Open**, or run `xattr -cr "/Applications/Repo Manager.app"`.

### Open a folder from the terminal

```bash
# ~/.zshrc
repo() { open -na "Repo Manager" --args "$(cd "${1:-.}" && pwd)"; }
```

Then `repo .` opens the current folder in a new window (`-n` starts a separate instance, so you can have several projects open).

## Development

```bash
npm install
npm run tauri dev     # app with hot reload
npm run typecheck     # TypeScript
cd src-tauri && cargo test
```

### Settings

Settings live in `~/Library/Application Support/dev.repomanager.editor/settings.json`. Open them from the settings dialog (⌘,) → **Open settings.json**; changes apply on save.

```json
{
  "theme": "midnight",
  "sidebarSide": "left",
  "terminalPosition": "bottom",
  "zoomLevel": 0,
  "editorFontSize": 13,
  "editorFontFamily": "Menlo, \"SF Mono\", monospace",
  "editorLineHeight": 20,
  "fontLigatures": false,
  "tabSize": 2,
  "insertSpaces": true,
  "wordWrap": false,
  "minimap": false,
  "renderWhitespace": "selection",
  "terminalFontSize": 12,
  "terminalFontFamily": "Menlo, \"SF Mono\", monospace",
  "terminalShell": "",
  "diffSideBySide": true
}
```

## Project layout

```
src/                    React UI
  components/           Workbench pieces (FileTree, GitPanel, DiffView, TerminalPanel…)
  store/                State (zustand): app/tabs, file tree, git, terminals
  lib/                  Monaco setup, themes, documents, conflicts, IPC wrappers
src-tauri/src/          Rust backend
  fs.rs                 Files and folders (.gitignore aware)
  git.rs                Git through the system git CLI
  pty.rs                Terminals (portable-pty)
  watcher.rs            File watching
  settings.rs, env.rs   Settings file, login-shell PATH
scripts/                Generates the slim Monaco entry (no language-service workers)
```

Git runs through the system `git` command, so your config, credential helpers, SSH agent and hooks behave exactly as in the terminal. Monaco is bundled without its TypeScript/CSS/HTML/JSON language workers. That keeps the app light: you get syntax highlighting for about 80 languages, but no IntelliSense.

## Versioning

Each group of features is tagged (`0.1.0`, `0.1.1`, …) and commits follow [Conventional Commits](https://www.conventionalcommits.org).
