import { z } from "zod";
import {
  type Batch,
  type Change,
  chatSchema,
  type Item,
  itemIdSchema,
  itemSchema,
  type Operation,
  type Removal,
  type TreeKind,
  treeKindSchema,
  type UndoTarget,
} from "../shared/contract.ts";
import { applyOperation, branchOf, type Documents, RejectedChange, requireDocument, validated } from "./operations.ts";
import { rejectUnfinishable } from "./proposals.ts";
import {
  type Content,
  CONTENT_FIELDS,
  contentOf,
  type Delta,
  deltaSchema,
  hasSameContent,
  idsOf,
  insertedAt,
  isAtPlace,
  isMoved,
  isSame,
  NothingToRevert,
  parentOf,
  type Place,
  placeOf,
  placeSchema,
  reverted,
} from "./reversal.ts";
import { describeChange } from "./summary.ts";

/** Each batch holds whole tickets, and every agent leaves one behind. */
const MAX_BATCHES = 50;
/** Records and removals that the user has seen stay this long, and the latest ones stay longer. */
const KEPT_DAYS = 30;
const KEPT_COUNT = 200;
const DAY_MS = 86_400_000;
const USER = "You";

const recordSchema = z.object({
  /** New after each further change, so a request can name exactly what the user saw. */
  id: z.string(),
  /** Compares what the user last saw with what the last change left. */
  delta: deltaSchema,
  seen: z.boolean(),
  author: z.string(),
  changedAt: z.string(),
  reasons: z.array(z.string()),
  /** The text of the What item that the step delivered before. */
  linkText: z.string().nullable(),
  /** The text of the removed What item that the step delivered. */
  lostLink: z.string().nullable(),
});

const removedSchema = z.object({
  id: z.string(),
  tree: treeKindSchema,
  /** The removed item first, then everything inside it. */
  items: z.array(itemSchema).min(1),
  place: placeSchema,
  /** The links of other steps to these items. `waits` is the whole earlier list, to keep its order. */
  links: z.array(z.object({ stepId: itemIdSchema, what: itemIdSchema.nullable(), waits: z.array(itemIdSchema) })),
  /** The changes that the user had not undone when the items were removed. */
  records: z.array(recordSchema),
  reason: z.string(),
  author: z.string(),
  removedAt: z.string(),
  seen: z.boolean(),
});

/** A restored item that waits outside its earlier container, because that container is still removed. */
const displacedSchema = z.object({
  tree: treeKindSchema,
  itemId: itemIdSchema,
  place: placeSchema,
  /** The container that it is in meanwhile. */
  to: itemIdSchema.nullable(),
});

const appliedSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  count: z.number(),
  deltas: z.array(deltaSchema),
  /** The records of the same items before the batch. Null where there was none. */
  records: z.array(z.object({ tree: treeKindSchema, itemId: itemIdSchema, record: recordSchema.nullable() })),
  removalIds: z.array(z.string()),
});

/** Everything about the plan that is not part of the plan. */
export const historySchema = z.object({
  records: z.array(recordSchema),
  removals: z.array(removedSchema),
  /** Oldest first. */
  batches: z.array(appliedSchema),
  /** Keeps the chats of removed items, so that restoring an item restores its chat. */
  chats: z.array(chatSchema),
  displaced: z.array(displacedSchema),
  /** A problem that the user should know about. */
});

export type ChangeRecord = z.infer<typeof recordSchema>;
type Removed = z.infer<typeof removedSchema>;
type Displaced = z.infer<typeof displacedSchema>;
type Applied = z.infer<typeof appliedSchema>;
export type History = z.infer<typeof historySchema>;

export const EMPTY_HISTORY: History = { records: [], removals: [], batches: [], chats: [], displaced: [] };

export interface Project {
  readonly documents: Documents;
  readonly history: History;
}

/** The parts of a change that differ each time it runs. */
export interface Occasion {
  readonly now: Date;
  readonly newId: () => string;
}

