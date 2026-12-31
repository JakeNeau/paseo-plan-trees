import { z } from "zod";
import { type Item, itemIdSchema, itemSchema, type TreeKind, treeKindSchema } from "../shared/contract.ts";
import {
  branchOf,
  type Documents,
  inserted,
  RejectedChange,
  requireDocument,
  validated,
  withoutLinksTo,
} from "./operations.ts";

const contentSchema = itemSchema.omit({ id: true, parentId: true });

/** Describes a position by its neighbors, because an index means another place after a later change. */
export const placeSchema = z.object({
  /** The containers, outermost first. Empty at the top of the tree. */
  path: z.array(itemIdSchema),
  /** The text of the innermost container. */
  parentText: z.string().nullable(),
  /** The siblings above the item. */
  preceding: z.array(itemIdSchema),
  /** The siblings below the item. */
  following: z.array(itemIdSchema),
});

/** What a change did to one item. */
export const deltaSchema = z.object({
  tree: treeKindSchema,
  itemId: itemIdSchema,
  /** Null when the change added the item. */
  before: contentSchema.nullable(),
  /** Null when the change removed the item. */
  after: contentSchema.nullable(),
  /** The earlier place of an item that the change moved or removed. */
  from: placeSchema.nullable(),
  /** The container that the change left the item in. */
  to: itemIdSchema.nullable(),
  /** The user chose another place later. */
  movedByUser: z.boolean(),
});

export type Content = z.infer<typeof contentSchema>;
export type Place = z.infer<typeof placeSchema>;
export type Delta = z.infer<typeof deltaSchema>;

/** The files already read as they would after the reversal. */
export class NothingToRevert extends RejectedChange {}

/** Every field except `done`, which reports progress and is not something to look at. */
export const CONTENT_FIELDS = ["text", "kind", "answer", "note", "what", "waits", "ticket"] as const;

/** Restores what each delta changed. Rejects the whole reversal when a later change stands in the way. */
export function reverted(documents: Documents, deltas: readonly Delta[]): Documents {
  // A link to an item that this reversal brings back is not broken.
  const stepIds = idsOf(documents, "how");
  deltas.filter(({ tree, after }) => tree === "how" && after === null).forEach(({ itemId }) => stepIds.add(itemId));

  // Moving items back first keeps them out of the added items that go away.
  const returned = deltas
    .filter(({ before }) => before !== null)
    .reduce((current, delta) => withEarlierState(current, delta, stepIds), documents);
  const added = deltas.filter(({ before }) => before === null);
  // Removing one added item clears the links of the others, so all are compared first.
  added.forEach((delta) => rejectChangedAddition(documents, delta, stepIds));
  const reduced = added.reduce(withoutAddedItem, returned);
  const result = validatedReversal(documents, withoutMissingLinks(reduced, deltas));
  if (!deltas.some((delta) => hasEffect(documents, result, delta))) {
    throw new NothingToRevert("The plan already reads as it did before this change.");
  }
  return result;
}

function validatedReversal(before: Documents, after: Documents): Documents {
  try {
    return validated(before, after);
  } catch (error) {
    if (!(error instanceof RejectedChange)) throw error;
    throw new RejectedChange(`Undo would break the plan: ${error.message}`);
  }
}

function withEarlierState(documents: Documents, delta: Delta, stepIds: ReadonlySet<string>): Documents {
  const { tree, itemId, from } = delta;
  const before = delta.before!;
  const document = requireDocument(documents, tree);
  const current = document.items.find((item) => item.id === itemId);
  if (delta.after === null) {
    if (current) return documents;
    rejectMissingContainer(document.items, before.text, from!);
    const item = { ...before, id: itemId, parentId: parentOf(from!) };
    return new Map(documents).set(tree, { ...document, items: insertedAt(document.items, [item], from!) });
  }
  if (!current) throw new RejectedChange(`“${delta.after.text}” was removed later.`);

  const isInnermost = !document.items.some((item) => item.parentId === itemId);
  const changedFields = CONTENT_FIELDS.filter((field) => !isSame(field, before, delta.after!, stepIds));
  const pending = changedFields.filter((field) => !isSame(field, current, before, stepIds));
  if (pending.some((field) => !isSame(field, current, delta.after!, stepIds))) throw changedLater(current);
  const isProgress = before.done !== delta.after.done;
  if (isProgress && isInnermost && current.done !== before.done && current.done !== delta.after.done) {
    throw changedLater(current);
  }
  const restored: Item = {
    ...current,
    ...Object.fromEntries(pending.map((field) => [field, before[field]])),
    done: isProgress ? before.done : current.done,
  };
  // The answer came later, and only a question can hold it.
  if (restored.kind !== "question" && restored.answer !== "") {
    throw new RejectedChange(`“${current.text}” was answered later, and only a question can have an answer.`);
  }
  const items = document.items.map((item) => (item === current ? restored : item));
  return new Map(documents).set(tree, { ...document, items: withEarlierPlace(items, restored, delta) });
}

function withEarlierPlace(items: readonly Item[], item: Item, { from, to, movedByUser }: Delta): readonly Item[] {
  if (from === null) return items;
  const parentId = parentOf(from);
  if (!movedByUser && item.parentId !== to && item.parentId === parentId) return items;
  if (movedByUser || item.parentId !== to) throw movedLater(item);
  rejectMissingContainer(items, item.text, from);
  const [root, ...contents] = branchOf(items, item.id);
  if (contents.some(({ id }) => id === parentId)) {
    throw new RejectedChange(`“${from.parentText}”, which contained “${item.text}”, is now inside it.`);
  }
  const branch = [{ ...root, parentId }, ...contents];
  const others = items.filter(({ id }) => !branch.some((moved) => moved.id === id));
  return insertedAt(others, branch, from);
}

