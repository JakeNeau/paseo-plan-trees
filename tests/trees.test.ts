import assert from "node:assert/strict";
import { test } from "node:test";
import { type Document, parseTree, renderReadableTree, renderTree, UnreadableTree } from "../server/markdown.ts";
import { applyOperation, type Documents, RejectedChange } from "../server/operations.ts";
import { openQuestions, stepStatuses } from "../server/status.ts";

function project(...documents: Document[]): Documents {
  return new Map(documents.map((document) => [document.kind, document]));
}

// ------------
// Files
// ------------

test("a What tree survives reading and writing unchanged", () => {
  const source = `# Plan meals

Notes about the feature.

- Works for several people ^a1b2c3
  - Each person has a diet ^d4e5f6
    - [?] What if two diets conflict? ^g7h8i9
      > Most planners pick the stricter diet.
      >
      > Ask a guest.
- [=] How many days ahead? ^j1k2l3
  = Seven
- [-] Order groceries ^m4n5o6
`;

  const result = renderTree(parseTree("what", source));

  assert.equal(result, source);
});

test("a How tree survives reading and writing unchanged", () => {
  const source = `# First release

- [x] Save diets ^p7q8r9
  what: ^a1b2c3
- [ ] Check conflicts ^s1t2u3
  > Start with allergies.
  what: ^d4e5f6
  waits: ^p7q8r9
`;

  const result = renderTree(parseTree("how", source));

  assert.equal(result, source);
});

test("an item without an ID gets the same ID on every read", () => {
  const source = "# Meals\n\n- Works for several people\n";

  const first = parseTree("what", source).items[0].id;
  const second = parseTree("what", source).items[0].id;

  assert.match(first, /^[0-9a-f]{6}$/);
  assert.equal(first, second);
});

test("a copied item gets its own ID", () => {
  const source = "# Meals\n\n- Lunch ^aaaaaa\n- Lunch ^aaaaaa\n";

  const { items } = parseTree("what", source);

  assert.equal(items[0].id, "aaaaaa");
  assert.notEqual(items[1].id, "aaaaaa");
});

test("text that is not part of a tree makes the file unreadable and names its line", () => {
  const source = "# Meals\n\n- Lunch ^aaaaaa\nA loose paragraph\n";

  assert.throws(
    () => parseTree("what", source),
    (error: Error) => error instanceof UnreadableTree && error.message.startsWith("Line 4:"),
  );
});

test("a step marker in a What tree makes the file unreadable", () => {
  const source = "# Meals\n\n- [x] Lunch ^aaaaaa\n";

  assert.throws(() => parseTree("what", source), UnreadableTree);
});

test("an item that skips a level makes the file unreadable", () => {
  const source = "# Meals\n\n- Lunch ^aaaaaa\n    - Soup ^bbbbbb\n";

  assert.throws(() => parseTree("what", source), UnreadableTree);
});

test("a step with two linked items makes the file unreadable", () => {
  const source = "# Release\n\n- [ ] Planner ^aaaaaa\n  what: ^bbbbbb, ^cccccc\n";

  assert.throws(() => parseTree("how", source), /Line 4: a step links only one What item/);
});

test("a link to a whole What file makes the file unreadable", () => {
  const source = "# Release\n\n- [ ] Planner ^aaaaaa\n  what: meals.what.md\n";

  assert.throws(() => parseTree("how", source), /Line 4:/);
});

for (const [line, written] of [
  ["-  [?] Two spaces", "- [?] Two spaces"],
  ["- [?]   Three spaces", "- [?] Three spaces"],
  ["*\t[-] A star and a tab", "- [-] A star and a tab"],
  ["+ Plus   ", "- Plus"],
]) {
  test(`the handwritten line “${line}” reads as an item, and the tree accepts a change`, () => {
    const document = parseTree("what", `# Meals\n\n${line}\n`);

    const changed = applyOperation(project(document), {
      type: "add",
      tree: "what",
      id: "bbbbbb",
      parentId: null,
      kind: "want",
      text: "New",
    }).get("what")!;

    assert.equal(renderReadableTree(changed), `# Meals\n\n${written} ^${document.items[0].id}\n- New ^bbbbbb\n`);
  });
}

test("a handwritten marker without text is reported with its line", () => {
  assert.throws(() => parseTree("what", "# Meals\n\n- [?]\n"), /Line 3: the item has no text/);
  assert.throws(() => parseTree("how", "# Meals\n\n- [ ] A\n- [x] ^aaaaaa\n"), /Line 4: the item has no text/);
});

test("an indentation that mixes spaces and tabs is reported with its line, because its level is unclear", () => {
  assert.throws(() => parseTree("what", "# Meals\n\n- A\n \t- B\n"), /Line 4: indent each level/);
});