export interface AgentCall extends Occasion {
  readonly operations: readonly Operation[];
  readonly agentId: string;
  readonly author: string;
}

interface ItemRef {
  readonly tree: TreeKind;
  readonly itemId: string;
}

// ------------
// Changes
// ------------

/** Applies the operations of one tool call together, and records them for the user. */
export function changedByAgent(project: Project, call: AgentCall): Project {
  const start = project.documents;
  const { documents, removals } = call.operations.reduce<Progress>(
    (progress, operation) => withOperation(progress, operation, project, call),
    { documents: start, removals: [] },
  );
  rejectUnfinishable(documents, call.operations);
  const removedKeys = new Set(removals.flatMap(({ tree, items }) => items.map(({ id }) => keyOf(tree, id))));
  const movedKeys = keysOf(call.operations.filter(({ type }) => type === "move"));
  const deltas = deltasBetween(start, documents, movedKeys);
  const remaining = project.history.records.filter(({ delta }) => !removedKeys.has(keyOfDelta(delta)));
  const records = withChanges(remaining, start, documents, deltas, {
    author: call.author,
    changedAt: call.now.toISOString(),
    reasons: reasonsOf(call.operations, removals),
    newId: call.newId,
  });
  const history = { ...project.history, records, removals: [...project.history.removals, ...removals] };
  if (deltas.length === 0) return { documents, history };

  const targets = keysOf(call.operations);
  const earlier = new Map(project.history.records.map((record) => [keyOfDelta(record.delta), record]));
  const batch: Applied = {
    id: call.newId(),
    agentId: call.agentId,
    count: deltas.filter((delta) => !delta.before || !delta.after || targets.has(keyOfDelta(delta))).length,
    deltas,
    records: deltas.map((delta) => ({
      tree: delta.tree,
      itemId: delta.itemId,
      record: earlier.get(keyOfDelta(delta)) ?? null,
    })),
    removalIds: removals.map(({ id }) => id),
  };
  const others = history.batches.filter(({ agentId }) => agentId !== call.agentId);
  return { documents, history: { ...history, batches: [...others, batch].slice(-MAX_BATCHES) } };
}

interface Progress {
  readonly documents: Documents;
  readonly removals: readonly Removed[];
}

function withOperation(progress: Progress, operation: Operation, project: Project, call: AgentCall): Progress {
  const { documents, removals } = progress;
  if (operation.type === "add") {
    const isTaken = [...project.history.removals, ...removals].some(
      ({ tree, items }) => tree === operation.tree && items.some(({ id }) => id === operation.id),
    );
    // Restoring the removed item needs its ID.
    if (isTaken) throw new RejectedChange(`The ID ${operation.id} belongs to a removed item. Choose another ID.`);
  }
  const next = applyOperation(documents, operation);
  if (operation.type !== "remove") return { documents: next, removals };
  const removal = removalOf(documents, operation, project, call);
  return { documents: next, removals: removal === null ? removals : [...removals, removal] };
}

/** Null when the same call also added everything that it removes, because the user never had it. */
function removalOf(
  documents: Documents,
  operation: Extract<Operation, { type: "remove" }>,
  project: Project,
  call: AgentCall,
): Removed | null {
  const { tree, id } = operation;
  const { items } = requireDocument(documents, tree);
  const branch = branchOf(items, id);
  const original = new Map(project.documents.get(tree)!.items.map((item) => [item.id, item]));
  if (!branch.some((item) => original.has(item.id))) return null;
  const ids = new Set(branch.map((item) => item.id));
  const links = requireDocument(documents, "how").items.filter((step) =>
    tree === "what"
      ? step.what !== null && ids.has(step.what)
      : !ids.has(step.id) && step.waits.some((wait) => ids.has(wait)),
  );
  return {
    id: call.newId(),
    tree,
    // The user never saw what this call changed before it removed the item.
    items: branch.map((item) => ({ ...(original.get(item.id) ?? item), parentId: item.parentId })),
    place: placeOf(items, id),
    links: links.map((step) => ({
      stepId: step.id,
      what: tree === "what" ? step.what : null,
      waits: tree === "how" ? step.waits : [],
    })),
    records: project.history.records.filter(({ delta }) => delta.tree === tree && ids.has(delta.itemId)),
    reason: operation.reason?.trim() ?? "",
    author: call.author,
    removedAt: call.now.toISOString(),
    seen: false,
  };
}

