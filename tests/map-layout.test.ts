import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutMap, type MapBlock, type MapSource, MIN_BLOCK_WIDTH, zoomStart } from "../client/map-layout.ts";

type Outline = { readonly [id: string]: Outline };

/** Builds a source from nested names. */
function sourceOf(outline: Outline): MapSource {
  const children = new Map<string | null, { id: string }[]>();
  const add = (id: string | null, inside: Outline) => {
    children.set(id, Object.keys(inside).map((child) => ({ id: child })));
    for (const [child, deeper] of Object.entries(inside)) add(child, deeper);
  };
  add(null, outline);
  const childrenOf = (id: string | null) => children.get(id) ?? [];
  const leavesOf = (id: string | null): number =>
    childrenOf(id).reduce((sum, child) => sum + leavesOf(child.id), 0) || 1;
  return { childrenOf, leavesOf };
}

/** 500 items on seven levels. The multiplier spreads the children unevenly but always the same way. */
function largeSource(): { readonly source: MapSource; readonly ids: readonly string[] } {
  const children = new Map<string | null, { id: string }[]>();
  const ids: string[] = [];
  let parents: (string | null)[] = [null];
  for (const size of [8, 32, 90, 130, 120, 80, 40]) {
    const level = Array.from({ length: size }, (_, position) => `item-${ids.length + position}`);
    level.forEach((id, position) => {
      const parent = parents[(position * position * 7) % parents.length];
      children.set(parent, [...(children.get(parent) ?? []), { id }]);
    });
    ids.push(...level);
    parents = level;
  }
  const childrenOf = (id: string | null) => children.get(id) ?? [];
  const leaves = new Map<string | null, number>();
  const leavesOf = (id: string | null): number => {
    const count = leaves.get(id) ?? (childrenOf(id).reduce((sum, child) => sum + leavesOf(child.id), 0) || 1);
    leaves.set(id, count);
    return count;
  };
  return { source: { childrenOf, leavesOf }, ids };
}

const describe = (blocks: readonly MapBlock[]) =>
  blocks.map((block) => [
    block.type === "item" ? block.id : block.ids.join("+"),
    block.row,
    block.left,
    block.width,
  ]);

/** The sections whose layout breaks a rule, so that a failure names them. */
function sectionsWhere(width: number, breaksRule: (blocks: readonly MapBlock[], source: MapSource) => boolean) {
  const { source, ids } = largeSource();
  return [null, ...ids].filter((id) => breaksRule(layoutMap(source, id, width), source));
}

const tooNarrow = (blocks: readonly MapBlock[]) => blocks.some(({ width }) => width < MIN_BLOCK_WIDTH);

const overlaps = (blocks: readonly MapBlock[]) =>
  blocks.some((block) =>
    blocks.some(
      (other) => other !== block && other.row === block.row && other.left < block.left + block.width && block.left < other.left + other.width,
    ),
  );

/** Counts each item through its own block, or through the joined block that holds it or its container. */
function losesItems(blocks: readonly MapBlock[], source: MapSource): boolean {
  const countInside = (id: string | null): number =>
    source.childrenOf(id).reduce((sum, child) => sum + 1 + countInside(child.id), 0);
  const shown = blocks.reduce(
    (sum, block) =>
      sum + (block.type === "item" ? 1 : block.ids.reduce((held, id) => held + 1 + countInside(id), 0)),
    0,
  );
  return shown !== 1 + countInside((blocks[0] as { id: string | null }).id);
}

function leavesGaps(blocks: readonly MapBlock[], source: MapSource): boolean {
  return blocks.some((block) => {
    if (block.type === "joined" || source.childrenOf(block.id).length === 0) return false;
    const below = blocks.filter(
      (other) => other.row === block.row + 1 && other.left >= block.left && other.left < block.left + block.width,
    );
    return below.reduce((sum, { width }) => sum + width, 0) !== block.width;
  });
}

test("the large tree has 500 items and seven levels", () => {
  const { source, ids } = largeSource();
  const depth = (id: string | null): number =>
    1 + Math.max(0, ...source.childrenOf(id).map((child) => depth(child.id)));

  assert.equal(ids.length, 500);
  assert.equal(depth(null), 8);
});

