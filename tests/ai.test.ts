import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { TIME_LIMIT_MS } from "../server/ai-search.ts";
import { type AiStore, aiRole, CHAT_INSTRUCTIONS, chatKeeper, contributeAi, planChats } from "../server/chat.ts";
import { cancelSearchRpc, pollSearchRpc, startChatRpc, startSearchRpc } from "../shared/ai.ts";
import type { Item, Snapshot } from "../shared/contract.ts";
import { accessNote } from "../shared/settings.ts";

type Handler = (input: unknown, context: unknown) => Promise<any>;

interface FakeAgent {
  id: string;
  options: any;
  status: string;
  archivedAt: string | null;
  metadata: Record<string, unknown>;
  sent: string[];
  finish: (result: { status: string; error?: string; lastMessage?: string }) => void;
}

interface AgentFilter {
  labels: Record<string, string>;
  includeArchived?: boolean;
  includeBackground?: boolean;
}

const MODES = [
  { id: "bypass", label: "Bypass", colorTier: "dangerous", isUnattended: true },
  { id: "edits", label: "Accept edits", colorTier: "moderate" },
  { id: "default", label: "Always ask", colorTier: "safe" },
];

/** An in-memory Paseo host. An agent works until the test calls its `finish`. */
class FakeHost {
  agents = new Map<string, FakeAgent>();
  modes: object[] = MODES;
  refreshes = 0;
  /** Every agent ever created, also after deletion. */
  created: FakeAgent[] = [];
  /** The host can return fewer agents than a request allows. */
  pageSize = 100;
  creationGate: Promise<void> = Promise.resolve();
  /** False for a host such as Paseo 0.22.4, whose SDK can only archive. */
  canDelete = true;

  readonly paseo = {
    providers: { listModes: async () => ({ modes: this.modes }) },
    workspaces: { ref: () => ({ agents: { create: (options: object) => this.create(options) } }) },
    agents: {
      ref: (id: string) => this.handle(id),
      list: async ({ filter, page }: { filter: AgentFilter; page?: { cursor?: string } }) => {
        const matching = this.created
          .filter(({ id }) => this.agents.has(id))
          .filter(({ archivedAt }) => filter.includeArchived || archivedAt === null)
          .filter(({ options }) => filter.includeBackground || !options.background)
          .filter(({ options }) => Object.entries(filter.labels).every(([key, value]) => options.labels?.[key] === value))
          .map(({ id, options }) => ({ agent: { id, labels: options.labels } }));
        const start = Number(page?.cursor ?? 0);
        const end = start + this.pageSize;
        const nextCursor = end < matching.length ? String(end) : null;
        return { entries: matching.slice(start, end), pageInfo: { nextCursor } };
      },
    },
  };

  async create(options: object) {
    await this.creationGate;
    let finish: FakeAgent["finish"] = () => {};
    const finished = new Promise((resolve) => {
      finish = resolve;
    });
    const agent: FakeAgent = {
      id: `agent-${this.created.length + 1}`,
      options,
      status: "idle",
      archivedAt: null,
      metadata: {},
      sent: [],
      finish,
    };
    this.agents.set(agent.id, agent);
    this.created.push(agent);
    return { ...this.handle(agent.id), waitForFinish: () => finished };
  }

  handle(id: string) {
    const agent = () => this.agents.get(id)!;
    return {
      id,
      get status() {
        return agent().status;
      },
      get archivedAt() {
        return agent().archivedAt;
      },
      get metadata() {
        return agent().metadata;
      },
      refresh: async () => {
        this.refreshes += 1;
        return this.agents.has(id) ? {} : null;
      },
      send: async (text: string) => {
        agent().archivedAt = null;
        agent().sent.push(text);
      },
      setMetadata: async (patch: object) => {
        Object.assign(agent().metadata, patch);
      },
      archive: async () => {
        agent().archivedAt = "2026-01-01T12:00:00Z";
      },
      reload: async () => {
        agent().archivedAt = null;
      },
      delete: this.canDelete
        ? async () => {
            this.agents.delete(id);
          }
        : undefined,
    };
  }
}