/** Marks nothing except the steps whose linked item went away. */
export function changedByUser(project: Project, operation: Operation, occasion: Occasion): Project {
  const { documents, history } = project;
  const next = applyOperation(documents, operation);
  const isChosen = (delta: Delta) =>
    operation.type === "move" && delta.tree === operation.tree && delta.itemId === operation.id;
  const placed = mapDeltas(history, (delta) => (isChosen(delta) ? { ...delta, movedByUser: true } : delta));
  const displaced = history.displaced.filter(
    ({ tree, itemId }) => operation.type !== "move" || tree !== operation.tree || itemId !== operation.id,
  );
  return {
    documents: next,
    history: withLostLinks({ ...placed, displaced }, documents, next, occasion),
  };
}

function withLostLinks(history: History, before: Documents, after: Documents, occasion: Occasion): History {
  const lost = deltasBetween(before, after, new Set()).filter(
    (delta) => delta.tree === "how" && lostLinkText(delta, before, after) !== null,
  );
  const present = history.records.filter(({ delta }) => !isGone(delta, before, after));
  return {
    ...history,
    records: withChanges(present, before, after, lost, {
      author: USER,
      changedAt: occasion.now.toISOString(),
      reasons: new Map(),
      newId: occasion.newId,
    }),
  };
}

function isGone({ tree, itemId }: Delta, before: Documents, after: Documents): boolean {
  return itemIn(before, tree, itemId) !== undefined && itemIn(after, tree, itemId) === undefined;
}

// ------------
// Records
// ------------

interface Origin {
  readonly author: string;
  readonly changedAt: string;
  readonly reasons: ReadonlyMap<string, readonly string[]>;
  readonly newId: () => string;
}

function withChanges(
  records: readonly ChangeRecord[],
  before: Documents,
  after: Documents,
  deltas: readonly Delta[],
  origin: Origin,
): ChangeRecord[] {
  const stepIds = idsOf(after, "how");
  const visible = deltas.filter(
    (delta) =>
      delta.after !== null &&
      (delta.before === null || delta.from !== null || !hasSameContent(delta.before, delta.after, stepIds)),
  );
  return visible.reduce<ChangeRecord[]>((current, delta) => {
    const existing = current.find((record) => isSameItem(record.delta, delta));
    const others = current.filter((record) => record !== existing);
    const merged = mergedRecord(existing?.seen ? undefined : existing, delta, before, after, origin);
    return isVoid(merged, after) ? others : [...others, merged];
  }, [...records]);
}

/** Keeps what the user last saw: their own later edit, or else the content before the open record. */
function mergedRecord(
  open: ChangeRecord | undefined,
  delta: Delta,
  before: Documents,
  after: Documents,
  origin: Origin,
): ChangeRecord {
  const stepIds = idsOf(after, "how");
  const lostLink = lostLinkText(delta, before, after);
  const reasons = [
    ...(origin.reasons.get(keyOfDelta(delta)) ?? []),
    ...(lostLink === null ? [] : (origin.reasons.get(keyOf("what", delta.before!.what!)) ?? [])),
  ];
  const isAddition =
    delta.before === null ||
    (open?.delta.before === null &&
      !open.delta.movedByUser &&
      hasSameContent(delta.before, open.delta.after!, stepIds));
  const isOpenLink = open !== undefined && open.delta.before !== null && delta.before?.what === open.delta.after?.what;
  return {
    id: origin.newId(),
    delta: {
      ...delta,
      before: isAddition ? null : withoutProgress(baseline(open?.delta, delta, stepIds), delta.after!),
      from: isAddition ? null : earlierPlace(open?.delta, delta, before, after),
    },
    seen: false,
    author: open !== undefined && origin.author === USER ? open.author : origin.author,
    changedAt: origin.changedAt,
    reasons: [...new Set([...(open?.reasons ?? []), ...reasons])],
    linkText: isOpenLink ? open.linkText : linkedText(before, delta.before?.what ?? null),
    lostLink: lostLink ?? (delta.after!.what === null && delta.before?.what === null ? (open?.lostLink ?? null) : null),
  };
}

