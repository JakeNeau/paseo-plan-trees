import { basename, dirname } from "node:path";
import { z } from "zod";
import { type Disk, type FileContent, linkedFolder, linkTarget, randomId, readOptional } from "./files.ts";
import { RejectedChange } from "./operations.ts";

/** The new content of a file. Null deletes it. */
export interface FileChange {
  readonly path: string;
  readonly content: string | null;
  /** Writes the target when the path is a symbolic link. */
  readonly followsLink?: boolean;
  /** Refuses the change when a folder between this one and the file is a symbolic link. */
  readonly realBelow?: string;
}

/** Another program changed a file after it was read. The change can be tried again on the new content. */
export class OutdatedRead extends RejectedChange {}

/** Contents are in Base64, so that a file with invalid text also comes back unchanged. */
const journalSchema = z.object({
  id: z.string(),
  entries: z.array(
    z.object({
      path: z.string(),
      /** What messages call the file. */
      name: z.string(),
      realBelow: z.string().nullable(),
      before: z.string().nullable(),
      after: z.string().nullable(),
    }),
  ),
});

type Journal = z.infer<typeof journalSchema>;
type Entry = Journal["entries"][number];

/** How a recovery ended when somebody had edited a file of the interrupted change. */
type Outcome = "completed" | "undone";

/** The files that a transaction keeps beside the state file. `prefix` is common to all of them. */
export interface TransactionPaths {
  /** Written, but no file of the plan has changed yet. */
  readonly staging: string;
  /** Some files of the plan may have changed. */
  readonly applying: string;
  /** Some of the changed files may be back at the earlier content. */
  readonly undoing: string;
  /** The files of the plan agree again. Only temporary files are left. */
  readonly settled: string;
  /** These copies stay until the user has seen them. */
  readonly keptCopy: (outcome: Outcome, id: string) => string;
  readonly keptJournal: (id: string) => string;
}

export function transactionPaths(prefix: string): TransactionPaths {
  return {
    staging: `${prefix}.journal.staging.json`,
    applying: `${prefix}.journal.applying.json`,
    undoing: `${prefix}.journal.undoing.json`,
    settled: `${prefix}.journal.settled.json`,
    keptCopy: (outcome, id) => `${prefix}.kept-${outcome}-${id}.md`,
    keptJournal: (id) => `${prefix}.kept-journal-${id}.json`,
  };
}

/** Whether a file in the state folder is left from a change that stopped, once no process holds the lock. */
export function isLeftover(name: string): boolean {
  return /\.journal\.(staging|applying|undoing|settled)\.json$|\.tmp$/.test(name);
}

/**
 * Changes several files together. The journal holds every earlier content until the last file is
 * changed, so an interrupted change is never half applied. The caller must hold the plan lock,
 * because a recovery would undo the change of a live process.
 */
export class Transaction {
  readonly #disk: Disk;
  readonly #paths: TransactionPaths;

  constructor(disk: Disk, paths: TransactionPaths) {
    this.#disk = disk;
    this.#paths = paths;
  }