test("a copied line without an ID does not take the ID of the original", () => {
  const { id } = parseTree("what", "# Meals\n\n- Lunch\n").items[0];

  const { items } = parseTree("what", `# Meals\n\n- Lunch\n- Lunch ^${id}\n`);

  assert.equal(items[1].id, id);
  assert.notEqual(items[0].id, id);
});

/** The same numbers on every run, so a failure can be repeated. */
function repeatableRandom(seed: number): (choices: readonly string[]) => string {
  let state = seed;
  return (choices) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return choices[(state >> 8) % choices.length];
  };
}

test("every handwritten tree that reads without a problem also accepts a change", () => {
  const pick = repeatableRandom(7);
  const space = () => pick(["", " ", " ", " ", "  ", "\t", " \t", "\u00a0"]);
  const lineOf = () => {
    const indent = pick(["", "", "", "  ", "  ", "    ", " ", "\t", "\t\t", "\u00a0"]);
    const text = pick(["Soup", "Soup  bowl", "[?]", "[x] a", "^aaaaaa", "", "> x", "= x", "[a](b)", "\u00a0[?] x", "😀"]);
    const item = () =>
      [
        pick(["-", "-", "-", "*", "+", "1."]),
        space(),
        pick(["", "", "[?]", "[=]", "[-]", "[ ]", "[x]", "[X]", "[]", "[z]", "[?][?]"]),
        space(),
        text,
        pick(["", "", " ^bbbbbb", "  ^cccccc", "^dddddd", " ^X", "\t^eeeeee"]),
      ].join("");
    const detail = () =>
      pick([">", ">", "=", "what:", "waits:"]) + space() + pick(["", "one", " two", "^bbbbbb", "^bbbbbb, cccccc", "a,"]);
    return indent + (pick(["item", "item", "detail"]) === "item" ? item() : detail()) + pick(["", "", " ", "\t", "\u00a0"]);
  };
  const results = { accepted: 0, reported: 0 };
  for (let run = 0; run < 60_000; run++) {
    const kind = pick(["what", "how"]) as "what" | "how";
    const intro = pick(["", "", "\nProse\n", "\n  Indented\n", "\n\u00a0- odd\n", "\n1. one\n"]);
    const lines = Array.from({ length: 1 + (run % 4) }, lineOf);
    const source = [`${pick(["", "", "\ufeff"])}# Title${pick(["", " "])}`, intro, ...lines, ""].join(pick(["\n", "\n", "\r\n"]));
    let document: Document;
    try {
      document = parseTree(kind, source);
    } catch (error) {
      assert.ok(error instanceof UnreadableTree);
      assert.match(error.message, /^Line \d+: /, JSON.stringify(source));
      results.reported++;
      continue;
    }
    const added = { type: "add", tree: kind, id: "zzzzzz", parentId: null, text: "New" } as const;
    const changed = applyOperation(project(document), { ...added, kind: kind === "how" ? "step" : "want" });
    assert.notEqual(renderReadableTree(changed.get(kind)!), null, JSON.stringify(source));
    results.accepted++;
  }
  assert.ok(results.accepted > 10_000 && results.reported > 10_000, JSON.stringify(results));
});

// ------------
// What tree
// ------------

test("a question inside an item that is not included does not count as open", () => {
  const document = parseTree(
    "what",
    "# Meals\n\n- Lunch\n- [-] Groceries\n  - Delivery\n    - [?] Which store?\n",
  );

  assert.equal(openQuestions(document), 0);
});

test("wording that looks like a marker does not change the item's kind", () => {
  const before = project(parseTree("what", "# Meals\n"));

  const after = applyOperation(before, {
    type: "add",
    tree: "what",
    id: "aaaaaa",
    parentId: null,
    kind: "want",
    text: "[x] Lunch\nand dinner",
  });

  assert.equal(renderTree(after.get("what")!), "# Meals\n\n- Lunch and dinner ^aaaaaa\n");
});

for (const text of ["[?]", "[ ]", "[=]", "[x] [?]"]) {
  test(`an item cannot be worded only “${text}”, because that is a marker`, () => {
    const before = project(parseTree("what", "# Meals\n\n- Lunch ^aaaaaa\n"));

    assert.throws(
      () => applyOperation(before, { type: "update", tree: "what", id: "aaaaaa", changes: { text } }),
      /needs text besides a marker/,
    );
  });
}

test("spaces at the end of a handwritten note do not stop later changes", () => {
  const document = parseTree("what", "# Meals\n\n- [=] Days?  ^aaaaaa\n  = Seven  \n  > One  \n  > two \n");

  assert.equal(renderReadableTree(document), "# Meals\n\n- [=] Days? ^aaaaaa\n  = Seven\n  > One\n  > two\n");
});

