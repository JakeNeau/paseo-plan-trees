import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PlanStore } from "../server/store.ts";
import type { Operation } from "../shared/contract.ts";

const PLAN = "# Meals\n";
const AGENT = { id: "agent-1", name: "Planner" };

/** A key that ends with a slash is an empty folder. */
async function homeWith(files: Record<string, string>) {
  const home = await mkdtemp(join(tmpdir(), "plan-places-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(home, path, path.endsWith("/") ? "." : ".."), { recursive: true });
    if (!path.endsWith("/")) await writeFile(join(home, path), content);
  }
  const store = new PlanStore({ home });
  return { at: (path: string) => join(home, path), store };
}

function want(id: string, text: string): Operation {
  return { type: "add", tree: "what", id, parentId: null, kind: "want", text };
}

test("a workspace uses the plan of a repository around its own, through folders that are not repositories", async () => {
  const { at, store } = await homeWith({
    "outer/.git/": "",
    "outer/plan-trees/plan.what.md": PLAN,
    "outer/group/code/.git": "gitdir: elsewhere\n",
    "outer/group/code/src/": "",
  });

  const { snapshot, newPlanFolders } = await store.read(at("outer/group/code/src"));

  assert.equal(snapshot.folder, at("outer/plan-trees"));
  assert.deepEqual(newPlanFolders, []);
  assert.equal(await store.hasPlans(at("outer/group/code/src")), true);
});

test("the nearest plan wins", async () => {
  const { at, store } = await homeWith({
    "outer/.git/": "",
    "outer/plan-trees/plan.what.md": PLAN,
    "outer/code/.git/": "",
    "outer/code/plan-trees/plan.how.md": "# Release\n",
  });

  assert.equal((await store.snapshot(at("outer/code"))).folder, at("outer/code/plan-trees"));
});

test("the search ends where the folder above is not inside a repository, also from a worktree", async () => {
  const { at, store } = await homeWith({
    "work/plan-trees/plan.what.md": PLAN,
    "work/code/.git": "gitdir: elsewhere\n",
    "work/code/src/": "",
  });

  const { snapshot, newPlanFolders } = await store.read(at("work/code/src"));

  assert.equal(snapshot.folder, at("work/code/plan-trees"));
  assert.deepEqual(newPlanFolders, [at("work/code/plan-trees"), at("work/code/src/plan-trees")]);
});

test("outside a repository, only the workspace folder counts", async () => {
  const { at, store } = await homeWith({ "work/plan-trees/plan.what.md": PLAN, "work/notes/": "" });

  const { snapshot, newPlanFolders } = await store.read(at("work/notes"));

  assert.equal(snapshot.folder, at("work/notes/plan-trees"));
  assert.deepEqual(newPlanFolders, [at("work/notes/plan-trees")]);
});

test("a home directory that is a repository does not count", async () => {
  const { at, store } = await homeWith({ ".git/": "", "plan-trees/plan.what.md": PLAN, "code/.git/": "" });

  assert.equal((await store.snapshot(at("code"))).folder, at("code/plan-trees"));
});

test("a plan further up is used although a nearer folder holds ignored trees", async () => {
  const { at, store } = await homeWith({
    "outer/.git/": "",
    "outer/plan-trees/plan.what.md": PLAN,
    "outer/code/.git/": "",
    "outer/code/plan-trees/old.what.md": "# Old\n",
  });

  assert.equal((await store.snapshot(at("outer/code"))).folder, at("outer/plan-trees"));
});

test("a new plan goes beside ignored trees, and leaves them unchanged", async () => {
  const { at, store } = await homeWith({
    "outer/.git/": "",
    "outer/plan-trees/meals.what.md": "# Old\n",
    "outer/code/.git/": "",
  });

  await store.changeAsUser(at("outer/code"), want("aaaaaa", "Dinner"));

  assert.equal(await readFile(at("outer/plan-trees/plan.what.md"), "utf8"), "# What I want\n\n- Dinner ^aaaaaa\n");
  assert.equal(await readFile(at("outer/plan-trees/meals.what.md"), "utf8"), "# Old\n");
});

test("an agent creates a new plan in the outermost repository", async () => {
  const { at, store } = await homeWith({ "outer/.git/": "", "outer/code/.git/": "" });

  await store.changeAsAgent(at("outer/code"), AGENT, [want("aaaaaa", "Dinner")]);

  assert.equal(await readFile(at("outer/plan-trees/plan.what.md"), "utf8"), "# What I want\n\n- Dinner ^aaaaaa\n");
});

test("the first item goes in the folder that the user chose, and a change right after it follows", async () => {
  const { at, store } = await homeWith({ "outer/.git/": "", "outer/code/.git/": "" });
  const { newPlanFolders } = await store.read(at("outer/code"));

  await Promise.all([
    store.changeAsUser(at("outer/code"), want("aaaaaa", "Lunch"), newPlanFolders[1]),
    store.changeAsAgent(at("outer/code"), AGENT, [want("bbbbbb", "Dinner")]),
  ]);

  assert.deepEqual(newPlanFolders, [at("outer/plan-trees"), at("outer/code/plan-trees")]);
  assert.equal(
    await readFile(at("outer/code/plan-trees/plan.what.md"), "utf8"),
    "# What I want\n\n- Lunch ^aaaaaa\n- Dinner ^bbbbbb\n",
  );
});

test("a choice has no effect once a plan exists", async () => {
  const { at, store } = await homeWith({
    "outer/.git/": "",
    "outer/plan-trees/plan.what.md": PLAN,
    "outer/code/.git/": "",
  });

  await store.changeAsUser(at("outer/code"), want("aaaaaa", "Lunch"), at("outer/code/plan-trees"));

  assert.equal(await readFile(at("outer/plan-trees/plan.what.md"), "utf8"), "# Meals\n\n- Lunch ^aaaaaa\n");
});

test("a folder that was not offered is refused", async () => {
  const { at, store } = await homeWith({ "code/.git/": "", "other/": "" });

  const change = store.changeAsUser(at("code"), want("aaaaaa", "Lunch"), at("other/plan-trees"));

  await assert.rejects(change, /cannot go in this folder/);
});
