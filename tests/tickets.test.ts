import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedLines } from "../client/diff.ts";
import { rejectUnexplained } from "../server/proposals.ts";
import { PlanStore } from "../server/store.ts";
import type { Operation } from "../shared/contract.ts";
import { isBrief, sectionsOf } from "../shared/ticket.ts";

const TREE = "# Release\n\n- [ ] Storage ^aaaaaa\n- [ ] List ^bbbbbb\n";
const BRIEF = "## Summary\nA list.\n\n## Background\nNone exists.\n\n## Effect\nOne screen.\n\n## Assumptions\nNone.";

async function release(tree = TREE) {
  const home = await mkdtemp(join(tmpdir(), "plan-tickets-"));
  const plans = join(home, "project", "plans");
  await mkdir(plans, { recursive: true });
  await writeFile(join(plans, "release.how.md"), tree);
  const store = new PlanStore({ stateDirectory: join(home, "state"), home });
  return { home, root: join(home, "project"), plans, store, folder: join(plans, "tickets/release.how/aaaaaa") };
}

function revise(body: string, ticketBase?: string, mockups: { name: string; html: string }[] = []): Operation {
  return {
    type: "update",
    file: "release.how.md",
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
  assert.equal(await readFile(join(plans, "release.how.md"), "utf8"), TREE);
  const ticket = await store.ticket(root, "release.how.md", "aaaaaa");
  assert.equal(ticket?.body, "Keep it.\n\n![List](list.html)");
  assert.deepEqual(ticket?.mockups, [{ name: "list.html", html: "<p>List</p>" }]);
});

test("rewording and moving an item keeps its ticket", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("Keep it."));

  await store.changeAsUser(root, { type: "update", file: "release.how.md", id: "aaaaaa", changes: { text: "Database" } });
  await store.changeAsUser(root, { type: "move", file: "release.how.md", id: "aaaaaa", parentId: "bbbbbb", index: 0 });

  assert.equal((await store.ticket(root, "release.how.md", "aaaaaa"))?.body, "Keep it.");
});

test("removing an item removes the tickets of everything inside it", async () => {
  const { root, plans, store } = await release("# Release\n\n- [ ] App ^cccccc\n  - [ ] Storage ^aaaaaa\n");
  await store.changeAsUser(root, revise("Keep it."));

  await store.changeAsUser(root, { type: "remove", file: "release.how.md", id: "cccccc" });

  assert.deepEqual(await readdir(join(plans, "tickets/release.how")), []);
});

test("a mockup that a new ticket leaves out is deleted, and the user's own file stays", async () => {
  const { root, store, folder } = await release();
  await store.changeAsUser(root, revise("![List](list.html)", undefined, [{ name: "list.html", html: "<p>List</p>" }]));
  await writeFile(join(folder, "sketch.txt"), "mine");
  const base = (await store.ticket(root, "release.how.md", "aaaaaa"))?.revision;

  await store.changeAsUser(root, revise("No mockup.", base));

  assert.deepEqual((await readdir(folder)).toSorted(), ["sketch.txt", "ticket.md"]);
});

test("a mockup that is a symbolic link is not read", async () => {
  const { home, root, store, folder } = await release();
  await store.changeAsUser(root, revise("Keep it."));
  await writeFile(join(home, "outside.html"), "outside");
  await symlink(join(home, "outside.html"), join(folder, "list.html"));

  const ticket = await store.ticket(root, "release.how.md", "aaaaaa");

  assert.deepEqual(ticket?.mockups, []);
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
// Suggestions
// ------------

test("a suggested ticket writes no file until the user accepts it", async () => {
  const { root, store, plans } = await release();
  await store.changeAsAgent(root, "Planner", [revise("Suggested.")]);
  const [suggestion] = (await store.snapshot(root)).suggestions;
  assert.deepEqual(await readdir(plans), ["release.how.md"]);

  await store.decide(root, suggestion.id, "accept");

  const [item] = (await store.snapshot(root)).trees[0].items;
  assert.equal(item.ticket?.body, "Suggested.");
});

test("a suggested revision no longer applies after the user edits the ticket", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("First."));
  const base = (await store.ticket(root, "release.how.md", "aaaaaa"))?.revision;
  await store.changeAsAgent(root, "Planner", [revise("Agent's text.", base)]);

  await store.changeAsUser(root, revise("User's text.", base));

  const { suggestions } = await store.snapshot(root);
  assert.match(suggestions[0].problem ?? "", /changed since this revision was written/);
  await assert.rejects(store.decide(root, suggestions[0].id, "accept"), /changed since/);
  assert.equal((await store.ticket(root, "release.how.md", "aaaaaa"))?.body, "User's text.");
});

