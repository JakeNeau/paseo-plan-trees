import { createHash } from "node:crypto";
import type { Item, ItemKind, TreeKind } from "../shared/contract.ts";

export interface Document {
  readonly kind: TreeKind;
  readonly title: string;
  /** Prose between the title and the first item, kept verbatim. */
  readonly intro: string;
  /** Parents come before their children. */
  readonly items: readonly Item[];
  /** An unwritten ID comes from the text, so it changes when somebody rewords the item by hand. */
  readonly hasUnwrittenIds: boolean;
}

/** The file holds something that a write would lose. */
export class UnreadableTree extends Error {}

const ITEM_LINE = /^([ \t]*)[-*+][ \t]+(.*)$/;
const MARKER = /^\[(.)\](?:\s+|$)/;
const WRITTEN_ID = /(?:^|\s+)\^([a-z0-9][a-z0-9-]{1,39})$/;
/** A quotation needs no space after its sign in Markdown. */
const DETAIL_LINE = /^[ \t]+(?:(>) ?|(=)(?:\s+|$)|(what:|waits:)\s*)(.*)$/;
const LINK = /^\^?([a-z0-9][a-z0-9-]{1,39})$/;
const INDENT = "  ";

/** Each of these ends a line for a regular expression, but not for the file format. */
const OTHER_LINE_BREAKS = /\r\n?|\u2028|\u2029/g;

const WHAT_MARKERS: Record<string, ItemKind> = {
  "": "want",
  "?": "question",
  "=": "question",
  "-": "excluded",
};
const HOW_MARKERS: Record<string, boolean> = { "": false, " ": false, x: true, X: true };

const TITLES: Record<TreeKind, string> = { what: "What I want", how: "How to build it" };

export function treeFile(kind: TreeKind): string {
  return `plan.${kind}.md`;
}

export function emptyTree(kind: TreeKind): Document {
  return { kind, title: TITLES[kind], intro: "", items: [], hasUnwrittenIds: false };
}

export function withPlainLineBreaks(text: string): string {
  return text.replace(OTHER_LINE_BREAKS, "\n");
}

export function parseTree(kind: TreeKind, source: string): Document {
  const lines = source.replace(/^\ufeff/, "").split(/\r?\n/);
  const firstItem = lines.findIndex((line) => ITEM_LINE.test(line));
  const header = lines.slice(0, firstItem === -1 ? lines.length : firstItem);
  const titleLine = header.findIndex((line) => line.startsWith("# "));
  if (titleLine === -1) throw new UnreadableTree("Line 1: the file needs a title that starts with “# ”.");
  if (header.slice(0, titleLine).some((line) => line.trim() !== "")) {
    throw new UnreadableTree(`Line ${titleLine + 1}: the title must be the first line.`);
  }

  const items: Item[] = [];
  const path: Item[] = [];
  const markedAnswered: { readonly item: Item; readonly line: number }[] = [];
  const usedIds = new Set<string>();
  // A copied line without an ID must not take the ID of an original further down.
  const writtenIds = new Set(lines.flatMap((line) => partsOf(line)?.writtenId ?? []));
  let hasUnwrittenIds = false;
  for (const [offset, line] of lines.slice(header.length).entries()) {
    if (line.trim() === "") continue;
    const unreadable = (reason: string) =>
      new UnreadableTree(`Line ${header.length + offset + 1}: ${reason}`);

    const parts = partsOf(line);
    if (parts) {
      const { indent, marker, text, writtenId } = parts;
      const depth = depthOf(indent);
      if (depth === null || depth > path.length) throw unreadable("indent each level by two spaces.");
      if (text === "") throw unreadable("the item has no text.");
      path.length = depth;
      const parentId = path.at(-1)?.id ?? null;
      const isWritten = writtenId !== undefined && !usedIds.has(writtenId);
      if (!isWritten) hasUnwrittenIds = true;
      const id = isWritten ? writtenId : derivedId([kind, parentId ?? "", text], new Set([...usedIds, ...writtenIds]));
      usedIds.add(id);
      const item = { ...readMarker(kind, marker, unreadable), id, parentId, text };
      items.push(item);
      if (marker === "=") markedAnswered.push({ item, line: header.length + offset + 1 });
      path.push(item);
      continue;
    }

    const detailLine = DETAIL_LINE.exec(line);
    const owner = path.at(-1);
    if (!detailLine || !owner) throw unreadable("this is not an item, a note, an answer, or a link.");
    const [, quote, equals, link, value] = detailLine;
    const label = quote ?? equals ?? link;
    readDetail(kind, owner, label, value, unreadable);
  }

  const unanswered = markedAnswered.find(({ item }) => item.answer === "");
  if (unanswered) {
    throw new UnreadableTree(
      `Line ${unanswered.line}: “${unanswered.item.text}” is marked answered but has no “=” line with text.`,
    );
  }

  return {
    kind,
    title: header[titleLine].slice(2).trim(),
    // Spaces before the first word stay, because without them the line could read as an item.
    intro: header.slice(titleLine + 1).join("\n").replace(/^(?:[^\S\n]*\n)+/, "").trimEnd(),
    items: withDerivedCompletion(items),
    hasUnwrittenIds,
  };
}

interface ItemParts {
  readonly indent: string;
  /** Empty for an item without a marker. */
  readonly marker: string;
  readonly text: string;
  readonly writtenId: string | undefined;
}

