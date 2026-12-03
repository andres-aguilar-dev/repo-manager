// Copies the Material Icon Theme (PKief, MIT) icons into the app.
//
//   node scripts/sync-material-icons.mjs [path-to-material-icon-theme-extension]
//
// Defaults to the newest copy installed in Cursor or VS Code. Writes:
//   public/material-icons/*.svg        the icons the mapping uses
//   public/material-icons/LICENSE.txt  the theme's license
//   src/lib/material-icons.json        name -> icon lookup tables
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function findExtension() {
  const dirs = [".cursor/extensions", ".vscode/extensions"].map((d) => path.join(os.homedir(), d));
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const found = fs
      .readdirSync(dir)
      .filter((n) => n.startsWith("pkief.material-icon-theme-"))
      .sort()
      .pop();
    if (found) return path.join(dir, found);
  }
  return null;
}

const ext = process.argv[2] ?? findExtension();
if (!ext) {
  console.error("Material Icon Theme not found. Pass the extension folder as an argument.");
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(path.join(ext, "dist/material-icons.json"), "utf8"));

// Extensions VS Code maps through a language id instead of an extension entry.
const LANGUAGE_EXTENSIONS = {
  javascript: ["js", "mjs", "cjs"],
  typescript: ["ts", "mts", "cts"],
  javascriptreact: ["jsx"],
  typescriptreact: ["tsx"],
  json: ["json"],
  jsonc: ["jsonc"],
  json5: ["json5"],
  markdown: ["md", "markdown"],
  html: ["html", "htm"],
  css: ["css"],
  scss: ["scss"],
  sass: ["sass"],
  less: ["less"],
  python: ["py"],
  rust: ["rs"],
  go: ["go"],
  java: ["java"],
  c: ["c", "h"],
  cpp: ["cpp", "cc", "cxx", "hpp", "hh"],
  csharp: ["cs"],
  php: ["php"],
  ruby: ["rb"],
  swift: ["swift"],
  shellscript: ["sh", "bash", "zsh"],
  yaml: ["yml", "yaml"],
  toml: ["toml"],
  xml: ["xml"],
  sql: ["sql"],
  svg: ["svg"],
  vue: ["vue"],
  svelte: ["svelte"],
  dart: ["dart"],
  lua: ["lua"],
  plaintext: ["txt"],
  log: ["log"],
  dockerfile: ["dockerfile"],
  bat: ["bat", "cmd"],
  powershell: ["ps1"],
  graphql: ["graphql", "gql"],
  ini: ["ini"],
};

const iconFile = (id) => {
  const def = manifest.iconDefinitions[id];
  return def ? path.basename(def.iconPath, ".svg") : null;
};

const used = new Set();
function table(map) {
  const out = {};
  for (const [key, id] of Object.entries(map ?? {})) {
    const file = iconFile(id);
    if (!file) continue;
    out[key.toLowerCase()] = file;
    used.add(file);
  }
  return out;
}

function withLanguages(extensions, languageIds) {
  const out = { ...extensions };
  for (const [lang, exts] of Object.entries(LANGUAGE_EXTENSIONS)) {
    const file = iconFile(languageIds?.[lang]);
    if (!file) continue;
    for (const e of exts) {
      if (!(e in out)) {
        out[e] = file;
        used.add(file);
      }
    }
  }
  return out;
}

function variant(m) {
  return {
    fileNames: table(m.fileNames),
    fileExtensions: withLanguages(table(m.fileExtensions), m.languageIds),
    folderNames: table(m.folderNames),
    folderNamesExpanded: table(m.folderNamesExpanded),
    rootFolderNames: table(m.rootFolderNames),
    rootFolderNamesExpanded: table(m.rootFolderNamesExpanded),
  };
}

const dark = variant(manifest);
// Light overrides only list the entries that differ.
const lightManifest = { ...manifest.light, languageIds: manifest.light?.languageIds ?? {} };
const light = variant(lightManifest);

const defaults = {
  file: iconFile(manifest.file),
  folder: iconFile(manifest.folder),
  folderExpanded: iconFile(manifest.folderExpanded),
  rootFolder: iconFile(manifest.rootFolder),
  rootFolderExpanded: iconFile(manifest.rootFolderExpanded),
};
Object.values(defaults).forEach((f) => used.add(f));

const outDir = path.join(root, "public/material-icons");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
let copied = 0;
for (const file of used) {
  const src = path.join(ext, "icons", `${file}.svg`);
  if (!fs.existsSync(src)) continue;
  fs.copyFileSync(src, path.join(outDir, `${file}.svg`));
  copied++;
}
fs.copyFileSync(path.join(ext, "LICENSE.txt"), path.join(outDir, "LICENSE.txt"));

const version = JSON.parse(fs.readFileSync(path.join(ext, "package.json"), "utf8")).version;
fs.writeFileSync(
  path.join(root, "src/lib/material-icons.json"),
  JSON.stringify({ version, defaults, dark, light }) + "\n",
);
console.log(`Material Icon Theme ${version}: ${copied} icons copied from ${ext}`);
