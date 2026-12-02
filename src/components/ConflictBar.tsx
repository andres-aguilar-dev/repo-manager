import { useEffect, useState } from "react";
import * as docs from "../lib/docs";
import { modelConflicts, resolveAll, revealConflict, type Resolution } from "../lib/conflicts";
import { useApp } from "../store/app";
import { useGit } from "../store/git";
import { getActiveEditor } from "./CodeEditor";
import { ArrowDownIcon, ArrowUpIcon } from "./Icons";

/** Toolbar shown above a file that has merge conflicts. */
export function ConflictBar({ path }: { path: string }) {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;
    let sub: { dispose(): void } | undefined;
    docs.openDoc(path).then((res) => {
      if (disposed || res.kind !== "text") return;
      const update = () => setCount(modelConflicts(res.model).length);
      update();
      sub = res.model.onDidChangeContent(update);
    });
    return () => {
      disposed = true;
      sub?.dispose();
    };
  }, [path]);

  const all = (choice: Resolution) => {
    const model = docs.getModel(path);
    if (model) resolveAll(model, choice);
  };

  const markResolved = async () => {
    const app = useApp.getState();
    if (docs.isDirty(path)) await docs.saveDoc(path);
    const file = useGit.getState().status?.files.find((f) => f.path === path);
    if (file) await useGit.getState().stage([file]);
    app.toast("Marked as resolved.");
  };

  const nav = (dir: 1 | -1) => {
    const editor = getActiveEditor();
    if (editor) revealConflict(editor, dir);
  };

  return (
    <div className="conflict-bar">
      <span className="conflict-count">
        {count === null ? "Merge conflict" : count === 0 ? "No conflicts left" : `${count} conflict${count === 1 ? "" : "s"}`}
      </span>
      {!!count && (
        <>
          <button className="icon-btn" title="Previous Conflict" onClick={() => nav(-1)}>
            <ArrowUpIcon size={14} />
          </button>
          <button className="icon-btn" title="Next Conflict" onClick={() => nav(1)}>
            <ArrowDownIcon size={14} />
          </button>
          <span className="conflict-sep" />
          <button className="link-btn" onClick={() => all("current")}>
            Accept All Current
          </button>
          <button className="link-btn" onClick={() => all("incoming")}>
            Accept All Incoming
          </button>
          <button className="link-btn" onClick={() => all("both")}>
            Accept All Both
          </button>
        </>
      )}
      <button className="btn primary conflict-resolve" disabled={!!count} onClick={markResolved}>
        Save & Mark as Resolved
      </button>
    </div>
  );
}
