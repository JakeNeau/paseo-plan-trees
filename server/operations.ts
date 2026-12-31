import type { Item, Operation, TreeKind } from "../shared/contract.ts";
import type { Ticket, TicketDraft } from "../shared/ticket.ts";
import { type Document, treeFile, withDerivedCompletion, withPlainLineBreaks } from "./markdown.ts";
import { mockupProblem, toTicket } from "./tickets.ts";

/** Leaves out a tree that cannot be read. */
export type Documents = ReadonlyMap<TreeKind, Document>;

/** A change that the project cannot accept. The message is for the user or the agent. */
export class RejectedChange extends Error {}

export function applyOperation(documents: Documents, operation: Operation): Documents {
  const document = requireDocument(documents, operation.tree);
  const items = changedItems(document, operation);
  const changed = new Map(documents).set(operation.tree, { ...document, items });
  if (operation.type !== "remove") return validated(documents, changed);
  const removedIds = new Set(branchOf(document.items, operation.id).map((item) => item.id));
  return validated(documents, withoutLinksTo(changed, operation.tree, removedIds));
}

/** Completes the derived fields of a change. Rejects it when it breaks a link or makes steps wait in a circle. */
export function validated(before: Documents, after: Documents): Documents {
  const next = new Map(
    [...after].map(([tree, document]): [TreeKind, Document] => [
      tree,
      document === before.get(tree)
        ? document
        : { ...document, items: withDerivedCompletion(document.items) },
    ]),
  );
  const how = next.get("how");
  if (how && how !== before.get("how")) {
    rejectBrokenLinks(before.get("how"), how, next.get("what"));
    if (hasNewDependency(before.get("how"), how)) rejectCircularWaits(how);
  }
  return next;
}

/** Only a new wait or a new container can close a circle, and the full check is slow in a large tree. */
function hasNewDependency(before: Document | undefined, how: Document): boolean {
  const previous = new Map(before?.items.map((item) => [item.id, item]));
  return how.items.some((step) => {
    const earlier = previous.get(step.id);
    return earlier
      ? earlier.parentId !== step.parentId || step.waits.some((id) => !earlier.waits.includes(id))
      : step.waits.length > 0;
  });
}

export function withoutLinksTo(
  documents: Documents,
  tree: TreeKind,
  removedIds: ReadonlySet<string>,
): Documents {
  // Links that stay in an unreadable file would later point to nothing.
  const how = requireDocument(documents, "how");
  const isLinked = (item: Item) =>
    tree === "what"
      ? item.what !== null && removedIds.has(item.what)
      : item.waits.some((id) => removedIds.has(id));
  if (!how.items.some(isLinked)) return documents;
  const items = how.items.map((item) => {
    if (!isLinked(item)) return item;
    return tree === "what"
      ? { ...item, what: null }
      : { ...item, waits: item.waits.filter((id) => !removedIds.has(id)) };
  });
  return new Map(documents).set("how", { ...how, items });
}

export function requireDocument(documents: Documents, tree: TreeKind): Document {
  const document = documents.get(tree);
  if (!document) {
    throw new RejectedChange(`Cannot read ${treeFile(tree)}. Correct that file before you change the plan.`);
  }
  return document;
}

function changedItems(document: Document, operation: Operation): readonly Item[] {
  switch (operation.type) {
    case "add":
      return added(document, operation);
    case "update":
      return updated(document, operation);
    case "move":
      return moved(document, operation);
    case "remove":
      return removed(document, operation.id);
  }
}

function added(document: Document, operation: Extract<Operation, { type: "add" }>): Item[] {
  if (document.items.some((item) => item.id === operation.id)) {
    throw new RejectedChange(`The ID ${operation.id} is already in use.`);
  }
  rejectWrongKind(document, operation.kind);
  const item: Item = {
    id: operation.id,
    parentId: operation.parentId,
    kind: operation.kind,
    text: singleLine(operation.text),
    answer: "",
    note: multiLine(operation.note ?? ""),
    done: false,
    what: null,
    waits: [],
    ticket: operation.ticket ? checkedTicket(operation.ticket) : null,
  };
  return inserted(document.items, [item], operation.parentId, operation.index);
}

function updated(document: Document, operation: Extract<Operation, { type: "update" }>): Item[] {
  const current = requireItem(document.items, operation.id);
  const { changes } = operation;
  if (changes.kind !== undefined) rejectWrongKind(document, changes.kind);
  if (document.kind === "what" && (changes.done ?? changes.what ?? changes.waits) !== undefined) {
    throw new RejectedChange("Only a step can be done, wait, or link a What item.");
  }
  if (changes.done !== undefined && document.items.some((item) => item.parentId === current.id)) {
    throw new RejectedChange(`“${current.text}” is done when all its smaller steps are done.`);
  }
  if (changes.ticket !== undefined && operation.ticketBase !== current.ticket?.revision) {
    throw new RejectedChange(
      operation.ticketBase === undefined
        ? `“${current.text}” already has a ticket. Read it first, and name its revision.`
        : `The ticket of “${current.text}” changed since this revision was written.`,
    );
  }
  const kind = changes.kind ?? current.kind;
  if (changes.answer && kind !== "question") {
    throw new RejectedChange("Only a question can have an answer.");
  }
  const next: Item = {
    ...current,
    ...changes,
    text: changes.text === undefined ? current.text : singleLine(changes.text),
    // An answer belongs to its question, so it goes when the item becomes something else.
    answer: kind === "question" ? collapsed(changes.answer ?? current.answer) : "",
    note: changes.note === undefined ? current.note : multiLine(changes.note),
    waits: [...new Set(changes.waits ?? current.waits)],
    ticket:
      changes.ticket === undefined
        ? current.ticket
        : changes.ticket && checkedTicket(changes.ticket),
  };
  return document.items.map((item) => (item.id === current.id ? next : item));
}

