import assert from "node:assert/strict";
import { test } from "node:test";
import { destinations, kindOfNewItem } from "../client/rows.ts";
import type { Item } from "../shared/contract.ts";

function want(id: string, parentId: string | null): Item {
  return { id, parentId, kind: "want", text: id, answer: "", note: "", done: false, what: null, waits: [], ticket: null };
}

test("an item can move past its siblings, into the one above, and out of its parent", () => {
  const items = [want("lunch", null), want("soup", "lunch"), want("salad", "lunch"), want("dinner", null)];

  const result = destinations(items, "salad");

  assert.deepEqual(result, {
    up: { parentId: "lunch", index: 0 },
    down: null,
    in: { parentId: "soup", index: 0 },
    out: { parentId: null, index: 1 },
  });
});

test("new text that ends with a question mark becomes a question in the What tree only", () => {
  const kinds = [
    kindOfNewItem("what", "Who cooks?"),
    kindOfNewItem("what", "Show who cooks"),
    kindOfNewItem("how", "Is it done?"),
  ];

  assert.deepEqual(kinds, ["question", "want", "step"]);
});
