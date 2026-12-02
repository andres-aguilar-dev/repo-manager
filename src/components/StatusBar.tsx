import { useApp } from "../store/app";
import { useGit } from "../store/git";
import { basename } from "../lib/paths";
import { ArrowDownIcon, ArrowUpIcon, GitBranchIcon } from "./Icons";

export function StatusBar() {
  const cursor = useApp((s) => s.cursor);
  const language = useApp((s) => s.language);
  const settings = useApp((s) => s.settings);
  const status = useGit((s) => s.status);
  const multi = useGit((s) => s.repos.length > 1);
  const busy = useGit((s) => s.busy);
  const branch = status?.detached ? status.headOid?.slice(0, 7) : status?.branch;
  return (
    <div className="statusbar">
      <div className="statusbar-left">
        {status?.isRepo && (
          <>
            <button className="status-item" title="Switch Branch" onClick={() => useApp.getState().setModal("branches")}>
              <GitBranchIcon size={12} />
              {multi && status.repoRoot ? `${basename(status.repoRoot)}: ` : ""}
              {branch}
              {status.operation && <span className="status-op">({status.operation.toUpperCase()})</span>}
            </button>
            {status.upstream && (
              <button className="status-item" title={`Sync with ${status.upstream}`} onClick={() => useGit.getState().sync()}>
                <ArrowDownIcon size={11} />
                {status.behind}
                <ArrowUpIcon size={11} />
                {status.ahead}
              </button>
            )}
            {busy && <span>{busy}</span>}
          </>
        )}
      </div>
      <div className="statusbar-right">
        {cursor && (
          <span>
            Ln {cursor.line}, Col {cursor.column}
          </span>
        )}
        {cursor && <span>{settings.insertSpaces ? `Spaces: ${settings.tabSize}` : `Tab Size: ${settings.tabSize}`}</span>}
        {language && <span>{language}</span>}
      </div>
    </div>
  );
}
