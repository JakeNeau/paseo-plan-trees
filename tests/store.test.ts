import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import contribute from "../index.server.ts";
import { PlanStore } from "../server/store.ts";
import { agentTools } from "../server/tools.ts";
import type { Operation } from "../shared/contract.ts";

const WHAT = "plan.what.md";
const HOW = "plan.how.md";
const PLANNER = { id: "agent-1", name: "Planner" };
const BUILDER = { id: "agent-2", name: "Builder" };
const NOON = new Date("2026-01-01T12:00:00Z");

async function projectWith(files: Record<string, string>) {
  const home = await mkdtemp(join(tmpdir(), "plan-trees-"));
  const root = join(home, "project");
  const plans = join(root, "plans");
  await mkdir(plans, { recursive: true });
  await Promise.all(Object.entries(files).map(([file, content]) => writeFile(join(plans, file), content)));
  const stateDirectory = join(home, "state");
  const store = new PlanStore({ stateDirectory, home, now: () => NOON });
  const read = (file: string) => readFile(join(plans, file), "utf8");
  return { root, plans, stateDirectory, store, read };
}

async function undoChange(store: PlanStore, root: string, itemId: string): Promise<void> {
  const { changes } = await store.snapshot(root);
  await store.undo(root, { type: "change", id: changes.find((change) => change.itemId === itemId)!.id });
}

async function lookAtEverything(store: PlanStore, root: string): Promise<void> {
  const { changes, removals } = await store.snapshot(root);
  await store.markSeen(root, { changeIds: changes.map(({ id }) => id), removalIds: removals.map(({ id }) => id) });
}

function reword(tree: "what" | "how", id: string, text: string, reason = "Clearer."): Operation {
  return { type: "update", tree, id, changes: { text }, reason };
}

function add(tree: "what" | "how", id: string, text: string, parentId: string | null = null): Operation {
  return { type: "add", tree, id, parentId, kind: tree === "what" ? "want" : "step", text };
}

// ------------
// Changes by agents
// ------------

test("an agent's change applies at once and marks the item until the user looks at it", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });

  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch", "Later is better.")]);

  assert.equal(await read(WHAT), "# Meals\n\n- Brunch ^aaaaaa\n");
  const { changes } = await store.snapshot(root);
  assert.deepEqual(changes, [
    {
      id: changes[0].id,
      tree: "what",
      itemId: "aaaaaa",
      seen: false,
      added: false,
      summary: ["Reworded from “Lunch”."],
      reasons: ["Later is better."],
      author: "Planner",
      changedAt: "2026-01-01T12:00:00.000Z",
      undoProblem: null,
    },
  ]);
  await lookAtEverything(store, root);
  assert.equal((await store.snapshot(root)).changes[0].seen, true);
});

test("one call can add items to both trees and link them", async () => {
  const { root, store, read } = await projectWith({});

  await store.changeAsAgent(root, PLANNER, [
    add("what", "aaaaaa", "Lunch"),
    add("how", "bbbbbb", "Planner"),
    { type: "update", tree: "how", id: "bbbbbb", changes: { what: "aaaaaa" }, reason: "It delivers lunch." },
  ]);

  assert.equal(await read(WHAT), "# What I want\n\n- Lunch ^aaaaaa\n");
  assert.equal(await read(HOW), "# How to build it\n\n- [ ] Planner ^bbbbbb\n  what: ^aaaaaa\n");
});

test("a call that fails on its last operation leaves both files and the marks alone", async () => {
  const what = "# Meals\n\n\n- Lunch\n";
  const how = "# Release\n\n\n- [ ] Storage\n";
  const { root, store, read } = await projectWith({ [WHAT]: what, [HOW]: how });

  const call = store.changeAsAgent(root, PLANNER, [
    add("what", "aaaaaa", "Dinner"),
    add("how", "bbbbbb", "Planner"),
    add("how", "cccccc", "Screen", "zzzzzz"),
  ]);

  await assert.rejects(call, /No item has the ID zzzzzz/);
  assert.equal(await read(WHAT), what);
  assert.equal(await read(HOW), how);
  assert.deepEqual((await store.snapshot(root)).changes, []);
});

test("a write that fails halfway puts back the file that was already written", async () => {
  const what = "# Meals\n\n\n- Lunch\n";
  const { root, plans, store, read } = await projectWith({ [WHAT]: what });
  await mkdir(join(plans, "tickets"));
  // A file where the ticket folder of the How tree belongs makes the second write fail.
  await writeFile(join(plans, "tickets", "plan.how"), "in the way");

  const call = store.changeAsAgent(root, PLANNER, [
    add("what", "aaaaaa", "Dinner"),
    { ...add("how", "bbbbbb", "Planner"), ticket: { body: "Text", mockups: [] } } as Operation,
  ]);

  await assert.rejects(call);
  assert.equal(await read(WHAT), what);
  assert.deepEqual((await readdir(plans)).toSorted(), [WHAT, "tickets"]);
});

