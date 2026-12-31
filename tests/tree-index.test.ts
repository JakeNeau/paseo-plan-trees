import assert from "node:assert/strict";
import { test } from "node:test";
import { absenceOf } from "../client/absence.ts";
import { obstacleTo } from "../client/drafts.ts";
import { matchesOf } from "../client/matches.ts";
import { marksOf, nextUnseen, type Place, unseenIds } from "../client/marks.ts";
import { indexTree, sectionAt, summaryOf } from "../client/tree-index.ts";
import type { Change, Item, Removal, Snapshot, Tree } from "../shared/contract.ts";

function item(id: string, fields: Partial<Item> = {}): Item {
  return {
    id,
    parentId: null,
    kind: "want",
    text: id,
    answer: "",
    note: "",
    done: false,
    what: null,
    waits: [],
    ticket: null,
    ...fields,
  };
}

function tree(kind: Tree["kind"], items: Item[], steps: Tree["steps"] = {}): Tree {
  return { kind, title: "Plan", intro: "", items, openQuestions: 0, steps, problem: null };
}

function unseenChange(treeKind: Tree["kind"], itemId: string): Change {
  return {
    tree: treeKind,
    itemId,
    seen: false,
    added: false,
    summary: [],
    reasons: [],
    author: "Planner",
    id: `${treeKind}-${itemId}`,
    changedAt: "2026-01-01T12:00:00Z",
    undoProblem: null,
  };
}

function unseenRemoval(treeKind: Tree["kind"], parentId: string | null): Removal {
  return {
    id: "removal",
    tree: treeKind,
    parentId,
    text: "Gone",
    inside: 0,
    reason: "Not needed.",
    author: "Planner",
    removedAt: "2026-01-01T12:00:00Z",
    seen: false,
  };
}

function snapshot(fields: Partial<Snapshot>): Snapshot {
  return {
    folder: "/project/plan-trees",
    what: tree("what", []),
    how: tree("how", []),
    changes: [],
    removals: [],
    batch: null,
    notice: null,
    ...fields,
  };
}

test("an open question keeps its color when it contains items, and any other section is neutral", () => {
  const index = indexTree(
    tree("what", [
      item("diets"),
      item("conflict", { parentId: "diets", kind: "question" }),
      item("record", { parentId: "conflict" }),
    ]),
  );

  assert.deepEqual([index.isNeutral("conflict"), index.stateOf("conflict")], [false, "open"]);
  assert.equal(index.isNeutral("diets"), true);
});

test("a question inside a not included item is not included and does not count as open", () => {
  const index = indexTree(
    tree("what", [
      item("shop"),
      item("order", { parentId: "shop", kind: "excluded" }),
      item("store", { parentId: "order", kind: "question" }),
    ]),
  );

  assert.equal(index.stateOf("store"), "excluded");
  assert.equal(index.openQuestionsIn("shop"), 0);
});

test("a search finds words in the text, answer, note, and ticket summary, but not in the rest of a ticket", () => {
  const ticket = { body: "## Summary\n\nPeanut rule\n\n## Background\n\nPeanut history secret", mockups: [], revision: "r1" };
  const index = indexTree(
    tree("what", [
      item("by-text", { text: "Peanut warning" }),
      item("by-answer", { answer: "Hide the peanut" }),
      item("by-note", { note: "A PEANUT note" }),
      item("by-summary", { ticket }),
      item("other"),
    ]),
  );

  assert.deepEqual(index.matching("peanut").map(({ id }) => id), ["by-text", "by-answer", "by-note", "by-summary"]);
  assert.deepEqual(index.matching("secret"), []);
  assert.deepEqual(index.matching("  "), []);
});

test("a search needs every word, in any order", () => {
  const index = indexTree(tree("what", [item("a", { text: "Swap two dinners" }), item("b", { text: "Two lists" })]));

  assert.deepEqual(index.matching("dinners two").map(({ id }) => id), ["a"]);
});

test("a section that is gone shows the top, and one that became empty shows its container", () => {
  const index = indexTree(tree("what", [item("week"), item("swap", { parentId: "week" })]));

  assert.equal(sectionAt(index, "week"), "week");
  assert.equal(sectionAt(index, "swap"), "week");
  assert.equal(sectionAt(index, "removed"), null);
});

test("an item without a ticket has no summary", () => {
  assert.equal(summaryOf(item("a")), null);
});

test("a change marks its item, and every container of it up to the tree", () => {
  const what = tree("what", [item("week"), item("swap", { parentId: "week" }), item("other")]);

  const marks = marksOf(snapshot({ what, changes: [unseenChange("what", "swap")] }), indexTree(what));

  assert.deepEqual([...marks.unseen], ["swap"]);
  assert.deepEqual([...marks.containing], [null, "week"]);
});

test("a removed item marks the item that contained it", () => {
  const what = tree("what", [item("week")]);

  const marks = marksOf(snapshot({ what, removals: [unseenRemoval("what", "week")] }), indexTree(what));

  assert.deepEqual([...marks.unseen], ["week"]);
});

test("a change that the user has looked at leaves no mark", () => {
  const what = tree("what", [item("week")]);

  const marks = marksOf(snapshot({ what, changes: [{ ...unseenChange("what", "week"), seen: true }] }), indexTree(what));

  assert.deepEqual([...marks.unseen], []);
});