function baseline(open: Delta | undefined, delta: Delta, stepIds: ReadonlySet<string>): Content {
  const current = delta.before!;
  if (!open?.before) return current;
  const kept = CONTENT_FIELDS.filter((field) => isSame(field, current, open.after!, stepIds));
  return { ...current, ...Object.fromEntries(kept.map((field) => [field, open.before![field]])) };
}

function withoutProgress(content: Content, after: Content): Content {
  return { ...content, done: after.done };
}

function earlierPlace(open: Delta | undefined, delta: Delta, before: Documents, after: Documents): Delta["from"] {
  const current = itemIn(before, delta.tree, delta.itemId)!;
  const isOpenMove = open?.from && !open.movedByUser && open.to === current.parentId;
  const from = isOpenMove ? open.from : delta.from;
  return from && isAtPlace(after.get(delta.tree)!.items, delta.itemId, from) ? null : from;
}

/** The user has nothing to look at when a later change took back an earlier one. */
function isVoid({ delta, lostLink }: ChangeRecord, documents: Documents): boolean {
  return (
    delta.before !== null &&
    delta.from === null &&
    lostLink === null &&
    hasSameContent(delta.before, delta.after!, idsOf(documents, "how"))
  );
}

function lostLinkText({ before, after }: Delta, start: Documents, end: Documents): string | null {
  if (!before || !after || before.what === null || after.what !== null) return null;
  return itemIn(end, "what", before.what) ? null : linkedText(start, before.what);
}

function linkedText(documents: Documents, id: string | null): string | null {
  return id === null ? null : (itemIn(documents, "what", id)?.text ?? null);
}

/** Every difference between the trees, in the order that a reversal can restore them. */
function deltasBetween(before: Documents, after: Documents, movedKeys: ReadonlySet<string>): Delta[] {
  const allSteps = new Set([...idsOf(before, "how"), ...idsOf(after, "how")]);
  return [...after].flatMap(([tree, { items }]) => {
    const earlier = before.get(tree)!.items;
    if (earlier === items) return [];
    const earlierIds = idsOf(before, tree);
    const later = new Map(items.map((item) => [item.id, item]));
    const changed = earlier.flatMap((item): Delta[] => {
      const next = later.get(item.id);
      const wasMoved = !next || (movedKeys.has(keyOf(tree, item.id)) && isMoved(earlier, items, item.id));
      if (next && !wasMoved && next.done === item.done && hasSameContent(item, next, allSteps)) return [];
      return [
        {
          tree,
          itemId: item.id,
          before: contentOf(item),
          after: next ? contentOf(next) : null,
          from: wasMoved ? placeOf(earlier, item.id) : null,
          to: next?.parentId ?? null,
          movedByUser: false,
        },
      ];
    });
    const added = items
      .filter((item) => !earlierIds.has(item.id))
      .map((item): Delta => ({
        tree,
        itemId: item.id,
        before: null,
        after: contentOf(item),
        from: null,
        to: item.parentId,
        movedByUser: false,
      }));
    return [...changed, ...added];
  });
}

