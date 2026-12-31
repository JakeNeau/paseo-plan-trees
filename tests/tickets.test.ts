import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedLines } from "../client/diff.ts";
import { rejectUnexplained } from "../server/proposals.ts";
import { PlanStore } from "../server/store.ts";
import type { Operation } from "../shared/contract.ts";
import { sectionsOf } from "../shared/ticket.ts";

const TREE = "# Release\n\n- [ ] Storage ^aaaaaa\n- [ ] List ^bbbbbb\n";
const BRIEF = "## Summary\nA list.\n\n## Background\nNone exists.\n\n## Effect\nOne screen.\n\n## Assumptions\nNone.";

async function release(tree = TREE) {
  const home = await mkdtemp(join(tmpdir(), "plan-tickets-"));
  const plans = join(home, "project", "plans");
  await mkdir(plans, { recursive: true });
  await writeFile(join(plans, "plan.how.md"), tree);
  const store = new PlanStore({ stateDirectory: join(home, "state"), home });
  return { home, root: join(home, "project"), plans, store, folder: join(plans, "tickets/plan.how/aaaaaa") };
}

async function undoChange(store: PlanStore, root: string, itemId: string): Promise<void> {
  const { changes } = await store.snapshot(root);
  await store.undo(root, { type: "change", id: changes.find((change) => change.itemId === itemId)!.id });
}

function revise(body: string, ticketBase?: string, mockups: { name: string; html: string }[] = []): Operation {
  return {
    type: "update",
    tree: "how",
    id: "aaaaaa",
    changes: { ticket: { body, mockups } },
    ticketBase,
  };
}

// ------------
// Files
// ------------

test("a ticket and its mockup are files beside the tree, and the tree file stays the same", async () => {
  const { root, plans, store, folder } = await release();

  await store.changeAsUser(
    root,
    revise("Keep it.\n\n![List](list.html)", undefined, [{ name: "list.html", html: "<p>List</p>" }]),
  );

  assert.equal(await readFile(join(folder, "ticket.md"), "utf8"), "Keep it.\n\n![List](list.html)\n");
  assert.equal(await readFile(join(folder, "list.html"), "utf8"), "<p>List</p>");
  assert.equal(await readFile(join(plans, "plan.how.md"), "utf8"), TREE);
  const ticket = await store.ticket(root, "how", "aaaaaa");
  assert.equal(ticket?.body, "Keep it.\n\n![List](list.html)");
  assert.deepEqual(ticket?.mockups, [{ name: "list.html", html: "<p>List</p>" }]);
});

test("rewording and moving an item keeps its ticket", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("Keep it."));

  await store.changeAsUser(root, { type: "update", tree: "how", id: "aaaaaa", changes: { text: "Database" } });
  await store.changeAsUser(root, { type: "move", tree: "how", id: "aaaaaa", parentId: "bbbbbb", index: 0 });

  assert.equal((await store.ticket(root, "how", "aaaaaa"))?.body, "Keep it.");
});

test("removing an item removes the tickets of everything inside it", async () => {
  const { root, plans, store } = await release("# Release\n\n- [ ] App ^cccccc\n  - [ ] Storage ^aaaaaa\n");
  await store.changeAsUser(root, revise("Keep it."));

  await store.changeAsUser(root, { type: "remove", tree: "how", id: "cccccc" });

  assert.deepEqual(await readdir(join(plans, "tickets/plan.how")), []);
});

test("a mockup that a new ticket leaves out is deleted, and the user's own file stays", async () => {
  const { root, store, folder } = await release();
  await store.changeAsUser(root, revise("![List](list.html)", undefined, [{ name: "list.html", html: "<p>List</p>" }]));
  await writeFile(join(folder, "sketch.txt"), "mine");
  const base = (await store.ticket(root, "how", "aaaaaa"))?.revision;

  await store.changeAsUser(root, revise("No mockup.", base));

  assert.deepEqual((await readdir(folder)).toSorted(), ["sketch.txt", "ticket.md"]);
});