test("an agent cannot replace a ticket without naming its revision", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("First."));

  await assert.rejects(store.changeAsAgent(root, "Planner", [revise("Blind.")]), /already has a ticket/);
});

test("accepting a later revision also accepts the suggested revision that it builds on", async () => {
  const { root, store } = await release();
  await store.changeAsAgent(root, "Planner", [revise("First.")]);
  const base = (await store.ticket(root, "release.how.md", "aaaaaa"))?.revision;
  await store.changeAsAgent(root, "Planner", [revise("Second.", base)]);
  const [, later] = (await store.snapshot(root)).suggestions;

  await store.decide(root, later.id, "accept");

  assert.equal((await store.ticket(root, "release.how.md", "aaaaaa"))?.body, "Second.");
  assert.deepEqual((await store.snapshot(root)).suggestions, []);
});

test("a revision that restores earlier text can still be accepted", async () => {
  const { root, store } = await release();
  await store.changeAsUser(root, revise("First."));
  const first = (await store.ticket(root, "release.how.md", "aaaaaa"))?.revision;
  await store.changeAsAgent(root, "Planner", [revise("Second.", first)]);
  const second = (await store.ticket(root, "release.how.md", "aaaaaa"))?.revision;
  await store.changeAsAgent(root, "Planner", [revise("First.", second)]);
  const [, restoring] = (await store.snapshot(root)).suggestions;

  await store.decide(root, restoring.id, "accept");

  assert.equal((await store.ticket(root, "release.how.md", "aaaaaa"))?.body, "First.");
});

test("editing a suggested ticket while accepting it writes the edited text", async () => {
  const { root, store } = await release();
  await store.changeAsAgent(root, "Planner", [
    revise("Text\n\n![List](list.html)", undefined, [{ name: "list.html", html: "<p>List</p>" }]),
  ]);
  const [suggestion] = (await store.snapshot(root)).suggestions;

  await store.decide(root, suggestion.id, "accept", "Without a mockup.");

  const ticket = await store.ticket(root, "release.how.md", "aaaaaa");
  assert.equal(ticket?.body, "Without a mockup.");
  assert.deepEqual(ticket?.mockups, []);
});

// ------------
// What an agent must explain
// ------------

function addition(body?: string): Operation {
  const ticket = body === undefined ? undefined : { body, mockups: [] };
  return { type: "add", file: "release.how.md", id: "cccccc", parentId: null, kind: "step", text: "List", ticket };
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
  const removal: Operation = { type: "remove", file: "release.how.md", id: "aaaaaa" };

  assert.throws(() => rejectUnexplained(removal), /Give a reason/);
  assert.doesNotThrow(() => rejectUnexplained({ ...removal, reason: "Another step covers it." }));
  assert.doesNotThrow(() =>
    rejectUnexplained({ type: "update", file: "release.how.md", id: "aaaaaa", changes: { done: true } }),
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

test("the brief includes any section with a mockup or a diagram", () => {
  const body = "## Summary\nA\n\n## Scope\nB\n\n## Approach\n```mermaid\nflowchart LR\n```\n\n## Mockup\n![List](list.html)";

  const brief = sectionsOf(body).filter(isBrief).map(({ heading }) => heading);

  assert.deepEqual(brief, ["Summary", "Approach", "Mockup"]);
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
