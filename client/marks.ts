import type { Snapshot, TreeKind } from "../shared/contract.ts";
import type { TreeIndex } from "./tree-index.ts";

/** Null stands for the tree itself, which is marked when an agent removed one of its top items. */
export interface Marks {
  /** What the user has not looked at. */
  readonly unseen: ReadonlySet<string | null>;
  /** What contains something that the user has not looked at. */
  readonly containing: ReadonlySet<string | null>;
}

export interface Place {
  readonly tree: TreeKind;
  readonly itemId: string | null;
}

export type PerTree<Value> = Readonly<Record<TreeKind, Value>>;

export function marksOf({ changes, removals }: Snapshot, index: TreeIndex): Marks {
  const { kind } = index.tree;
  const unseen = new Set(
    [
      ...changes.filter(({ tree, seen }) => tree === kind && !seen).map(({ itemId }) => itemId),
      // a removed item has no block, so its container carries the mark
      ...removals.filter(({ tree, seen }) => tree === kind && !seen).map(({ parentId }) => parentId),
    ].filter((id) => id === null || index.get(id) !== undefined),
  );
  const containing = new Set<string | null>();
  for (const id of unseen) {
    if (id === null) continue;
    containing.add(null);
    for (const ancestor of index.ancestorsOf(id)) containing.add(ancestor.id);
  }
  return { unseen, containing };
}

export interface SeenIds {
  readonly changeIds: string[];
  readonly removalIds: string[];
}

/** What the snapshot shows as unseen at one place, or in both trees when the place is null. */
export function unseenIds({ changes, removals }: Snapshot, place: Place | null): SeenIds {
  const isThere = (tree: TreeKind, itemId: string | null) =>
    place === null || (place.tree === tree && place.itemId === itemId);
  return {
    changeIds: changes.filter(({ seen, tree, itemId }) => !seen && isThere(tree, itemId)).map(({ id }) => id),
    removalIds: removals.filter(({ seen, tree, parentId }) => !seen && isThere(tree, parentId)).map(({ id }) => id),
  };
}

/** The next item in reading order that the user has not looked at. The other tree follows this one. */
export function nextUnseen(
  indexes: PerTree<TreeIndex>,
  marks: PerTree<Marks>,
  current: Place,
): Place | null {
  const unseenIn = (tree: TreeKind): Place[] =>
    [null, ...indexes[tree].insideOf(null).map(({ id }) => id)]
      .filter((itemId) => marks[tree].unseen.has(itemId))
      .map((itemId) => ({ tree, itemId }));
  const order = [null, ...indexes[current.tree].insideOf(null).map(({ id }) => id)];
  const position = order.indexOf(current.itemId);
  const here = unseenIn(current.tree);
  const others = here.filter(({ itemId }) => itemId !== current.itemId);
  return (
    others.find(({ itemId }) => order.indexOf(itemId) > position) ??
    others[0] ??
    unseenIn(current.tree === "what" ? "how" : "what")[0] ??
    here[0] ??
    null
  );
}
