import * as monaco from "./monaco-core";

// Languages Monaco's Monarch set lacks (or misses file names for). Each one
// declares its comment syntax so ⌘/ toggles the right kind of comment.

type Lang = {
  info: monaco.languages.ILanguageExtensionPoint;
  conf?: monaco.languages.LanguageConfiguration;
  tokens?: monaco.languages.IMonarchLanguage;
};

const hashComments: monaco.languages.LanguageConfiguration = { comments: { lineComment: "#" } };

const LANGS: Lang[] = [
  {
    // .env files: commented-out variables read as comments, active ones get key/value colours.
    info: {
      id: "dotenv",
      aliases: ["Environment Variables", "dotenv"],
      extensions: [".env"],
      filenames: [".env", ".envrc", ".flaskenv"],
      filenamePatterns: [".env.*", "*.env"],
    },
    conf: {
      comments: { lineComment: "#" },
      brackets: [["{", "}"]],
      autoClosingPairs: [
        { open: '"', close: '"', notIn: ["string"] },
        { open: "'", close: "'", notIn: ["string"] },
        { open: "{", close: "}" },
      ],
    },
    tokens: {
      tokenizer: {
        root: [
          [/^\s*#.*$/, "comment"],
          [/^\s*export\b/, "keyword", "@exported"],
          [/^(\s*)([A-Za-z_][\w.-]*)(\s*)(=)/, ["", "key", "", "delimiter"]],
          [/\s+#.*$/, "comment"],
          [/"/, "string", "@dq"],
          [/'[^']*'?/, "string"],
          [/\$\{[^}]*\}|\$[A-Za-z_]\w*/, "variable"],
          [/[^\s"'$#]+|[$#]/, "string"],
        ],
        exported: [
          [/(\s*)([A-Za-z_][\w.-]*)(\s*)(=)/, ["", "key", "", { token: "delimiter", next: "@pop" }]],
          [/\s*[^\s=]*/, "", "@pop"],
        ],
        dq: [
          [/\$\{[^}]*\}|\$[A-Za-z_]\w*/, "variable"],
          [/\\./, "string.escape"],
          [/"/, "string", "@pop"],
          [/[^"\\$]+|\$/, "string"],
        ],
      },
    },
  },
  {
    // The JSON language service is not bundled: give JSON(C) its colours and comment syntax.
    info: {
      id: "json",
      aliases: ["JSON", "json"],
      extensions: [".json", ".jsonc", ".json5", ".code-workspace", ".webmanifest"],
      filenames: [".babelrc", ".eslintrc", ".prettierrc", ".swcrc", "composer.lock"],
      mimetypes: ["application/json"],
    },
    conf: {
      comments: { lineComment: "//", blockComment: ["/*", "*/"] },
      brackets: [
        ["{", "}"],
        ["[", "]"],
      ],
      autoClosingPairs: [
        { open: "{", close: "}", notIn: ["string"] },
        { open: "[", close: "]", notIn: ["string"] },
        { open: '"', close: '"', notIn: ["string"] },
      ],
    },
    tokens: {
      tokenizer: {
        root: [
          [/\/\/.*$/, "comment"],
          [/\/\*/, "comment", "@comment"],
          [/"(?:[^"\\]|\\.)*"(?=\s*:)/, "string.key.json"],
          [/"(?:[^"\\]|\\.)*"/, "string.value.json"],
          [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"],
          [/\b(?:true|false|null)\b/, "keyword"],
          [/[{}[\]]/, "delimiter.bracket"],
          [/[,:]/, "delimiter"],
        ],
        comment: [
          [/\*\//, "comment", "@pop"],
          [/[^*]+|\*/, "comment"],
        ],
      },
    },
  },
  {
    info: { id: "toml", aliases: ["TOML", "toml"], extensions: [".toml"], filenames: ["Cargo.lock", "Pipfile"] },
    conf: { ...hashComments, brackets: [["[", "]"], ["{", "}"]] },
    tokens: {
      tokenizer: {
        root: [
          [/#.*$/, "comment"],
          [/^\s*\[\[?[^\]]*\]\]?/, "type"],
          [/[A-Za-z0-9_.-]+(?=\s*=)/, "key"],
          [/"""/, "string", "@mlstring"],
          [/"(?:[^"\\]|\\.)*"|'[^']*'/, "string"],
          [/\b(?:true|false)\b/, "keyword"],
          [/[+-]?\d[\d_:.eETZ+-]*/, "number"],
          [/[=,[\]{}]/, "delimiter"],
        ],
        mlstring: [
          [/"""/, "string", "@pop"],
          [/[^"]+|"/, "string"],
        ],
      },
    },
  },
  {
    info: {
      id: "makefile",
      aliases: ["Makefile", "makefile"],
      extensions: [".mk", ".mak"],
      filenames: ["Makefile", "makefile", "GNUmakefile"],
    },
    conf: hashComments,
    tokens: {
      tokenizer: {
        root: [
          [/#.*$/, "comment"],
          [/^[\w.%/-]+(?=\s*:(?!=))/, "function"],
          [/^\s*[\w.-]+(?=\s*[:?+!]?=)/, "variable"],
          [/\$[({][^)}]*[)}]|\$\w/, "variable"],
          [/^\s*(?:include|ifeq|ifneq|ifdef|ifndef|else|endif|define|endef|export)\b/, "keyword"],
        ],
      },
    },
  },
  {
    info: {
      id: "ignore",
      aliases: ["Ignore", "ignore"],
      filenames: [".gitignore", ".dockerignore", ".npmignore", ".prettierignore", ".eslintignore", ".vercelignore"],
    },
    conf: hashComments,
    tokens: {
      tokenizer: {
        root: [
          [/^\s*#.*$/, "comment"],
          [/^!/, "operator"],
        ],
      },
    },
  },
];

function known(id: string) {
  return monaco.languages.getLanguages().some((l) => l.id === id);
}

for (const lang of LANGS) {
  if (known(lang.info.id)) continue;
  monaco.languages.register(lang.info);
  if (lang.conf) monaco.languages.setLanguageConfiguration(lang.info.id, lang.conf);
  if (lang.tokens) monaco.languages.setMonarchTokensProvider(lang.info.id, lang.tokens);
}

// Shell startup files that Monaco does not map to the shell language.
monaco.languages.register({
  id: "shell",
  extensions: [".zsh"],
  filenames: [".zshrc", ".zprofile", ".zshenv", ".bashrc", ".bash_profile", ".profile"],
});