/** A removal explains the change to every step that delivered one of its items. */
function reasonsOf(operations: readonly Operation[], removals: readonly Removed[]): Map<string, string[]> {
  const entries = [
    ...operations.flatMap((operation) =>
      operation.type !== "add" && operation.type !== "remove" && operation.reason?.trim()
        ? [{ key: keyOf(operation.tree, operation.id), reason: operation.reason.trim() }]
        : [],
    ),
    ...removals.flatMap(({ tree, items, reason }) =>
      reason === "" ? [] : items.map(({ id }) => ({ key: keyOf(tree, id), reason })),
    ),
  ];
  const reasons = new Map<string, string[]>();
  for (const { key, reason } of entries) reasons.set(key, [...(reasons.get(key) ?? []), reason]);
  return reasons;
}

// ------------
// Looking and undoing
// ------------

/** Marks only what the caller names, so a change that arrived meanwhile stays marked. */
export function markedSeen(
  history: History,
  { changeIds, removalIds }: { readonly changeIds: readonly string[]; readonly removalIds: readonly string[] },
): History {
  const isNew = (named: readonly string[]) => (entry: { id: string; seen: boolean }) =>
    !entry.seen && named.includes(entry.id);
  if (!history.records.some(isNew(changeIds)) && !history.removals.some(isNew(removalIds))) return history;
  return {
    ...history,
    records: history.records.map((record) => (isNew(changeIds)(record) ? { ...record, seen: true } : record)),
    removals: history.removals.map((removal) => (isNew(removalIds)(removal) ? { ...removal, seen: true } : removal)),
  };
}

/** Drops what the user has seen long ago. An unseen change always stays. */
export function withoutOldEntries(history: History, now: Date): History {
  const records = recentOnly(history.records, ({ changedAt }) => changedAt, now);
  const removals = recentOnly(history.removals, ({ removedAt }) => removedAt, now);
  const isComplete = records.length === history.records.length && removals.length === history.removals.length;
  return isComplete ? history : { ...history, records, removals };
}

function recentOnly<Entry extends { readonly seen: boolean }>(
  entries: readonly Entry[],
  timeOf: (entry: Entry) => string,
  now: Date,
): Entry[] {
  const oldest = new Date(now.getTime() - KEPT_DAYS * DAY_MS).toISOString();
  const latest = new Set(
    entries
      .filter(({ seen }) => seen)
      .toSorted((left, right) => (timeOf(left) < timeOf(right) ? 1 : -1))
      .slice(0, KEPT_COUNT),
  );
  return entries.filter((entry) => !entry.seen || latest.has(entry) || timeOf(entry) >= oldest);
}

export function undone(project: Project, target: UndoTarget, occasion: Occasion): Project {
  const { documents, history } = reversed(project, target, occasion);
  return withEarlierNesting({ documents, history });
}

function reversed(project: Project, target: UndoTarget, occasion: Occasion): Project {
  switch (target.type) {
    case "change":
      return withoutChange(project, target.id, occasion);
    case "removal":
      return withRestored(project, target.id, occasion);
    case "batch":
      return withoutBatch(project, target.id, occasion);
  }
}

function withoutChange({ documents, history }: Project, id: string, occasion: Occasion): Project {
  const record = history.records.find((candidate) => candidate.id === id);
  if (!record) {
    throw new RejectedChange("This change was already undone, or the item changed again. Look at the item first.");
  }
  const next = revertedRecord(documents, record);
  const records = history.records.filter((candidate) => candidate !== record);
  return { documents: next, history: afterReversal({ ...history, records }, documents, next, occasion) };
}