test("reporting a step done leaves no mark", async () => {
  const { root, store, read } = await projectWith({ [HOW]: "# Release\n\n- [ ] Storage ^aaaaaa\n" });

  await store.changeAsAgent(root, BUILDER, [{ type: "update", tree: "how", id: "aaaaaa", changes: { done: true } }]);

  assert.equal(await read(HOW), "# Release\n\n- [x] Storage ^aaaaaa\n");
  assert.deepEqual((await store.snapshot(root)).changes, []);
});

test("an agent cannot mark a waiting step done, also together with another change", async () => {
  const { root, store } = await projectWith({
    [HOW]: "# Release\n\n- [ ] Storage ^aaaaaa\n- [ ] Planner ^bbbbbb\n  waits: ^aaaaaa\n",
  });
  const report = (changes: { done: boolean; text?: string }) =>
    store.changeAsAgent(root, BUILDER, [{ type: "update", tree: "how", id: "bbbbbb", changes, reason: "Built." }]);

  await assert.rejects(report({ done: true }), /“Planner” is still waiting. Waits for “Storage”\./);
  await assert.rejects(report({ done: true, text: "Plan" }), /still waiting/);
});

test("an agent cannot mark a step done and then make it wait in the same call", async () => {
  const source = "# Release\n\n- [ ] Storage ^aaaaaa\n- [ ] Planner ^bbbbbb\n";
  const { root, store, read } = await projectWith({ [HOW]: source });

  const call = store.changeAsAgent(root, BUILDER, [
    { type: "update", tree: "how", id: "bbbbbb", changes: { done: true } },
    { type: "update", tree: "how", id: "bbbbbb", changes: { waits: ["aaaaaa"] }, reason: "Order." },
  ]);

  await assert.rejects(call, /“Planner” is still waiting/);
  assert.equal(await read(HOW), source);
});

test("looking at one change leaves the others marked, also a newer change of the same item", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "A2"), reword("what", "bbbbbb", "B2")]);
  const [first] = (await store.snapshot(root)).changes;
  await store.markSeen(root, { changeIds: [first.id], removalIds: [] });
  assert.deepEqual((await store.snapshot(root)).changes.map(({ seen }) => seen), [true, false]);
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "A3")]);

  await store.markSeen(root, { changeIds: [first.id], removalIds: [] });

  assert.deepEqual((await store.snapshot(root)).changes.map(({ seen }) => seen), [false, false]);
});

test("Undo of a change that has since changed again is refused", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "A2")]);
  const [first] = (await store.snapshot(root)).changes;
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "A3")]);

  await assert.rejects(store.undo(root, { type: "change", id: first.id }), /the item changed again/);

  assert.equal(await read(WHAT), "# Meals\n\n- A3 ^aaaaaa\n");
});

test("a change by the user leaves no mark", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });

  await store.changeAsUser(root, reword("what", "aaaaaa", "Brunch"));
  await store.changeAsUser(root, add("what", "bbbbbb", "Dinner"));

  const { changes, batches } = await store.snapshot(root);
  assert.deepEqual(changes, []);
  assert.deepEqual(batches, []);
});

// ------------
// Undo of one change
// ------------

test("two changes that the user has not looked at form one record, and Undo restores what the user last saw", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n- Dinner ^bbbbbb\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch", "First reason.")]);
  await store.changeAsAgent(root, BUILDER, [
    { type: "update", tree: "what", id: "aaaaaa", changes: { text: "Snack", note: "Small" }, reason: "Second reason." },
    { type: "move", tree: "what", id: "aaaaaa", parentId: "bbbbbb", index: 0, reason: "Third reason." },
  ]);
  const { changes } = await store.snapshot(root);
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].summary, ["Reworded from “Lunch”.", "Note added.", "Moved from the top of the tree."]);
  assert.deepEqual(changes[0].reasons, ["First reason.", "Second reason.", "Third reason."]);

  await undoChange(store, root, "aaaaaa");

  assert.equal(await read(WHAT), "# Meals\n\n- Lunch ^aaaaaa\n- Dinner ^bbbbbb\n");
  assert.deepEqual((await store.snapshot(root)).changes, []);
});

test("a change after the user looked starts a new record", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch", "First reason.")]);
  await lookAtEverything(store, root);
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Snack", "Second reason.")]);
  assert.deepEqual((await store.snapshot(root)).changes[0].reasons, ["Second reason."]);

  await undoChange(store, root, "aaaaaa");

  assert.equal(await read(WHAT), "# Meals\n\n- Brunch ^aaaaaa\n");
});