test("a mockup that is a symbolic link is not read", async () => {
  const { home, root, store, folder } = await release();
  await store.changeAsUser(root, revise("Keep it."));
  await writeFile(join(home, "outside.html"), "outside");
  await symlink(join(home, "outside.html"), join(folder, "list.html"));

  const ticket = await store.ticket(root, "how", "aaaaaa");

  assert.deepEqual(ticket?.mockups, []);
});

test("an HTML file that the ticket does not link is not a mockup and is never changed", async () => {
  const { root, store, folder } = await release();
  await store.changeAsUser(root, revise("Keep it."));
  await writeFile(join(folder, "mine.html"), "mine");
  const ticket = await store.ticket(root, "how", "aaaaaa");
  assert.deepEqual(ticket?.mockups, []);
  const linking = revise("![Mine](mine.html)", ticket?.revision, [{ name: "mine.html", html: "agent" }]);
  await assert.rejects(store.changeAsUser(root, linking), /mine.html already exists and does not belong to this plan/);

  await store.changeAsUser(root, { type: "remove", tree: "how", id: "aaaaaa" });

  assert.deepEqual(await readdir(folder), ["mine.html"]);
  assert.equal(await readFile(join(folder, "mine.html"), "utf8"), "mine");
});

test("a link without its mockup and a mockup without its link are refused", async () => {
  const { root, store } = await release();

  await assert.rejects(store.changeAsUser(root, revise("![List](list.html)")), /no mockup with that name/);
  await assert.rejects(
    store.changeAsUser(root, revise("Text", undefined, [{ name: "list.html", html: "<p>List</p>" }])),
    /on its own line/,
  );
});

// ------------
// Changes by agents
// ------------

const PLANNER = { id: "agent-1", name: "Planner" };

test("an agent's ticket applies at once, and the user can compare it with the earlier one", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("First."));
  const base = (await store.ticket(root, "how", "aaaaaa"))?.revision;

  await store.changeAsAgent(root, PLANNER, [revise("Second.", base)]);

  const { changes } = await store.snapshot(root);
  assert.equal((await store.ticket(root, "how", "aaaaaa"))?.body, "Second.");
  assert.equal(changes[0].ticketBefore?.body, "First.");
  assert.deepEqual(changes[0].summary, ["Ticket revised."]);
});

test("a revision of a ticket that changed since the agent read it is refused", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("First."));
  const base = (await store.ticket(root, "how", "aaaaaa"))?.revision;
  await store.changeAsUser(root, revise("User's text.", base));

  await assert.rejects(store.changeAsAgent(root, PLANNER, [revise("Agent's text.", base)]), /changed since/);

  assert.equal((await store.ticket(root, "how", "aaaaaa"))?.body, "User's text.");
});

test("an agent cannot replace a ticket without naming its revision", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("First."));

  await assert.rejects(store.changeAsAgent(root, PLANNER, [revise("Blind.")]), /already has a ticket/);
});

test("undoing a ticket revision brings back the earlier text and mockup", async () => {
  const { root, store, folder } = await release();
  await store.changeAsUser(root, revise("![List](list.html)", undefined, [{ name: "list.html", html: "<p>List</p>" }]));
  const base = (await store.ticket(root, "how", "aaaaaa"))?.revision;
  await store.changeAsAgent(root, PLANNER, [revise("No mockup.", base)]);

  await undoChange(store, root, "aaaaaa");

  assert.equal(await readFile(join(folder, "ticket.md"), "utf8"), "![List](list.html)\n");
  assert.equal(await readFile(join(folder, "list.html"), "utf8"), "<p>List</p>");
});

