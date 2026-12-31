import assert from "node:assert/strict";
import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import {
  appendFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { type Disk, NODE_DISK } from "../server/files.ts";
import { EMPTY_HISTORY, type History, withoutOldEntries } from "../server/history.ts";
import { PlanStore } from "../server/store.ts";
import type { Operation } from "../shared/contract.ts";

const PLANNER = { id: "agent-1", name: "Planner" };
const WHAT = "# Meals\n\n- Section ^aaaaaa\n  - Lunch ^bbbbbb\n- Other ^cccccc\n";
const HOW = "# Release\n\n- [ ] Planner ^dddddd\n  what: ^bbbbbb\n- [ ] Storage ^eeeeee\n";

const REMOVAL: Operation = { type: "remove", tree: "what", id: "aaaaaa", reason: "Not needed." };
const ACROSS: Operation[] = [
  { type: "add", tree: "what", id: "ffffff", parentId: "aaaaaa", kind: "want", text: "Soup", ticket: ticketWith("soup") },
  { type: "update", tree: "how", id: "eeeeee", changes: { what: "ffffff", ticket: ticketWith("store") }, reason: "Link." },
  { type: "move", tree: "what", id: "cccccc", parentId: "aaaaaa", index: 0, reason: "Group." },
];

function ticketWith(name: string) {
  return { body: `About ${name}\n\n![View](${name}.html)`, mockups: [{ name: `${name}.html`, html: `<p>${name}</p>` }] };
}

async function mealProject() {
  const home = await mkdtemp(join(tmpdir(), "plan-recovery-"));
  const root = join(home, "project");
  const plans = join(root, "plans");
  await mkdir(plans, { recursive: true });
  await writeFile(join(plans, "plan.what.md"), WHAT);
  await writeFile(join(plans, "plan.how.md"), HOW);
  const clock = { now: new Date("2026-01-01T12:00:00Z") };
  const storeOn = (disk: Disk, lockTimeoutMs?: number) =>
    new PlanStore({ stateDirectory: join(home, "state"), home, disk, now: () => clock.now, lockTimeoutMs });
  await storeOn(NODE_DISK).changeAsUser(root, {
    type: "update",
    tree: "what",
    id: "bbbbbb",
    changes: { ticket: ticketWith("lunch") },
  });
  return { home, root, plans, storeOn, clock };
}

/** Fails at one step. `stays` also fails every later step, as after a crash or on a full disk. */
class FailingDisk implements Disk {
  steps = 0;
  isRepaired = false;
  readonly #failAt: number;
  readonly #stays: boolean;

  constructor(failAt: number, stays: boolean) {
    this.#failAt = failAt;
    this.#stays = stays;
  }

  async write(path: string, content: Uint8Array) {
    if (this.#fails()) {
      await NODE_DISK.write(path, content.subarray(0, content.length / 2)).catch(() => undefined);
      throw new Error("The disk is full.");
    }
    await NODE_DISK.write(path, content);
  }
  async rename(from: string, to: string) {
    this.#step();
    await NODE_DISK.rename(from, to);
  }
  async remove(path: string) {
    this.#step();
    await NODE_DISK.remove(path);
  }
  async makeFolder(path: string) {
    this.#step();
    await NODE_DISK.makeFolder(path);
  }
  async removeFolder(path: string) {
    this.#step();
    await NODE_DISK.removeFolder(path);
  }

  #step(): void {
    if (this.#fails()) throw new Error("The disk is full.");
  }

  #fails(): boolean {
    this.steps++;
    return !this.isRepaired && (this.#stays ? this.steps >= this.#failAt : this.steps === this.#failAt);
  }
}

/** Every file of the plan, and what the panel shows about the changes. */
async function contentOf(store: PlanStore, root: string, plans: string): Promise<string> {
  const { changes, removals, batches } = await store.snapshot(root);
  const entries = await readdir(plans, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).toSorted();
  const files = await Promise.all(paths.map(async (path) => [path.slice(plans.length), await readFile(path, "utf8")]));
  const marks = [changes.map(({ itemId, summary }) => [itemId, summary]), removals.map(({ text }) => text), batches.length];
  return JSON.stringify([files, marks], null, 1);
}

interface Scenario {
  readonly prepare: (store: PlanStore, root: string) => Promise<void>;
  readonly change: (store: PlanStore, root: string) => Promise<void>;
}

const SCENARIOS: Record<string, Scenario> = {
  "a removal": {
    prepare: async () => undefined,
    change: (store, root) => store.changeAsAgent(root, PLANNER, [REMOVAL]),
  },
  "a change across both trees": {
    prepare: async () => undefined,
    change: (store, root) => store.changeAsAgent(root, PLANNER, ACROSS),
  },
  "a restored item": {
    prepare: (store, root) => store.changeAsAgent(root, PLANNER, [REMOVAL]),
    change: async (store, root) =>
      store.undo(root, { type: "removal", id: (await store.snapshot(root)).removals[0].id }),
  },
  "an undone call": {
    prepare: (store, root) => store.changeAsAgent(root, PLANNER, ACROSS),
    change: async (store, root) => store.undo(root, { type: "batch", id: (await store.snapshot(root)).batches[0].id }),
  },
};

/** Returns how many steps the change has, after it stopped the change at each of them. */
async function stopAtEveryStep({ prepare, change }: Scenario, stays: boolean): Promise<number> {
  for (let step = 1; ; step++) {
    const { root, plans, storeOn } = await mealProject();
    const healthy = storeOn(NODE_DISK);
    await prepare(healthy, root);
    const before = await contentOf(healthy, root, plans);
    const disk = new FailingDisk(step, stays);
    const stopped = storeOn(disk);
    const failure = await change(stopped, root).then(() => null, (error: Error) => error);

    const next = stays ? storeOn(NODE_DISK) : stopped;
    const after = await contentOf(next, root, plans);
    const state = await readdir(join(root, "..", "state"));

    assert.deepEqual(state.filter((name) => /\.tmp$|journal\./.test(name)), [], `leftovers of step ${step}`);
    if (failure !== null) assert.equal(after, before, `stopped at step ${step}`);
    else assert.notEqual(after, before, `completed although step ${step} failed`);
    if (disk.steps < step) return step - 1;
  }
}

for (const [name, scenario] of Object.entries(SCENARIOS)) {
  test(`${name} that a crash stops at any step is undone by the next start`, async (context) => {
    context.mock.method(console, "error", () => undefined);

    const steps = await stopAtEveryStep(scenario, true);

    assert.ok(steps > 15, `only ${steps} steps`);
  });

  test(`${name} that fails at any single step leaves everything as it was`, async (context) => {
    context.mock.method(console, "error", () => undefined);

    const steps = await stopAtEveryStep(scenario, false);

    assert.ok(steps > 15, `only ${steps} steps`);
  });
}

test("a failed undo of a broken change shows an error instead of an empty tree, and works later", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { root, plans, storeOn } = await mealProject();
  const before = await contentOf(storeOn(NODE_DISK), root, plans);
  const disk = new FailingDisk(10, true);
  const store = storeOn(disk);
  await assert.rejects(store.changeAsAgent(root, PLANNER, ACROSS), /disk is full/);
  await assert.rejects(store.snapshot(root), /could not be undone yet/);

  disk.isRepaired = true;

  assert.equal(await contentOf(store, root, plans), before);
});

