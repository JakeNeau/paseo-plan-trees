import type { AiMatch } from "../shared/ai.ts";
import type { TreeIndex } from "./tree-index.ts";

export interface Match {
  readonly itemId: string;
  /** Why a model returned the item. Null for a word match. */
  readonly reason: string | null;
}

/** The word matches come first and stay in place, because the model answers while the user reads them. */
export function matchesOf(index: TreeIndex, query: string, found: readonly AiMatch[]): readonly Match[] {
  const byWord = index.matching(query).map(({ id }) => ({ itemId: id, reason: null }));
  const known = new Set(byWord.map(({ itemId }) => itemId));
  return [...byWord, ...found.filter(({ itemId }) => !known.has(itemId) && index.get(itemId) !== undefined)];
}