  /** `known` holds the content of each file that the change is based on. */
  async commit(changes: readonly FileChange[], known: ReadonlyMap<string, FileContent | null>): Promise<void> {
    const entries = await entriesOf(changes, known);
    if (entries.length === 0) return;
    const journal: Journal = { id: randomId(), entries };
    try {
      await this.#replace(this.#paths.staging, encodedJournal(journal), journal.id);
      for (const entry of entries) {
        const { path, after } = entry;
        if (after === null) continue;
        await rejectLinkedFolder(entry, { isDeletion: false });
        await this.#disk.makeFolder(dirname(path));
        await this.#disk.write(temporaryPath(path, journal.id), decoded(after));
      }
      await this.#disk.rename(this.#paths.staging, this.#paths.applying);
      for (const entry of entries) await this.#apply(entry, journal.id);
      await this.#disk.remove(this.#paths.applying);
    } catch (error) {
      if ((await this.#recoverAfter(error)) === "completed") return;
      throw error;
    }
    await this.#removeEmptyFolders(entries);
  }

  /** Replaces one file that no plan file has to agree with. */
  async write(path: string, content: string): Promise<void> {
    await this.#replace(path, Buffer.from(content), randomId());
  }

  /**
   * Finishes or undoes a change that stopped halfway. Fails when it cannot, because the files are
   * inconsistent then. When somebody edited a file since then, a kept copy holds the earlier contents.
   */
  async recover(): Promise<void> {
    await this.#recover({ isLive: false });
  }

  async #recoverAfter(error: unknown): Promise<Outcome | null> {
    try {
      return await this.#recover({ isLive: true });
    } catch (problem) {
      // The journal stays, and the next read tries again.
      console.error("A plan change could not be undone yet", problem, error);
      return null;
    }
  }

  async #recover(situation: { readonly isLive: boolean }): Promise<Outcome | null> {
    const outcome = await this.#settle(situation);
    const settled = await readOptional(this.#paths.settled);
    if (settled === null) return outcome;
    const { id, entries } = decodedJournal(settled) ?? { id: "", entries: [] };
    for (const entry of entries) {
      const { path } = entry;
      if (await isBehindLink(entry)) continue;
      await this.#removeIfPresent(temporaryPath(path, id));
      await this.#removeIfPresent(temporaryPath(path, undoId(id)));
    }
    await this.#disk.remove(this.#paths.settled);
    await this.#removeEmptyFolders(entries);
    return outcome;
  }

  async #settle(situation: { readonly isLive: boolean }): Promise<Outcome | null> {
    if ((await readOptional(this.#paths.staging)) !== null) {
      await this.#disk.rename(this.#paths.staging, this.#paths.settled);
      return null;
    }
    const undoing = await readOptional(this.#paths.undoing);
    const source = undoing ?? (await readOptional(this.#paths.applying));
    if (source === null) return null;
    const isUndoing = undoing !== null;
    const path = isUndoing ? this.#paths.undoing : this.#paths.applying;
    const journal = decodedJournal(source);
    if (!journal) {
      await this.#disk.rename(path, this.#paths.keptJournal(randomId()));
      return null;
    }
    const outcome = await this.#outcomeOf(journal, { isUndoing, ...situation });
    // The temporary files show how far the change came, so they stay until the files agree.
    if (outcome === "completed") {
      await this.#finish(journal);
      await this.#disk.rename(path, this.#paths.settled);
    } else {
      if (!isUndoing) await this.#startUndo(journal);
      await this.#undo(journal);
      await this.#disk.rename(this.#paths.undoing, this.#paths.settled);
    }
    return outcome;
  }

  /** Null when nobody edited a file since the interruption. */
  async #outcomeOf(
    journal: Journal,
    { isUndoing, isLive }: { readonly isUndoing: boolean; readonly isLive: boolean },
  ): Promise<Outcome | null> {
    const edited: Entry[] = [];
    let isNewContentEdited = false;
    let isContentGone = false;
    for (const entry of journal.entries) {
      // The store itself reports damage to its own file.
      if (dirname(entry.path) === dirname(this.#paths.applying) || !(await isEdited(entry))) continue;
      edited.push(entry);
      isNewContentEdited ||= await heldNewContent(entry, journal.id, isUndoing);
      isContentGone ||= await isBehindLink(entry);
    }
    if (edited.length === 0) return null;
    // The new content cannot be taken out of an edited file, so the other files must follow it.
    const outcome = isNewContentEdited ? "completed" : "undone";
    // The files still hold everything, and the caller of a live change learns the result anyway.
    if (isLive && !isContentGone && outcome === "undone") return outcome;
    await this.#replace(
      this.#paths.keptCopy(outcome, journal.id),
      Buffer.from(keptCopyOf(journal, edited, outcome)),
      journal.id,
    );
    return outcome;
  }

  async #finish({ id, entries }: Journal): Promise<void> {
    for (const entry of entries) {
      const { path, before, after } = entry;
      if ((await isBehindLink(entry)) || encoded(await readOptional(path)) !== before) continue;
      if (after === null) await this.#disk.remove(path);
      else await this.#replace(path, decoded(after), undoId(id));
    }
  }

  /** Each staged file shows later that its entry was not undone yet. */
  async #startUndo({ id, entries }: Journal): Promise<void> {
    for (const entry of entries) {
      const { path, before, after } = entry;
      if (before === null || (await isBehindLink(entry)) || encoded(await readOptional(path)) !== after) continue;
      await this.#disk.makeFolder(dirname(path));
      await this.#disk.write(temporaryPath(path, undoId(id)), decoded(before));
    }
    await this.#disk.rename(this.#paths.applying, this.#paths.undoing);
  }

  async #undo({ id, entries }: Journal): Promise<void> {
    for (const entry of entries.toReversed()) {
      const { path, before, after } = entry;
      if ((await isBehindLink(entry)) || encoded(await readOptional(path)) !== after) continue;
      if (before === null) await this.#disk.remove(path);
      else await this.#replace(path, decoded(before), undoId(id));
    }
  }

  async #apply(entry: Entry, id: string): Promise<void> {
    const { path, name, before, after } = entry;
    await rejectLinkedFolder(entry, { isDeletion: after === null });
    if (encoded(await readOptional(path)) !== before) throw outdated(name);
    if (after === null) await this.#disk.remove(path);
    else await this.#disk.rename(temporaryPath(path, id), path);
  }

  async #replace(path: string, content: Uint8Array, id: string): Promise<void> {
    await this.#disk.makeFolder(dirname(path));
    await this.#disk.write(temporaryPath(path, id), content);
    await this.#disk.rename(temporaryPath(path, id), path);
  }

