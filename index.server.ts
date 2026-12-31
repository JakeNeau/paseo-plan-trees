import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { aiRole, chatKeeper, contributeAi } from "./server/chat.ts";
import { RejectedChange } from "./server/operations.ts";
import { PlanStore } from "./server/store.ts";
import { AGENT_INSTRUCTIONS, agentTools } from "./server/tools.ts";
import { changeRpc, markSeenRpc, readRpc, type Snapshot, undoRpc } from "./shared/contract.ts";

type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1]["paseo"];

export default function contribute(server: PluginServerContext) {
  const paseoHome = process.env.PASEO_HOME ?? join(homedir(), ".paseo");
  const store = new PlanStore({
    stateDirectory: join(paseoHome, "plugin-data", "plan-trees"),
    home: homedir(),
  });
  const tools = agentTools(store);
  const stopAi = contributeAi(server, { store, directoryOf });
  const keepChats = chatKeeper();
  const versions = new WeakMap<Snapshot, string>();

  server.handle(readRpc, async ({ workspaceId, known }, { paseo }) => {
    const directory = await directoryOf(paseo, workspaceId);
    const { snapshot, removedChats } = await store.read(directory);
    keepChats(paseo, directory, snapshot.chats, removedChats).catch((error) => {
      console.error("The plan chats could not follow their items", error);
    });
    // The store returns the same snapshot until the plan changes.
    const version = versions.get(snapshot) ?? createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
    versions.set(snapshot, version);
    // Clients poll, and mockups are too large to send again when nothing changed.
    return { version, snapshot: version === known ? null : snapshot };
  });
  server.handle(changeRpc, async ({ workspaceId, operation }, { paseo }) => {
    return outcomeOf(store.changeAsUser(await directoryOf(paseo, workspaceId), operation));
  });
  server.handle(markSeenRpc, async ({ workspaceId, changeIds, removalIds }, { paseo }) => {
    await store.markSeen(await directoryOf(paseo, workspaceId), { changeIds, removalIds });
    return {};
  });
  server.handle(undoRpc, async ({ workspaceId, target }, { paseo }) => {
    return outcomeOf(store.undo(await directoryOf(paseo, workspaceId), target));
  });

  server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose === "history") return undefined;
    const role = aiRole(request);
    // The search helper answers from its prompt alone.
    if (role === "search") return undefined;
    // A chat already has its own instructions.
    const instructions =
      role === null && (await hasReadablePlans(store, request.cwd)) ? [AGENT_INSTRUCTIONS] : [];
    return {
      ...request,
      tools: [...request.tools, ...tools],
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), ...instructions],
    };
  });

  return stopAi;
}

/** An agent must open even when nobody can read the plans. */
async function hasReadablePlans(store: PlanStore, directory: string): Promise<boolean> {
  try {
    return await store.hasPlans(directory);
  } catch (error) {
    console.error("The plans could not be read, so this agent gets no plan instructions", error);
    return false;
  }
}

/** Paseo wraps a thrown message in technical detail, so a refusal travels as a result. */
async function outcomeOf(change: Promise<void>): Promise<{ refusal: string | null }> {
  try {
    await change;
    return { refusal: null };
  } catch (error) {
    if (error instanceof RejectedChange) return { refusal: error.message };
    throw error;
  }
}

async function directoryOf(paseo: Paseo, workspaceId: string): Promise<string> {
  const workspace = await paseo.workspaces.ref(workspaceId).refresh();
  if (!workspace) throw new Error("This workspace is no longer available.");
  return workspace.workspaceDirectory;
}
