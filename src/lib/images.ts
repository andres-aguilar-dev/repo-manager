const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** MIME type of an image the editor can show, or null. */
export function imageMime(path: string): string | null {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? null : (MIME[path.slice(dot + 1).toLowerCase()] ?? null);
}

export const isImagePath = (path: string) => imageMime(path) !== null;