test("Undo is not offered after the user edits the same content", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch")]);

  await store.changeAsUser(root, reword("what", "aaaaaa", "Late lunch"));

  assert.equal(
    (await store.snapshot(root)).changes[0].undoProblem,
    "The same content of “Late lunch” was edited later.",
  );
  await assert.rejects(undoChange(store, root, "aaaaaa"), /was edited later/);
  assert.equal(await read(WHAT), "# Meals\n\n- Late lunch ^aaaaaa\n");
});

test("Undo keeps the user's later edit of other content", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch")]);
  await store.changeAsUser(root, { type: "update", tree: "what", id: "aaaaaa", changes: { note: "Mine" } });

  await undoChange(store, root, "aaaaaa");

  assert.equal(await read(WHAT), "# Meals\n\n- Lunch ^aaaaaa\n  > Mine\n");
});

test("Undo returns to the user's edit when an agent changes it again", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch")]);
  await store.changeAsUser(root, reword("what", "aaaaaa", "Late lunch"));
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Snack")]);

  await undoChange(store, root, "aaaaaa");

  assert.equal(await read(WHAT), "# Meals\n\n- Late lunch ^aaaaaa\n");
});

test("Undo is not offered when it would lose the user's answer", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [
    { type: "update", tree: "what", id: "aaaaaa", changes: { kind: "question" }, reason: "Unclear." },
  ]);

  await store.changeAsUser(root, { type: "update", tree: "what", id: "aaaaaa", changes: { answer: "Yes" } });

  assert.equal(
    (await store.snapshot(root)).changes[0].undoProblem,
    "“Lunch” was answered later, and only a question can have an answer.",
  );
});

test("undoing a move puts the item back between its earlier neighbors", async () => {
  const source = "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n- C ^cccccc\n";
  const { root, store, read } = await projectWith({ [WHAT]: source });
  await store.changeAsAgent(root, PLANNER, [
    { type: "move", tree: "what", id: "bbbbbb", parentId: null, index: 2, reason: "Later." },
  ]);
  assert.equal(await read(WHAT), "# Meals\n\n- A ^aaaaaa\n- C ^cccccc\n- B ^bbbbbb\n");

  await undoChange(store, root, "bbbbbb");

  assert.equal(await read(WHAT), source);
});

test("undoing a move is not offered after the user moves the item", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n- C ^cccccc\n" });
  await store.changeAsAgent(root, PLANNER, [
    { type: "move", tree: "what", id: "bbbbbb", parentId: null, index: 2, reason: "Later." },
  ]);

  await store.changeAsUser(root, { type: "move", tree: "what", id: "bbbbbb", parentId: null, index: 0 });

  assert.equal((await store.snapshot(root)).changes[0].undoProblem, "“B” was moved later.");
});

test("Undo of a move names the container that no longer exists", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n\n- Section ^aaaaaa\n  - Soup ^bbbbbb\n" });
  await store.changeAsAgent(root, PLANNER, [
    { type: "move", tree: "what", id: "bbbbbb", parentId: null, index: 0, reason: "Alone." },
  ]);

  await store.changeAsUser(root, { type: "remove", tree: "what", id: "aaaaaa" });

  assert.equal(
    (await store.snapshot(root)).changes[0].undoProblem,
    "“Section”, which contained “Soup”, no longer exists.",
  );
});

test("Undo says when it would make steps wait for each other", async () => {
  const { root, store } = await projectWith({ [HOW]: "# R\n\n- [ ] A ^aaaaaa\n  waits: ^bbbbbb\n- [ ] B ^bbbbbb\n" });
  await store.changeAsAgent(root, PLANNER, [
    { type: "update", tree: "how", id: "aaaaaa", changes: { waits: [] }, reason: "Free." },
  ]);

  await store.changeAsUser(root, { type: "update", tree: "how", id: "bbbbbb", changes: { waits: ["aaaaaa"] } });

  assert.match((await store.snapshot(root)).changes[0].undoProblem!, /Undo would break the plan: .* would wait for itself/);
});

test("Undo says when the user already took the change back", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "A2")]);

  await store.changeAsUser(root, reword("what", "aaaaaa", "A"));

  assert.equal(
    (await store.snapshot(root)).changes[0].undoProblem,
    "The plan already reads as it did before this change.",
  );
});

