import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readdir, readFile, readlink, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { type Disk, NODE_DISK } from "../server/files.ts";
import { PlanStore } from "../server/store.ts";
import type { Operation } from "../shared/contract.ts";

const PLANNER = { id: "agent-1", name: "Planner" };
const HOW = "# Release\n\n- [ ] Storage ^aaaaaa\n- [ ] List ^bbbbbb\n";
const REMOVAL: Operation = { type: "remove", tree: "how", id: "aaaaaa", reason: "Not needed." };

/** Every folder below `plan-trees` that can hide a link, seen from the ticket of the first step. */
const LINKED_FOLDERS = ["tickets", "tickets/plan.how", "tickets/plan.how/aaaaaa"];

function ticketUpdate(body: string, ticketBase?: string): Operation {
  const changes = { ticket: { body, mockups: [] } };
  return { type: "update", tree: "how", id: "aaaaaa", changes, reason: "Reword.", ticketBase };
}

async function project() {
  const home = await mkdtemp(join(tmpdir(), "plan-links-"));
  const root = join(home, "project");
  const plans = join(root, "plan-trees");
  await mkdir(plans, { recursive: true });
  await writeFile(join(plans, "plan.how.md"), HOW);
  const storeOn = (disk: Disk) => new PlanStore({ home, disk });
  const store = storeOn(NODE_DISK);
  const ticket = { body: "Inside\n\n![View](view.html)", mockups: [{ name: "view.html", html: "<p>in</p>" }] };
  await store.changeAsUser(root, { type: "update", tree: "how", id: "aaaaaa", changes: { ticket } });
  const { revision } = (await store.ticket(root, "how", "aaaaaa"))!;
  return { revision, home, root, plans, store, storeOn, outside: join(home, "outside") };
}

/** Moves the folder out of the project and leaves a link, as a user who shares tickets would. */
async function moveOutside(plans: string, folder: string, outside: string): Promise<void> {
  await rename(join(plans, folder), outside);
  await symlink(outside, join(plans, folder));
}

/** Every folder and file with its content. */
async function contentOf(folder: string): Promise<[string, string | null][]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const contents = await Promise.all(
    entries.map(async (entry): Promise<[string, string | null]> => {
      const path = join(entry.parentPath, entry.name);
      return [path.slice(folder.length), entry.isFile() ? await readFile(path, "utf8") : null];
    }),
  );
  return contents.toSorted(([left], [right]) => (left < right ? -1 : 1));
}

for (const folder of LINKED_FOLDERS) {
  test(`a ticket behind the linked folder ${folder} reads as missing, also after an earlier read`, async () => {
    const { root, plans, store, storeOn, outside } = await project();
    assert.match((await store.ticket(root, "how", "aaaaaa"))!.body, /Inside/);

    await moveOutside(plans, folder, outside);

    assert.equal(await store.ticket(root, "how", "aaaaaa"), null);
    assert.equal(await storeOn(NODE_DISK).ticket(root, "how", "aaaaaa"), null);
  });

  test(`a new ticket behind the linked folder ${folder} is refused for the user and an agent`, async () => {
    const { root, plans, store, outside } = await project();
    await moveOutside(plans, folder, outside);
    const before = await contentOf(outside);
    const refusal = new RegExp(`plan-trees/${folder} is a symbolic link`);

    await assert.rejects(store.changeAsUser(root, ticketUpdate("Mine")), refusal);
    await assert.rejects(store.changeAsAgent(root, PLANNER, [ticketUpdate("Theirs")]), refusal);

    assert.deepEqual(await contentOf(outside), before);
    assert.equal(await readFile(join(plans, "plan.how.md"), "utf8"), HOW);
  });

  test(`an item behind the linked folder ${folder} can be removed and restored, and the link stays`, async () => {
    const { root, plans, store, outside } = await project();
    await moveOutside(plans, folder, outside);
    const before = await contentOf(outside);

    await store.changeAsAgent(root, PLANNER, [REMOVAL]);

    assert.equal(await readFile(join(plans, "plan.how.md"), "utf8"), "# Release\n\n- [ ] List ^bbbbbb\n");
    assert.deepEqual(await contentOf(outside), before);
    const [{ id }] = (await store.snapshot(root)).removals;
    await store.undo(root, { type: "removal", id });
    assert.equal(await readFile(join(plans, "plan.how.md"), "utf8"), HOW);
    assert.deepEqual(await contentOf(outside), before);
    assert.equal(await readlink(join(plans, folder)), outside);
  });

  test(`Restore and Undo are refused when ${folder} became a link after the change`, async () => {
    const { root, plans, store, outside } = await project();
    await store.changeAsAgent(root, PLANNER, [REMOVAL]);
    await mkdir(outside);
    await mkdir(dirname(join(plans, folder)), { recursive: true });
    await rename(join(plans, folder), join(plans, "old")).catch(() => undefined);
    await symlink(outside, join(plans, folder));
    const { removals, batches } = await store.snapshot(root);
    const refusal = new RegExp(`plan-trees/${folder} is a symbolic link`);

    await assert.rejects(store.undo(root, { type: "removal", id: removals[0].id }), refusal);
    await assert.rejects(store.undo(root, { type: "batch", id: batches[0].id }), refusal);

    assert.deepEqual(await contentOf(outside), []);
    assert.equal((await store.snapshot(root)).removals.length, 1);
  });
}

