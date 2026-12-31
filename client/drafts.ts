import { createContext, useMemo, useRef, useState } from "react";
import type { PerTree, Place } from "./marks.ts";
import type { TreeIndex } from "./tree-index.ts";

export type TextTask =
  | { readonly type: "field"; readonly field: "text" | "answer" | "note" }
  | { readonly type: "add"; readonly index?: number; readonly parentId: string | null };

/** Text that the user typed and that the plan does not contain yet. */
export interface Draft extends Place {
  readonly task: TextTask;
  readonly text: string;
}

export interface Drafts {
  /** One for each item at most, because an item has one editor. */
  readonly all: readonly Draft[];
  readonly at: (place: Place) => Draft | undefined;
  readonly keep: (draft: Draft) => void;
  readonly drop: (place: Place) => void;
}

const NO_DRAFTS: Drafts = { all: [], at: () => undefined, keep: () => undefined, drop: () => undefined };

export const DraftsContext = createContext<Drafts>(NO_DRAFTS);

/** Keeps each draft while its editor is closed, such as when the plan file becomes unreadable. */
export function useDrafts(): Drafts {
  const kept = useRef(new Map<string, Draft>()).current;
  // drawing the whole panel again for each letter would slow down typing, so only the set of drafts counts
  const [places, setPlaces] = useState("");
  return useMemo(() => {
    const refresh = () => setPlaces([...kept.keys()].join(" "));
    return {
      get all() {
        return [...kept.values()];
      },
      at: (place) => kept.get(keyOf(place)),
      keep: (draft) => {
        kept.set(keyOf(draft), draft);
        refresh();
      },
      drop: (place) => {
        kept.delete(keyOf(place));
        refresh();
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kept, places]);
}

function keyOf({ tree, itemId }: Place): string {
  return `${tree}#${itemId ?? ""}`;
}

/** Whether the user can continue the draft. The reason is a sentence for the user. */
export function obstacleTo(
  { tree, itemId }: Place,
  indexes: PerTree<TreeIndex>,
): string | null {
  const index = indexes[tree];
  if (index.tree.problem !== null) return "The plan file cannot be read, so the text cannot be saved now.";
  if (itemId !== null && !index.get(itemId)) return "The item is no longer in the plan, so the text cannot be saved.";
  return null;
}

export function isSamePlace(a: Place | null, b: Place | null): boolean {
  return a !== null && b !== null && a.tree === b.tree && a.itemId === b.itemId;
}

