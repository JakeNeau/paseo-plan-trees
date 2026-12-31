import { type AgentToolDefinition, defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  type Item,
  itemIdSchema,
  itemKindSchema,
  type Operation,
  operationSchema,
  type Snapshot,
  type Tree,
  treeKindSchema,
} from "../shared/contract.ts";
import { ticketDraftSchema } from "../shared/ticket.ts";
import { randomId } from "./files.ts";
import { branchOf } from "./operations.ts";
import { rejectUnexplained } from "./proposals.ts";
import type { PlanStore } from "./store.ts";

export const AGENT_INSTRUCTIONS = `This project keeps its plan in two trees. The What tree (plan-trees/plan.what.md) records what the user wants and what is still an open question. The How tree (plan-trees/plan.how.md) records the build steps, the What item that each step delivers, and which steps are ready.
- Read the trees with plan_trees_read before you plan or build work that they cover, and again before you change them.
- Change them only with plan_trees_change. Never edit these files directly, because the user would not see what you changed.
- Your changes apply at once. The Plan panel marks each item that you add or change until the user looks at it, and the user can undo your change. Give a reason that the user understands without this chat.
- You may answer a question and build on changes that the user has not looked at. Answer a question only when the user or your findings settle it.
- Every item that you add needs a ticket. The user must understand the item from the ticket alone, so follow the ticket rules of plan_trees_change.
- Before you build a step, read its ticket with plan_trees_ticket. If it does not say when the step is done and how to check it, add those details to the ticket first.
- Do not build a step that is waiting. Mark a step done only after you verify it.`;

const TICKET_RULES = `A ticket is Markdown for a reader who saw neither this chat nor the rest of the plan. Define each term, and refer to other items by their text, not by their ID.
Start with these four headings, within 250 words in total:
## Summary: what the item is.
## Background: the facts that the reader needs, and why this comes up now.
## Effect: what the item changes, and what stays out.
## Assumptions: what you decided without asking. Write "None." if there are none.
Add details under other headings only when the scope needs them, when the user asks, or before you build a step.
- Want: Problem, Desired result, Examples with edge cases, Out of scope.
- Question: Why it matters, What it blocks, Options with trade-offs, Recommended answer.
- Not included: Why it is excluded, What would reopen it.
- Step: Scope, Approach, Done when, How to check, Risks.
Include a mockup for anything visual. A mockup is one self-contained HTML page with inline CSS and scripts and realistic content. It has no network access. Set its background and text colors, make it fit a width of 320 pixels, and show the empty and error states that matter. Place it on its own line after the brief, under ## Mockup, as ![Title](name.html).
Include a Mermaid code block when a flow or a structure is clearer as a diagram.`;

const reasonSchema = z
  .string()
  .optional()
  .describe("Required, except when you only report a step done or not done. Say why the change is needed, for a reader who did not see the chat.");

const [addSchema, updateSchema, moveSchema, removeSchema] = operationSchema.options;
const agentOperationSchema = z.discriminatedUnion("type", [
  addSchema.extend({
    id: itemIdSchema
      .optional()
      .describe("Choose one only when a later operation in this call refers to the new item."),
    kind: itemKindSchema.describe("In the How tree, always step. In the What tree, never step."),
    ticket: ticketDraftSchema.describe("Follow the ticket rules in the tool description."),
  }),
  updateSchema.extend({
    ticketBase: z
      .string()
      .optional()
      .describe("With changes.ticket, the revision from plan_trees_ticket. Omit it when the item has no ticket."),
    reason: reasonSchema,
  }),
  moveSchema.extend({ reason: reasonSchema }),
  removeSchema.extend({ reason: reasonSchema }),
]);

export function agentTools(store: PlanStore): AgentToolDefinition[] {
  return [
    defineAgentTool({
      name: "plan_trees_read",
      description:
        "Read the project's What tree (wants and open questions) and How tree (build steps, their state, and links), with the ID of every item. Also states which changes the user has not looked at.",
      input: z.object({
        id: itemIdSchema
          .optional()
          .describe("Returns only this item and everything inside it. Both trees when omitted."),
      }),
      async execute({ id }, { agent }) {
        return { text: describe(await store.snapshot(agent.cwd), id) };
      },
    }),
    defineAgentTool({
      name: "plan_trees_ticket",
      description:
        "Read the ticket of one item: its full description, its mockups, and the revision that a change to it must name.",
      input: z.object({ tree: treeKindSchema, id: itemIdSchema }),
      async execute({ tree, id }, { agent }) {
        const ticket = await store.ticket(agent.cwd, tree, id);
        if (ticket === null) return { text: "This item has no ticket yet." };
        return {
          text: [
            `Revision: ${ticket.revision}`,
            ticket.body,
            ...ticket.mockups.map(({ name, html }) => `Mockup ${name}:\n${html}`),
          ].join("\n\n"),
        };
      },
    }),
    defineAgentTool({
      name: "plan_trees_change",
      description: [
        "Add, update, move, or remove items in both plan trees. Changes apply at once, and the Plan panel marks them for the user.",
        "Read the current items with plan_trees_read first.",
        "If one operation fails, none applies. A later operation can refer to an item that an earlier one added, also in the other tree.",
        "Put research findings for a question in its note, and set answer only when the question is settled.",
        "In the How tree, what is the ID of the What item that the step delivers, or null. waits lists the IDs of steps that must finish first.",
        "An add cannot set them, so follow it with an update.",
        "An update replaces the whole waits list, and the whole ticket with all its mockups.",
        "Removing an item also removes everything inside it and the links to it. The user can restore it.",
        `\n\n${TICKET_RULES}`,
      ].join(" "),
      input: z.object({ operations: z.array(agentOperationSchema).min(1).max(100) }),
      async execute({ operations }, { agent }) {
        const identified = operations.map(
          (operation): Operation =>
            operation.type === "add" ? { ...operation, id: operation.id ?? randomId() } : operation,
        );
        identified.forEach(rejectUnexplained);
        await store.changeAsAgent(agent.cwd, { id: agent.id, name: agent.title ?? "Agent" }, identified);
        const added = identified.flatMap((operation) =>
          operation.type === "add" ? [`${operation.id}: ${operation.text}`] : [],
        );
        return { text: ["Applied.", ...(added.length > 0 ? ["New item IDs:", ...added] : [])].join("\n") };
      },
    }),
  ];
}