test("undoing an added section keeps the items that are now inside it", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n- Dinner ^bbbbbb\n" });
  await store.changeAsAgent(root, PLANNER, [
    { type: "add", tree: "what", id: "ssssss", parentId: null, index: 0, kind: "want", text: "Section" },
    add("what", "cccccc", "Snack", "ssssss"),
    { type: "move", tree: "what", id: "bbbbbb", parentId: "ssssss", index: 0, reason: "Belongs together." },
  ]);
  await store.changeAsUser(root, add("what", "dddddd", "Mine", "ssssss"));

  await undoChange(store, root, "ssssss");

  assert.equal(
    await read(WHAT),
    "# Meals\n\n- Dinner ^bbbbbb\n- Snack ^cccccc\n- Mine ^dddddd\n- Lunch ^aaaaaa\n",
  );
  await undoChange(store, root, "bbbbbb");
  assert.equal(
    await read(WHAT),
    "# Meals\n\n- Snack ^cccccc\n- Mine ^dddddd\n- Lunch ^aaaaaa\n- Dinner ^bbbbbb\n",
  );
});

// ------------
// Removed items
// ------------

test("a removal is listed in the nearest remaining container, and looking at it marks it seen", async () => {
  const { root, store } = await projectWith({
    [WHAT]: "# Meals\n\n- A ^aaaaaa\n  - B ^bbbbbb\n    - C ^cccccc\n      - D ^dddddd\n",
  });
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "cccccc", reason: "Too much." }]);
  await store.changeAsUser(root, { type: "remove", tree: "what", id: "bbbbbb" });
  const [removal] = (await store.snapshot(root)).removals;
  assert.deepEqual(removal, {
    id: removal.id,
    tree: "what",
    parentId: "aaaaaa",
    text: "C",
    inside: 1,
    reason: "Too much.",
    author: "Planner",
    removedAt: "2026-01-01T12:00:00.000Z",
    seen: false,
  });

  await lookAtEverything(store, root);

  assert.equal((await store.snapshot(root)).removals[0].seen, true);
});

test("restoring puts the item in the nearest remaining container", async () => {
  const { root, store, read } = await projectWith({
    [WHAT]: "# Meals\n\n- A ^aaaaaa\n  - B ^bbbbbb\n    - C ^cccccc\n      - D ^dddddd\n",
  });
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "cccccc", reason: "Too much." }]);
  await store.changeAsUser(root, { type: "remove", tree: "what", id: "bbbbbb" });
  const [removal] = (await store.snapshot(root)).removals;

  await store.undo(root, { type: "removal", id: removal.id });

  assert.equal(await read(WHAT), "# Meals\n\n- A ^aaaaaa\n  - C ^cccccc\n    - D ^dddddd\n");
});

test("an item that is restored before its container returns into it when the container is restored", async () => {
  const source = "# Meals\n\n- A ^aaaaaa\n  - B ^bbbbbb\n  - C ^cccccc\n  - D ^dddddd\n- E ^eeeeee\n";
  const { root, store, read } = await projectWith({ [WHAT]: source });
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "cccccc", reason: "One." }]);
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "aaaaaa", reason: "Two." }]);
  const [child, container] = (await store.snapshot(root)).removals;
  await store.undo(root, { type: "removal", id: child.id });
  assert.equal(await read(WHAT), "# Meals\n\n- E ^eeeeee\n- C ^cccccc\n");

  await store.undo(root, { type: "removal", id: container.id });

  assert.equal(await read(WHAT), source);
});

test("an item that the user placed stays there when its earlier container is restored", async () => {
  const { root, store, read } = await projectWith({
    [WHAT]: "# Meals\n\n- A ^aaaaaa\n  - B ^bbbbbb\n- E ^eeeeee\n",
  });
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "bbbbbb", reason: "One." }]);
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "aaaaaa", reason: "Two." }]);
  const [child, container] = (await store.snapshot(root)).removals;
  await store.undo(root, { type: "removal", id: child.id });
  await store.changeAsUser(root, { type: "move", tree: "what", id: "bbbbbb", parentId: null, index: 0 });

  await store.undo(root, { type: "removal", id: container.id });

  assert.equal(await read(WHAT), "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n- E ^eeeeee\n");
});

test("a restored item still offers Undo for the change before its removal", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch")]);
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "aaaaaa", reason: "Not needed." }]);
  await store.undo(root, { type: "removal", id: (await store.snapshot(root)).removals[0].id });
  assert.equal(await read(WHAT), "# Meals\n\n- Brunch ^aaaaaa\n");

  await undoChange(store, root, "aaaaaa");

  assert.equal(await read(WHAT), "# Meals\n\n- Lunch ^aaaaaa\n");
});

