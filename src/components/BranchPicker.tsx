import { useEffect, useState } from "react";
import { useApp } from "../store/app";
import { useGit } from "../store/git";
import { errorMessage, gitApi, type GitBranch } from "../lib/ipc";
import { QuickPick, type PickItem } from "./QuickPick";
import { GitBranchIcon, PlusIcon } from "./Icons";

export function BranchPicker() {
  const root = useGit((s) => s.current);
  const [branches, setBranches] = useState<GitBranch[] | null>(null);
  const close = () => useApp.getState().setModal(null);

  useEffect(() => {
    if (!root) return;
    gitApi
      .branches(root)
      .then(setBranches)
      .catch((e) => {
        useApp.getState().toast(errorMessage(e), "error");
        close();
      });
  }, [root]);

  const items: PickItem[] = (branches ?? []).map((b) => ({
    id: (b.remote ? "remote:" : "local:") + b.name,
    label: b.name,
    detail: b.current ? "current" : b.remote ? "remote" : undefined,
    icon: <GitBranchIcon size={14} />,
  }));

  return (
    <QuickPick
      placeholder="Switch to branch, or type a name to create one"
      items={items}
      loading={branches === null}
      extraItems={(q) => {
        const name = q.trim().replace(/\s+/g, "-");
        if (!name || branches?.some((b) => b.name === name)) return [];
        return [{ id: "create", label: `Create new branch "${name}"`, icon: <PlusIcon size={14} />, pinned: true }];
      }}
      onPick={(item, q) => {
        close();
        if (item.id === "create") useGit.getState().checkout(q.trim().replace(/\s+/g, "-"), true);
        else if (item.detail !== "current") useGit.getState().checkout(item.label, false);
      }}
      onClose={close}
    />
  );
}