test("Show next reaches every item that the user has not looked at, first in this tree and then in the other", () => {
  const what = tree("what", [item("a"), item("b", { parentId: "a" }), item("c")]);
  const how = tree("how", [item("s", { kind: "step" }), item("t", { kind: "step" })]);
  const indexes = { what: indexTree(what), how: indexTree(how) };
  let state = snapshot({
    what,
    how,
    changes: [unseenChange("what", "c"), unseenChange("what", "a"), unseenChange("how", "t")],
    removals: [unseenRemoval("how", null)],
  });
  const showNext = (current: Place): Place | null => {
    const next = nextUnseen(indexes, { what: marksOf(state, indexes.what), how: marksOf(state, indexes.how) }, current);
    state = {
      ...state,
      changes: state.changes.filter((change) => change.tree !== next?.tree || change.itemId !== next.itemId),
      removals: state.removals.filter((removal) => removal.tree !== next?.tree || removal.parentId !== next.itemId),
    };
    return next;
  };

  const first = showNext({ tree: "what", itemId: "b" });
  const second = showNext(first!);
  const third = showNext(second!);
  const fourth = showNext(third!);
  const fifth = showNext(fourth!);

  assert.deepEqual([first, second, third, fourth, fifth], [
    { tree: "what", itemId: "c" },
    { tree: "what", itemId: "a" },
    { tree: "how", itemId: null },
    { tree: "how", itemId: "t" },
    null,
  ]);
});

test("looking at an item names only the changes and removals that its card shows", () => {
  const read = snapshot({
    changes: [
      { ...unseenChange("what", "diets"), id: "new" },
      { ...unseenChange("what", "diets"), id: "seen", seen: true },
      { ...unseenChange("what", "week"), id: "elsewhere" },
      { ...unseenChange("how", "diets"), id: "other-tree" },
    ],
    removals: [
      { ...unseenRemoval("what", "diets"), id: "gone" },
      { ...unseenRemoval("what", "diets"), id: "gone-and-seen", seen: true },
      { ...unseenRemoval("what", null), id: "gone-from-the-top" },
    ],
  });

  assert.deepEqual(unseenIds(read, { tree: "what", itemId: "diets" }), { changeIds: ["new"], removalIds: ["gone"] });
  assert.deepEqual(unseenIds(read, { tree: "what", itemId: null }), {
    changeIds: [],
    removalIds: ["gone-from-the-top"],
  });
  assert.deepEqual(unseenIds(read, null), {
    changeIds: ["new", "elsewhere", "other-tree"],
    removalIds: ["gone", "gone-from-the-top"],
  });
});

const WEEK = item("week", { text: "Week" });
const SUNDAY = item("sunday", { text: "Start on Sunday?", parentId: "week" });

test("an agent's removal explains a missing item, also when it removed the container", () => {
  const own = { ...unseenRemoval("what", "week"), text: "Start on Sunday?" };
  const container = { ...unseenRemoval("what", null), text: "Week" };

  assert.deepEqual(absenceOf(indexTree(tree("what", [WEEK])), [own], [WEEK, SUNDAY]), {
    type: "removed",
    removal: own,
    isInside: false,
  });
  assert.deepEqual(absenceOf(indexTree(tree("what", [])), [container], [WEEK, SUNDAY]), {
    type: "removed",
    removal: container,
    isInside: true,
  });
});

test("a missing item without a removal of its own was deleted", () => {
  const sameTextElsewhere = { ...unseenRemoval("what", "month"), text: "Start on Sunday?" };
  const otherTree = { ...unseenRemoval("how", "week"), text: "Start on Sunday?" };
  const index = indexTree(tree("what", [WEEK]));

  assert.deepEqual(absenceOf(index, [sameTextElsewhere, otherTree], [WEEK, SUNDAY]), { type: "deleted" });
});

test("an unreadable file and an item that was never shown are not called removals", () => {
  const removal = { ...unseenRemoval("what", "week"), text: "Start on Sunday?" };
  const unreadable = indexTree({ ...tree("what", []), problem: "Line 12: an item needs text." });

  assert.deepEqual(absenceOf(unreadable, [removal], [WEEK, SUNDAY]), {
    type: "unreadable",
    problem: "Line 12: an item needs text.",
  });
  assert.deepEqual(absenceOf(indexTree(tree("what", [])), [removal], null), { type: "unknown" });
});

test("a draft can continue only while its item is in a readable plan", () => {
  const indexes = { what: indexTree(tree("what", [WEEK])), how: indexTree({ ...tree("how", []), problem: "Broken." }) };

  assert.equal(obstacleTo({ tree: "what", itemId: "week" }, indexes), null);
  assert.equal(obstacleTo({ tree: "what", itemId: null }, indexes), null);
  assert.match(obstacleTo({ tree: "what", itemId: "sunday" }, indexes) ?? "", /no longer in the plan/);
  assert.match(obstacleTo({ tree: "how", itemId: null }, indexes) ?? "", /cannot be read/);
});

test("matches of the model follow the word matches, without items that match already or are gone", () => {
  const index = indexTree(tree("what", [item("aa", { text: "Diets" }), item("bb", { text: "Allergies" })]));
  const found = [
    { itemId: "aa", reason: "It names diets." },
    { itemId: "bb", reason: "An allergy limits a diet." },
    { itemId: "zz", reason: "It was removed." },
  ];

  const matches = matchesOf(index, "diet", found);

  assert.deepEqual(matches, [
    { itemId: "aa", reason: null },
    { itemId: "bb", reason: "An allergy limits a diet." },
  ]);
});
