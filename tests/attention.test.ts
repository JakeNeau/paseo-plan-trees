import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { isTabShown, newlySeen } from "../client/attention.ts";
import type { Change, Removal, Snapshot, Tree } from "../shared/contract.ts";

const LOOKING = { isAppInFront: true, isTabShown: true, isCardShown: true };
const DIETS = { tree: "what", itemId: "diets" } as const;
const NOTHING_SENT: ReadonlySet<string> = new Set();

function tree(kind: Tree["kind"]): Tree {
  return { kind, title: "Plan", intro: "", items: [], openQuestions: 0, steps: {}, problem: null };
}

function change(id: string): Change {
  return {
    id,
    tree: "what",
    itemId: "diets",
    seen: false,
    added: false,
    summary: [],
    reasons: [],
    author: "Planner",
    changedAt: "2026-01-01T12:00:00Z",
    undoProblem: null,
  };
}

function removal(id: string): Removal {
  return {
    id,
    tree: "what",
    parentId: "diets",
    text: "Gone",
    inside: 0,
    reason: "Not needed.",
    author: "Planner",
    removedAt: "2026-01-01T12:00:00Z",
    seen: false,
  };
}

function snapshot(changes: Change[], removals: Removal[] = []): Snapshot {
  return {
    folder: "/project/plan-trees",
    what: tree("what"),
    how: tree("how"),
    changes,
    removals,
    batches: [],
    chats: [],
    notice: null,
  };
}

test("a change keeps its mark while another app has the focus", () => {
  const seen = newlySeen(snapshot([change("new")]), DIETS, { ...LOOKING, isAppInFront: false }, NOTHING_SENT);

  assert.equal(seen, null);
});

test("a change that arrived while the user was away is seen when the focus returns", () => {
  const read = snapshot([change("new")], [removal("gone")]);

  const whileAway = newlySeen(read, DIETS, { ...LOOKING, isAppInFront: false }, NOTHING_SENT);
  const afterReturn = newlySeen(read, DIETS, LOOKING, NOTHING_SENT);

  assert.equal(whileAway, null);
  assert.deepEqual(afterReturn, { changeIds: ["new"], removalIds: ["gone"] });
});

test("a change keeps its mark while its tab or its card is out of sight", () => {
  const read = snapshot([change("new")]);

  assert.equal(newlySeen(read, DIETS, { ...LOOKING, isTabShown: false }, NOTHING_SENT), null);
  assert.equal(newlySeen(read, DIETS, { ...LOOKING, isCardShown: false }, NOTHING_SENT), null);
});

test("a change that was already sent is not sent again", () => {
  const sent = new Set(["first", "gone"]);

  assert.equal(newlySeen(snapshot([change("first")], [removal("gone")]), DIETS, LOOKING, sent), null);
  assert.deepEqual(newlySeen(snapshot([change("first"), change("second")]), DIETS, LOOKING, sent), {
    changeIds: ["second"],
    removalIds: [],
  });
});

function layoutTab(id: string, paneId: string | null): PluginWorkspaceLayoutState["tabs"][number] {
  return { id, paneId, panelId: "plan-trees/plan", params: {}, locations: ["workspace"], title: id, modified: false };
}

const MAIN = { id: "main", kind: "main", tabIds: ["plan", "agent"], activeTabId: "plan" } as const;
const EXPLORER = { id: "explorer", kind: "explorer", tabIds: ["files"], activeTabId: "files" } as const;
const BOTH_PANES: PluginWorkspaceLayoutState = {
  panes: [MAIN, EXPLORER],
  tabs: [layoutTab("plan", "main"), layoutTab("agent", "main"), layoutTab("files", "explorer")],
  focusedPaneId: "main",
  focusedTabId: "plan",
  explorer: { visible: true },
};

test("only the active tab of a visible pane is shown, also when another pane has the focus", () => {
  assert.equal(isTabShown(BOTH_PANES, "plan", false), true);
  assert.equal(isTabShown(BOTH_PANES, "files", false), true);
  assert.equal(isTabShown(BOTH_PANES, "agent", false), false);
});

test("on a phone, the Explorer or a tab on top hides the panes below", () => {
  const withTabOnTop: PluginWorkspaceLayoutState = {
    ...BOTH_PANES,
    tabs: [...BOTH_PANES.tabs, layoutTab("ticket", null)],
    focusedTabId: "ticket",
    explorer: { visible: false },
  };

  assert.equal(isTabShown(BOTH_PANES, "plan", true), false);
  assert.equal(isTabShown(BOTH_PANES, "files", true), true);
  assert.equal(isTabShown(withTabOnTop, "plan", true), false);
  assert.equal(isTabShown(withTabOnTop, "ticket", true), true);
});