/** Null for a line that is not an item. */
function partsOf(line: string): ItemParts | null {
  const itemLine = ITEM_LINE.exec(line);
  if (!itemLine) return null;
  const [, indent, content] = itemLine;
  const trimmed = content.trim();
  const markerMatch = MARKER.exec(trimmed);
  const marked = trimmed.slice(markerMatch?.[0].length ?? 0);
  const idMatch = WRITTEN_ID.exec(marked);
  return {
    indent,
    marker: markerMatch?.[1] ?? "",
    text: marked.slice(0, idMatch?.index).trim(),
    writtenId: idMatch?.[1],
  };
}

/** Null when the indentation has no single meaning. */
function depthOf(indent: string): number | null {
  if (/^\t*$/.test(indent)) return indent.length;
  return /^ *$/.test(indent) && indent.length % INDENT.length === 0 ? indent.length / INDENT.length : null;
}

function readMarker(
  kind: TreeKind,
  marker: string,
  unreadable: (reason: string) => UnreadableTree,
): Item {
  const known = kind === "what" ? marker in WHAT_MARKERS : marker in HOW_MARKERS;
  if (!known) throw unreadable(`“[${marker}]” has no meaning in this tree.`);
  return {
    id: "",
    parentId: null,
    kind: kind === "what" ? WHAT_MARKERS[marker] : "step",
    text: "",
    answer: "",
    note: "",
    done: kind === "how" && HOW_MARKERS[marker],
    what: null,
    waits: [],
    ticket: null,
  };
}

function readDetail(
  kind: TreeKind,
  item: Item,
  label: string,
  value: string,
  unreadable: (reason: string) => UnreadableTree,
): void {
  if (label === ">") {
    item.note = item.note === "" ? value.trimEnd() : `${item.note}\n${value.trimEnd()}`;
  } else if (label === "=" && item.kind === "question") {
    item.answer = `${item.answer} ${value}`.trim();
  } else if (label === "what:" && kind === "how") {
    const [id, ...others] = linkedIds(value);
    // A second link would be lost when the file is next written.
    if (item.what !== null || others.length > 0) throw unreadable("a step links only one What item.");
    if (id === undefined) throw unreadable("“what:” needs the ID of a What item, such as ^d4e5f6.");
    item.what = id;
  } else if (label === "waits:" && kind === "how") {
    const ids = linkedIds(value);
    if (ids.length === 0) throw unreadable("“waits:” needs the IDs of steps, such as ^p7q8r9.");
    item.waits = [...new Set([...item.waits, ...ids])];
  } else {
    throw unreadable(`“${label}” does not belong to this item.`);
  }
}

/** Empty when any entry is not an ID. */
function linkedIds(value: string): string[] {
  const ids = value.split(",").map((entry) => LINK.exec(entry.trim())?.[1]);
  return ids.every((id) => id !== undefined) ? ids : [];
}

/** Stable across reads, so an item without a written ID can still be changed. */
function derivedId(parts: string[], usedIds: ReadonlySet<string>): string {
  for (let attempt = 0; ; attempt++) {
    const id = createHash("sha256").update(JSON.stringify([...parts, attempt])).digest("hex").slice(0, 6);
    if (!usedIds.has(id)) return id;
  }
}

/** A step with smaller steps is done exactly when all of them are. */
export function withDerivedCompletion(items: readonly Item[]): Item[] {
  const childrenDone = new Map<string, boolean>();
  return items
    .toReversed()
    .map((item) => {
      const done = childrenDone.get(item.id) ?? item.done;
      if (item.parentId !== null) {
        childrenDone.set(item.parentId, done && (childrenDone.get(item.parentId) ?? true));
      }
      return done === item.done ? item : { ...item, done };
    })
    .toReversed();
}

/** Null when a later reading of the text would not give the same tree. */
export function renderReadableTree(document: Document): string | null {
  const text = renderTree(document);
  try {
    // Encoding replaces characters that UTF-8 cannot hold.
    const saved = parseTree(document.kind, Buffer.from(text).toString("utf8"));
    return contentKey(saved) === contentKey(document) ? text : null;
  } catch (error) {
    if (error instanceof UnreadableTree) return null;
    throw error;
  }
}

function contentKey({ title, intro, items }: Document): string {
  const fields = items.map((item) => [
    item.id,
    item.parentId,
    item.kind,
    item.text,
    item.answer,
    item.note,
    item.done,
    item.what,
    item.waits,
  ]);
  return JSON.stringify([title, intro, fields]);
}

export function renderTree(document: Document): string {
  const depths = new Map<string, number>();
  const lines = document.items.flatMap((item) => {
    const depth = item.parentId === null ? 0 : depths.get(item.parentId)! + 1;
    depths.set(item.id, depth);
    const indent = INDENT.repeat(depth);
    return [
      `${indent}- ${markerOf(item)}${item.text} ^${item.id}`,
      ...detailsOf(item).map((detail) => `${indent}${INDENT}${detail}`.trimEnd()),
    ];
  });
  const sections = [`# ${document.title}`, document.intro, lines.join("\n")];
  return `${sections.filter((section) => section !== "").join("\n\n")}\n`;
}

function markerOf(item: Item): string {
  switch (item.kind) {
    case "want":
      return "";
    case "question":
      return item.answer === "" ? "[?] " : "[=] ";
    case "excluded":
      return "[-] ";
    case "step":
      return item.done ? "[x] " : "[ ] ";
  }
}

function detailsOf(item: Item): string[] {
  return [
    ...(item.answer === "" ? [] : [`= ${item.answer}`]),
    ...(item.note === "" ? [] : item.note.split("\n").map((line) => `> ${line}`)),
    ...(item.what === null ? [] : [`what: ^${item.what}`]),
    ...(item.waits.length === 0 ? [] : [`waits: ${item.waits.map((id) => `^${id}`).join(", ")}`]),
  ];
}