// ------------
// Other programs
// ------------

/** Lets another program edit a file at the last moment before the store replaces it. */
function editingDisk(path: string, times: number): Disk {
  let left = times;
  return {
    ...NODE_DISK,
    async write(target, content) {
      await NODE_DISK.write(target, content);
      if (target.startsWith(path) && left-- > 0) await appendFile(path, `- Edit ${left} ^edit${left}\n`);
    },
  };
}

test("an edit by another program during a change is kept, and the change applies to it", async () => {
  const { root, plans, storeOn } = await mealProject();
  const path = join(plans, "plan.what.md");

  await storeOn(editingDisk(path, 1)).changeAsAgent(root, PLANNER, [REMOVAL]);

  assert.equal(await readFile(path, "utf8"), "# Meals\n\n- Other ^cccccc\n- Edit 0 ^edit0\n");
});

test("a change is refused when another program never stops editing", async () => {
  const { root, plans, storeOn } = await mealProject();
  const path = join(plans, "plan.what.md");

  await assert.rejects(
    storeOn(editingDisk(path, 100)).changeAsAgent(root, PLANNER, [REMOVAL]),
    /Another program keeps changing plan.what.md/,
  );

  assert.match(await readFile(path, "utf8"), /- Lunch \^bbbbbb[^]*- Edit 99 \^edit99/);
});

