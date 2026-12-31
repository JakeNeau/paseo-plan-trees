import type { Item, ItemKind, TreeKind } from "../shared/contract.ts";

export interface Destination {
  readonly parentId: string | null;
  readonly index: number;
}

export type Direction = "up" | "down" | "in" | "out";

export function destinations(
  items: readonly Item[],
  id: string,
): Record<Direction, Destination | null> {
  const item = items.find((candidate) => candidate.id === id);
  if (!item) return { up: null, down: null, in: null, out: null };
  const siblingsIn = (parentId: string | null) => items.filter((other) => other.parentId === parentId);
  const siblings = siblingsIn(item.parentId);
  const index = siblings.indexOf(item);
  const parent = items.find((candidate) => candidate.id === item.parentId);
  return {
    up: index > 0 ? { parentId: item.parentId, index: index - 1 } : null,
    down: index < siblings.length - 1 ? { parentId: item.parentId, index: index + 1 } : null,
    in:
      index > 0
        ? { parentId: siblings[index - 1].id, index: siblingsIn(siblings[index - 1].id).length }
        : null,
    out: parent
      ? { parentId: parent.parentId, index: siblingsIn(parent.parentId).indexOf(parent) + 1 }
      : null,
  };
}

export const KIND_NAMES: Record<ItemKind, string> = {
  want: "Want",
  question: "Question",
  excluded: "Not included",
  step: "Step",
};

export const TREE_NAMES: Record<TreeKind, string> = { what: "What I want", how: "How to build it" };

export function kindOfNewItem(tree: TreeKind, text: string): ItemKind {
  if (tree === "how") return "step";
  return text.endsWith("?") ? "question" : "want";
}

export function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** The selection after a press on one option. */
export function toggled(selected: readonly string[], id: string, single: boolean): readonly string[] {
  if (selected.includes(id)) return selected.filter((other) => other !== id);
  return single ? [id] : [...selected, id];
}

const NEAR_LIMIT = 0.9;

/** Null while the text is far from the limit. */
export function sizeNote(
  length: number,
  limit: number,
): { readonly isTooLong: boolean; readonly text: string } | null {
  if (length < limit * NEAR_LIMIT) return null;
  const count = `${withCommas(length)} of ${withCommas(limit)} characters`;
  if (length <= limit) return { isTooLong: false, text: count };
  const excess = length - limit;
  return {
    isTooLong: true,
    text: `The text is too long to save: ${count}. Remove at least ${withCommas(excess)} ${excess === 1 ? "character" : "characters"}.`,
  };
}

function withCommas(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+$)/g, ",");
}