test("restoring still works when a newer wait would close a circle", async () => {
  const { root, store, read } = await projectWith({
    [HOW]: "# Release\n\n- [ ] App ^aaaaaa\n  - [ ] Table ^bbbbbb\n    waits: ^cccccc\n- [ ] Storage ^cccccc\n",
  });
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "how", id: "bbbbbb", reason: "Not needed." }]);
  await store.changeAsUser(root, { type: "update", tree: "how", id: "cccccc", changes: { waits: ["aaaaaa"] } });

  await store.undo(root, { type: "removal", id: (await store.snapshot(root)).removals[0].id });

  assert.equal(
    await read(HOW),
    "# Release\n\n- [ ] App ^aaaaaa\n  - [ ] Table ^bbbbbb\n- [ ] Storage ^cccccc\n  waits: ^aaaaaa\n",
  );
});

test("an item that one call adds and removes leaves no trace", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n" });

  await store.changeAsAgent(root, PLANNER, [
    add("what", "aaaaaa", "Lunch"),
    { type: "remove", tree: "what", id: "aaaaaa", reason: "A mistake." },
  ]);

  const { changes, removals, batches } = await store.snapshot(root);
  assert.deepEqual([changes, removals, batches], [[], [], []]);
});

// ------------
// Steps whose linked item was removed
// ------------

const LINKED = {
  [WHAT]: "# Meals\n\n- Meals ^aaaaaa\n  - Lunch ^bbbbbb\n",
  [HOW]: "# Release\n\n- [ ] Planner ^cccccc\n  what: ^bbbbbb\n",
};

test("when the user removes a linked item, its step gets a mark without Undo", async () => {
  const { root, store, read } = await projectWith(LINKED);

  await store.changeAsUser(root, { type: "remove", tree: "what", id: "aaaaaa" });

  const { changes, removals } = await store.snapshot(root);
  assert.equal(await read(HOW), "# Release\n\n- [ ] Planner ^cccccc\n");
  assert.deepEqual(removals, []);
  assert.deepEqual(changes, [
    {
      id: changes[0].id,
      tree: "how",
      itemId: "cccccc",
      seen: false,
      added: false,
      summary: ["The item it delivered, “Lunch”, was removed."],
      reasons: [],
      author: "You",
      changedAt: "2026-01-01T12:00:00.000Z",
      undoProblem: "The item that this step delivered, “Lunch”, no longer exists.",
    },
  ]);
});

test("when an agent removes a linked item, its step gets a mark, and restoring the item clears it", async () => {
  const { root, store, read } = await projectWith(LINKED);
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "aaaaaa", reason: "Out of scope." }]);
  const { changes, removals } = await store.snapshot(root);
  assert.deepEqual(changes[0].summary, ["The item it delivered, “Lunch”, was removed."]);
  assert.deepEqual(changes[0].reasons, ["Out of scope."]);
  assert.equal(changes[0].author, "Planner");
  assert.equal(changes[0].undoProblem, "The item that this step delivered, “Lunch”, no longer exists.");

  await store.undo(root, { type: "removal", id: removals[0].id });

  assert.equal(await read(WHAT), LINKED[WHAT]);
  assert.equal(await read(HOW), LINKED[HOW]);
  assert.deepEqual((await store.snapshot(root)).changes, []);
});

test("a lost link can be undone once the item exists again", async () => {
  const { root, plans, store, read } = await projectWith(LINKED);
  await store.changeAsUser(root, { type: "remove", tree: "what", id: "aaaaaa" });
  await writeFile(join(plans, WHAT), LINKED[WHAT]);
  assert.equal((await store.snapshot(root)).changes[0].undoProblem, null);

  await undoChange(store, root, "cccccc");

  assert.equal(await read(HOW), LINKED[HOW]);
});

test("a lost link does not block Undo of the agent's rewording", async () => {
  const { root, store, read } = await projectWith(LINKED);
  await store.changeAsAgent(root, PLANNER, [reword("how", "cccccc", "Calendar")]);
  await store.changeAsUser(root, { type: "remove", tree: "what", id: "bbbbbb" });
  assert.deepEqual((await store.snapshot(root)).changes[0].summary, [
    "Reworded from “Planner”.",
    "The item it delivered, “Lunch”, was removed.",
  ]);

  await undoChange(store, root, "cccccc");

  assert.equal(await read(HOW), "# Release\n\n- [ ] Planner ^cccccc\n");
});

// ------------
// Undo of a whole call
// ------------