// ------------
// Changes
// ------------

test("a new item goes to the requested place among its siblings", () => {
  const before = project(
    parseTree("what", "# Meals\n\n- Lunch ^aaaaaa\n  - Soup ^bbbbbb\n- Dinner ^cccccc\n"),
  );

  const after = applyOperation(before, {
    type: "add",
    tree: "what",
    id: "dddddd",
    parentId: null,
    index: 1,
    kind: "want",
    text: "Snack",
  });

  assert.equal(
    renderTree(after.get("what")!),
    "# Meals\n\n- Lunch ^aaaaaa\n  - Soup ^bbbbbb\n- Snack ^dddddd\n- Dinner ^cccccc\n",
  );
});

test("moving an item takes everything inside it along", () => {
  const before = project(
    parseTree("what", "# Meals\n\n- Lunch ^aaaaaa\n  - Soup ^bbbbbb\n- Dinner ^cccccc\n"),
  );

  const after = applyOperation(before, {
    type: "move",
    tree: "what",
    id: "aaaaaa",
    parentId: "cccccc",
    index: 0,
  });

  assert.equal(
    renderTree(after.get("what")!),
    "# Meals\n\n- Dinner ^cccccc\n  - Lunch ^aaaaaa\n    - Soup ^bbbbbb\n",
  );
});

test("an item cannot move inside itself", () => {
  const before = project(parseTree("what", "# Meals\n\n- Lunch ^aaaaaa\n  - Soup ^bbbbbb\n"));

  assert.throws(
    () =>
      applyOperation(before, {
        type: "move",
        tree: "what",
        id: "aaaaaa",
        parentId: "bbbbbb",
        index: 0,
      }),
    RejectedChange,
  );
});

test("removing a step removes its contents and the links that wait for them", () => {
  const before = project(
    parseTree(
      "how",
      "# Release\n\n- [ ] Storage ^aaaaaa\n  - [ ] Table ^bbbbbb\n- [ ] Screen ^cccccc\n  waits: ^bbbbbb\n",
    ),
  );

  const after = applyOperation(before, { type: "remove", tree: "how", id: "aaaaaa" });

  assert.equal(renderTree(after.get("how")!), "# Release\n\n- [ ] Screen ^cccccc\n");
});

// ------------
// Steps
// ------------

test("a step is done when all its smaller steps are done", () => {
  const before = project(
    parseTree(
      "how",
      "# Release\n\n- [ ] Storage ^aaaaaa\n  - [x] Table ^bbbbbb\n  - [ ] Backup ^cccccc\n",
    ),
  );

  const after = applyOperation(before, {
    type: "update",
    tree: "how",
    id: "cccccc",
    changes: { done: true },
  });

  assert.equal(after.get("how")!.items[0].done, true);
});

test("a step waits for an unfinished step in another branch, and so do its smaller steps", () => {
  const how = parseTree(
    "how",
    "# Release\n\n- [ ] Storage ^aaaaaa\n- [ ] Planner ^bbbbbb\n  waits: ^aaaaaa\n  - [ ] Conflicts ^cccccc\n",
  );

  const statuses = stepStatuses(project(how));

  assert.deepEqual(statuses.aaaaaa, { state: "ready", reasons: [] });
  assert.deepEqual(statuses.cccccc, { state: "waiting", reasons: ["Waits for “Storage”."] });
});

test("two steps cannot wait for each other", () => {
  const before = project(
    parseTree("how", "# Release\n\n- [ ] Storage ^aaaaaa\n- [ ] Planner ^bbbbbb\n  waits: ^aaaaaa\n"),
  );

  assert.throws(
    () =>
      applyOperation(before, {
        type: "update",
        tree: "how",
        id: "aaaaaa",
        changes: { waits: ["bbbbbb"] },
      }),
    /would wait for itself/,
  );
});

test("a step cannot wait for the step that contains it", () => {
  const before = project(
    parseTree("how", "# Release\n\n- [ ] Storage ^aaaaaa\n  - [ ] Table ^bbbbbb\n"),
  );

  assert.throws(
    () =>
      applyOperation(before, {
        type: "update",
        tree: "how",
        id: "bbbbbb",
        changes: { waits: ["aaaaaa"] },
      }),
    /would wait for itself/,
  );
});

test("three steps cannot wait in a circle", () => {
  const before = project(
    parseTree(
      "how",
      "# Release\n\n- [ ] A ^aaaaaa\n- [ ] B ^bbbbbb\n  waits: ^aaaaaa\n- [ ] C ^cccccc\n  waits: ^bbbbbb\n",
    ),
  );

  assert.throws(
    () => applyOperation(before, { type: "update", tree: "how", id: "aaaaaa", changes: { waits: ["cccccc"] } }),
    /would wait for itself/,
  );
});

