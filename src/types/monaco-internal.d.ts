// Monaco internals used directly; the npm package ships no types for them.

declare module "monaco-esm/editor/common/diff/linesDiffComputers.js" {
  interface LineRange {
    readonly startLineNumber: number;
    readonly endLineNumberExclusive: number;
    readonly isEmpty: boolean;
  }
  interface LineRangeMapping {
    readonly original: LineRange;
    readonly modified: LineRange;
  }
  interface LinesDiff {
    readonly changes: readonly LineRangeMapping[];
    readonly hitTimeout: boolean;
  }
  interface LinesDiffComputer {
    computeDiff(
      originalLines: string[],
      modifiedLines: string[],
      options: { ignoreTrimWhitespace: boolean; maxComputationTimeMs: number; computeMoves: boolean },
    ): LinesDiff;
  }
  export const linesDiffComputers: { getDefault(): LinesDiffComputer };
}