test("undoing a call restores both trees and the records from before it", async () => {
  const what = "# Meals\n\n- A ^aaaaaa\n  - B ^bbbbbb\n  - C ^cccccc\n- D ^dddddd\n";
  const how =
    "# Release\n\n- [x] One ^eeeeee\n  what: ^bbbbbb\n- [ ] Two ^ffffff\n  waits: ^gggggg\n- [ ] Three ^gggggg\n";
  const { root, store, read } = await projectWith({ [WHAT]: what, [HOW]: how });
  await store.changeAsAgent(root, BUILDER, [reword("what", "dddddd", "Dinner", "Earlier.")]);
  const whatBefore = await read(WHAT);
  await store.changeAsAgent(root, PLANNER, [
    add("what", "ssssss", "Section"),
    { type: "move", tree: "what", id: "cccccc", parentId: "ssssss", index: 0, reason: "Group." },
    reword("what", "dddddd", "Supper"),
    { type: "remove", tree: "what", id: "aaaaaa", reason: "Empty." },
    add("how", "hhhhhh", "Part", "eeeeee"),
    { type: "remove", tree: "how", id: "gggggg", reason: "Covered." },
    { type: "move", tree: "how", id: "ffffff", parentId: null, index: 0, reason: "First." },
  ]);
  const batch = (await store.snapshot(root)).batches.find(({ agentId }) => agentId === "agent-1")!;
  assert.equal(batch.count, 8);
  assert.equal(batch.canUndo, true);

  await store.undo(root, { type: "batch", id: batch.id });

  const after = await store.snapshot(root);
  assert.equal(await read(WHAT), whatBefore);
  assert.equal(await read(HOW), how);
  assert.deepEqual(after.removals, []);
  assert.deepEqual(after.changes.map(({ itemId, summary, reasons }) => [itemId, summary, reasons]), [
    ["dddddd", ["Reworded from “D”."], ["Earlier."]],
  ]);
  assert.deepEqual(after.batches.map(({ agentId }) => agentId), ["agent-2"]);
});

test("undoing a call removes the linked items that it added to both trees", async () => {
  const { root, store, read } = await projectWith({});
  await store.changeAsAgent(root, PLANNER, [
    add("what", "aaaaaa", "Lunch"),
    add("how", "bbbbbb", "Storage"),
    add("how", "cccccc", "Planner"),
    { type: "update", tree: "how", id: "cccccc", changes: { what: "aaaaaa", waits: ["bbbbbb"] }, reason: "Order." },
  ]);

  await store.undo(root, { type: "batch", id: (await store.snapshot(root)).batches[0].id });

  assert.equal(await read(WHAT), "# What I want\n");
  assert.equal(await read(HOW), "# How to build it\n");
  assert.deepEqual((await store.snapshot(root)).changes, []);
});

test("undoing a call keeps what the user added elsewhere", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n" });
  await store.changeAsAgent(root, PLANNER, [
    { type: "remove", tree: "what", id: "aaaaaa", reason: "Not needed." },
    add("how", "cccccc", "Step"),
  ]);
  await store.changeAsUser(root, add("what", "dddddd", "Mine"));

  await store.undo(root, { type: "batch", id: (await store.snapshot(root)).batches[0].id });

  assert.equal(await read(WHAT), "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n- Mine ^dddddd\n");
  assert.equal(await read(HOW), "# How to build it\n");
});

test("undoing a call is refused, and changes nothing, after the user edits one of its items", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n" });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "A2"), reword("what", "bbbbbb", "B2")]);
  await store.changeAsUser(root, reword("what", "bbbbbb", "Mine"));
  const [batch] = (await store.snapshot(root)).batches;
  assert.equal(batch.canUndo, false);

  await assert.rejects(store.undo(root, { type: "batch", id: batch.id }), /The same content of “Mine” was edited later/);

  assert.equal(await read(WHAT), "# Meals\n\n- A2 ^aaaaaa\n- Mine ^bbbbbb\n");
});

test("undoing a call still works after the user undid one of its changes", async () => {
  const source = "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n";
  const { root, store, read } = await projectWith({ [WHAT]: source });
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "A2"), reword("what", "bbbbbb", "B2")]);
  await undoChange(store, root, "aaaaaa");

  await store.undo(root, { type: "batch", id: (await store.snapshot(root)).batches[0].id });

  assert.equal(await read(WHAT), source);
});

// ------------
// Chats
// ------------

test("a chat hides while its item is removed and returns when the item is restored", async () => {
  const { root, store } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n" });
  const chat = { tree: "what", itemId: "aaaaaa", agentId: "chat-1" } as const;
  await store.setChat(root, chat);
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "what", id: "aaaaaa", reason: "Not needed." }]);
  const removed = await store.snapshot(root);
  assert.deepEqual(removed.chats, []);
  assert.deepEqual((await store.read(root)).removedChats, ["chat-1"]);

  await store.undo(root, { type: "removal", id: removed.removals[0].id });

  assert.deepEqual((await store.snapshot(root)).chats, [chat]);
  assert.deepEqual((await store.read(root)).removedChats, []);
});