// ------------
// Damaged files
// ------------

test("a damaged state file is kept, and the notice stays until the user saw it and changes something", async () => {
  const { home, root, storeOn } = await mealProject();
  const store = storeOn(NODE_DISK);
  await store.changeAsAgent(root, PLANNER, [REMOVAL]);
  const state = join(home, "state");
  const name = (await readdir(state)).find((file) => /^[0-9a-f]+\.json$/.test(file))!;
  await writeFile(join(state, name), '{"version":2,"rec');

  const { notice, removals } = (await store.read(root)).snapshot;

  assert.deepEqual(removals, []);
  assert.match(notice!, /marks, Undo records, and chats of this plan were lost/);
  assert.equal(await readFile(keptPath(notice), "utf8"), '{"version":2,"rec');
  await store.changeAsAgent(root, PLANNER, [{ ...REMOVAL, id: "cccccc" }]);
  assert.equal((await storeOn(NODE_DISK).snapshot(root)).notice, notice);
  await store.changeAsUser(root, addition("gggggg"));
  assert.equal((await store.snapshot(root)).notice, null);
});

test("a damaged journal is kept with a notice", async () => {
  const { home, root, storeOn } = await mealProject();
  const store = storeOn(NODE_DISK);
  await store.changeAsAgent(root, PLANNER, [REMOVAL]);
  const state = join(home, "state");
  const name = (await readdir(state)).find((file) => /^[0-9a-f]+\.json$/.test(file))!;
  await writeFile(join(state, name.replace(".json", ".journal.applying.json")), "{");

  const { notice, removals } = await store.snapshot(root);

  assert.match(notice!, /Check both trees/);
  assert.equal(await readFile(keptPath(notice), "utf8"), "{");
  assert.equal(removals.length, 1);
});

test("a tree with bytes that are not text is reported with its line and stays unchanged", async () => {
  const { root, plans, storeOn } = await mealProject();
  const path = join(plans, "plan.what.md");
  const bytes = Buffer.from("# Meals\n\n- Caf\xe9 ^aaaaaa\n", "latin1");
  await writeFile(path, bytes);
  const store = storeOn(NODE_DISK);

  const { what } = await store.snapshot(root);

  assert.match(what.problem!, /Line 3: the text is not valid UTF-8/);
  await assert.rejects(store.changeAsUser(root, addition("gggggg")), /Cannot read plan.what.md/);
  assert.deepEqual(await readFile(path), bytes);
});

// ------------
// Edits after a crash
// ------------

function addition(id: string): Operation {
  return { type: "add", tree: "what", id, parentId: null, kind: "want", text: "New" };
}

function keptPath(notice: string | null): string {
  return notice!.match(/ is at (\S+)\.$/m)![1];
}

/** Dies right after or right before it replaces the file. */
function dyingDisk(path: string, moment: "after" | "before"): Disk {
  let isDead = false;
  const rejectDead = () => {
    if (isDead) throw new Error("The process died.");
  };
  return {
    async write(target, content) {
      rejectDead();
      await NODE_DISK.write(target, content);
    },
    async rename(from, to) {
      isDead ||= to === path && moment === "before";
      rejectDead();
      await NODE_DISK.rename(from, to);
      isDead ||= to === path;
    },
    async remove(target) {
      rejectDead();
      await NODE_DISK.remove(target);
    },
    async makeFolder(target) {
      rejectDead();
      await NODE_DISK.makeFolder(target);
    },
    async removeFolder(target) {
      rejectDead();
      await NODE_DISK.removeFolder(target);
    },
  };
}