function revertedRecord(documents: Documents, { delta, linkText, lostLink }: ChangeRecord): Documents {
  try {
    return reverted(documents, [delta]);
  } catch (error) {
    if (!(error instanceof NothingToRevert) || delta.before === null) throw error;
    const { what, waits } = delta.before;
    if (what !== null && what !== delta.after!.what && !itemIn(documents, "what", what)) {
      const text = lostLink ?? linkText;
      throw new RejectedChange(
        `The item that this step delivered${text === null ? "" : `, “${text}”,`} no longer exists.`,
      );
    }
    if (waits.some((id) => !itemIn(documents, "how", id))) {
      throw new RejectedChange("A step that this step waited for no longer exists.");
    }
    throw error;
  }
}

function withoutBatch({ documents, history }: Project, id: string, occasion: Occasion): Project {
  const batch = history.batches.find((candidate) => candidate.id === id);
  if (!batch) throw new RejectedChange("These changes can no longer be undone together.");
  const next = reverted(documents, batch.deltas);
  const adjusted = afterReversal(history, documents, next, occasion);
  const current = new Map(history.records.map((record) => [keyOfDelta(record.delta), record]));
  const removedKeys = new Set(batch.deltas.filter(({ after }) => after === null).map(keyOfDelta));
  const affected = new Set(batch.records.map(({ tree, itemId }) => keyOf(tree, itemId)));
  const earlier = batch.records.flatMap(({ tree, itemId, record }) => {
    if (!record) return [];
    const key = keyOf(tree, itemId);
    const wasSeen = !removedKeys.has(key) && (current.get(key)?.seen ?? true);
    return [{ ...record, seen: record.seen || wasSeen }];
  });
  return {
    documents: next,
    history: {
      ...adjusted,
      records: [...adjusted.records.filter(({ delta }) => !affected.has(keyOfDelta(delta))), ...earlier],
      removals: adjusted.removals.filter((removal) => !batch.removalIds.includes(removal.id)),
      batches: adjusted.batches.filter((candidate) => candidate.id !== id),
    },
  };
}

/** The contents of an item that went away are now in its container, so their own changes stay reversible. */
function afterReversal(history: History, before: Documents, after: Documents, occasion: Occasion): History {
  const adjusted = mapDeltas(history, (delta) => {
    if (delta.to === null || !isGone({ ...delta, itemId: delta.to }, before, after)) return delta;
    return { ...delta, to: itemIn(after, delta.tree, delta.itemId)?.parentId ?? null };
  });
  return withLostLinks(adjusted, before, after, occasion);
}

function withRestored({ documents, history }: Project, id: string, { newId }: Occasion): Project {
  const removal = history.removals.find((candidate) => candidate.id === id);
  if (!removal) throw new RejectedChange("This item was already restored.");
  const { tree } = removal;
  const document = requireDocument(documents, tree);
  const present = idsOf(documents, tree);
  if (removal.items.some((item) => present.has(item.id))) {
    throw new RejectedChange(`“${removal.items[0].text}” cannot be restored, because another item now uses its ID.`);
  }
  const parentId = remainingContainer(documents, removal);
  const [root, ...contents] = removal.items;
  const whatIds = idsOf(documents, "what");
  const branch = [{ ...root, parentId }, ...contents].map((item) => ({
    ...item,
    what: item.what !== null && whatIds.has(item.what) ? item.what : null,
    waits: [],
  }));
  const items = insertedAt(document.items, branch, placeIn(document.items, removal.place, parentId));
  const inserted = new Map(documents).set(tree, { ...document, items });
  const linked = withRestoredLinks(validated(documents, inserted), removal);
  const known = new Set(history.records.map(({ delta }) => keyOfDelta(delta)));
  const records = [
    ...history.records.map((record) => withRestoredLink(record, removal, linked, newId)),
    ...removal.records.filter(({ delta }) => !known.has(keyOfDelta(delta))),
  ];
  const restored: History = {
    ...history,
    records: records.filter((record) => !isVoid(record, linked)),
    removals: history.removals.filter((candidate) => candidate !== removal),
  };
  const earlierParent = parentOf(removal.place);
  if (parentId === earlierParent) return { documents: linked, history: restored };
  const displaced: Displaced = { tree, itemId: root.id, place: removal.place, to: parentId };
  const others = history.displaced.filter((candidate) => !isSameItem(candidate, displaced));
  const relocated = withContainer(restored, displaced, earlierParent, parentId);
  return { documents: linked, history: { ...relocated, displaced: [...others, displaced] } };
}

