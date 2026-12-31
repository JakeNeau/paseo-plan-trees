/** The narrowest block that a user can press. */
export const MIN_BLOCK_WIDTH = 24;

/** What the layout reads from a tree. Null stands for the tree itself. */
export interface MapSource {
  childrenOf(id: string | null): readonly { readonly id: string }[];
  /** How many innermost items the item holds. An innermost item holds one, itself. */
  leavesOf(id: string | null): number;
}

interface Place {
  /** The top block is row 0. */
  readonly row: number;
  readonly left: number;
  readonly width: number;
}

export type MapBlock = Place &
  (
    | { readonly type: "item"; readonly id: string | null }
    /** Neighbors that are too narrow to press alone. The map draws nothing below them. */
    | { readonly type: "joined"; readonly ids: readonly string[]; readonly sectionId: string | null }
  );

interface Slot {
  readonly ids: readonly string[];
  readonly width: number;
}

/** Places a section and everything inside it on whole pixels. `width` must be at least one block wide. */
export function layoutMap(source: MapSource, sectionId: string | null, width: number): MapBlock[] {
  const place = (id: string | null, at: Place): MapBlock[] => {
    let left = at.left;
    const inside = shareWidth(source, id, at.width).flatMap(({ ids, width: slotWidth }): MapBlock[] => {
      const slot = { row: at.row + 1, left, width: slotWidth };
      left += slotWidth;
      return ids.length === 1 ? place(ids[0], slot) : [{ type: "joined", ids, sectionId: id, ...slot }];
    });
    return [{ type: "item", id, ...at }, ...inside];
  };
  return place(sectionId, { row: 0, left: 0, width: Math.floor(width) });
}

function shareWidth(source: MapSource, sectionId: string | null, width: number): Slot[] {
  const children = source.childrenOf(sectionId);
  if (children.length === 0) return [];
  const slots = joinNarrowNeighbors(naturalWidths(source, sectionId, width));
  if (slots.length * MIN_BLOCK_WIDTH > width) return [{ ids: children.map(({ id }) => id), width }];
  return widenNarrowSlots(slots);
}

/** Rounds the edges, not the widths, so the blocks fill the section exactly. */
function naturalWidths(source: MapSource, sectionId: string | null, width: number): Slot[] {
  const total = source.leavesOf(sectionId);
  let leaves = 0;
  return source.childrenOf(sectionId).map(({ id }) => {
    const left = Math.round((leaves / total) * width);
    leaves += source.leavesOf(id);
    return { ids: [id], width: Math.round((leaves / total) * width) - left };
  });
}

function joinNarrowNeighbors(slots: readonly Slot[]): Slot[] {
  const isNarrow = (slot: Slot | undefined) => slot !== undefined && slot.width < MIN_BLOCK_WIDTH;
  const joined: Slot[] = [];
  slots.forEach((slot, index) => {
    const last = joined.at(-1);
    if (last && isNarrow(slot) && isNarrow(slots[index - 1])) {
      joined[joined.length - 1] = { ids: [...last.ids, ...slot.ids], width: last.width + slot.width };
    } else {
      joined.push(slot);
    }
  });
  return joined;
}

/** The section must have room for every slot, or the loop has nothing to take from. */
function widenNarrowSlots(slots: readonly Slot[]): Slot[] {
  const widths = slots.map(({ width }) => width);
  widths.forEach((_, index) => {
    while (widths[index] < MIN_BLOCK_WIDTH) {
      const widest = widths.indexOf(Math.max(...widths));
      const taken = Math.min(MIN_BLOCK_WIDTH - widths[index], widths[widest] - MIN_BLOCK_WIDTH);
      widths[widest] -= taken;
      widths[index] += taken;
    }
  });
  return slots.map((slot, index) => ({ ...slot, width: widths[index] }));
}

export type ZoomStart = (place: Place) => Place;

/**
 * Where each block of `next` starts when the view zooms between two sections of one tree.
 * Null when neither section is drawn in the other view, so nothing connects them.
 */
export function zoomStart(
  previous: readonly MapBlock[],
  next: readonly MapBlock[],
): ZoomStart | null {
  const [before, after] = [previous[0], next[0]];
  if (before?.type !== "item" || after?.type !== "item") return null;
  const find = (blocks: readonly MapBlock[], id: string | null) =>
    blocks.find((block) => block.type === "item" && block.id === id);

  const enlarged = find(previous, after.id);
  if (enlarged) {
    const scale = enlarged.width / after.width;
    return ({ row, left, width }) => ({
      row: row + enlarged.row,
      left: enlarged.left + left * scale,
      width: width * scale,
    });
  }
  const reduced = find(next, before.id);
  if (reduced) {
    const scale = before.width / reduced.width;
    return ({ row, left, width }) => ({
      row: row - reduced.row,
      left: (left - reduced.left) * scale,
      width: width * scale,
    });
  }
  return null;
}
