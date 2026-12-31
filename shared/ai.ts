import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { itemIdSchema, treeKindSchema } from "./contract.ts";

export const MAX_AI_MATCHES = 5;

const workspace = { workspaceId: z.string() };

export const aiMatchSchema = z.object({ itemId: itemIdSchema, reason: z.string() });

/** A search can outlast one request, so the client starts it and then polls. */
export const startSearchRpc = defineRpc({
  name: "ai.search-start",
  input: z.object({ ...workspace, tree: treeKindSchema, question: z.string().trim().min(1) }),
  output: z.object({ searchId: z.string() }),
});

export const pollSearchRpc = defineRpc({
  name: "ai.search-poll",
  input: z.object({ searchId: z.string() }),
  output: z.discriminatedUnion("state", [
    z.object({ state: z.literal("running") }),
    z.object({ state: z.literal("found"), matches: z.array(aiMatchSchema).max(MAX_AI_MATCHES) }),
    z.object({ state: z.literal("failed"), message: z.string() }),
  ]),
});

export const cancelSearchRpc = defineRpc({
  name: "ai.search-cancel",
  input: z.object({ searchId: z.string() }),
  output: z.object({}),
});

/** Starts the chat of an item with its first message. Later messages go through the chat itself. */
export const startChatRpc = defineRpc({
  name: "ai.chat-start",
  input: z.object({
    ...workspace,
    tree: treeKindSchema,
    itemId: itemIdSchema,
    message: z.string().trim().min(1),
  }),
  output: z.object({ agentId: z.string().nullable(), refusal: z.string().nullable() }),
});

export type AiMatch = z.infer<typeof aiMatchSchema>;
