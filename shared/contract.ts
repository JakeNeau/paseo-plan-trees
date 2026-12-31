import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { ticketDraftSchema, ticketSchema } from "./ticket.ts";

export const treeKindSchema = z.enum(["what", "how"]);
export const itemKindSchema = z.enum(["want", "question", "excluded", "step"]);
export const itemIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/);

export const itemSchema = z.object({
  id: itemIdSchema,
  parentId: itemIdSchema.nullable(),
  kind: itemKindSchema,
  text: z.string(),
  /** An empty answer leaves a question open. */
  answer: z.string(),
  note: z.string(),
  done: z.boolean(),
  /** The What item that a step delivers. Always null in the What tree. */
  what: itemIdSchema.nullable(),
  waits: z.array(itemIdSchema),
  ticket: ticketSchema.nullable(),
});

/** Why the change is needed, for the user who looks at it later. */
const reasonSchema = z.string().optional();

const changesSchema = z
  .object({
    text: z.string().trim().min(1),
    kind: itemKindSchema,
    answer: z.string(),
    note: z.string(),
    done: z.boolean(),
    what: itemIdSchema.nullable(),
    waits: z.array(itemIdSchema),
    /** Replaces the whole ticket. Null removes it. */
    ticket: ticketDraftSchema.nullable(),
  })
  .partial();

export const operationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("add"),
    tree: treeKindSchema,
    id: itemIdSchema,
    parentId: itemIdSchema.nullable(),
    /** Position among the siblings. The end when omitted. */
    index: z.number().int().nonnegative().optional(),
    kind: itemKindSchema,
    text: z.string().trim().min(1),
    note: z.string().optional(),
    ticket: ticketDraftSchema.optional(),
  }),
  z.object({
    type: z.literal("update"),
    tree: treeKindSchema,
    id: itemIdSchema,
    changes: changesSchema,
    /** The revision that a new ticket replaces. Omitted when the item has no ticket. */
    ticketBase: z.string().optional(),
    reason: reasonSchema,
  }),
  z.object({
    type: z.literal("move"),
    tree: treeKindSchema,
    id: itemIdSchema,
    parentId: itemIdSchema.nullable(),
    index: z.number().int().nonnegative(),
    reason: reasonSchema,
  }),
  z.object({ type: z.literal("remove"), tree: treeKindSchema, id: itemIdSchema, reason: reasonSchema }),
]);

export const stepStatusSchema = z.object({
  state: z.enum(["done", "waiting", "ready"]),
  reasons: z.array(z.string()),
});

const treeSchema = z.object({
  kind: treeKindSchema,
  title: z.string(),
  /** Markdown between the title and the first item. */
  intro: z.string(),
  items: z.array(itemSchema),
  openQuestions: z.number(),
  /** Keyed by item ID. Empty for the What tree. */
  steps: z.record(z.string(), stepStatusSchema),
  /** Why the file cannot be read. The tree has no items then. */
  problem: z.string().nullable(),
});

/** The last change to an item that the user did not make, or that broke a link of the item. */
export const changeSchema = z.object({
  /** Differs after each further change, so a request can name exactly what the user saw. */
  id: z.string(),
  tree: treeKindSchema,
  itemId: itemIdSchema,
  /** False until the user selects the item. */
  seen: z.boolean(),
  added: z.boolean(),
  /** What changed, in sentences for the user, such as `Moved from “Meal planner”.` */
  summary: z.array(z.string()),
  reasons: z.array(z.string()),
  author: z.string(),
  changedAt: z.string(),
  /** The ticket that the user last saw, when the change revised it. */
  ticketBefore: ticketSchema.nullable().optional(),
  /** Why Undo is not possible, in a sentence for the user. Null when it is possible. */
  undoProblem: z.string().nullable(),
});

/** An item that an agent removed, with everything inside it. */
export const removalSchema = z.object({
  id: z.string(),
  tree: treeKindSchema,
  /** The nearest remaining container. Null for the top of the tree. */
  parentId: itemIdSchema.nullable(),
  text: z.string(),
  /** How many items were inside it. */
  inside: z.number(),
  reason: z.string(),
  author: z.string(),
  removedAt: z.string(),
  /** False until the user selects the container. */
  seen: z.boolean(),
});

/** The last changes that an agent applied together, whichever agent it was. */
export const batchSchema = z.object({
  id: z.string(),
  author: z.string(),
  /** How many items it added, changed, or removed. */
  count: z.number(),
  canUndo: z.boolean(),
});

export const chatSchema = z.object({
  tree: treeKindSchema,
  itemId: itemIdSchema,
  agentId: z.string(),
});

const snapshotSchema = z.object({
  folder: z.string(),
  what: treeSchema,
  how: treeSchema,
  changes: z.array(changeSchema),
  removals: z.array(removalSchema),
  batch: batchSchema.nullable(),
  /** A problem that the user should know about, such as lost change records. */
  notice: z.string().nullable(),
});

const workspace = { workspaceId: z.string() };

/** `refusal` says why the project did not accept the change. */
const outcomeSchema = z.object({ refusal: z.string().nullable() });

export const readRpc = defineRpc({
  name: "plan.read",
  /** `known` is the version that the client already has. */
  input: z.object({ ...workspace, known: z.string().optional() }),
  /** The snapshot is null when the client's version is current. */
  output: z.object({
    version: z.string(),
    snapshot: snapshotSchema.nullable(),
    /** Where the first item can create the plan, with the default first. Empty when a plan exists. */
    newPlanFolders: z.array(z.string()).readonly(),
    /** The chats of the items that are in the trees. */
    chats: z.array(chatSchema).readonly(),
  }),
});

export const changeRpc = defineRpc({
  name: "plan.change",
  /** `newPlanFolder` is one of the folders that the last read offered. */
  input: z.object({ ...workspace, operation: operationSchema, newPlanFolder: z.string().optional() }),
  output: outcomeSchema,
});

/** Names what the user saw, so a change that arrived meanwhile keeps its mark. */
export const markSeenRpc = defineRpc({
  name: "plan.mark-seen",
  input: z.object({ ...workspace, changeIds: z.array(z.string()), removalIds: z.array(z.string()) }),
  output: z.object({}),
});

export const undoRpc = defineRpc({
  name: "plan.undo",
  input: z.object({
    ...workspace,
    target: z.discriminatedUnion("type", [
      z.object({ type: z.literal("change"), id: z.string() }),
      z.object({ type: z.literal("removal"), id: z.string() }),
      z.object({ type: z.literal("batch"), id: z.string() }),
    ]),
  }),
  output: outcomeSchema,
});

export type TreeKind = z.infer<typeof treeKindSchema>;
export type ItemKind = z.infer<typeof itemKindSchema>;
export type Item = z.infer<typeof itemSchema>;
export type Operation = z.infer<typeof operationSchema>;
export type StepStatus = z.infer<typeof stepStatusSchema>;
export type Tree = z.infer<typeof treeSchema>;
export type Change = z.infer<typeof changeSchema>;
export type Removal = z.infer<typeof removalSchema>;
export type Batch = z.infer<typeof batchSchema>;
export type Chat = z.infer<typeof chatSchema>;
export type UndoTarget = z.infer<typeof undoRpc.input>["target"];
export type Snapshot = z.infer<typeof snapshotSchema>;