/** A removal that died around the write of the What tree, and a later edit of that file by the user. */
async function editedAfterCrash(moment: "after" | "before") {
  const project = await mealProject();
  const path = join(project.plans, "plan.what.md");
  await assert.rejects(project.storeOn(dyingDisk(path, moment)).changeAsAgent(project.root, PLANNER, [REMOVAL]));
  await appendFile(path, "- Mine ^gggggg\n");
  return { ...project, path };
}

test("an item that an interrupted removal took away can be restored after the user edited the file", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { root, plans, storeOn, path } = await editedAfterCrash("after");
  const store = storeOn(NODE_DISK);

  const { notice, removals } = await store.snapshot(root);

  assert.equal(await readFile(path, "utf8"), "# Meals\n\n- Other ^cccccc\n- Mine ^gggggg\n");
  assert.match(notice!, /plan\.what\.md was edited before it could finish/);
  assert.match(await readFile(keptPath(notice), "utf8"), /- Section \^aaaaaa\n {2}- Lunch \^bbbbbb/);
  assert.match(await readFile(keptPath(notice), "utf8"), /<p>lunch<\/p>/);
  assert.equal((await storeOn(NODE_DISK).snapshot(root)).notice, notice);
  await store.undo(root, { type: "removal", id: removals[0].id });
  assert.equal(
    await readFile(path, "utf8"),
    "# Meals\n\n- Section ^aaaaaa\n  - Lunch ^bbbbbb\n- Other ^cccccc\n- Mine ^gggggg\n",
  );
  assert.equal(
    await readFile(join(plans, "tickets", "plan.what", "bbbbbb", "lunch.html"), "utf8"),
    "<p>lunch</p>",
  );
});

test("a removal that stopped before it wrote the tree is undone around the user's later edit", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { root, storeOn, path } = await editedAfterCrash("before");

  const { notice, removals, what } = await storeOn(NODE_DISK).snapshot(root);

  assert.equal(await readFile(path, "utf8"), `${WHAT}- Mine ^gggggg\n`);
  assert.deepEqual(removals, []);
  assert.equal(what.items[1].ticket?.mockups[0].html, "<p>lunch</p>");
  assert.match(notice!, /plan\.what\.md was edited before it could finish.*was undone/);
});

test("a recovery that is itself stopped at any step ends in the same way", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const stopRecoveryAt = async (step: number) => {
    const { root, plans, storeOn } = await editedAfterCrash("after");
    const disk = new FailingDisk(step, true);
    await storeOn(disk).snapshot(root).catch(() => undefined);
    const store = storeOn(NODE_DISK);
    const content = await contentOf(store, root, plans);
    const { notice } = await store.snapshot(root);
    assert.match(notice!, /^A change to the plan was interrupted.*is now complete/, `stopped at step ${step}`);
    return { content, steps: disk.steps };
  };
  const { content: expected } = await stopRecoveryAt(1000);

  for (let step = 1; ; step++) {
    const stopped = await stopRecoveryAt(step);
    assert.equal(stopped.content, expected, `stopped at step ${step}`);
    if (stopped.steps < step) return assert.ok(step > 15, `only ${step} steps`);
  }
});

test("an edit after a crash at any step survives, and the removed item is never lost", async (context) => {
  context.mock.method(console, "error", () => undefined);
  for (let step = 1; ; step++) {
    const { root, plans, storeOn } = await mealProject();
    const disk = new FailingDisk(step, true);
    await storeOn(disk).changeAsAgent(root, PLANNER, [REMOVAL]).catch(() => undefined);
    await appendFile(join(plans, "plan.what.md"), "- Mine ^gggggg\n");

    const { what, removals } = await storeOn(NODE_DISK).snapshot(root);

    const present = [...what.items.map(({ text }) => text), ...removals.map(({ text }) => text)];
    assert.deepEqual(present.filter((text) => text !== "Lunch").toSorted(), ["Mine", "Other", "Section"], `step ${step}`);
    if (disk.steps < step) return assert.ok(step > 15, `only ${step} steps`);
  }
});

