export interface DiffLine {
  readonly change: "same" | "added" | "removed";
  readonly text: string;
}

/** Compares by line and keeps the longest unchanged sequence. */
export function diffLines(before: string, after: string): DiffLine[] {
  const old = before === "" ? [] : before.split("\n");
  const next = after === "" ? [] : after.split("\n");
  const start = countWhile(old, next, (index) => [old[index], next[index]]);
  const rest = Math.min(old.length, next.length) - start;
  const end = Math.min(rest, countWhile(old, next, (index) => [old.at(-1 - index), next.at(-1 - index)]));
  const oldMiddle = old.slice(start, old.length - end);
  const nextMiddle = next.slice(start, next.length - end);

  // kept[i][j] is the length of the longest sequence shared by the lines from i and from j on.
  const kept = Array.from({ length: oldMiddle.length + 1 }, () =>
    new Array<number>(nextMiddle.length + 1).fill(0),
  );
  for (let i = oldMiddle.length - 1; i >= 0; i--) {
    for (let j = nextMiddle.length - 1; j >= 0; j--) {
      kept[i][j] =
        oldMiddle[i] === nextMiddle[j] ? kept[i + 1][j + 1] + 1 : Math.max(kept[i + 1][j], kept[i][j + 1]);
    }
  }

  const lines: DiffLine[] = old.slice(0, start).map((text) => ({ change: "same", text }));
  let i = 0;
  let j = 0;
  while (i < oldMiddle.length || j < nextMiddle.length) {
    if (i < oldMiddle.length && j < nextMiddle.length && oldMiddle[i] === nextMiddle[j]) {
      lines.push({ change: "same", text: oldMiddle[i] });
      i++;
      j++;
    } else if (i < oldMiddle.length && (j === nextMiddle.length || kept[i + 1][j] >= kept[i][j + 1])) {
      lines.push({ change: "removed", text: oldMiddle[i++] });
    } else {
      lines.push({ change: "added", text: nextMiddle[j++] });
    }
  }
  return [...lines, ...old.slice(old.length - end).map((text): DiffLine => ({ change: "same", text }))];
}

function countWhile(
  old: readonly string[],
  next: readonly string[],
  pair: (index: number) => [string | undefined, string | undefined],
): number {
  const limit = Math.min(old.length, next.length);
  for (let index = 0; index < limit; index++) {
    const [left, right] = pair(index);
    if (left !== right) return index;
  }
  return limit;
}

/** The changed lines, each group below the heading that it belongs to. */
export function changedLines(before: string, after: string): DiffLine[] {
  const lines = diffLines(before, after);
  let shownHeading = -1;
  let heading = -1;
  return lines.flatMap((line, index) => {
    if (/^#{1,6} /.test(line.text)) heading = index;
    if (line.change === "same" || line.text.trim() === "") return [];
    const context = heading !== shownHeading && heading !== index && heading !== -1 ? [lines[heading]] : [];
    shownHeading = heading;
    return [...context, line];
  });
}
