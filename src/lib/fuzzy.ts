/**
 * File-finder matching, best first:
 *   1. the file name is the query ("auth.service.ts", or "auth.service" without extension)
 *   2. the file name starts with the query
 *   3. the file name contains the query as a whole (at a word start scores higher)
 *   4. the path contains the query as a whole ("services/auth")
 *   5. the query's characters appear in order in the file name
 *   6. ...or anywhere in the path
 * Several words ("auth service") must all match; their scores add up.
 * Ties go to shorter paths.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const t = text.toLowerCase();
  let total = 0;
  for (const word of words) {
    const score = wordScore(word, t);
    if (score === null) return null;
    total += score;
  }
  return total - t.length * 0.01;
}

/** Start of a path segment or of a word inside a name ("auth" in "user-auth.ts"). */
const isBoundary = (text: string, index: number) => index === 0 || "/\\-_. ".includes(text[index - 1]);

function wordScore(q: string, t: string): number | null {
  const nameStart = Math.max(t.lastIndexOf("/"), t.lastIndexOf("\\")) + 1;
  const name = t.slice(nameStart);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;

  if (name === q) return 1000;
  if (stem === q) return 950;
  if (name.startsWith(q)) return 900 + (q.length / name.length) * 40;

  const inName = name.indexOf(q);
  if (inName >= 0) return 800 + (isBoundary(name, inName) ? 50 : 0) + (q.length / name.length) * 40;

  const inPath = t.indexOf(q);
  if (inPath >= 0) return 600 + (isBoundary(t, inPath) ? 50 : 0) + (inPath + q.length > nameStart ? 50 : 0);

  const nameFuzzy = subsequence(q, name);
  if (nameFuzzy !== null) return 300 + nameFuzzy;

  return subsequence(q, t, nameStart);
}

/**
 * Every query character in order. Consecutive matches and word starts score
 * higher, and characters in the file name count extra.
 */
function subsequence(q: string, t: string, nameStart = 0): number | null {
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    score += 1;
    if (found === prev + 1) score += 3;
    if (isBoundary(t, found)) score += 2;
    if (found >= nameStart) score += 2;
    prev = found;
    ti = found + 1;
  }
  return score;
}

export function fuzzyFilter<T>(items: T[], query: string, key: (item: T) => string, limit = 200): T[] {
  if (!query.trim()) return items.slice(0, limit);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const score = fuzzyScore(query, key(item));
    if (score !== null) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}
