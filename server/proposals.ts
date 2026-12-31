import type { Operation } from "../shared/contract.ts";
import { BRIEF_HEADINGS, sectionsOf, type TicketDraft } from "../shared/ticket.ts";
import { type Documents, RejectedChange } from "./operations.ts";
import { waitingReasons } from "./status.ts";

const MAX_BRIEF_WORDS = 250;

/** An agent must explain each change well enough for a reader who saw nothing else. */
export function rejectUnexplained(operation: Operation): void {
  if (operation.type === "add") {
    if (!operation.ticket) throw new RejectedChange(`“${operation.text}” needs a ticket.`);
    rejectIncompleteBrief(operation.text, operation.ticket);
    return;
  }
  const changes = operation.type === "update" ? operation.changes : {};
  if (Object.keys(changes).join() === "done") return;
  if (!operation.reason?.trim()) {
    throw new RejectedChange(`Give a reason for the change to ${operation.id}.`);
  }
  if (changes.ticket) rejectIncompleteBrief(operation.id, changes.ticket);
}

/** Judges the result of the whole call, because a later operation can add a wait to a step that it marked done. */
export function rejectUnfinishable(documents: Documents, operations: readonly Operation[]): void {
  const reported = new Set(
    operations.flatMap((operation) =>
      operation.type === "update" && operation.tree === "how" && operation.changes.done ? [operation.id] : [],
    ),
  );
  if (reported.size === 0) return;
  const reasons = waitingReasons(documents);
  const waiting = documents
    .get("how")
    ?.items.find((step) => reported.has(step.id) && step.done && reasons.get(step.id)!.length > 0);
  if (waiting) {
    throw new RejectedChange(`“${waiting.text}” is still waiting. ${reasons.get(waiting.id)!.join(" ")}`);
  }
}

function rejectIncompleteBrief(item: string, ticket: TicketDraft): void {
  const brief = BRIEF_HEADINGS.map((heading) => ({
    heading,
    text: sectionsOf(ticket.body)
      .filter((section) => section.heading === heading)
      .flatMap(({ blocks }) => blocks.flatMap((block) => (block.type === "markdown" ? [block.text] : [])))
      .join("\n"),
  }));
  const missing = brief.filter(({ text }) => text === "").map(({ heading }) => `“## ${heading}”`);
  if (missing.length > 0) {
    throw new RejectedChange(`The ticket for “${item}” needs text under ${missing.join(", ")}.`);
  }
  const words = brief
    .map(({ text }) => text.replace(/^(`{3,}|~{3,})[^]*?^\1.*$/gm, ""))
    .join(" ")
    .split(/\s+/)
    .filter((word) => word !== "").length;
  if (words > MAX_BRIEF_WORDS) {
    throw new RejectedChange(
      `The brief for “${item}” has ${words} words. Keep it within ${MAX_BRIEF_WORDS}, and move details under other headings.`,
    );
  }
}