test("a file that cannot be read does not count its chats as removed", async () => {
  const { root, plans, store } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n" });
  await store.setChat(root, { tree: "what", itemId: "aaaaaa", agentId: "chat-1" });

  await writeFile(join(plans, WHAT), "# Meals\n\n- A ^aaaaaa\nLoose text\n");

  assert.deepEqual((await store.read(root)).removedChats, []);
});

// ------------
// Files
// ------------

test("a project without files has two empty trees, and reading writes nothing", async () => {
  const { root, plans, store } = await projectWith({});

  const { what, how } = await store.snapshot(root);

  assert.deepEqual([what.title, what.items, what.problem], ["What I want", [], null]);
  assert.deepEqual([how.title, how.items, how.problem], ["How to build it", [], null]);
  assert.deepEqual(await readdir(plans), []);
});

test("a change to one tree does not write the other", async () => {
  const { root, plans, store } = await projectWith({});

  await store.changeAsUser(root, add("what", "aaaaaa", "Lunch"));

  assert.deepEqual(await readdir(plans), [WHAT]);
});

test("a linked item without a written ID gets it in the file, so the link survives rewording by hand", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch\n", [HOW]: "# Release\n\n- [ ] A ^aaaaaa\n" });
  const [{ id }] = (await store.snapshot(root)).what.items;

  await store.changeAsUser(root, { type: "update", tree: "how", id: "aaaaaa", changes: { what: id } });

  assert.equal(await read(WHAT), `# Meals\n\n- Lunch ^${id}\n`);
});

test("a checkout below the project uses the project's plans, also when they hold only ignored trees", async () => {
  const { root, plans, store, read } = await projectWith({ "meals.what.md": "# Old\n\n- Lunch\n" });
  const checkout = join(root, "repos", "app", "main");
  await mkdir(checkout, { recursive: true });

  await store.changeAsUser(checkout, add("what", "aaaaaa", "Dinner"));

  assert.equal((await store.snapshot(checkout)).folder, plans);
  assert.equal(await read(WHAT), "# What I want\n\n- Dinner ^aaaaaa\n");
  assert.equal(await read("meals.what.md"), "# Old\n\n- Lunch\n");
});

test("the project's plan is used although a nearer folder holds ignored trees", async () => {
  const { root, plans, store } = await projectWith({ [WHAT]: "# Meals\n" });
  const checkout = join(root, "repos", "app");
  await mkdir(join(checkout, "plans"), { recursive: true });
  await writeFile(join(checkout, "plans", "old.what.md"), "# Old\n");

  assert.equal((await store.snapshot(checkout)).folder, plans);
  assert.equal(await store.hasPlans(checkout), true);
});

test("line separators in text and notes stay readable", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n" });

  await store.changeAsUser(root, {
    ...add("what", "aaaaaa", "One\u2028two\u2029three\rfour"),
    note: "a\rb\u2028c\u2029d\r\ne  \nf",
  } as Operation);

  assert.equal(
    await read(WHAT),
    "# Meals\n\n- One two three four ^aaaaaa\n  > a\n  > b\n  > c\n  > d\n  > e\n  > f\n",
  );
  assert.equal((await store.snapshot(root)).what.problem, null);
});

test("text that the file cannot hold is refused, and nothing is written", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n" });

  await assert.rejects(store.changeAsUser(root, add("what", "aaaaaa", "Broken \ud800")), /cannot hold this text/);

  assert.equal(await read(WHAT), "# Meals\n");
});

test("reading twice returns the same snapshot until a file changes, also a ticket", async () => {
  const { root, plans, store } = await projectWith({ [WHAT]: "# Meals\n\n- A ^aaaaaa\n- B ^bbbbbb\n" });
  const folder = join(plans, "tickets", "plan.what");
  await mkdir(join(folder, "aaaaaa"), { recursive: true });
  await writeFile(join(folder, "aaaaaa", "ticket.md"), "One\n");
  const first = await store.snapshot(root);
  assert.equal(await store.snapshot(root), first);

  await writeFile(join(folder, "aaaaaa", "ticket.md"), "Two\n");
  assert.equal((await store.snapshot(root)).what.items[0].ticket?.body, "Two");
  await mkdir(join(folder, "bbbbbb"));
  await writeFile(join(folder, "bbbbbb", "ticket.md"), "New\n");

  const bodies = (await store.snapshot(root)).what.items.map(({ ticket }) => ticket?.body);
  assert.deepEqual(bodies, ["Two", "New"]);
});