test("an edit after a recovery that stopped at any step never loses the item and never doubles it", async (context) => {
  context.mock.method(console, "error", () => undefined);
  for (let step = 1; ; step++) {
    const { root, plans, storeOn } = await mealProject();
    const path = join(plans, "plan.what.md");
    // The death after the How tree leaves both trees changed, and the state file unchanged.
    const dying = storeOn(dyingDisk(join(plans, "plan.how.md"), "after"));
    await assert.rejects(dying.changeAsAgent(root, PLANNER, [REMOVAL]));
    const disk = new FailingDisk(step, true);
    await storeOn(disk).snapshot(root).catch(() => undefined);
    await appendFile(path, "- Mine ^gggggg\n");

    const { what, how, removals } = await storeOn(NODE_DISK).snapshot(root);

    const isRemoved = removals.length === 1;
    const place = `recovery stopped at step ${step}`;
    assert.equal(await readFile(path, "utf8"), `${isRemoved ? "# Meals\n\n- Other ^cccccc\n" : WHAT}- Mine ^gggggg\n`, place);
    assert.equal(how.items[0].what, isRemoved ? null : "bbbbbb", place);
    assert.deepEqual((await readdir(plans, { recursive: true })).filter((name) => name.endsWith(".tmp")), [], place);
    assert.equal(what.items.find(({ id }) => id === "bbbbbb")?.ticket?.body ?? null, isRemoved ? null : ticketWith("lunch").body, place);
    if (disk.steps < step) return assert.ok(step > 10, `only ${step} steps`);
  }
});

test("a change that applies to an edit on a second try shows no notice", async () => {
  const { root, plans, storeOn } = await mealProject();
  const store = storeOn(editingDisk(join(plans, "plan.what.md"), 1));

  await store.changeAsAgent(root, PLANNER, [REMOVAL]);

  assert.equal((await store.snapshot(root)).notice, null);
});

test("the notice goes away only after the user could see it, and the kept file 30 days later", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { root, storeOn, clock } = await editedAfterCrash("after");
  const store = storeOn(NODE_DISK);
  await store.changeAsUser(root, addition("hhhhhh"));
  await store.snapshot(root);
  await store.changeAsUser(root, addition("llllll"));
  const { notice } = (await store.read(root)).snapshot;
  const path = keptPath(notice);

  await store.changeAsUser(root, addition("iiiiii"));

  assert.equal((await store.snapshot(root)).notice, null);
  clock.now = new Date("2026-01-31T11:00:00Z");
  await store.changeAsUser(root, addition("jjjjjj"));
  assert.ok((await lstat(path)).isFile());
  clock.now = new Date("2026-01-31T13:00:00Z");
  await store.changeAsUser(root, addition("kkkkkk"));
  await assert.rejects(lstat(path), /ENOENT/);
});

test("two problems at the same time both show a notice", async (context) => {
  context.mock.method(console, "error", () => undefined);
  const { home, root, storeOn } = await editedAfterCrash("before");
  const state = join(home, "state");
  const name = (await readdir(state)).find((file) => /^[0-9a-f]+\.json$/.test(file));
  await writeFile(join(state, name ?? "missing"), "{");

  const { notice } = await storeOn(NODE_DISK).snapshot(root);

  assert.match(notice!, /plan\.what\.md was edited/);
  assert.match(notice!, /marks, Undo records, and chats of this plan were lost/);
});

// ------------
// Links to tree files
// ------------

async function linkedProject() {
  const project = await mealProject();
  const target = join(project.home, "shared", "meals.md");
  const link = join(project.plans, "plan.what.md");
  await mkdir(dirname(target));
  await rename(link, target);
  await symlink(target, link);
  return { ...project, target, link };
}