function item(id: string, text: string, more: Partial<Item> = {}): Item {
  return {
    id,
    parentId: null,
    kind: "want",
    text,
    answer: "",
    note: "",
    done: false,
    what: null,
    waits: [],
    ticket: null,
    ...more,
  };
}

function snapshotOf(what: Item[], how: Item[] = []): Snapshot {
  const tree = { title: "Meals", intro: "", openQuestions: 0, steps: {}, problem: null };
  return {
    folder: "plan-trees",
    what: { ...tree, kind: "what", items: what },
    how: { ...tree, kind: "how", items: how },
    changes: [],
    removals: [],
    batch: null,
    notice: null,
  };
}

function setUp(snapshot: Snapshot, model: string | null = "claude/sonnet") {
  const host = new FakeHost();
  const store: AiStore = {
    snapshot: async () => structuredClone(snapshot),
  };
  const handlers = new Map<string, Handler>();
  const server = {
    handle: (contract: { name: string }, handler: Handler) => handlers.set(contract.name, handler),
    registerSettings: () => ({
      read: async () => ({ status: "ready", revision: "1", values: { model } }),
      subscribe: () => () => {},
    }),
  } as unknown as PluginServerContext;
  const stop = contributeAi(server, { store, directoryOf: async () => "/project" });
  const call = (contract: { name: string }, input: object) =>
    handlers.get(contract.name)!(input, { paseo: host.paseo });
  const search = async (question = "Which diets?"): Promise<string> =>
    (await call(startSearchRpc, { workspaceId: "w", tree: "what", question })).searchId;
  const poll = (searchId: string) => call(pollSearchRpc, { searchId });
  const chat = (itemId: string, message: string) =>
    call(startChatRpc, { workspaceId: "w", tree: "what", itemId, message });
  return { host, stop, call, search, poll, chat };
}

