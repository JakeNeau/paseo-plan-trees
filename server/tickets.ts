import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import type { Item } from "../shared/contract.ts";
import { linkedMockups, mockupNameSchema, type Ticket, type TicketDraft } from "../shared/ticket.ts";
import { isMissing, writeAtomically } from "./files.ts";

const TICKETS = "tickets";
const TICKET_FILE = "ticket.md";

/** Gives the same content the same form and revision, however it was written. */
export function toTicket(draft: TicketDraft): Ticket {
  const body = draft.body.replace(/\r\n?/g, "\n").trim();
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

export async function readTicket(plans: string, file: string, id: string): Promise<Ticket | null> {
  const folder = ticketFolder(plans, file, id);
  const names = await ownFiles(folder);
  if (!names.includes(TICKET_FILE)) return null;
  const body = await readFile(join(folder, TICKET_FILE), "utf8");
  const mockups = await Promise.all(
    names
      .filter((name) => mockupNameSchema.safeParse(name).success)
      .map(async (name) => ({ name, html: await readFile(join(folder, name), "utf8") })),
  );
  return toTicket({ body, mockups });
}

/** Writes each ticket that differs, and removes the tickets of items that are gone. */
export async function writeTickets(
  plans: string,
  file: string,
  before: readonly Item[],
  after: readonly Item[],
): Promise<void> {
  const previous = new Map(before.map((item) => [item.id, item.ticket]));
  const next = new Map(after.map((item) => [item.id, item.ticket]));
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    const old = previous.get(id) ?? null;
    const ticket = next.get(id) ?? null;
    if (old?.revision !== ticket?.revision) {
      await replaceTicket(ticketFolder(plans, file, id), old, ticket);
    }
  }
}

async function replaceTicket(folder: string, old: Ticket | null, ticket: Ticket | null): Promise<void> {
  const files = new Map(
    ticket === null
      ? []
      : [
          // The text comes last, so an interrupted write never links a missing mockup.
          ...ticket.mockups.map(({ name, html }): [string, string] => [name, html]),
          [TICKET_FILE, `${ticket.body}\n`] as [string, string],
        ],
  );
  if (files.size > 0) await mkdir(folder, { recursive: true });
  for (const [name, content] of files) await writeAtomically(join(folder, name), content);
  const stale = old === null ? [] : [TICKET_FILE, ...old.mockups.map(({ name }) => name)];
  for (const name of stale.filter((name) => !files.has(name))) {
    await rm(join(folder, name), { force: true });
  }
  if (files.size === 0) await removeIfEmpty(folder);
}

function ticketFolder(plans: string, file: string, id: string): string {
  return join(plans, TICKETS, file.replace(/\.md$/, ""), id);
}

/** Leaves out symbolic links, which could show a file from outside the project. */
async function ownFiles(folder: string): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/** The user may keep other files beside a ticket. */
async function removeIfEmpty(folder: string): Promise<void> {
  try {
    await rmdir(folder);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && !isMissing(error)) throw error;
  }
}