/** Moves each displaced item back when its container, or a nearer one, exists again. */
function withEarlierNesting(project: Project): Project {
  return project.history.displaced.reduce<Project>(({ documents, history }, displaced) => {
    const { tree, itemId, place, to } = displaced;
    const others = history.displaced.filter((candidate) => candidate !== displaced);
    const document = documents.get(tree);
    const item = itemIn(documents, tree, itemId);
    if (!document || !item) return { documents, history };
    if (item.parentId !== to) return { documents, history: { ...history, displaced: others } };
    const parentId = remainingContainer(documents, displaced);
    if (parentId === to) return { documents, history };
    const [root, ...contents] = branchOf(document.items, itemId);
    if (contents.some(({ id }) => id === parentId)) return { documents, history };
    const remaining = document.items.filter(({ id }) => id !== itemId && !contents.some((inner) => inner.id === id));
    const items = insertedAt(remaining, [{ ...root, parentId }, ...contents], placeIn(remaining, place, parentId));
    const isBack = parentId === parentOf(place);
    try {
      return {
        documents: validated(documents, new Map(documents).set(tree, { ...document, items })),
        history: {
          ...withContainer(history, displaced, to, parentId),
          displaced: isBack ? others : [...others, { ...displaced, to: parentId }],
        },
      };
    } catch (error) {
      // Newer waits can make the earlier place impossible. The restored container must still come back.
      if (error instanceof RejectedChange) return { documents, history };
      throw error;
    }
  }, project);
}

/** The user did not choose this container, so the item's own changes stay reversible. */
function withContainer(history: History, item: ItemRef, from: string | null, to: string | null): History {
  return mapDeltas(history, (delta) =>
    isSameItem(delta, item) && delta.after !== null && delta.to === from ? { ...delta, to } : delta,
  );
}

/** The earlier place, or the end of another container. */
function placeIn(items: readonly Item[], place: Place, parentId: string | null): Place {
  if (parentId === parentOf(place)) return place;
  return {
    ...place,
    path: parentId === null ? [] : place.path.slice(0, place.path.indexOf(parentId) + 1),
    preceding: items.filter((item) => item.parentId === parentId).map((item) => item.id),
  };
}

function withRestoredLinks(documents: Documents, removal: Removed): Documents {
  const relinked = removal.links.reduce((current, { stepId, what }) => {
    const step = itemIn(current, "how", stepId);
    // The user or an agent may have linked something else since then.
    if (what === null || !step || step.what !== null) return current;
    return withStep(current, { ...step, what });
  }, documents);
  if (removal.tree !== "how") return relinked;
  const waits = [
    ...removal.items.map((item) => ({ stepId: item.id, waits: item.waits })),
    ...removal.links,
  ].flatMap(({ stepId, waits: earlier }) => earlier.map((wait) => ({ stepId, wait, earlier })));
  return waits.reduce((current, { stepId, wait, earlier }) => {
    const step = itemIn(current, "how", stepId);
    const isRestored = [stepId, wait].some((id) => removal.items.some((item) => item.id === id));
    if (!step || !isRestored || step.waits.includes(wait) || !itemIn(current, "how", wait)) return current;
    const together = new Set([...step.waits, wait]);
    const ordered = [...earlier.filter((id) => together.has(id)), ...step.waits.filter((id) => !earlier.includes(id))];
    try {
      return withStep(current, { ...step, waits: ordered });
    } catch (error) {
      // Newer waits can now lead back to this step. The item itself must still come back.
      if (error instanceof RejectedChange) return current;
      throw error;
    }
  }, relinked);
}

