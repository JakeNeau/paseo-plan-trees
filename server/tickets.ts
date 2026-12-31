import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Item, TreeKind } from "../shared/contract.ts";
import { linkedMockups, type Ticket, type TicketDraft } from "../shared/ticket.ts";
import { type FileContent, isMissing, linkedFolder } from "./files.ts";
import { treeFile, withPlainLineBreaks } from "./markdown.ts";
import type { FileChange } from "./transaction.ts";

const TICKETS = "tickets";
const TICKET_FILE = "ticket.md";

/** Gives the same content the same form and revision, however it was written. */
export function toTicket(draft: TicketDraft): Ticket {
  const body = withPlainLineBreaks(draft.body).trim();
  const mockups = draft.mockups.toSorted((left, right) => (left.name < right.name ? -1 : 1));
  const content = JSON.stringify([body, mockups.map(({ name, html }) => [name, html])]);
  const revision = createHash("sha256").update(content).digest("hex").slice(0, 12);
  return { body, mockups, revision };
}

/** Says why the mockups and their links do not match, or null when they do. */
export function mockupProblem({ body, mockups }: TicketDraft): string | null {
  const names = mockups.map(({ name }) => name);
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated) return `Two mockups are named ${repeated}.`;
  const linked = linkedMockups(body);
  const missing = linked.find((name) => !names.includes(name));
  if (missing) return `The ticket links ${missing}, but has no mockup with that name.`;
  const unlinked = names.find((name) => !linked.includes(name));
  if (unlinked) return `Place the mockup on its own line in the ticket: ![Title](${unlinked})`;
  return null;
}

/** Reads only the mockups that the ticket links, because the user may keep other files beside it. */
export async function readTicket(
  plans: string,
  tree: TreeKind,
  id: string,
  read: (path: string) => Promise<FileContent | null>,
): Promise<Ticket | null> {
  const folder = ticketFolder(plans, tree, id);
  const text = await read(join(folder, TICKET_FILE));
  if (text === null) return null;
  const mockups = await Promise.all(
    linkedMockups(text.text).map(async (name) => ({ name, html: (await read(join(folder, name)))?.text })),
  );
  return toTicket({
    body: text.text,
    mockups: mockups.flatMap(({ name, html }) => (html === undefined ? [] : [{ name, html }])),
  });
}

/**
 * The IDs of all items with a ticket folder. A symbolic link does not count, because it could show
 * or change files outside the project.
 */
export async function ticketFolderIds(plans: string, tree: TreeKind): Promise<ReadonlySet<string>> {
  const folder = ticketsFolder(plans, tree);
  if ((await linkedFolder(plans, folder)) !== null) return new Set();
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return new Set(entries.filter((entry) => entry.isDirectory()).map(({ name }) => name));
  } catch (error) {
    if (isMissing(error)) return new Set();
    throw error;
  }
}

/** The files of each ticket that differs. An item that is gone loses its ticket. */
export function ticketChanges(
  plans: string,
  tree: TreeKind,
  before: readonly Item[],
  after: readonly Item[],
): FileChange[] {
  const previous = new Map(before.map((item) => [item.id, item.ticket]));
  const next = new Map(after.map((item) => [item.id, item.ticket]));
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap((id) => {
    const old = previous.get(id) ?? null;
    const ticket = next.get(id) ?? null;
    if (old?.revision === ticket?.revision) return [];
    const files = filesOf(ticket);
    const stale = [...filesOf(old).keys()].filter((name) => !files.has(name));
    const folder = ticketFolder(plans, tree, id);
    return [
      ...[...files].map(([name, content]) => ({ path: join(folder, name), content, realBelow: plans })),
      ...stale.map((name) => ({ path: join(folder, name), content: null, realBelow: plans })),
    ];
  });
}

function filesOf(ticket: Ticket | null): Map<string, string> {
  if (ticket === null) return new Map();
  return new Map([
    ...ticket.mockups.map(({ name, html }): [string, string] => [name, html]),
    [TICKET_FILE, `${ticket.body}\n`],
  ]);
}

/** The folder that holds one folder for each item with a ticket. */
function ticketsFolder(plans: string, tree: TreeKind): string {
  return join(plans, TICKETS, treeFile(tree).replace(/\.md$/, ""));
}

export function ticketFile(plans: string, tree: TreeKind, id: string): string {
  return join(ticketFolder(plans, tree, id), TICKET_FILE);
}

function ticketFolder(plans: string, tree: TreeKind, id: string): string {
  return join(ticketsFolder(plans, tree), id);
}