test("restoring a removed section brings back its contents, ticket, mockup, place, and links", async () => {
  const tree = `# Release

- [ ] Before ^bbbbbb
- [ ] App ^cccccc
  - [ ] Storage ^aaaaaa
    waits: ^bbbbbb
- [ ] After ^dddddd
  waits: ^bbbbbb, ^aaaaaa
`;
  const { root, plans, store, folder } = await release(tree);
  await store.changeAsUser(root, revise("![List](list.html)", undefined, [{ name: "list.html", html: "<p>List</p>" }]));
  await store.changeAsAgent(root, PLANNER, [{ type: "remove", tree: "how", id: "cccccc", reason: "Not needed." }]);
  assert.deepEqual(await readdir(join(plans, "tickets/plan.how")), []);
  const [removal] = (await store.snapshot(root)).removals;

  await store.undo(root, { type: "removal", id: removal.id });

  assert.equal(await readFile(join(plans, "plan.how.md"), "utf8"), tree);
  assert.equal(await readFile(join(folder, "ticket.md"), "utf8"), "![List](list.html)\n");
  assert.equal(await readFile(join(folder, "list.html"), "utf8"), "<p>List</p>");
  assert.deepEqual((await store.snapshot(root)).removals, []);
});

// ------------
// What an agent must explain
// ------------

function addition(body?: string): Operation {
  const ticket = body === undefined ? undefined : { body, mockups: [] };
  return { type: "add", tree: "how", id: "cccccc", parentId: null, kind: "step", text: "List", ticket };
}

test("a new item needs a ticket with every brief section", () => {
  assert.doesNotThrow(() => rejectUnexplained(addition(BRIEF)));
  assert.throws(() => rejectUnexplained(addition()), /needs a ticket/);
  assert.throws(() => rejectUnexplained(addition("## Summary\nA list.")), /“## Background”, “## Effect”, “## Assumptions”/);
});

test("a long brief is refused, and long details or diagrams are not", () => {
  const long = "word ".repeat(260);

  assert.throws(() => rejectUnexplained(addition(`${BRIEF} ${long}`)), /Keep it within 250/);
  assert.doesNotThrow(() => rejectUnexplained(addition(`${BRIEF}\n\n## Scope\n${long}`)));
  assert.doesNotThrow(() => rejectUnexplained(addition(`${BRIEF}\n\n\`\`\`mermaid\n${long}\n\`\`\``)));
});

test("a change needs a reason, and reporting a step done does not", () => {
  const removal: Operation = { type: "remove", tree: "how", id: "aaaaaa" };

  assert.throws(() => rejectUnexplained(removal), /Give a reason/);
  assert.doesNotThrow(() => rejectUnexplained({ ...removal, reason: "Another step covers it." }));
  assert.doesNotThrow(() =>
    rejectUnexplained({ type: "update", tree: "how", id: "aaaaaa", changes: { done: true } }),
  );
  assert.throws(
    () => rejectUnexplained({ type: "update", tree: "how", id: "aaaaaa", changes: { done: true, text: "Skip" } }),
    /Give a reason/,
  );
});

// ------------
// What the user sees
// ------------

test("a heading or a mockup link inside a code block is only text", () => {
  const body = "## Scope\n```md\n## Not a heading\n![No](no.html)\n```\n\n![List](list.html)";

  const sections = sectionsOf(body);

  assert.deepEqual(sections, [
    {
      heading: "Scope",
      blocks: [
        { type: "markdown", text: "```md\n## Not a heading\n![No](no.html)\n```" },
        { type: "mockup", title: "List", name: "list.html" },
      ],
    },
  ]);
});

test("a comparison shows the changed lines below their heading", () => {
  const before = "## Scope\nPaste a link\n\n## Done when\nA repeated link fails\nThe title shows";
  const after = "## Scope\nPaste a link\n\n## Done when\nA repeated link moves up\nThe title shows\nThe order stays";

  const lines = changedLines(before, after);

  assert.deepEqual(lines, [
    { change: "same", text: "## Done when" },
    { change: "removed", text: "A repeated link fails" },
    { change: "added", text: "A repeated link moves up" },
    { change: "added", text: "The order stays" },
  ]);
});