  async #removeIfPresent(path: string): Promise<void> {
    if ((await readOptional(path)) !== null) await this.#disk.remove(path);
  }

  /** The change is complete by now, and a folder can hold other files of the user. */
  async #removeEmptyFolders(entries: readonly Entry[]): Promise<void> {
    const folders = new Map(entries.map((entry) => [dirname(entry.path), entry]));
    for (const [folder, entry] of folders) {
      if (!(await isBehindLink(entry))) await this.#disk.removeFolder(folder).catch(() => undefined);
    }
  }
}

/** Deletions come last, so nothing is lost while a write can still fail. */
async function entriesOf(
  changes: readonly FileChange[],
  known: ReadonlyMap<string, FileContent | null>,
): Promise<Entry[]> {
  const ordered = [
    ...changes.filter(({ content }) => content !== null),
    ...changes.filter(({ content }) => content === null),
  ];
  const entries = await Promise.all(
    ordered.map(async ({ path, content, followsLink, realBelow = null }): Promise<Entry> => {
      await rejectLinkedFolder({ path, realBelow }, { isDeletion: content === null });
      const target = followsLink ? await linkTarget(path) : path;
      const before = encoded(await readOptional(target));
      const after = content === null ? null : encoded(Buffer.from(content));
      if (before !== after && before !== encoded(known.get(path)?.bytes ?? null)) {
        throw known.has(path) || before === null ? outdated(basename(path)) : unmanaged(path);
      }
      return { path: target, name: basename(path), realBelow, before, after };
    }),
  );
  return entries.filter(({ before, after }) => before !== after);
}

async function isEdited(entry: Entry): Promise<boolean> {
  const { path, before, after } = entry;
  // The earlier content cannot come back through a link, so the user needs the kept copy.
  if (await isBehindLink(entry)) return before !== null;
  const current = encoded(await readOptional(path));
  return current !== before && current !== after;
}

type Location = Pick<Entry, "path" | "realBelow">;

async function isBehindLink(location: Location): Promise<boolean> {
  return (await linkAbove(location)) !== null;
}

async function rejectLinkedFolder(location: Location, change: { readonly isDeletion: boolean }): Promise<void> {
  const link = await linkAbove(location);
  if (link === null) return;
  const reason = `${link} is a symbolic link. Replace it with a normal folder to change the tickets in it.`;
  // A new try reads the ticket as missing, and then has nothing to delete.
  throw change.isDeletion ? new OutdatedRead(reason) : new RejectedChange(reason);
}

async function linkAbove({ path, realBelow }: Location): Promise<string | null> {
  return realBelow === null ? null : linkedFolder(realBelow, dirname(path));
}

/** Whether an edited file had the new content before the edit. Each rename uses up a temporary file. */
async function heldNewContent(entry: Entry, id: string, isUndoing: boolean): Promise<boolean> {
  const { path, before, after } = entry;
  if (after === null || (await isBehindLink(entry)) || (await readOptional(temporaryPath(path, id))) !== null) return false;
  return !isUndoing || before === null || (await readOptional(temporaryPath(path, undoId(id)))) !== null;
}

/** The first line is the notice, so the file explains itself and the notice survives a restart. */
function keptCopyOf({ entries }: Journal, edited: readonly Entry[], outcome: Outcome): string {
  const names = `${edited.map(({ name }) => name).join(" and ")} ${edited.length === 1 ? "was" : "were"}`;
  const rest = outcome === "completed" ? "the rest of the change is now complete" : "the rest of the change was undone";
  const notice = `A change to the plan was interrupted, and ${names} edited before it could finish. The edit stays, and ${rest}. Check the plan.`;
  const files = entries.map(({ path, before }) => `## ${path}\n\n${before === null ? "This file did not exist." : fenced(before)}`);
  return [notice, "This file holds the content before the interrupted change.", ...files, ""].join("\n\n");
}

function fenced(content: string): string {
  const bytes = decoded(content);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes)) return `This content is not text. In Base64, it is:\n\n${content}`;
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}${text.endsWith("\n") ? "" : "\n"}${fence}`;
}

function encodedJournal(journal: Journal): Buffer {
  return Buffer.from(JSON.stringify(journal));
}

/** Null when the file is damaged. */
function decodedJournal(source: Buffer): Journal | null {
  try {
    return journalSchema.parse(JSON.parse(source.toString("utf8")));
  } catch {
    return null;
  }
}

function outdated(name: string): OutdatedRead {
  return new OutdatedRead(`Another program keeps changing ${name}. Try again later.`);
}

function unmanaged(path: string): OutdatedRead {
  return new OutdatedRead(
    `${path} already exists and does not belong to this plan. Rename that file, or choose another name or ID.`,
  );
}

function encoded(content: Buffer | null): string | null {
  return content?.toString("base64") ?? null;
}

function decoded(content: string): Buffer {
  return Buffer.from(content, "base64");
}

function undoId(id: string): string {
  return `${id}.undo`;
}

function temporaryPath(path: string, id: string): string {
  return `${path}.${id}.tmp`;
}