for (const phase of ["staging", "applying"]) {
  test(`a folder that becomes a link while a change is ${phase} stops the change`, async (context) => {
    context.mock.method(console, "error", () => undefined);
    const { revision, root, plans, storeOn, outside } = await project();
    let before: [string, string | null][] = [];
    const store = storeOn({
      ...NODE_DISK,
      async rename(from, to) {
        await NODE_DISK.rename(from, to);
        if (!to.endsWith(`journal.${phase}.json`) || before.length > 0) return;
        await moveOutside(plans, "tickets", outside);
        before = await contentOf(outside);
      },
      async write(path, content) {
        assert.ok(before.length === 0 || !path.includes("ticket.md"), `wrote ${path} through the link`);
        await NODE_DISK.write(path, content);
      },
    });

    await assert.rejects(
      store.changeAsAgent(root, PLANNER, [ticketUpdate("Theirs", revision)]),
      /plan-trees\/tickets is a symbolic link/,
    );

    assert.deepEqual(await contentOf(outside), before);
    assert.ok(before.length > 0);
  });
}

test("a ticket file that was deleted before its folder became a link stays in the kept copy", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { root, plans, storeOn, outside } = await project();
  let isMoved = false;
  const store = storeOn({
    ...NODE_DISK,
    async remove(path) {
      await NODE_DISK.remove(path);
      if (isMoved || !path.includes("aaaaaa")) return;
      isMoved = true;
      await moveOutside(plans, "tickets/plan.how/aaaaaa", outside);
    },
  });

  await store.changeAsAgent(root, PLANNER, [REMOVAL]);

  const { notice } = await store.snapshot(root);
  const copy = await readFile(notice!.match(/ is at (\S+)\.$/m)![1], "utf8");
  assert.match(copy, /Inside/);
  assert.match(copy, /<p>in<\/p>/);
  assert.equal((await contentOf(outside)).length, 1);
});

test("a removal still works when the ticket folder becomes a link in the middle of it", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { root, plans, storeOn, outside } = await project();
  let before: [string, string | null][] = [];
  const store = storeOn({
    ...NODE_DISK,
    async rename(from, to) {
      await NODE_DISK.rename(from, to);
      if (!to.endsWith("journal.staging.json") || before.length > 0) return;
      await moveOutside(plans, "tickets/plan.how/aaaaaa", outside);
      before = await contentOf(outside);
    },
  });

  await store.changeAsAgent(root, PLANNER, [REMOVAL]);

  assert.deepEqual((await store.snapshot(root)).how.items.map(({ text }) => text), ["List"]);
  assert.deepEqual(await contentOf(outside), before);
  assert.ok(before.length > 0);
});

// ------------
// Recovery
// ------------

/** Fails at one step and at every later one, as after a crash. */
function dyingDisk(failAt: number): Disk & { steps: () => number } {
  let steps = 0;
  const alive = <Parameters extends unknown[]>(work: (...parameters: Parameters) => Promise<void>) =>
    async (...parameters: Parameters) => {
      if (++steps >= failAt) throw new Error("The process died.");
      await work(...parameters);
    };
  return {
    steps: () => steps,
    write: alive(NODE_DISK.write),
    rename: alive(NODE_DISK.rename),
    remove: alive(NODE_DISK.remove),
    makeFolder: alive(NODE_DISK.makeFolder),
    removeFolder: alive(NODE_DISK.removeFolder),
  };
}

const INTERRUPTED: Record<string, (revision: string) => Operation> = {
  "a removal": () => REMOVAL,
  "a new ticket text": (revision) => ticketUpdate("Theirs", revision),
};

