import { useEffect, useState } from "react";
import { useApp } from "../store/app";
import { errorMessage, fsApi } from "../lib/ipc";
import { basename, dirname, join } from "../lib/paths";
import { QuickPick, type PickItem } from "./QuickPick";
import { FileTypeIcon } from "./Icons";

/** Cmd+P: fuzzy file finder over the open folder (respects .gitignore). */
export function QuickOpen() {
  const root = useApp((s) => s.root);
  const tabs = useApp((s) => s.tabs);
  const [files, setFiles] = useState<string[] | null>(null);
  const close = () => useApp.getState().setModal(null);

  useEffect(() => {
    if (!root) return;
    fsApi
      .listFiles(root)
      .then(setFiles)
      .catch((e) => {
        useApp.getState().toast(errorMessage(e), "error");
        close();
      });
  }, [root]);

  // Recently opened files first when there is no query.
  const open = new Set(tabs.map((t) => t.path));
  const sorted = [...(files ?? [])].sort((a, b) => Number(open.has(join(root ?? "", b))) - Number(open.has(join(root ?? "", a))));
  const items: PickItem[] = sorted.map((rel) => ({
    id: rel,
    label: basename(rel),
    detail: dirname(rel) === rel ? "" : dirname(rel),
    icon: <FileTypeIcon name={basename(rel)} size={16} />,
  }));

  return (
    <QuickPick
      placeholder="Search files by name"
      items={items}
      loading={files === null}
      filterKey={(item) => item.id}
      onPick={(item) => {
        close();
        if (root) useApp.getState().openFile(join(root, item.id), { preview: false });
      }}
      onClose={close}
    />
  );
}