function describe(snapshot: Snapshot, id: string | undefined): string {
  const trees = [snapshot.what, snapshot.how];
  const branches = trees.map((tree) => ({
    tree,
    items: id === undefined ? tree.items : branchOf(tree.items, id),
  }));
  const problems = trees.filter((tree) => tree.problem !== null).map(describeProblem);
  if (id !== undefined && branches.every(({ items }) => items.length === 0)) {
    return [`No item has the ID ${id}.`, ...problems].join("\n\n");
  }
  const shown = id === undefined ? branches : branches.filter(({ items }) => items.length > 0);
  return [
    ...shown.filter(({ tree }) => tree.problem === null).map(({ tree, items }) => describeTree(tree, items, snapshot)),
    ...problems,
    ...describeUnseen(snapshot, shown, id),
  ].join("\n\n");
}

function describeProblem(tree: Tree): string {
  return `plan.${tree.kind}.md cannot be read. ${tree.problem}`;
}

function describeUnseen(
  snapshot: Snapshot,
  shown: readonly { readonly tree: Tree; readonly items: readonly Item[] }[],
  id: string | undefined,
): string[] {
  const lines = shown.flatMap(({ tree, items }) => {
    const byId = new Map(items.map((item) => [item.id, item]));
    const changes = snapshot.changes
      .filter((change) => !change.seen && change.tree === tree.kind && byId.has(change.itemId))
      .map(({ itemId, summary, reasons, author }) =>
        [`- ${byId.get(itemId)!.text} (id ${itemId}), by ${author}: ${summary.join(" ")}`, ...reasons].join(" Reason: "),
      );
    const removals = snapshot.removals
      .filter(
        (removal) =>
          !removal.seen &&
          removal.tree === tree.kind &&
          (removal.parentId === null ? id === undefined : byId.has(removal.parentId)),
      )
      .map(({ text, inside, reason, author }) => {
        const contents = inside === 0 ? "" : ` with ${inside} ${inside === 1 ? "item" : "items"} inside it`;
        return `- “${text}”, removed${contents} by ${author}. Reason: ${reason}`;
      });
    return [...changes, ...removals];
  });
  return lines.length === 0 ? [] : [["Changes that the user has not looked at:", ...lines].join("\n")];
}

function describeTree(tree: Tree, items: readonly Item[], snapshot: Snapshot): string {
  const summary = tree.kind === "how" ? "How tree" : `What tree, open questions: ${tree.openQuestions}`;
  const whatTexts = new Map(snapshot.what.items.map((item) => [item.id, item.text]));
  const depths = new Map<string, number>();
  const lines = items.flatMap((item) => {
    const depth = item.parentId === null ? 0 : (depths.get(item.parentId) ?? -1) + 1;
    depths.set(item.id, depth);
    const indent = "  ".repeat(depth);
    const step = tree.steps[item.id];
    const label = step ? step.state : item.kind === "question" && item.answer !== "" ? "answered" : item.kind;
    const linked = item.what === null ? undefined : whatTexts.get(item.what);
    return [
      `${indent}- [${label}] ${item.text} (id ${item.id})`,
      ...(item.answer === "" ? [] : [`${indent}  answer: ${item.answer}`]),
      ...(item.note === "" ? [] : [`${indent}  note: ${item.note.replaceAll("\n", `\n${indent}  `)}`]),
      ...(item.ticket === null ? [] : [`${indent}  ticket: read it with plan_trees_ticket`]),
      ...(item.what === null ? [] : [`${indent}  what: ${item.what}${linked === undefined ? "" : ` “${linked}”`}`]),
      ...(item.waits.length === 0 ? [] : [`${indent}  waits: ${item.waits.join(", ")}`]),
      ...(step?.reasons ?? []).map((reason) => `${indent}  reason: ${reason}`),
    ];
  });
  const heading = `${tree.title} (${summary})`;
  const container = containerPath(tree, items[0]);
  return [
    container === "" ? heading : `${heading}, inside ${container}`,
    ...(lines.length === 0 ? ["This tree has no items yet."] : lines),
  ].join("\n");
}

/** Empty for an item at the top of the tree. */
function containerPath(tree: Tree, item: Item | undefined): string {
  const byId = new Map(tree.items.map((candidate) => [candidate.id, candidate]));
  const texts: string[] = [];
  for (let id = item?.parentId ?? null; id !== null; id = byId.get(id)!.parentId) {
    texts.unshift(`“${byId.get(id)!.text}” (id ${id})`);
  }
  return texts.join(" > ");
}
