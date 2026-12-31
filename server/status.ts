import type { Item, StepStatus } from "../shared/contract.ts";
import type { Document } from "./markdown.ts";
import { branchOf, type Documents } from "./operations.ts";

export function openQuestions(document: Document): number {
  return openQuestionsIn(document.items).length;
}

export function stepStatuses(documents: Documents): Record<string, StepStatus> {
  const reasons = waitingReasons(documents);
  return Object.fromEntries(
    (documents.get("how")?.items ?? []).map((step): [string, StepStatus] => {
      if (step.done) return [step.id, { state: "done", reasons: [] }];
      const waitingFor = reasons.get(step.id)!;
      return [step.id, { state: waitingFor.length > 0 ? "waiting" : "ready", reasons: [...waitingFor] }];
    }),
  );
}

/** What holds each step back, also for a step that is marked done. */
export function waitingReasons(documents: Documents): ReadonlyMap<string, readonly string[]> {
  const steps = documents.get("how")?.items ?? [];
  const byId = new Map(steps.map((step) => [step.id, step]));
  const reasons = new Map<string, readonly string[]>();
  for (const step of steps) {
    const inherited = step.parentId === null ? [] : reasons.get(step.parentId)!;
    const unfinished = step.waits.flatMap((id) => {
      const target = byId.get(id);
      if (!target) return [`Waits for a step that no longer exists (^${id}).`];
      return target.done ? [] : [`Waits for “${target.text}”.`];
    });
    const unsettled = step.what === null ? [] : whyUnsettled(step.what, documents.get("what"));
    reasons.set(step.id, [...new Set([...inherited, ...unfinished, ...unsettled])]);
  }
  return reasons;
}

function whyUnsettled(id: string, what: Document | undefined): string[] {
  if (!what) return ["The What tree cannot be read."];
  const item = what.items.find((candidate) => candidate.id === id);
  if (!item) return [`The item that it delivers no longer exists (^${id}).`];
  const excluded = excludedAround(what.items, item);
  if (excluded === item) return [`“${item.text}” is not included.`];
  if (excluded) return [`“${item.text}” is inside “${excluded.text}”, which is not included.`];
  const open = openQuestionsIn(branchOf(what.items, id));
  if (open.length === 0) return [];
  if (open.length === 1 && open[0].id === id) return [`“${item.text}” is still an open question.`];
  return [`“${item.text}” has ${open.length} open ${open.length === 1 ? "question" : "questions"}.`];
}

/** The nearest "not included" item among the item and its containers. */
function excludedAround(items: readonly Item[], item: Item): Item | undefined {
  const byId = new Map(items.map((candidate) => [candidate.id, candidate]));
  let current: Item | undefined = item;
  while (current && current.kind !== "excluded") {
    current = current.parentId === null ? undefined : byId.get(current.parentId);
  }
  return current;
}

/** Expects containers before their contents. */
function openQuestionsIn(items: readonly Item[]): Item[] {
  const excluded = new Set<string>();
  return items.filter((item) => {
    if (item.kind === "excluded" || (item.parentId !== null && excluded.has(item.parentId))) {
      excluded.add(item.id);
      return false;
    }
    return item.kind === "question" && item.answer === "";
  });
}
