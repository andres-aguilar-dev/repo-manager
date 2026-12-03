/** Lane layout for the commit graph (one row per commit, newest first, like `git log --graph`). */

export interface GraphLine {
  /** Lanes at the start and end of the line. */
  from: number;
  to: number;
  /** "top": row top -> commit dot; "bottom": dot -> row bottom; "full": straight through. */
  part: "top" | "bottom" | "full";
  color: number;
}

export interface GraphRow {
  lane: number;
  color: number;
  merge: boolean;
  lines: GraphLine[];
}

export interface Graph {
  rows: GraphRow[];
  /** Widest number of lanes used by any row. */
  width: number;
}

interface Lane {
  hash: string;
  color: number;
}

export function layoutGraph(commits: { hash: string; parents: string[] }[]): Graph {
  const lanes: (Lane | null)[] = [];
  let nextColor = 0;
  let width = 1;
  const rows: GraphRow[] = [];

  const freeSlot = (skip: number) => {
    for (let i = 0; i < lanes.length; i++) if (!lanes[i] && i !== skip) return i;
    return Math.max(lanes.length, skip + 1);
  };

  for (const c of commits) {
    const lines: GraphLine[] = [];
    let lane = lanes.findIndex((l) => l?.hash === c.hash);
    const isTip = lane < 0;
    if (isTip) {
      lane = freeSlot(-1);
      lanes[lane] = { hash: c.hash, color: nextColor++ };
    }
    const color = lanes[lane]!.color;

    // Top half: lanes coming into this commit, and the ones passing by.
    const passing = new Set<number>();
    lanes.forEach((l, i) => {
      if (!l) return;
      if (l.hash === c.hash) {
        if (!(isTip && i === lane)) lines.push({ from: i, to: lane, part: "top", color: l.color });
        if (i !== lane) lanes[i] = null;
      } else {
        passing.add(i);
      }
    });

    // Bottom half: the commit's parents.
    const [first, ...others] = c.parents;
    if (!first) {
      lanes[lane] = null;
    } else {
      const existing = lanes.findIndex((l, i) => i !== lane && l?.hash === first);
      if (existing >= 0) {
        lanes[lane] = null;
        lines.push({ from: lane, to: existing, part: "bottom", color: lanes[existing]!.color });
      } else {
        lanes[lane] = { hash: first, color };
        lines.push({ from: lane, to: lane, part: "bottom", color });
      }
    }
    for (const p of others) {
      let j = lanes.findIndex((l) => l?.hash === p);
      if (j < 0) {
        j = freeSlot(lanes[lane] ? lane : -1);
        lanes[j] = { hash: p, color: nextColor++ };
      }
      lines.push({ from: lane, to: j, part: "bottom", color: lanes[j]!.color });
    }

    for (const i of passing) lines.push({ from: i, to: i, part: "full", color: lanes[i]!.color });

    while (lanes.length && !lanes[lanes.length - 1]) lanes.pop();
    width = Math.max(width, lanes.length, lane + 1, ...lines.map((l) => Math.max(l.from, l.to) + 1));
    rows.push({ lane, color, merge: c.parents.length > 1, lines });
  }

  return { rows, width };
}

/** Lane colors, readable on dark and light backgrounds. */
export const GRAPH_COLORS = [
  "#4c9df3",
  "#e8a33d",
  "#e0609a",
  "#3fbf9b",
  "#a97ef5",
  "#d9c04a",
  "#4fc3dc",
  "#ef7a5a",
];

export const graphColor = (i: number) => GRAPH_COLORS[i % GRAPH_COLORS.length];
