import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { PlanStore } from "../server/store.ts";
import type { Operation } from "../shared/contract.ts";

const AGENT = { id: "agent-1", name: "Planner" };
const LUNCH: Operation = { type: "add", tree: "what", id: "aaaaaa", parentId: null, kind: "want", text: "Lunch" };

async function repository() {
  const home = await mkdtemp(join(tmpdir(), "plan-local-"));
  const root = join(home, "project");
  await mkdir(root);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      encoding: "utf8",
    });
  git("init", "--quiet");
  return { home, root, git, store: new PlanStore({ home }) };
}

test("a new checkout has no marks, although the plan was marked where an agent changed it", async () => {
  const { home, root, git, store } = await repository();
  await store.changeAsAgent(root, AGENT, [LUNCH]);
  git("add", "--all");
  git("commit", "--quiet", "--no-gpg-sign", "--message", "Plan");
  git("clone", "--quiet", root, join(home, "clone"));

  const original = await store.snapshot(root);
  const clone = await store.snapshot(join(home, "clone"));

  assert.deepEqual(original.changes.map(({ itemId }) => itemId), ["aaaaaa"]);
  assert.deepEqual(clone.what.items.map(({ text }) => text), ["Lunch"]);
  assert.deepEqual(clone.changes, []);
});

test("Git sees the plan, and none of the local files", async () => {
  const { root, git, store } = await repository();

  await store.changeAsAgent(root, AGENT, [LUNCH]);

  assert.equal(git("status", "--porcelain", "--untracked-files=all"), "?? plan-trees/plan.what.md\n");
});

test("looking at a project without a plan creates nothing", async () => {
  const { root, store } = await repository();

  await store.read(root);

  assert.deepEqual(await readdir(root), [".git"]);
});

test("a local folder that Git tracks is refused, so a committed journal writes nothing", async () => {
  const { home, root, git, store } = await repository();
  const local = join(root, "plan-trees", ".local");
  const target = join(home, "outside.txt");
  const entry = { path: target, name: "outside.txt", realBelow: null, before: "aGk=", after: null };
  await mkdir(local, { recursive: true });
  await writeFile(join(local, "paseo.journal.applying.json"), JSON.stringify({ id: "a", entries: [entry] }));
  await cp(join(root, "plan-trees"), join(home, "untracked", "plan-trees"), { recursive: true });
  git("add", "--all");

  await assert.rejects(store.read(root), /Git tracks \.local/);

  assert.deepEqual((await readdir(home)).toSorted(), ["project", "untracked"]);
  // the same journal does write when it is this computer's own, so the refusal is what stopped it
  await store.read(join(home, "untracked"));
  assert.deepEqual((await readdir(home)).toSorted(), ["outside.txt", "project", "untracked"]);
});

// ------------
// Other programs
// ------------

test("another program that holds the lock of the file format keeps the plugin out until it closes the lock", async () => {
  const { home, root } = await repository();
  const plan = join(root, "plan-trees");
  await mkdir(join(plan, ".local"), { recursive: true });
  const other = new DatabaseSync(join(plan, ".local", "lock"));
  other.exec("BEGIN EXCLUSIVE");
  await writeFile(join(plan, "plan.what.md"), "# Meals\n\n- Lunch ^aaaaaa\n");
  const store = new PlanStore({ home, lockTimeoutMs: 50 });

  await assert.rejects(store.snapshot(root), /Another program is still changing this plan/);
  other.close();

  const { what, changes } = await store.snapshot(root);
  assert.deepEqual(what.items.map(({ text }) => text), ["Lunch"]);
  assert.deepEqual(changes, []);
});

test("the local files of another program stay unchanged, also temporary ones", async () => {
  const { root, store } = await repository();
  await store.changeAsAgent(root, AGENT, [LUNCH]);
  const local = join(root, "plan-trees", ".local");
  await writeFile(join(local, "other.json.abc123.tmp"), "theirs");
  await writeFile(join(local, "paseo.json.abc123.tmp"), "left by a crash");

  await store.snapshot(root);

  assert.deepEqual((await readdir(local)).toSorted(), [".gitignore", "lock", "other.json.abc123.tmp", "paseo.json"]);
  assert.equal(await readFile(join(local, "other.json.abc123.tmp"), "utf8"), "theirs");
});