// ------------
// Links to What items
// ------------

test("a step waits for an open question anywhere inside its linked item, and so do its smaller steps", () => {
  const what = parseTree("what", "# Meals\n\n- Lunch ^aaaaaa\n  - Soup ^bbbbbb\n    - [?] Which soup? ^cccccc\n");
  const how = parseTree("how", "# Release\n\n- [ ] Planner ^dddddd\n  what: ^aaaaaa\n  - [ ] Screen ^eeeeee\n");

  const statuses = stepStatuses(project(what, how));

  assert.deepEqual(statuses.dddddd, { state: "waiting", reasons: ["“Lunch” has 1 open question."] });
  assert.deepEqual(statuses.eeeeee, { state: "waiting", reasons: ["“Lunch” has 1 open question."] });
});

test("answering the last open question of the linked item makes the step ready", () => {
  const before = project(
    parseTree("what", "# Meals\n\n- [?] Which soup? ^aaaaaa\n- [?] Elsewhere? ^bbbbbb\n"),
    parseTree("how", "# Release\n\n- [ ] Planner ^cccccc\n  what: ^aaaaaa\n"),
  );

  const after = applyOperation(before, { type: "update", tree: "what", id: "aaaaaa", changes: { answer: "Leek" } });

  assert.deepEqual(stepStatuses(before).cccccc.reasons, ["“Which soup?” is still an open question."]);
  assert.deepEqual(stepStatuses(after).cccccc, { state: "ready", reasons: [] });
});

test("a step waits when its linked item is not included, or is inside such an item", () => {
  const what = parseTree("what", "# Meals\n\n- [-] Groceries ^aaaaaa\n  - Delivery ^bbbbbb\n");
  const how = parseTree("how", "# Release\n\n- [ ] One ^cccccc\n  what: ^aaaaaa\n- [ ] Two ^dddddd\n  what: ^bbbbbb\n");

  const statuses = stepStatuses(project(what, how));

  assert.deepEqual(statuses.cccccc.reasons, ["“Groceries” is not included."]);
  assert.deepEqual(statuses.dddddd.reasons, ["“Delivery” is inside “Groceries”, which is not included."]);
});

test("a link that broke by hand makes the step wait and does not block other changes", () => {
  const before = project(
    parseTree("what", "# Meals\n"),
    parseTree("how", "# Release\n\n- [ ] Planner ^aaaaaa\n  what: ^zzzzzz\n"),
  );

  const after = applyOperation(before, { type: "update", tree: "how", id: "aaaaaa", changes: { text: "Plan" } });

  assert.deepEqual(stepStatuses(after).aaaaaa, {
    state: "waiting",
    reasons: ["The item that it delivers no longer exists (^zzzzzz)."],
  });
  assert.equal(renderTree(after.get("how")!), "# Release\n\n- [ ] Plan ^aaaaaa\n  what: ^zzzzzz\n");
});

test("several steps can link the same item", () => {
  const before = project(
    parseTree("what", "# Meals\n\n- Lunch ^aaaaaa\n"),
    parseTree("how", "# Release\n\n- [ ] One ^bbbbbb\n  what: ^aaaaaa\n- [ ] Two ^cccccc\n"),
  );

  const after = applyOperation(before, { type: "update", tree: "how", id: "cccccc", changes: { what: "aaaaaa" } });

  assert.equal(
    renderTree(after.get("how")!),
    "# Release\n\n- [ ] One ^bbbbbb\n  what: ^aaaaaa\n- [ ] Two ^cccccc\n  what: ^aaaaaa\n",
  );
});

test("a step cannot link an item that does not exist", () => {
  const before = project(parseTree("what", "# Meals\n"), parseTree("how", "# Release\n\n- [ ] One ^bbbbbb\n"));

  assert.throws(
    () => applyOperation(before, { type: "update", tree: "how", id: "bbbbbb", changes: { what: "aaaaaa" } }),
    /No item in the What tree has the ID aaaaaa/,
  );
});

test("removing a What item clears the links to everything inside it", () => {
  const before = project(
    parseTree("what", "# Meals\n\n- Lunch ^aaaaaa\n  - Soup ^bbbbbb\n"),
    parseTree("how", "# Release\n\n- [ ] One ^cccccc\n  what: ^bbbbbb\n"),
  );

  const after = applyOperation(before, { type: "remove", tree: "what", id: "aaaaaa" });

  assert.equal(renderTree(after.get("how")!), "# Release\n\n- [ ] One ^cccccc\n");
});