/** Lets every step that is already possible run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

const answer = (...matches: object[]) => ({ status: "idle", lastMessage: JSON.stringify({ matches }) });

// ------------
// Search
// ------------

test("a search drops unknown and repeated IDs and returns at most five items", async () => {
  const items = ["aa", "bb", "cc", "dd", "ee", "ff"].map((id) => item(id, id));
  const { host, search, poll } = setUp(snapshotOf(items));

  const searchId = await search();
  await settle();
  host.created[0].finish(
    answer(
      { id: "aa", reason: "First." },
      { id: "zz", reason: "Unknown." },
      { id: "aa", reason: "Repeated." },
      { id: "bb", reason: "b" },
      { id: "cc", reason: "c" },
      { id: "dd", reason: "d" },
      { id: "ee", reason: "e" },
      { id: "ff", reason: "f" },
    ),
  );
  await settle();

  assert.deepEqual(await poll(searchId), {
    state: "found",
    matches: [
      { itemId: "aa", reason: "First." },
      { itemId: "bb", reason: "b" },
      { itemId: "cc", reason: "c" },
      { itemId: "dd", reason: "d" },
      { itemId: "ee", reason: "e" },
    ],
  });
});

test("a search reads an answer inside a code block", async () => {
  const { host, search, poll } = setUp(snapshotOf([item("aa", "Diets")]));

  const searchId = await search();
  await settle();
  host.created[0].finish({
    status: "idle",
    lastMessage: 'Here:\n```json\n{"matches":[{"id":"aa","reason":"It fits."}]}\n```',
  });
  await settle();

  assert.deepEqual(await poll(searchId), {
    state: "found",
    matches: [{ itemId: "aa", reason: "It fits." }],
  });
});

test("a search deletes its helper after success", async () => {
  const { host, search } = setUp(snapshotOf([item("aa", "Diets")]));

  await search();
  await settle();
  assert.equal(host.agents.size, 1);
  host.created[0].finish(answer());
  await settle();

  assert.equal(host.agents.size, 0);
});

test("a search archives its helper when the host cannot delete agents", async () => {
  const { host, search } = setUp(snapshotOf([item("aa", "Diets")]));
  host.canDelete = false;

  await search();
  await settle();
  assert.equal(host.created[0].archivedAt, null);
  host.created[0].finish(answer());
  await settle();

  assert.notEqual(host.created[0].archivedAt, null);
});

test("a search deletes its helper after the model fails", async () => {
  const { host, search, poll } = setUp(snapshotOf([item("aa", "Diets")]));

  const searchId = await search();
  await settle();
  host.created[0].finish({ status: "error", error: "No quota." });
  await settle();

  assert.deepEqual(await poll(searchId), {
    state: "failed",
    message: "The search could not run.",
  });
  assert.equal(host.agents.size, 0);
});

test("a search deletes its helper after an answer that is not JSON", async () => {
  const { host, search, poll } = setUp(snapshotOf([item("aa", "Diets")]));

  const searchId = await search();
  await settle();
  host.created[0].finish({ status: "idle", lastMessage: "I do not know." });
  await settle();

  assert.equal((await poll(searchId)).state, "failed");
  assert.equal(host.agents.size, 0);
});

test("a search fails after 60 seconds and deletes its helper", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, search, poll } = setUp(snapshotOf([item("aa", "Diets")]));

  const searchId = await search();
  await settle();
  t.mock.timers.tick(59_999);
  await settle();
  assert.deepEqual(await poll(searchId), { state: "running" });
  t.mock.timers.tick(1);
  await settle();

  assert.equal(TIME_LIMIT_MS, 60_000);
  assert.deepEqual(await poll(searchId), {
    state: "failed",
    message: "No answer arrived in 60 seconds.",
  });
  assert.equal(host.agents.size, 0);
});

test("canceling a search deletes its helper", async () => {
  const { host, call, search } = setUp(snapshotOf([item("aa", "Diets")]));

  const searchId = await search();
  await settle();
  await call(cancelSearchRpc, { searchId });
  await settle();

  assert.equal(host.created.length, 1);
  assert.equal(host.agents.size, 0);
});

test("a helper that starts after the cancel is deleted too", async () => {
  const { host, call, search } = setUp(snapshotOf([item("aa", "Diets")]));
  let openGate = () => {};
  host.creationGate = new Promise((resolve) => {
    openGate = resolve;
  });

  const searchId = await search();
  await settle();
  await call(cancelSearchRpc, { searchId });
  openGate();
  await settle();

  assert.equal(host.created.length, 1);
  assert.equal(host.agents.size, 0);
});

test("stopping the plugin waits until every helper is deleted", async () => {
  const { host, stop, search } = setUp(snapshotOf([item("aa", "Diets")]));

  await search("One?");
  await search("Two?");
  await settle();
  assert.equal(host.agents.size, 2);
  await stop();

  assert.equal(host.agents.size, 0);
});

test("the search prompt holds the ticket summary and leaves out the rest of the ticket", async () => {
  const body = "## Summary\nPick a diet.\n![Page](page.html)\n## Background\nSecret history.";
  const ticket = { body, mockups: [{ name: "page.html", html: "<b>Mock</b>" }], revision: "r1" };
  const parent = item("aa", "Food");
  const child = item("bb", "Diets", { parentId: "aa", answer: "Seven", note: "See </plan>", ticket });
  const { host, search } = setUp(snapshotOf([parent, child]));

  await search("Which diets?");
  await settle();

  const { prompt } = host.created[0].options;
  assert.ok(prompt.includes('"Which diets?"'));
  assert.ok(
    prompt.includes(
      '{"id":"bb","path":"Food","text":"Diets","answer":"Seven","note":"See \\u003c/plan>","summary":"Pick a diet."}',
    ),
  );
  assert.doesNotMatch(prompt, /Secret history|Mock|page\.html/);
});

test("the search helper is a hidden agent that runs no tools", async () => {
  const { host, search } = setUp(snapshotOf([item("aa", "Diets")]));

  await search();
  await settle();

  const { background, labels, outputSchema, config } = host.created[0].options;
  assert.equal(background, true);
  assert.equal(aiRole({ labels }), "search");
  assert.equal(outputSchema.type, "object");
  assert.equal(config.provider, "claude/sonnet");
  assert.equal(config.modeId, "default");
  assert.deepEqual(config.toolPolicy.preapproved, []);
  assert.equal(config.toolPolicy.unmatched, "deny");
  assert.equal(config.options.extraArgs.tools, "");
  assert.deepEqual(config.options.disallowedTools, ["mcp__*"]);
});

test("a search with OpenCode asks for no structured output, because that needs a tool", async () => {
  const { host, search } = setUp(snapshotOf([item("aa", "Diets")]), "opencode/big");

  await search();
  await settle();

  assert.equal(host.created[0].options.outputSchema, undefined);
  assert.deepEqual(host.created[0].options.config.options, { permission: "deny" });
});

test("a provider that never asks before it runs a tool gets no search", async () => {
  const { host, search, poll } = setUp(snapshotOf([item("aa", "Diets")]));
  host.modes = [MODES[0]];

  const searchId = await search();
  await settle();

  assert.equal((await poll(searchId)).state, "failed");
  assert.equal(host.created.length, 0);
});

test("a search without a chosen model starts no agent", async () => {
  const { host, search, poll } = setUp(snapshotOf([item("aa", "Diets")]), null);

  const searchId = await search();
  await settle();

  assert.deepEqual(await poll(searchId), { state: "failed", message: "Choose a model first." });
  assert.equal(host.created.length, 0);
});

// ------------
// Chats
// ------------

test("the first message starts a hidden agent that may use only the plan tools", async () => {
  const { host, chat } = setUp(snapshotOf([item("aa", "Diets")]));

  const outcome = await chat("aa", "Help me choose.");

  assert.deepEqual(outcome, { agentId: "agent-1", refusal: null });
  const { background, labels, prompt, config } = host.created[0].options;
  assert.equal(background, true);
  assert.equal(aiRole({ labels }), "chat");
  assert.equal(prompt, "Help me choose.");
  assert.equal(config.modeId, "default");
  assert.equal(config.toolPolicy.unmatched, "deny");
  assert.deepEqual(config.toolPolicy.preapproved, [
    { kind: "mcp", server: "paseo", tool: "plan_trees_read" },
    { kind: "mcp", server: "paseo", tool: "plan_trees_ticket" },
    { kind: "mcp", server: "paseo", tool: "plan_trees_change" },
  ]);
  assert.equal(config.options.extraArgs.tools, "");
  assert.equal(config.options.disallowedTools, undefined);
});

test("a chat with Claude sends every other Paseo tool to the tool policy", async () => {
  const { host, chat } = setUp(snapshotOf([item("aa", "Diets")]));

  await chat("aa", "Help me choose.");

  assert.deepEqual(host.created[0].options.config, {
    provider: "claude/sonnet",
    modeId: "default",
    options: {
      extraArgs: { tools: "", "strict-mcp-config": null },
      settings: { permissions: { ask: ["mcp__paseo__*"] } },
    },
    toolPolicy: {
      preapproved: [
        { kind: "mcp", server: "paseo", tool: "plan_trees_read" },
        { kind: "mcp", server: "paseo", tool: "plan_trees_ticket" },
        { kind: "mcp", server: "paseo", tool: "plan_trees_change" },
      ],
      unmatched: "deny",
      denyMessage: "Only the plan tools are available in this chat.",
    },
    systemPrompt: CHAT_INSTRUCTIONS,
  });
});

test("agents keep the sign-in of the provider", async () => {
  const { host, chat, search } = setUp(snapshotOf([item("aa", "Diets")]));

  await chat("aa", "Help me choose.");
  await search();
  await settle();

  const [chatAgent, helper] = host.created;
  assert.equal(chatAgent.options.env, undefined);
  assert.equal(helper.options.env, undefined);
  assert.doesNotMatch(JSON.stringify([chatAgent.options.config, helper.options.config]), /bare|apiKey|setting-?sources/i);
});

test("a provider that cannot be limited to the plan tools gets no chat", async () => {
  const { host, chat } = setUp(snapshotOf([item("aa", "Diets")]), "pi/big");

  const outcome = await chat("aa", "Help me choose.");

  assert.equal(outcome.agentId, null);
  assert.match(outcome.refusal, /cannot be limited to the plan tools/);
  assert.equal(host.created.length, 0);
});

test("a new chat gets its item with the path, the ticket, and the linked steps", async () => {
  const ticket = { body: "## Summary\nPick a diet.", mockups: [], revision: "r1" };
  const what = [item("aa", "Food"), item("bb", "Diets", { parentId: "aa", ticket })];
  const how = [item("cc", "Save diets", { kind: "step", what: "bb" }), item("dd", "Print", { kind: "step" })];
  const { host, chat } = setUp(snapshotOf(what, how));

  await chat("bb", "Help me choose.");

  const { text } = host.created[0].options.attachments[0];
  assert.ok(text.includes('"path":["Food"]'));
  assert.ok(text.includes("Pick a diet."));
  assert.ok(text.includes('"builtBy":[{"id":"cc","text":"Save diets"}]'));
});

test("two quick first messages share one agent", async () => {
  const { host, chat } = setUp(snapshotOf([item("aa", "Diets")]));

  const outcomes = await Promise.all([chat("aa", "First."), chat("aa", "Second.")]);

  assert.deepEqual(outcomes, [
    { agentId: "agent-1", refusal: null },
    { agentId: "agent-1", refusal: null },
  ]);
  assert.equal(host.created.length, 1);
  assert.equal(host.created[0].options.prompt, "First.");
  assert.deepEqual(host.created[0].sent, ["Second."]);
});

test("a chat keeps its agent after its item moves", async () => {
  const snapshot = snapshotOf([item("aa", "Food"), item("bb", "Diets")]);
  const { host, chat } = setUp(snapshot);
  await chat("bb", "First.");
  snapshot.what.items[1].parentId = "aa";

  const outcome = await chat("bb", "After the move.");

  assert.equal(outcome.agentId, "agent-1");
  assert.equal(host.created.length, 1);
});

test("a chat is found by its item, also when it is archived, and not from another plan", async () => {
  const snapshot = snapshotOf([item("aa", "Diets"), item("bb", "Shopping")]);
  const { host, chat } = setUp(snapshot);
  await chat("aa", "First.");
  host.created[0].archivedAt = "2026-01-01T12:00:00Z";
  const paseo = host.paseo as unknown as Parameters<typeof planChats>[0];

  const here = await planChats(paseo, snapshot);
  const elsewhere = await planChats(paseo, { ...snapshot, folder: "other" });

  assert.deepEqual(here, { present: [{ tree: "what", itemId: "aa", agentId: "agent-1" }], removed: [] });
  assert.deepEqual(elsewhere, { present: [], removed: [] });
});

test("chats on every page of the host's list are found", async () => {
  const snapshot = snapshotOf([item("aa", "Diets"), item("bb", "Shopping")]);
  const { host, chat } = setUp(snapshot);
  await chat("aa", "First.");
  await chat("bb", "Second.");
  host.pageSize = 1;

  const { present } = await planChats(host.paseo as unknown as Parameters<typeof planChats>[0], snapshot);

  assert.deepEqual(present.map(({ itemId }) => itemId), ["aa", "bb"]);
});

test("the order of the host's list does not affect the chats", async () => {
  const snapshot = snapshotOf([item("aa", "Diets"), item("bb", "Shopping")]);
  const { host, chat } = setUp(snapshot);
  await chat("aa", "First.");
  await chat("bb", "Second.");
  const paseo = host.paseo as unknown as Parameters<typeof planChats>[0];

  const before = await planChats(paseo, snapshot);
  host.created.reverse();
  const after = await planChats(paseo, snapshot);

  assert.deepEqual(after, before);
});

test("a chat counts as removed when its item is gone, but not when the file cannot be read", async () => {
  const snapshot = snapshotOf([item("aa", "Diets")]);
  const { host, chat } = setUp(snapshot);
  await chat("aa", "First.");
  const paseo = host.paseo as unknown as Parameters<typeof planChats>[0];

  const gone = await planChats(paseo, { ...snapshot, what: { ...snapshot.what, items: [] } });
  const unreadable = await planChats(paseo, { ...snapshot, what: { ...snapshot.what, items: [], problem: "Line 3." } });

  assert.deepEqual(gone, { present: [], removed: [{ tree: "what", itemId: "aa", agentId: "agent-1" }] });
  assert.deepEqual(unreadable, { present: [], removed: [] });
});

test("a chat without a chosen model is refused", async () => {
  const { host, chat } = setUp(snapshotOf([item("aa", "Diets")]), null);

  const outcome = await chat("aa", "Help me choose.");

  assert.deepEqual(outcome, { agentId: null, refusal: "Choose a model first." });
  assert.equal(host.created.length, 0);
});

test("a chat of a removed item is refused", async () => {
  const { host, chat } = setUp(snapshotOf([]));

  const outcome = await chat("aa", "Help me choose.");

  assert.deepEqual(outcome, { agentId: null, refusal: "This item no longer exists." });
  assert.equal(host.created.length, 0);
});

// ------------
// Removed and restored items
// ------------

async function keptChat() {
  const host = new FakeHost();
  await host.create({});
  let isRemoved = false;
  const keep = chatKeeper();
  const paseo = host.paseo as unknown as Parameters<typeof keep>[0];
  const chat = { tree: "what" as const, itemId: "aa", agentId: "agent-1" };
  const readAgain = () => keep(paseo, "/project", isRemoved ? { present: [], removed: [chat] } : { present: [chat], removed: [] });
  return {
    host,
    agent: host.created[0],
    removeItem: () => {
      isRemoved = true;
      return readAgain();
    },
    restoreItem: () => {
      isRemoved = false;
      return readAgain();
    },
    readAgain,
  };
}

test("removing an item archives its chat, and restoring the item brings the chat back", async () => {
  const { agent, removeItem, restoreItem } = await keptChat();

  await removeItem();
  assert.notEqual(agent.archivedAt, null);
  await restoreItem();

  assert.equal(agent.archivedAt, null);
});

test("the chat of a removed item stays archived after the plugin restarts", async () => {
  const { agent, removeItem } = await keptChat();
  agent.archivedAt = "2026-01-01T09:00:00Z";
  agent.metadata = { "plan-trees.item-removed": true };

  await removeItem();

  assert.equal(agent.archivedAt, "2026-01-01T09:00:00Z");
});

test("a chat that removes its own item is archived only after its reply", async () => {
  const { agent, removeItem, readAgain } = await keptChat();
  agent.status = "running";

  await removeItem();
  assert.equal(agent.archivedAt, null);
  agent.status = "idle";
  await readAgain();

  assert.notEqual(agent.archivedAt, null);
});

test("a chat that something else archived stays archived", async () => {
  const { agent, readAgain } = await keptChat();
  agent.archivedAt = "2026-01-01T09:00:00Z";

  await readAgain();

  assert.equal(agent.archivedAt, "2026-01-01T09:00:00Z");
});

test("reading unchanged plans again does not contact the agents", async () => {
  const { host, readAgain } = await keptChat();
  await readAgain();
  assert.equal(host.refreshes, 1);

  await readAgain();

  assert.equal(host.refreshes, 1);
});

test("an agent that the plugin did not start has no role", () => {
  assert.equal(aiRole({ labels: { "plan-trees.role": "other" } }), null);
  assert.equal(aiRole({ labels: {} }), null);
});

test("a new plugin process removes the search helper that an earlier one left behind", async () => {
  const { host, readAgain } = await keptChat();
  await host.create({ background: true, labels: { "plan-trees.role": "search", "plan-trees.process": "earlier" } });
  await host.create({ background: true, labels: { "plan-trees.role": "chat" } });

  await readAgain();
  await settle();

  assert.deepEqual([...host.agents.keys()], ["agent-1", "agent-3"]);
});

test("a running search of this plugin process survives the removal of leftovers", async () => {
  const { host, search } = setUp(snapshotOf([item("aa", "Diets")]));
  await search();
  await settle();

  await chatKeeper()(host.paseo as unknown as Parameters<ReturnType<typeof chatKeeper>>[0], "/project", { present: [], removed: [] });
  await settle();

  assert.equal(host.agents.size, 1);
});

test("the picker says which providers can read files and which are not available", () => {
  assert.match(accessNote("claude"), /^Cannot read files/);
  assert.match(accessNote("opencode"), /^Cannot read files/);
  assert.match(accessNote("codex"), /^Can read files/);
  assert.match(accessNote("pi"), /^Not available/);
});