function rejectChangedAddition(documents: Documents, delta: Delta, stepIds: ReadonlySet<string>): void {
  const current = documents.get(delta.tree)?.items.find((item) => item.id === delta.itemId);
  if (!current) return;
  if (delta.movedByUser) throw movedLater(current);
  if (!hasSameContent(current, delta.after!, stepIds)) throw changedLater(current);
}

/** Keeps the items that are now inside the added item, in its place. */
function withoutAddedItem(documents: Documents, { tree, itemId }: Delta): Documents {
  const document = requireDocument(documents, tree);
  const current = document.items.find((item) => item.id === itemId);
  if (!current) return documents;
  const items = document.items
    .filter((item) => item !== current)
    .map((item) => (item.parentId === itemId ? { ...item, parentId: current.parentId } : item));
  return withoutLinksTo(new Map(documents).set(tree, { ...document, items }), tree, new Set([itemId]));
}

/** A removal clears the links to an item, so its later reversal must not bring them back. */
function withoutMissingLinks(documents: Documents, deltas: readonly Delta[]): Documents {
  const how = documents.get("how");
  const affected = new Set(deltas.filter(({ tree }) => tree === "how").map(({ itemId }) => itemId));
  if (!how || affected.size === 0) return documents;
  const stepIds = idsOf(documents, "how");
  const whatIds = documents.has("what") ? idsOf(documents, "what") : null;
  const items = how.items.map((item) =>
    affected.has(item.id)
      ? {
          ...item,
          what: whatIds === null || item.what === null || whatIds.has(item.what) ? item.what : null,
          waits: item.waits.filter((id) => stepIds.has(id)),
        }
      : item,
  );
  return new Map(documents).set("how", { ...how, items });
}

function hasEffect(before: Documents, after: Documents, { tree, itemId }: Delta): boolean {
  const earlier = before.get(tree)?.items.find((item) => item.id === itemId);
  const later = after.get(tree)?.items.find((item) => item.id === itemId);
  if (!earlier || !later) return earlier !== later;
  return (
    earlier.done !== later.done ||
    !hasSameContent(earlier, later, new Set([...earlier.waits, ...later.waits])) ||
    isMoved(before.get(tree)!.items, after.get(tree)!.items, itemId)
  );
}

function changedLater(item: Item): RejectedChange {
  return new RejectedChange(`The same content of “${item.text}” was edited later.`);
}

function movedLater(item: Item): RejectedChange {
  return new RejectedChange(`“${item.text}” was moved later.`);
}

function rejectMissingContainer(items: readonly Item[], text: string, place: Place): void {
  const parentId = parentOf(place);
  if (parentId === null || items.some((item) => item.id === parentId)) return;
  throw new RejectedChange(`“${place.parentText}”, which contained “${text}”, no longer exists.`);
}

/** Ignores waits for steps outside `stepIds`, because removing a step clears them. */
export function hasSameContent(left: Content, right: Content, stepIds: ReadonlySet<string>): boolean {
  return CONTENT_FIELDS.every((field) => isSame(field, left, right, stepIds));
}

export function isSame(
  field: (typeof CONTENT_FIELDS)[number],
  left: Content,
  right: Content,
  stepIds: ReadonlySet<string>,
): boolean {
  if (field === "ticket") return left.ticket?.revision === right.ticket?.revision;
  if (field !== "waits") return left[field] === right[field];
  const waits = (content: Content) => content.waits.filter((id) => stepIds.has(id)).toSorted().join();
  return waits(left) === waits(right);
}

export function contentOf({ id: _id, parentId: _parentId, ...content }: Item): Content {
  return content;
}

export function placeOf(items: readonly Item[], id: string): Place {
  const byId = new Map(items.map((item) => [item.id, item]));
  const { parentId } = byId.get(id)!;
  const path: string[] = [];
  for (let next = parentId; next !== null; next = byId.get(next)!.parentId) path.unshift(next);
  const siblings = items.filter((item) => item.parentId === parentId).map((item) => item.id);
  return {
    path,
    parentText: parentId === null ? null : byId.get(parentId)!.text,
    preceding: siblings.slice(0, siblings.indexOf(id)),
    following: siblings.slice(siblings.indexOf(id) + 1),
  };
}

export function parentOf({ path }: Place): string | null {
  return path.at(-1) ?? null;
}

export function isMoved(before: readonly Item[], after: readonly Item[], id: string): boolean {
  return !isAtPlace(after, id, placeOf(before, id));
}

/** Siblings that came or went since then do not count as a move. */
export function isAtPlace(items: readonly Item[], id: string, earlier: Place): boolean {
  const current = placeOf(items, id);
  if (parentOf(current) !== parentOf(earlier)) return false;
  const siblings = [...current.preceding, ...current.following];
  return siblings
    .filter((sibling) => earlier.preceding.includes(sibling) || earlier.following.includes(sibling))
    .every((sibling) => current.preceding.includes(sibling) === earlier.preceding.includes(sibling));
}

/** Puts the branch after the nearest sibling that is still above its earlier place. */
export function insertedAt(items: readonly Item[], branch: readonly Item[], place: Place): Item[] {
  const parentId = parentOf(place);
  const siblings = items.filter((item) => item.parentId === parentId).map((item) => item.id);
  const anchor = place.preceding.findLast((id) => siblings.includes(id));
  return inserted(items, branch, parentId, anchor === undefined ? 0 : siblings.indexOf(anchor) + 1);
}

export function idsOf(documents: Documents, tree: TreeKind): Set<string> {
  return new Set(documents.get(tree)?.items.map((item) => item.id));
}