for (const width of [334, 360, 700]) {
  test(`at ${width} px, no section of a large tree has a block narrower than 24 px`, () => {
    assert.deepEqual(sectionsWhere(width, tooNarrow), []);
  });

  test(`at ${width} px, no two blocks of a large tree overlap`, () => {
    assert.deepEqual(sectionsWhere(width, overlaps), []);
  });

  test(`at ${width} px, every item of a large tree has a block or is part of a joined block`, () => {
    assert.deepEqual(sectionsWhere(width, losesItems), []);
  });

  test(`at ${width} px, the blocks inside each section fill it exactly`, () => {
    assert.deepEqual(sectionsWhere(width, leavesGaps), []);
  });
}

test("a block is as wide as its share of the innermost items", () => {
  const source = sourceOf({ a: { a1: {}, a2: {}, a3: {} }, b: {} });

  const blocks = layoutMap(source, null, 400);

  assert.deepEqual(describe(blocks), [
    [null, 0, 0, 400],
    ["a", 1, 0, 300],
    ["a1", 2, 0, 100],
    ["a2", 2, 100, 100],
    ["a3", 2, 200, 100],
    ["b", 1, 300, 100],
  ]);
});

test("neighbors that are too narrow become one joined block with nothing below it", () => {
  const source = sourceOf({
    big: { b1: {}, b2: {}, b3: {}, b4: {}, b5: {}, b6: {}, b7: {}, b8: {} },
    left: { deep: {} },
    right: {},
  });

  const blocks = layoutMap(source, null, 200);

  assert.deepEqual(blocks.filter(({ row, type }) => row === 1 || type === "joined").at(-1), {
    type: "joined",
    ids: ["left", "right"],
    sectionId: null,
    row: 1,
    left: 160,
    width: 40,
  });
});

test("a narrow block without a narrow neighbor takes width from the widest block", () => {
  const source = sourceOf({
    big: { b1: {}, b2: {}, b3: {}, b4: {}, b5: {}, b6: {}, b7: {}, b8: {}, b9: {} },
    small: {},
  });

  const blocks = layoutMap(source, null, 100);

  assert.deepEqual(describe(blocks.filter(({ row }) => row === 1)), [
    ["big", 1, 0, 76],
    ["small", 1, 76, 24],
  ]);
});

test("a section without room for its blocks joins all of its items", () => {
  const source = sourceOf({ a: { a1: {}, a2: {}, a3: {} }, b: {}, c: { c1: {}, c2: {}, c3: {} } });

  const blocks = layoutMap(source, null, 70);

  assert.deepEqual(describe(blocks), [
    [null, 0, 0, 70],
    ["a+b+c", 1, 0, 70],
  ]);
});

test("zooming in starts each block at its place in the wider view", () => {
  const source = sourceOf({ a: { a1: {}, a2: {} }, b: { b1: {}, b2: {} } });
  const [whole, section] = [layoutMap(source, null, 400), layoutMap(source, "b", 400)];

  const start = zoomStart(whole, section);

  assert.deepEqual(
    section.map((block) => start?.(block)),
    [
      { row: 1, left: 200, width: 200 },
      { row: 2, left: 200, width: 100 },
      { row: 2, left: 300, width: 100 },
    ],
  );
});

test("zooming out starts the section that the user left at full width", () => {
  const source = sourceOf({ a: { a1: {}, a2: {} }, b: { b1: {}, b2: {} } });
  const [section, whole] = [layoutMap(source, "b", 400), layoutMap(source, null, 400)];

  const start = zoomStart(section, whole);

  const b = whole.find((block) => block.type === "item" && block.id === "b");
  assert.deepEqual(b && start?.(b), { row: 0, left: 0, width: 400 });
});

test("a jump between unrelated sections has no zoom to animate", () => {
  const source = sourceOf({ a: { a1: {}, a2: {} }, b: { b1: {}, b2: {} } });

  const start = zoomStart(layoutMap(source, "a", 400), layoutMap(source, "b", 400));

  assert.equal(start, null);
});