function withStep(documents: Documents, step: Item): Documents {
  const how = requireDocument(documents, "how");
  const items = how.items.map((item) => (item.id === step.id ? step : item));
  return validated(documents, new Map(documents).set("how", { ...how, items }));
}

/** The step delivers the item again, so its card must not say that the item is gone. */
function withRestoredLink(
  record: ChangeRecord,
  removal: Removed,
  documents: Documents,
  newId: () => string,
): ChangeRecord {
  const { delta } = record;
  const link = removal.links.find(({ stepId }) => delta.tree === "how" && stepId === delta.itemId);
  if (!link || link.what === null || record.lostLink === null || !delta.after) return record;
  if (itemIn(documents, "how", delta.itemId)?.what !== link.what) return record;
  return { ...record, id: newId(), delta: { ...delta, after: { ...delta.after, what: link.what } }, lostLink: null };
}

// ------------
// What the user sees
// ------------

export function changesOf({ documents, history }: Project): Change[] {
  return history.records.flatMap((record): Change[] => {
    const { delta } = record;
    if (!itemIn(documents, delta.tree, delta.itemId)) return [];
    const hasNewTicket = delta.before !== null && delta.before.ticket?.revision !== delta.after!.ticket?.revision;
    return [
      {
        id: record.id,
        tree: delta.tree,
        itemId: delta.itemId,
        seen: record.seen,
        added: delta.before === null,
        summary: describeChange(record, documents),
        reasons: record.reasons,
        author: record.author,
        changedAt: record.changedAt,
        ...(hasNewTicket ? { ticketBefore: delta.before!.ticket } : {}),
        undoProblem: refusalOf(() => revertedRecord(documents, record)),
      },
    ];
  });
}

export function removalsOf({ documents, history }: Project): Removal[] {
  return history.removals
    .filter(({ tree }) => documents.has(tree))
    .map((removal) => ({
      id: removal.id,
      tree: removal.tree,
      parentId: remainingContainer(documents, removal),
      text: removal.items[0].text,
      inside: removal.items.length - 1,
      reason: removal.reason,
      author: removal.author,
      removedAt: removal.removedAt,
      seen: removal.seen,
    }));
}

export function batchesOf({ documents, history }: Project): Batch[] {
  return history.batches.map(({ id, agentId, count, deltas }) => ({
    id,
    agentId,
    count,
    canUndo: refusalOf(() => reverted(documents, deltas)) === null,
  }));
}

function refusalOf(attempt: () => unknown): string | null {
  try {
    attempt();
    return null;
  } catch (error) {
    if (error instanceof RejectedChange) return error.message;
    throw error;
  }
}

/** The nearest container that still exists. Null for the top of the tree. */
function remainingContainer(documents: Documents, { tree, place }: Pick<Removed, "tree" | "place">): string | null {
  return place.path.findLast((id) => itemIn(documents, tree, id) !== undefined) ?? null;
}

function mapDeltas(history: History, change: (delta: Delta) => Delta): History {
  return {
    ...history,
    records: history.records.map((record) => ({ ...record, delta: change(record.delta) })),
    batches: history.batches.map((batch) => ({ ...batch, deltas: batch.deltas.map(change) })),
  };
}

function itemIn(documents: Documents, tree: TreeKind, id: string): Item | undefined {
  return documents.get(tree)?.items.find((item) => item.id === id);
}

function keysOf(operations: readonly Operation[]): Set<string> {
  return new Set(operations.map(({ tree, id }) => keyOf(tree, id)));
}

function keyOfDelta({ tree, itemId }: ItemRef): string {
  return keyOf(tree, itemId);
}

function keyOf(tree: TreeKind, id: string): string {
  return `${tree}:${id}`;
}

function isSameItem(left: ItemRef, right: ItemRef): boolean {
  return left.tree === right.tree && left.itemId === right.itemId;
}
