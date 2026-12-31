import type { Item, Tree } from "../shared/contract.ts";
import { sectionsOf } from "../shared/ticket.ts";
import type { MapSource } from "./map-layout.ts";

export type ItemState = "want" | "open" | "answered" | "excluded" | "ready" | "waiting" | "done";

/** Answers questions about one version of a tree. Null stands for the tree itself. */
export interface TreeIndex extends MapSource {
  readonly tree: Tree;
  get(id: string): Item | undefined;
  childrenOf(id: string | null): readonly Item[];
  /** Outermost first. */
  ancestorsOf(id: string): readonly Item[];
  /** Everything inside, in the order that the user reads it. */
  insideOf(id: string | null): readonly Item[];
  /** Whether the item is the section or anywhere inside it. */
  isWithin(id: string, sectionId: string | null): boolean;
  /** An item inside a "not included" item is not included either. */
  stateOf(id: string): ItemState;
  /** Whether the map gives the block no state color. */
  isNeutral(id: string | null): boolean;
  /** Open questions at or inside the item that still count. */
  openQuestionsIn(id: string | null): number;
  matching(query: string): readonly Item[];
}

export function indexTree(tree: Tree): TreeIndex {
  const items = new Map(tree.items.map((item) => [item.id, item]));
  const children = new Map<string | null, Item[]>();
  for (const item of tree.items) {
    const siblings = children.get(item.parentId);
    if (siblings) siblings.push(item);
    else children.set(item.parentId, [item]);
  }
  const childrenOf = (id: string | null): readonly Item[] => children.get(id) ?? [];

  const leaves = new Map<string | null, number>();
  const leavesOf = (id: string | null): number => {
    const known = leaves.get(id);
    if (known !== undefined) return known;
    const count = childrenOf(id).reduce((sum, child) => sum + leavesOf(child.id), 0) || 1;
    leaves.set(id, count);
    return count;
  };

  const ancestorsOf = (id: string): readonly Item[] => {
    const parentId = items.get(id)?.parentId ?? null;
    const parent = parentId === null ? undefined : items.get(parentId);
    return parent ? [...ancestorsOf(parent.id), parent] : [];
  };
  const insideOf = (id: string | null): readonly Item[] =>
    childrenOf(id).flatMap((child) => [child, ...insideOf(child.id)]);

  const stateOf = (id: string): ItemState => {
    const item = items.get(id);
    if (!item) return "excluded";
    if ([...ancestorsOf(id), item].some(({ kind }) => kind === "excluded")) return "excluded";
    if (item.kind === "question") return item.answer === "" ? "open" : "answered";
    return item.kind === "step" ? (tree.steps[id]?.state ?? "ready") : "want";
  };

  let searchable: ReadonlyMap<string, string> | null = null;
  const searchableText = () =>
    (searchable ??= new Map(
      tree.items.map((item) => [
        item.id,
        [item.text, item.answer, item.note, summaryOf(item) ?? ""].join("\n").toLowerCase(),
      ]),
    ));

  return {
    tree,
    get: (id) => items.get(id),
    childrenOf,
    leavesOf,
    ancestorsOf,
    insideOf,
    isWithin: (id, sectionId) =>
      sectionId === null || id === sectionId || ancestorsOf(id).some((other) => other.id === sectionId),
    stateOf,
    isNeutral: (id) => {
      if (id === null) return true;
      const state = stateOf(id);
      return childrenOf(id).length > 0 && state !== "open" && state !== "answered" && state !== "excluded";
    },
    openQuestionsIn: (id) =>
      [...(id === null ? [] : [items.get(id)]), ...insideOf(id)].filter(
        (item) => item?.kind === "question" && stateOf(item.id) === "open",
      ).length,
    matching: (query) => {
      const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "");
      if (words.length === 0) return [];
      const texts = searchableText();
      return insideOf(null).filter(({ id }) => words.every((word) => texts.get(id)?.includes(word)));
    },
  };
}

/** Falls back to the nearest section when the item is gone or no longer contains anything. */
export function sectionAt(index: TreeIndex, id: string | null): string | null {
  if (id === null) return null;
  if (index.childrenOf(id).length > 0) return id;
  return index.get(id)?.parentId ?? null;
}

/** The Summary of the ticket, or null when there is none. */
export function summaryOf(item: Item): string | null {
  if (item.ticket === null) return null;
  const summary = sectionsOf(item.ticket.body).find(({ heading }) => heading === "Summary");
  const text = (summary?.blocks ?? []).flatMap((block) => (block.type === "markdown" ? [block.text] : []));
  return text.length === 0 ? null : text.join("\n\n");
}
