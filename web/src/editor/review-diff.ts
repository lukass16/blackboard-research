/** A run of blocks that differ: `before[oldFrom, oldTo)` became `after[newFrom, newTo)`. Either side can be empty. */
export type Hunk = { oldFrom: number; oldTo: number; newFrom: number; newTo: number };

/** Block-level diff: blocks are compared whole, so a changed equation is one hunk, never a line diff. */
export function diffBlocks(before: string[], after: string[]): Hunk[] {
  // lcs[i][j] = longest common run of before[i..] and after[j..].
  const lcs = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const hunks: Hunk[] = [];
  let open: Hunk | undefined;
  const close = () => {
    if (open) hunks.push(open);
    open = undefined;
  };
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      close();
      i++;
      j++;
      continue;
    }
    open ??= { oldFrom: i, oldTo: i, newFrom: j, newTo: j };
    // Prefer dropping an old block first, so a replaced block reads as one hunk, not two.
    if (j >= after.length || (i < before.length && lcs[i + 1][j] >= lcs[i][j + 1])) open.oldTo = ++i;
    else open.newTo = ++j;
  }
  close();
  return hunks;
}

/**
 * The user edited `oldBlocks` into `newBlocks`. Where that edit touches no agent-changed block, the
 * baseline takes the same edit, so only the agent's own diffs stay marked.
 */
export function advanceBaseline(before: string[], oldBlocks: string[], newBlocks: string[]): string[] {
  const agent = diffBlocks(before, oldBlocks);
  const advanced = [...before];
  // Last edit first, so the baseline indices of earlier edits stay valid.
  for (const edit of diffBlocks(oldBlocks, newBlocks).reverse()) {
    const touchesAgent = agent.some((hunk) => hunk.newFrom < edit.oldTo && edit.oldFrom < hunk.newTo);
    if (touchesAgent) continue;
    // Agent hunks above the edit shift where the same blocks sit in the baseline.
    const shift = agent
      .filter((hunk) => hunk.newTo <= edit.oldFrom)
      .reduce((sum, hunk) => sum + (hunk.oldTo - hunk.oldFrom) - (hunk.newTo - hunk.newFrom), 0);
    advanced.splice(
      edit.oldFrom + shift,
      edit.oldTo - edit.oldFrom,
      ...newBlocks.slice(edit.newFrom, edit.newTo),
    );
  }
  return advanced;
}
