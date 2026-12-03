import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { fsApi, gitApi, type FsChange, type GitRev } from "../lib/ipc";
import { imageMime } from "../lib/images";
import type { DiffTab } from "../store/app";
import { repoFor, useGit } from "../store/git";

/** Where to read the image from: the file on disk or a git revision. */
export type ImageSource = { kind: "file" } | { kind: "git"; root: string; rev: GitRev };

export const FILE_ONLY: ImageSource[] = [{ kind: "file" }];

interface Loaded {
  url: string;
  bytes: number;
}

async function readFirst(path: string, sources: ImageSource[]): Promise<ArrayBuffer | null> {
  for (const src of sources) {
    try {
      const buf = src.kind === "file" ? await fsApi.readBytes(path) : await gitApi.fileBytes(src.root, path, src.rev);
      if (buf.byteLength > 0) return buf;
    } catch {
      // Missing here (deleted, not in this revision): try the next source.
    }
  }
  return null;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Shows an image as it is (no diff). Reloads when the file changes on disk or `version` changes. */
export function ImageView({ path, sources, version = 0 }: { path: string; sources: ImageSource[]; version?: number }) {
  const [image, setImage] = useState<Loaded | null>(null);
  const [missing, setMissing] = useState(false);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const unlisten = listen<FsChange>("fs-change", ({ payload }) => {
      if (payload.overflow || payload.paths.includes(path)) setTick((t) => t + 1);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [path]);

  useEffect(() => {
    let cancelled = false;
    readFirst(path, sources).then((buf) => {
      if (cancelled) return;
      if (!buf) {
        setMissing(true);
        setImage(null);
        return;
      }
      const url = URL.createObjectURL(new Blob([buf], { type: imageMime(path) ?? "" }));
      setMissing(false);
      setImage({ url, bytes: buf.byteLength });
    });
    return () => {
      cancelled = true;
    };
  }, [path, sources, version, tick]);

  // Free each object URL once it is replaced or the view closes.
  useEffect(() => {
    if (!image) return;
    return () => URL.revokeObjectURL(image.url);
  }, [image]);

  if (missing) return <div className="editor-message">This image could not be loaded.</div>;
  return (
    <div className="image-view">
      <div className="image-stage">
        {image && (
          <img
            src={image.url}
            alt=""
            draggable={false}
            onLoad={(e) => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
          />
        )}
      </div>
      {image && (
        <div className="image-info">
          {size && `${size[0]} × ${size[1]} · `}
          {formatBytes(image.bytes)}
        </div>
      )}
    </div>
  );
}

/** A git change to an image: shows the new version only (working tree or index). */
export function DiffImage({ tab }: { tab: DiffTab }) {
  const root = useGit((s) => (s.repos.length ? repoFor(tab.path) : null));
  const version = useGit((s) => s.version);
  const [sources, setSources] = useState<ImageSource[] | null>(null);
  useEffect(() => {
    if (!root) return;
    // Deleted files fall back to their last known version.
    setSources(
      tab.staged
        ? [{ kind: "git", root, rev: "INDEX" }, { kind: "git", root, rev: "HEAD" }]
        : [{ kind: "file" }, { kind: "git", root, rev: "INDEX" }],
    );
  }, [root, tab.staged]);
  if (!sources) return null;
  return <ImageView path={tab.path} sources={sources} version={version} />;
}
