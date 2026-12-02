/**
 * Small fuzzy matcher: every query character must appear in order.
 * Consecutive matches, word starts and matches in the file name score higher.
 */
export function fuzzyScore(query: string, text: string): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const nameStart = Math.max(t.lastIndexOf("/"), t.lastIndexOf("\\")) + 1;
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === " ") continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    score += 1;
    if (found === prev + 1) score += 3;
    const before = t[found - 1];
    if (found === 0 || before === "/" || before === "-" || before === "_" || before === "." || before === " ") score += 2;
    if (found >= nameStart) score += 2;
    prev = found;
    ti = found + 1;
  }
  // Prefer shorter paths when scores tie.
  return score - t.length * 0.01;
}

export function fuzzyFilter<T>(items: T[], query: string, key: (item: T) => string, limit = 200): T[] {
  if (!query.trim()) return items.slice(0, limit);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const score = fuzzyScore(query.trim(), key(item));
    if (score !== null) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}
