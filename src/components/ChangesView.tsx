import { useMemo } from "react";
import { fsApi, gitApi, type GitBlob, type GitFile } from "../lib/ipc";
import * as docs from "../lib/docs";
import { type ChangesTab } from "../store/app";
import { fileBadge, groupFiles, KIND_COLOR, touchStamp, useGit } from "../store/git";
import { MultiDiff, type DiffEntry, type DiffSides } from "./MultiDiff";

/** Working tree content: the open editor's text if any, else the file on disk. */
async function workingText(path: string): Promise<DiffSides | string> {
  const model = docs.getModel(path);
  if (model) return model.getValue();
  const file = await fsApi.readFile(path);
  return file.binary ? { message: "This file is binary and cannot be shown." } : file.content;
}

/** Text of a blob, or why it cannot be shown. */
function blobText(blob: GitBlob | undefined): string | DiffSides {
  if (blob?.tooLarge) return { message: "This file is too large to show." };
  if (blob?.binary) return { message: "This file is binary and cannot be shown." };
  return blob?.content ?? "";
}

/**
 * Both sides by blob id from the status (one `git cat-file` for the file);
 * a side with no id is empty. `after` null means the working tree file.
 */
async function sidesByOid(repo: string, before: string | null, after: string | null, workingPath: string | null): Promise<DiffSides> {
  const oids = [before, after].filter((o): o is string => !!o);
  const blobs = oids.length ? await gitApi.blobs(repo, oids) : [];
  const original = blobText(before ? blobs[0] : undefined);
  if (typeof original !== "string") return original;
  const modified = workingPath ? await workingText(workingPath) : blobText(after ? blobs[oids.length - 1] : undefined);
  return typeof modified === "string" ? { original, modified } : modified;
}

function entryFor(repo: string, file: GitFile, staged: boolean): DiffEntry {
  const { letter, kind } = fileBadge(file, staged);
  const deleted = kind === "deleted";
  return {
    id: `${staged ? "staged" : "wt"}:${file.path}`,
    // Reload only when this file's blobs or its working-tree content change.
    stamp: staged
      ? `${file.headOid}|${file.indexOid}|${file.index}`
      : `${file.indexOid}|${file.worktree}|${touchStamp(file.path)}`,
    label: file.relPath,
    oldLabel: file.origRelPath,
    letter,
    color: KIND_COLOR[kind],
    openPath: deleted ? null : file.path,
    async load() {
      if (!file.conflict) {
        if (staged) return sidesByOid(repo, file.headOid, file.indexOid, null);
        return sidesByOid(repo, file.worktree === "?" ? null : file.indexOid, null, deleted ? null : file.path);
      }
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
  const touchVersion = useGit((s) => s.touchVersion);

  const entries = useMemo(() => {
    const groups = groupFiles(status ?? null);
    return (tab.staged ? groups.staged : groups.changes).map((f) => entryFor(tab.repo, f, tab.staged));
    // touchVersion: recompute the stamps when changed files are written.
  }, [status, tab.repo, tab.staged, touchVersion]);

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