function moved(document: Document, operation: Extract<Operation, { type: "move" }>): Item[] {
  const branch = branchOf(document.items, requireItem(document.items, operation.id).id);
  if (operation.parentId !== null && branch.some((item) => item.id === operation.parentId)) {
    throw new RejectedChange("An item cannot move inside itself.");
  }
  const [root, ...descendants] = branch;
  return inserted(
    document.items.filter((item) => !branch.includes(item)),
    [{ ...root, parentId: operation.parentId }, ...descendants],
    operation.parentId,
    operation.index,
  );
}

function checkedTicket(draft: TicketDraft): Ticket {
  const problem = mockupProblem(draft);
  if (problem !== null) throw new RejectedChange(problem);
  return toTicket(draft);
}

function removed(document: Document, id: string): Item[] {
  const branch = branchOf(document.items, requireItem(document.items, id).id);
  const removedIds = new Set(branch.map((item) => item.id));
  return document.items.filter((item) => !removedIds.has(item.id));
}

export function inserted(
  items: readonly Item[],
  branch: readonly Item[],
  parentId: string | null,
  index = Number.POSITIVE_INFINITY,
): Item[] {
  if (parentId !== null) requireItem(items, parentId);
  const following = items.filter((item) => item.parentId === parentId)[index];
  const position = following ? items.indexOf(following) : endOfChildren(items, parentId);
  return items.toSpliced(position, 0, ...branch);
}

function endOfChildren(items: readonly Item[], parentId: string | null): number {
  if (parentId === null) return items.length;
  const branch = branchOf(items, parentId);
  return items.indexOf(branch.at(-1)!) + 1;
}

/** The item and everything inside it, parents first. */
export function branchOf(items: readonly Item[], id: string): Item[] {
  const ids = new Set([id]);
  return items.filter((item) => {
    if (item.parentId !== null && ids.has(item.parentId)) ids.add(item.id);
    return ids.has(item.id);
  });
}

function requireItem(items: readonly Item[], id: string): Item {
  const item = items.find((candidate) => candidate.id === id);
  if (!item) throw new RejectedChange(`No item has the ID ${id}.`);
  return item;
}

function rejectWrongKind(document: Document, kind: Item["kind"]): void {
  if ((kind === "step") !== (document.kind === "how")) {
    throw new RejectedChange(
      document.kind === "how"
        ? "A How tree holds only steps."
        : "A What tree holds wants, questions, and items that are not included.",
    );
  }
}

/** Only new links count, so a link that broke outside the plugin does not block other changes. */
function rejectBrokenLinks(before: Document | undefined, how: Document, what: Document | undefined): void {
  const previous = new Map(before?.items.map((item) => [item.id, item]));
  const stepIds = new Set(how.items.map((item) => item.id));
  for (const step of how.items) {
    if (step.what !== null && step.what !== previous.get(step.id)?.what) {
      if (!what) throw new RejectedChange(`Cannot read ${treeFile("what")}, so no step can link its items.`);
      if (!what.items.some((item) => item.id === step.what)) {
        throw new RejectedChange(`No item in the What tree has the ID ${step.what}.`);
      }
    }
    const newWaits = step.waits.filter((id) => !previous.get(step.id)?.waits.includes(id));
    const missing = newWaits.find((id) => !stepIds.has(id));
    if (missing) throw new RejectedChange(`No step has the ID ${missing}.`);
  }
}

/**
 * Finishing a step needs its start and all its smaller steps. Starting it needs its container's
 * start and everything it waits for. A cycle between those events can never finish.
 */
function rejectCircularWaits(how: Document): void {
  const steps = new Map(how.items.map((item) => [item.id, item]));
  const smallerSteps = new Map<string, Item[]>(how.items.map((item) => [item.id, []]));
  for (const item of how.items) if (item.parentId !== null) smallerSteps.get(item.parentId)!.push(item);
  const needs = (event: string): string[] => {
    const [phase, id] = event.split(":");
    const step = steps.get(id);
    if (!step) return [];
    if (phase === "finish") {
      return [`start:${id}`, ...smallerSteps.get(id)!.map((child) => `finish:${child.id}`)];
    }
    return [
      ...(step.parentId === null ? [] : [`start:${step.parentId}`]),
      ...step.waits.map((wait) => `finish:${wait}`),
    ];
  };

  const settled = new Set<string>();
  const visiting = new Set<string>();
  const visit = (event: string): void => {
    if (settled.has(event)) return;
    if (visiting.has(event)) {
      const step = steps.get(event.split(":")[1])!;
      throw new RejectedChange(`“${step.text}” would wait for itself.`);
    }
    visiting.add(event);
    needs(event).forEach(visit);
    visiting.delete(event);
    settled.add(event);
  };
  how.items.forEach((item) => visit(`finish:${item.id}`));
}

function singleLine(text: string): string {
  // A leading “[x]” would read back as the item's marker.
  const line = collapsed(text).replace(/^(\[.\]( |$))+/u, "");
  if (line === "") throw new RejectedChange("An item needs text besides a marker such as “[?]”.");
  return line;
}

function collapsed(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function multiLine(text: string): string {
  const lines = withPlainLineBreaks(text).split("\n");
  // The file format does not keep spaces at the end of a line.
  return lines.map((line) => line.trimEnd()).join("\n").trim();
}
