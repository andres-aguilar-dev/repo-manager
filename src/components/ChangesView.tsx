import { useMemo } from "react";
import { fsApi, gitApi, type GitFile } from "../lib/ipc";
import * as docs from "../lib/docs";
import { type ChangesTab } from "../store/app";
import { fileBadge, groupFiles, KIND_COLOR, useGit } from "../store/git";
import { MultiDiff, type DiffEntry, type DiffSides } from "./MultiDiff";

/** Working tree content: the open editor's text if any, else the file on disk. */
async function workingText(path: string): Promise<DiffSides | string> {
  const model = docs.getModel(path);
  if (model) return model.getValue();
  const file = await fsApi.readFile(path);
  return file.binary ? { message: "This file is binary and cannot be shown." } : file.content;
}

function entryFor(repo: string, file: GitFile, staged: boolean): DiffEntry {
  const { letter, kind } = fileBadge(file, staged);
  const deleted = kind === "deleted";
  return {
    id: `${staged ? "staged" : "wt"}:${file.path}`,
    label: file.relPath,
    oldLabel: file.origRelPath,
    letter,
    color: KIND_COLOR[kind],
    openPath: deleted ? null : file.path,
    async load() {
      if (staged) {
        const [before, after] = await Promise.all([gitApi.fileAt(repo, file.path, "HEAD"), gitApi.fileAt(repo, file.path, "INDEX")]);
        return { original: before ?? "", modified: after ?? "" };
      }
      const before = file.worktree === "?" ? "" : ((await gitApi.fileAt(repo, file.path, "INDEX")) ?? "");
      if (deleted) return { original: before, modified: "" };
      const after = await workingText(file.path);
      return typeof after === "string" ? { original: before, modified: after } : after;
    },
  };
}

/** All staged changes, or all unstaged ones, of a repository in one view. */
export function ChangesView({ tab }: { tab: ChangesTab }) {
  const status = useGit((s) => s.statuses[tab.repo]);
  const version = useGit((s) => s.version);

  const entries = useMemo(() => {
    const groups = groupFiles(status ?? null);
    return (tab.staged ? groups.staged : groups.changes).map((f) => entryFor(tab.repo, f, tab.staged));
  }, [status, tab.repo, tab.staged]);

  return (
    <div className="diff-view">
      <MultiDiff
        entries={entries}
        version={version}
        emptyText={tab.staged ? "No staged changes." : "No changes."}
      />
    </div>
  );
}