test("a tree file that is a link is read, and a change writes the target and keeps the link", async () => {
  const { root, storeOn, target, link } = await linkedProject();
  const moves: string[][] = [];
  const store = storeOn({
    ...NODE_DISK,
    async rename(from, to) {
      moves.push([dirname(from), to]);
      await NODE_DISK.rename(from, to);
    },
  });

  await store.changeAsUser(root, addition("gggggg"));

  assert.equal(await readFile(target, "utf8"), `${WHAT}- New ^gggggg\n`);
  assert.ok((await lstat(link)).isSymbolicLink());
  assert.ok(moves.some(([folder, to]) => folder === dirname(to) && to.endsWith("shared/meals.md")));
  assert.equal((await store.snapshot(root)).what.items.length, 4);
});

test("an edit of the target and a new target both show at the next read", async () => {
  const { home, root, storeOn, target, link } = await linkedProject();
  const store = storeOn(NODE_DISK);
  await store.snapshot(root);
  await appendFile(target, "- Edited ^gggggg\n");
  assert.equal((await store.snapshot(root)).what.items.length, 4);
  await writeFile(join(home, "shared", "other.md"), "# Other\n");
  await unlink(link);

  await symlink("../../shared/other.md", link);

  assert.equal((await store.snapshot(root)).what.title, "Other");
});

test("a change of a linked tree that a crash stops at any step is undone in the target", async (context) => {
  context.mock.method(console, "error", () => undefined);
  for (let step = 1; ; step++) {
    const { root, storeOn, target, link } = await linkedProject();
    const disk = new FailingDisk(step, true);
    const failure: Error | null = await storeOn(disk)
      .changeAsAgent(root, PLANNER, [REMOVAL])
      .then(() => null, (error: Error) => error);

    await storeOn(NODE_DISK).snapshot(root);

    const expected: string = failure === null ? "# Meals\n\n- Other ^cccccc\n" : WHAT;
    assert.equal(await readFile(target, "utf8"), expected, `stopped at step ${step}`);
    assert.ok((await lstat(link)).isSymbolicLink());
    assert.deepEqual(await readdir(dirname(target)), ["meals.md"]);
    if (disk.steps < step) return assert.ok(step > 15, `only ${step} steps`);
  }
});

test("a link to a missing file is a problem, not an empty tree", async () => {
  const { root, storeOn, target, link } = await linkedProject();
  await unlink(target);
  const store = storeOn(NODE_DISK);

  const { what } = await store.snapshot(root);

  assert.match(what.problem!, /link to a missing file/);
  await assert.rejects(store.changeAsUser(root, addition("gggggg")), /Cannot read plan.what.md/);
  assert.ok((await lstat(link)).isSymbolicLink());
});

// ------------
// Other Paseo processes
// ------------

function startOther(context: { after(clean: () => void): void }, ...parameters: string[]): ChildProcess {
  const other = fork(join(import.meta.dirname, "other-process.ts"), parameters, {
    execArgv: ["--experimental-strip-types", "--no-warnings"],
  });
  context.after(() => other.kill("SIGKILL"));
  return other;
}

test("a read waits for the change of another live process instead of undoing it", async (context) => {
  const { home, root, plans, storeOn } = await mealProject();
  const other = startOther(context, "pause", home, "x");
  await once(other, "message");

  const reading = storeOn(NODE_DISK).snapshot(root);
  setTimeout(() => other.send("continue"), 300);

  const { what, how, removals, notice } = await reading;
  assert.deepEqual(what.items.map(({ text }) => text), ["Other"]);
  assert.deepEqual(how.items.map(({ text }) => text), ["Planner", "Storage", "From the other process"]);
  assert.deepEqual([removals.length, notice], [1, null]);
  assert.match(await readFile(join(plans, "plan.how.md"), "utf8"), /From the other process/);
});

test("a process that was killed inside a change blocks nobody, and its change is undone once", async (context) => {
  const { home, root, plans, storeOn } = await mealProject();
  const other = startOther(context, "pause", home, "x");
  await once(other, "message");
  const waiting = [storeOn(NODE_DISK), storeOn(NODE_DISK), storeOn(NODE_DISK)].map((store, index) =>
    store.changeAsUser(root, addition(`waiter${index}`)),
  );
  other.kill("SIGKILL");
  await once(other, "exit");

  await Promise.all(waiting);

  const what = await readFile(join(plans, "plan.what.md"), "utf8");
  assert.ok(what.startsWith(WHAT));
  assert.deepEqual([...what.matchAll(/\^(waiter\d)/g)].map(([, id]) => id).toSorted(), ["waiter0", "waiter1", "waiter2"]);
  assert.equal(await readFile(join(plans, "plan.how.md"), "utf8"), HOW);
});

