import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { z } from "zod";
import { messageFor } from "../client/error-text.ts";
import { sizeNote, toggled } from "../client/rows.ts";

const FALLBACK = "The plan did not accept the change.";

function quietly<Value>(run: () => Value): Value {
  const log = mock.method(console, "error", () => undefined);
  try {
    return run();
  } finally {
    log.mock.restore();
  }
}

test("a sentence from the server reaches the user", () => {
  assert.equal(
    messageFor(new Error("“Swap two days” would wait for itself."), FALLBACK),
    "“Swap two days” would wait for itself.",
  );
  assert.equal(messageFor("3 steps still wait.", FALLBACK), "3 steps still wait.");
});

test("a validation error shows the fallback and logs its detail", () => {
  const log = mock.method(console, "error", () => undefined);
  const { error } = z.string().safeParse(4);

  const message = messageFor(error, FALLBACK);

  assert.equal(message, FALLBACK);
  assert.equal(log.mock.calls[0].arguments[1], error);
  log.mock.restore();
});

test("validation text inside an ordinary error stays hidden", () => {
  const error = new Error('[\n  { "code": "too_big", "path": ["operation"] }\n]');
  assert.equal(quietly(() => messageFor(error, FALLBACK)), FALLBACK);
});

test("system errors, program faults, and values that are not errors stay hidden", () => {
  assert.equal(quietly(() => messageFor(new Error("ENOENT: no such file."), FALLBACK)), FALLBACK);
  assert.equal(quietly(() => messageFor(new Error("Open failed with EACCES."), FALLBACK)), FALLBACK);
  assert.equal(quietly(() => messageFor(new TypeError("The value is not a function."), FALLBACK)), FALLBACK);
  assert.equal(quietly(() => messageFor(undefined, FALLBACK)), FALLBACK);
  assert.equal(quietly(() => messageFor(new Error(""), FALLBACK)), FALLBACK);
});

test("text that is too technical or too long for a message stays hidden", () => {
  assert.equal(quietly(() => messageFor(new Error("Expected {\"id\": 1}."), FALLBACK)), FALLBACK);
  assert.equal(quietly(() => messageFor(new Error("It failed.\nat run (app.js:1)."), FALLBACK)), FALLBACK);
  assert.equal(quietly(() => messageFor(new Error(`A${"a".repeat(300)}.`), FALLBACK)), FALLBACK);
});

test("a second choice keeps the first, unless only one choice is possible", () => {
  assert.deepEqual(toggled(["a"], "b", false), ["a", "b"]);
  assert.deepEqual(toggled(["a"], "b", true), ["b"]);
  assert.deepEqual(toggled(["a", "b"], "a", false), ["b"]);
  assert.deepEqual(toggled(["a"], "a", true), []);
});

test("the size of a text shows near the limit and blocks the save above it", () => {
  assert.equal(sizeNote(44_999, 50_000), null);
  assert.deepEqual(sizeNote(50_000, 50_000), { isTooLong: false, text: "50,000 of 50,000 characters" });
  assert.deepEqual(sizeNote(50_001, 50_000), {
    isTooLong: true,
    text: "The text is too long to save: 50,001 of 50,000 characters. Remove at least 1 character.",
  });
  assert.equal(
    sizeNote(51_200, 50_000)?.text,
    "The text is too long to save: 51,200 of 50,000 characters. Remove at least 1,200 characters.",
  );
});
