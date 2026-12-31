import type { ItemKind } from "../shared/contract.ts";
import type { ChangeRecord } from "./history.ts";
import type { Documents } from "./operations.ts";
import { type Content, type Delta, parentOf } from "./reversal.ts";

const KIND_NAMES: Record<ItemKind, string> = {
  want: "a want",
  question: "a question",
  excluded: "“not included”",
  step: "a step",
};

/** Says in sentences what differs from what the user last saw. */
export function describeChange({ delta, linkText, lostLink }: ChangeRecord, documents: Documents): string[] {
  const after = delta.after!;
  const lost = lostLink === null ? [] : [`The item it delivered, “${lostLink}”, was removed.`];
  if (delta.before === null) return ["Added.", ...lost];
  const { before } = delta;
  return [
    ...(before.text === after.text ? [] : [`Reworded from “${before.text}”.`]),
    ...(before.kind === after.kind
      ? []
      : [`Changed from ${KIND_NAMES[before.kind]} to ${KIND_NAMES[after.kind]}.`]),
    ...describeAnswer(before.answer, after.answer),
    ...describePart("Note", before.note, after.note),
    ...(lost.length > 0 ? lost : describeLink(before, after, linkText, documents)),
    ...describeWaits(before, after, documents),
    ...describePart("Ticket", before.ticket?.revision ?? "", after.ticket?.revision ?? ""),
    ...describeMove(delta),
  ];
}

function describeAnswer(before: string, after: string): string[] {
  if (before === after) return [];
  if (before === "") return ["Answered."];
  return [after === "" ? `The answer “${before}” was removed.` : `The answer changed from “${before}”.`];
}

function describePart(name: string, before: string, after: string): string[] {
  if (before === after) return [];
  if (before === "") return [`${name} added.`];
  return [after === "" ? `${name} removed.` : `${name} revised.`];
}

function describeLink(before: Content, after: Content, linkText: string | null, documents: Documents): string[] {
  if (before.what === after.what) return [];
  const earlier = linkText === null ? "an item that no longer exists" : `“${linkText}”`;
  if (after.what === null) return [`No longer delivers ${earlier}.`];
  const text = documents.get("what")?.items.find((item) => item.id === after.what)?.text;
  const current = text === undefined ? "an item that no longer exists" : `“${text}”`;
  return [before.what === null ? `Now delivers ${current}.` : `Now delivers ${current} instead of ${earlier}.`];
}

function describeWaits(before: Content, after: Content, documents: Documents): string[] {
  const texts = new Map(documents.get("how")?.items.map((item) => [item.id, item.text]));
  const only = (left: Content, right: Content) =>
    left.waits.filter((id) => texts.has(id) && !right.waits.includes(id)).map((id) => `“${texts.get(id)}”`);
  return [
    ...only(after, before).map((text) => `Now waits for ${text}.`),
    ...only(before, after).map((text) => `No longer waits for ${text}.`),
  ];
}

function describeMove({ from, to }: Delta): string[] {
  if (from === null) return [];
  if (parentOf(from) === to) return ["Moved to another position in the same section."];
  return [from.parentText === null ? "Moved from the top of the tree." : `Moved from “${from.parentText}”.`];
}
