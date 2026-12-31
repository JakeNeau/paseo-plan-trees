import type { Item, Removal } from "../shared/contract.ts";
import type { TreeIndex } from "./tree-index.ts";

export type Absence =
  | { readonly type: "unreadable"; readonly problem: string }
  | { readonly type: "removed"; readonly removal: Removal; readonly isInside: boolean }
  | { readonly type: "deleted" }
  /** The panel never showed the item, so nothing ties it to a removal. */
  | { readonly type: "unknown" };

/**
 * Finds out why the tree does not contain an item.
 * `lastPath` holds the item and what contained it, outermost first, from the last time that the panel showed it.
 */
export function absenceOf(
  index: TreeIndex,
  removals: readonly Removal[],
  lastPath: readonly Item[] | null,
): Absence {
  const { kind, problem } = index.tree;
  if (problem !== null) return { type: "unreadable", problem };
  if (lastPath === null) return { type: "unknown" };
  // a removal carries no item ID, so its text and its container identify it
  const matches = (item: Item) =>
    removals.find(
      (removal) =>
        removal.tree === kind &&
        removal.text === item.text &&
        (removal.parentId === item.parentId || item.parentId === null || !index.get(item.parentId)),
    );
  const removed = lastPath.filter(({ id }) => !index.get(id)).find((item) => matches(item) !== undefined);
  if (removed === undefined) return { type: "deleted" };
  return { type: "removed", removal: matches(removed)!, isInside: removed.id !== lastPath.at(-1)!.id };
}