for (const [name, operation] of Object.entries(INTERRUPTED)) {
  for (const folder of LINKED_FOLDERS) {
    test(`recovery of ${name} never reaches through ${folder} when it became a link after the crash`, async (context) => {
      context.mock.method(console, "error", () => undefined);
      for (let step = 1; ; step++) {
        const { revision, home, root, plans, storeOn, outside } = await project();
        const disk = dyingDisk(step);
        const isComplete = await storeOn(disk)
          .changeAsAgent(root, PLANNER, [operation(revision)])
          .then(() => true, () => false);
        // The last step can remove the empty folder.
        await mkdir(join(plans, folder), { recursive: true });
        await moveOutside(plans, folder, outside);
        const before = await contentOf(outside);

        const { how, removals, notice } = await storeOn(NODE_DISK).snapshot(root);

        const place = `stopped at step ${step}`;
        assert.deepEqual(await contentOf(outside), before, place);
        assert.equal(how.items.length + removals.length, 2, place);
        const state = await readdir(join(home, "project", "plan-trees", ".local"));
        assert.deepEqual(state.filter((file) => /\.tmp$|journal\./.test(file)), [], place);
        const copies = await Promise.all(
          state.filter((file) => file.includes(".kept-")).map((file) => readFile(join(home, "project", "plan-trees", ".local", file), "utf8")),
        );
        assert.equal(copies.length === 0, notice === null, place);
        // A complete change keeps the earlier ticket for Undo.
        if (!isComplete) assert.match(JSON.stringify([before, copies]), /Inside/, place);
        if (disk.steps() < step) return assert.ok(step > 10, `only ${step} steps`);
      }
    });
  }
}

/** Dies right before or right after a rename to a path with this ending. */
function diesAtRename(ending: string, moment: "before" | "after"): Disk {
  let isDead = false;
  const alive = <Parameters extends unknown[]>(work: (...parameters: Parameters) => Promise<void>) =>
    async (...parameters: Parameters) => {
      if (isDead) throw new Error("The process died.");
      await work(...parameters);
    };
  return {
    write: alive(NODE_DISK.write),
    remove: alive(NODE_DISK.remove),
    makeFolder: alive(NODE_DISK.makeFolder),
    removeFolder: alive(NODE_DISK.removeFolder),
    rename: alive(async (from: string, to: string) => {
      isDead = to.endsWith(ending);
      if (isDead && moment === "before") throw new Error("The process died.");
      await NODE_DISK.rename(from, to);
    }),
  };
}

test("a recovery that completes a removal around an edit does not delete through a new link", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { root, plans, storeOn, outside } = await project();
  await assert.rejects(storeOn(diesAtRename("plan.how.md", "after")).changeAsAgent(root, PLANNER, [REMOVAL]));
  await appendFile(join(plans, "plan.how.md"), "- [ ] Mine ^cccccc\n");
  await moveOutside(plans, "tickets/plan.how/aaaaaa", outside);
  const before = await contentOf(outside);

  const { how, removals, notice } = await storeOn(NODE_DISK).snapshot(root);

  assert.deepEqual(how.items.map(({ text }) => text), ["List", "Mine"]);
  assert.equal(removals.length, 1);
  assert.match(notice!, /is now complete/);
  assert.deepEqual(await contentOf(outside), before);
});

test("a ticket change that never reached its folder is undone when the folder became a link", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { revision, root, plans, storeOn, outside } = await project();
  const dying = storeOn(diesAtRename("ticket.md", "before"));
  await assert.rejects(dying.changeAsAgent(root, PLANNER, [ticketUpdate("Theirs", revision)]));
  await rename(join(plans, "tickets/plan.how/aaaaaa"), join(plans, "old"));
  await mkdir(outside);
  await symlink(outside, join(plans, "tickets/plan.how/aaaaaa"));

  const { notice, batches } = await storeOn(NODE_DISK).snapshot(root);

  assert.match(notice!, /was undone/);
  assert.deepEqual(batches, []);
});

// ------------
// Links that stay allowed
// ------------

test("the plans folder itself can be a link, and tickets below it work", async () => {
  const { revision, root, plans, store, outside } = await project();
  await rename(plans, outside);
  await symlink(outside, plans);

  await store.changeAsUser(root, ticketUpdate("Changed", revision));

  assert.equal((await store.ticket(root, "how", "aaaaaa"))?.body, "Changed");
  assert.equal(await readFile(join(outside, "tickets/plan.how/aaaaaa/ticket.md"), "utf8"), "Changed\n");
});

test("a workspace folder that is a link works with tickets", async () => {
  const { revision, home, root, store } = await project();
  const alias = join(home, "alias");
  await symlink(root, alias);

  await store.changeAsUser(alias, ticketUpdate("Changed", revision));

  assert.equal((await store.ticket(alias, "how", "aaaaaa"))?.body, "Changed");
});