test("a change is refused with a sentence when another process does not finish", async (context) => {
  const { home, root, storeOn } = await mealProject();
  const other = startOther(context, "pause", home, "x");
  await once(other, "message");

  await assert.rejects(
    storeOn(NODE_DISK, 200).changeAsUser(root, addition("gggggg")),
    /Another Paseo process is still changing this plan/,
  );
});

test("the changes of several processes at once all arrive", async (context) => {
  const { home, root, storeOn } = await mealProject();
  const others = ["left", "mid", "right"].map((prefix) => startOther(context, "add", home, prefix));

  const codes = await Promise.all(others.map((other) => once(other, "exit").then(([code]) => code)));

  const { what, how, changes } = await storeOn(NODE_DISK).snapshot(root);
  assert.deepEqual(codes, [0, 0, 0]);
  assert.deepEqual([what.items.length, how.items.length, changes.length], [3 + 45, 2 + 45, 90]);
});

test("temporary files of a dead process go away, and those of a live one stay", async (context) => {
  const { home, root, storeOn } = await mealProject();
  const state = join(home, "state");
  const name = (await readdir(state)).find((file) => file.endsWith(".lock"))!.replace(".lock", "");
  const leftovers = [`${name}.json.abc123.tmp`, `${name}.journal.staging.json.abc123.tmp`];
  await Promise.all(leftovers.map((file) => writeFile(join(state, file), "{")));
  const foreign = "0123456789abcdef.json.abc123.tmp";
  await writeFile(join(state, foreign), "{");
  const other = startOther(context, "pause", home, "x");
  await once(other, "message");
  await writeFile(join(state, leftovers[0]), "live");
  await assert.rejects(storeOn(NODE_DISK, 100).snapshot(root), /Another Paseo process/);
  assert.equal(await readFile(join(state, leftovers[0]), "utf8"), "live");
  other.kill("SIGKILL");
  await once(other, "exit");

  await storeOn(NODE_DISK).snapshot(root);

  assert.deepEqual((await readdir(state)).filter((file) => file.endsWith(".tmp")), [foreign]);
});

// ------------
// Old records
// ------------

function removalAt(removedAt: string, seen: boolean): History["removals"][number] {
  const place = { path: [], parentText: null, preceding: [], following: [] };
  const item = { id: "aaaaaa", parentId: null, kind: "want", text: "A", answer: "", note: "", done: false } as const;
  return {
    id: removedAt,
    tree: "what",
    items: [{ ...item, what: null, waits: [], ticket: null }],
    place,
    links: [],
    records: [],
    reason: "",
    author: "Planner",
    removedAt,
    seen,
  };
}

test("removals stay for 30 days, and longer when they are unseen or among the latest 200", () => {
  const now = new Date("2026-06-01T00:00:00.000Z");
  const recent = Array.from({ length: 150 }, () => removalAt("2026-05-20T00:00:00.000Z", true));
  const older = Array.from({ length: 50 }, () => removalAt("2026-02-01T00:00:00.000Z", true));
  const oldest = removalAt("2026-01-01T00:00:00.000Z", true);
  const oldestUnseen = removalAt("2026-01-02T00:00:00.000Z", false);
  const removals = [oldest, oldestUnseen, ...older, ...recent];

  const kept = withoutOldEntries({ ...EMPTY_HISTORY, removals }, now).removals;

  assert.deepEqual(kept, [oldestUnseen, ...older, ...recent]);
});

test("more than 200 seen removals of the last 30 days all stay", () => {
  const now = new Date("2026-06-01T00:00:00.000Z");
  const removals = Array.from({ length: 250 }, () => removalAt("2026-05-20T00:00:00.000Z", true));

  assert.equal(withoutOldEntries({ ...EMPTY_HISTORY, removals }, now).removals.length, 250);
});