test("changes apply in the order of the calls, also from folders at different depths", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n" });
  const deep = join(root, "a", "b", "c", "d", "e");
  await mkdir(deep, { recursive: true });

  await Promise.all([
    store.changeAsUser(deep, add("what", "aaaaaa", "1")),
    store.changeAsUser(root, add("what", "bbbbbb", "2")),
    store.changeAsUser(deep, add("what", "cccccc", "3")),
    store.changeAsUser(root, add("what", "dddddd", "4")),
  ]);

  assert.equal(await read(WHAT), "# Meals\n\n- 1 ^aaaaaa\n- 2 ^bbbbbb\n- 3 ^cccccc\n- 4 ^dddddd\n");
});

test("an unreadable file is reported and stays unchanged", async () => {
  const source = "# Meals\n\nLoose\n- Lunch\nText\n";
  const { root, store, read } = await projectWith({ [WHAT]: source });

  const change = store.changeAsUser(root, add("what", "aaaaaa", "Dinner"));

  await assert.rejects(change, /Cannot read plan.what.md/);
  assert.match((await store.snapshot(root)).what.problem!, /^Line 5:/);
  assert.equal(await read(WHAT), source);
});

test("changes made at the same time all reach the file and the records", async () => {
  const { root, store, read } = await projectWith({ [WHAT]: "# Meals\n" });

  await Promise.all([
    store.changeAsAgent(root, PLANNER, [add("what", "aaaaaa", "Lunch")]),
    store.changeAsAgent(root, BUILDER, [add("what", "bbbbbb", "Dinner")]),
  ]);

  assert.equal(await read(WHAT), "# Meals\n\n- Lunch ^aaaaaa\n- Dinner ^bbbbbb\n");
  assert.deepEqual((await store.snapshot(root)).changes.map(({ itemId }) => itemId), ["aaaaaa", "bbbbbb"]);
});

test("a state file from before the change records loads as empty", async () => {
  const { root, plans, stateDirectory, store } = await projectWith({ [WHAT]: "# Meals\n\n- Lunch ^aaaaaa\n" });
  const name = createHash("sha256").update(plans).digest("hex").slice(0, 16);
  const operation = { type: "remove", file: "meals.what.md", id: "aaaaaa" };
  await mkdir(stateDirectory);
  await writeFile(
    join(stateDirectory, `${name}.json`),
    JSON.stringify({ suggestions: [{ id: "s1", operation, author: "Planner", createdAt: "" }], freeEditUntil: null }),
  );

  const { changes, removals } = await store.snapshot(root);
  await store.changeAsAgent(root, PLANNER, [reword("what", "aaaaaa", "Brunch")]);

  assert.deepEqual([changes, removals], [[], []]);
  assert.equal((await store.snapshot(root)).changes.length, 1);
});

// ------------
// Tools
// ------------

test("reading one item leaves out the rest of the plan and names what the user has not looked at", async () => {
  const { root, store } = await projectWith({
    [WHAT]: "# Meals\n\n- Meals ^aaaaaa\n  - Lunch ^bbbbbb\n    - Soup ^cccccc\n- Other ^dddddd\n",
  });
  await store.changeAsAgent(root, PLANNER, [reword("what", "cccccc", "Leek soup"), reword("what", "dddddd", "Else")]);
  const read = agentTools(store).find(({ name }) => name === "plan_trees_read")!;

  const { text } = await read.execute({ id: "bbbbbb" }, { agent: { cwd: root } } as Parameters<typeof read.execute>[1]);

  assert.equal(
    text,
    `Meals (What tree, open questions: 0), inside “Meals” (id aaaaaa)
- [want] Lunch (id bbbbbb)
  - [want] Leek soup (id cccccc)

Changes that the user has not looked at:
- Leek soup (id cccccc), by Planner: Reworded from “Soup”. Reason: Clearer.`,
  );
});

// ------------
// Agents that open
// ------------

test("an agent opens without plan instructions when the plans folder cannot be read", async (context) => {
  const { root, plans } = await projectWith({ [WHAT]: "# Meals\n" });
  const hooks = new Map<string, (event: unknown) => Promise<{ appendSystemPrompt: string[] }>>();
  const server = {
    handle: () => undefined,
    registerSettings: () => ({ read: async () => ({ status: "missing" }) }),
    addHook: (name: string, hook: never) => hooks.set(name, hook),
  };
  contribute(server as unknown as Parameters<typeof contribute>[0]);
  const request = { purpose: "create", labels: {}, cwd: root, tools: [] };
  const open = () => hooks.get("agent.open.before")!({ request });
  assert.equal((await open()).appendSystemPrompt.length, 1);
  const logged = context.mock.method(console, "error", () => undefined);
  await chmod(plans, 0o000);

  const opened = await open();

  await chmod(plans, 0o755);
  assert.deepEqual(opened.appendSystemPrompt, []);
  assert.equal(logged.mock.callCount(), 1);
});
