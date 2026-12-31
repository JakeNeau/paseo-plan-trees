import { createHash } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import type { Chat, Operation, Snapshot, Tree, TreeKind, UndoTarget } from "../shared/contract.ts";
import type { Ticket } from "../shared/ticket.ts";
import { type Disk, FileCache, type FileContent, isMissing, NODE_DISK, NOT_A_FILE, randomId } from "./files.ts";
import {
  batchesOf,
  changedByAgent,
  changedByUser,
  changesOf,
  EMPTY_HISTORY,
  type History,
  historySchema,
  markedSeen,
  type Occasion,
  type Project,
  removalsOf,
  undone,
  withoutOldEntries,
} from "./history.ts";
import { LockTimeout, withLock } from "./lock.ts";
import { type Document, emptyTree, parseTree, renderReadableTree, treeFile, UnreadableTree } from "./markdown.ts";
import { dismissNotices, isNoticeFile, keptStatePath, noticeOf, removeOldCopies } from "./notices.ts";
import { RejectedChange } from "./operations.ts";
import { openQuestions, stepStatuses } from "./status.ts";
import { readTicket, ticketChanges, ticketFile, ticketFolderIds } from "./tickets.ts";
import { type FileChange, isLeftover, OutdatedRead, Transaction, transactionPaths } from "./transaction.ts";

const PLANS = "plans";
const TREES: readonly TreeKind[] = ["what", "how"];
const TREE_FILE = /^[a-z0-9][a-z0-9-]*\.(what|how)\.md$/;

const NEWLINE = 0x0a;

const STATE_VERSION = 2;
/** The first version held suggestions, which are discarded, and had no version number. */
const suggestionStateSchema = z.object({ suggestions: z.array(z.unknown()), version: z.undefined() });
const stateSchema = historySchema.extend({ version: z.literal(STATE_VERSION) });

/** Other programs can edit the plan at any time, but rarely during the few milliseconds of a change. */
const MAX_ATTEMPTS = 5;
/** Far longer than any change takes. */
const LOCK_TIMEOUT_MS = 10_000;

interface Loaded extends Project {
  readonly folder: string;
  /** Every file that this content comes from. Null for a missing file. */
  readonly files: ReadonlyMap<string, FileContent | null>;
  /** Why each unreadable tree cannot be read. */
  readonly problems: ReadonlyMap<TreeKind, string>;
  /** The kept copies in the state folder, and the markers of those that the user has seen. */
  readonly noticeFiles: readonly string[];
  readonly notice: string | null;
}

interface Reading {
  readonly snapshot: Snapshot;
  /** Agents of chats whose item is no longer in a tree. Their mapping stays, so restoring the item restores its chat. */
  readonly removedChats: string[];
}

/** What the store remembers about one `plans` folder between two calls. */
interface FolderMemory {
  readonly cache: FileCache;
  loaded?: Loaded;
  reading?: { readonly of: Loaded; readonly result: Reading };
  /** The notice files behind the last reading for the panel. */
  shownNoticeFiles: readonly string[];
}

export interface PlanStoreOptions {
  /** Holds change records and chats, which are not part of the project. */
  readonly stateDirectory: string;
  /** The search for an existing `plans` folder stops here. */
  readonly home: string;
  readonly now?: () => Date;
  readonly disk?: Disk;
  /** How long to wait for another Paseo process that changes the same plan. */
  readonly lockTimeoutMs?: number;
}

/** Every method takes the folder of a workspace or an agent. */
export class PlanStore {
  readonly #options: Required<PlanStoreOptions>;
  readonly #queues = new Map<string, Promise<unknown>>();
  readonly #memories = new Map<string, FolderMemory>();
  #placed: Promise<unknown> = Promise.resolve();

  constructor(options: PlanStoreOptions) {
    const { now = () => new Date(), disk = NODE_DISK, lockTimeoutMs = LOCK_TIMEOUT_MS } = options;
    this.#options = { ...options, now, disk, lockTimeoutMs };
  }

  async hasPlans(directory: string): Promise<boolean> {
    return hasPlanTree(await treeFiles(await this.#plansFolder(directory)));
  }

  async snapshot(directory: string): Promise<Snapshot> {
    return this.#inTurn(directory, async (folder) => this.#readingOf(await this.#current(folder)).snapshot);
  }

  /**
   * For the panel, because the user counts as having seen the notice afterwards. Returns the same
   * objects until the plan changes. The caller must not change them.
   */
  async read(directory: string): Promise<Reading> {
    return this.#inTurn(directory, async (folder) => {
      const loaded = await this.#current(folder);
      this.#memoryOf(folder).shownNoticeFiles = loaded.noticeFiles;
      return this.#readingOf(loaded);
    });
  }

  async ticket(directory: string, tree: TreeKind, id: string): Promise<Ticket | null> {
    const { documents } = await this.#inTurn(directory, (folder) => this.#current(folder));
    const item = documents.get(tree)?.items.find((candidate) => candidate.id === id);
    if (!item) throw new RejectedChange(`No item in the ${tree === "what" ? "What" : "How"} tree has the ID ${id}.`);
    return item.ticket;
  }

  async changeAsUser(directory: string, operation: Operation): Promise<void> {
    await this.#change(directory, (project) => changedByUser(project, operation, this.#occasion()), {
      dismissesNotices: true,
    });
  }

  /** Applies all operations or none, across both trees. */
  async changeAsAgent(
    directory: string,
    agent: { readonly id: string; readonly name: string },
    operations: readonly Operation[],
  ): Promise<void> {
    await this.#change(directory, (project) =>
      changedByAgent(project, {
        operations,
        agentId: agent.id,
        author: agent.name,
        ...this.#occasion(),
      }),
    );
  }

  async markSeen(
    directory: string,
    named: { readonly changeIds: readonly string[]; readonly removalIds: readonly string[] },
  ): Promise<void> {
    await this.#change(directory, (project) => ({ ...project, history: markedSeen(project.history, named) }));
  }

  async undo(directory: string, target: UndoTarget): Promise<void> {
    await this.#change(directory, (project) => undone(project, target, this.#occasion()), { dismissesNotices: true });
  }

  async setChat(directory: string, chat: Chat): Promise<void> {
    await this.#change(directory, ({ documents, history }) => {
      const others = history.chats.filter(({ tree, itemId }) => tree !== chat.tree || itemId !== chat.itemId);
      return { documents, history: { ...history, chats: [...others, chat] } };
    });
  }

  async #change(
    directory: string,
    change: (project: Project) => Project,
    { dismissesNotices = false } = {},
  ): Promise<void> {
    await this.#inTurn(directory, async (folder) => {
      for (let attempt = 1; ; attempt++) {
        try {
          await this.#locked(folder, async () => {
            const before = await this.#load(folder);
            await this.#save(before, change(before));
            await this.#tidyNotices(folder, { dismissesNotices });
          });
          return;
        } catch (error) {
          if (!(error instanceof OutdatedRead) || attempt === MAX_ATTEMPTS) throw error;
        }
      }
    });
  }

  /** The change is complete by now, so a failure here must not look like a failed change. */
  async #tidyNotices(folder: string, { dismissesNotices }: { readonly dismissesNotices: boolean }): Promise<void> {
    const { disk, stateDirectory, now } = this.#options;
    const files = (await this.#stateFiles(folder)).filter(isNoticeFile);
    const shown = this.#memoryOf(folder).shownNoticeFiles;
    try {
      if (dismissesNotices) await dismissNotices(disk, stateDirectory, files.filter((name) => shown.includes(name)), now());
      await removeOldCopies(disk, stateDirectory, files, now());
    } catch (error) {
      console.error("The old copies of a plan could not be cleaned up yet", error);
    }
  }

  /** Keeps other Paseo processes from changing or repairing the plan during the work. */
  async #locked<Result>(folder: string, work: () => Promise<Result>): Promise<Result> {
    const { stateDirectory, lockTimeoutMs } = this.#options;
    await mkdir(stateDirectory, { recursive: true });
    try {
      return await withLock(`${this.#statePrefix(folder)}.lock`, lockTimeoutMs, work);
    } catch (error) {
      if (!(error instanceof LockTimeout)) throw error;
      throw new RejectedChange("Another Paseo process is still changing this plan. Try again later.");
    }
  }

  /**
   * Runs the work on one folder in the order of the calls. A read during a change could combine an
   * old tree with a new one, and two changes at once would lose the first one's result.
   */
  async #inTurn<Result>(directory: string, work: (folder: string) => Promise<Result>): Promise<Result> {
    // Finding the folder takes a varying time, so it also happens in the order of the calls.
    const placed = this.#placed.then(async () => {
      const folder = await this.#plansFolder(directory);
      const result = (this.#queues.get(folder) ?? Promise.resolve()).then(() => work(folder));
      this.#queues.set(folder, result.catch(() => undefined));
      // The next call waits for the folder only, so projects do not hold each other up.
      return { result };
    });
    this.#placed = placed.catch(() => undefined);
    return (await placed).result;
  }

  async #save(before: Loaded, after: Project): Promise<void> {
    const history = withoutOldEntries(after.history, this.#options.now());
    const isTreeChanged = TREES.some((tree) => after.documents.get(tree) !== before.documents.get(tree));
    const isIdNeeded = isTreeChanged || history.chats !== before.history.chats;
    const changed = [...after.documents].filter(
      // A link or a chat would lose an item whose ID exists only in memory.
      ([tree, document]) => document !== before.documents.get(tree) || (isIdNeeded && document.hasUnwrittenIds),
    );
    const changes = changed.flatMap(([tree, document]): FileChange[] => [
      ...ticketChanges(before.folder, tree, before.documents.get(tree)!.items, document.items),
      { path: join(before.folder, treeFile(tree)), content: textOf(document), followsLink: true },
    ]);
    const transaction = this.#transaction(before.folder);
    const isHistoryChanged = history !== before.history;
    const state = { path: this.#statePath(before.folder), content: stateOf(history) };
    // One file alone is never half changed, so the frequent marks need no journal.
    if (changes.length === 0 && isHistoryChanged) return transaction.write(state.path, state.content);
    await transaction.commit(isHistoryChanged ? [...changes, state] : changes, before.files);
  }

  /** Returns the same object until one of the files changes. Without a change, this takes no lock. */
  async #current(folder: string): Promise<Loaded> {
    const known = this.#memoryOf(folder).loaded;
    const stateFiles = await this.#stateFiles(folder);
    if (known && !stateFiles.some(isLeftover) && (await this.#isCurrent(known, stateFiles))) return known;
    return this.#locked(folder, () => this.#load(folder));
  }

  /** The caller must hold the lock. */
  async #load(folder: string): Promise<Loaded> {
    const memory = this.#memoryOf(folder);
    await this.#repair(folder);
    if (memory.loaded && (await this.#isCurrent(memory.loaded, await this.#stateFiles(folder)))) return memory.loaded;

    const files = new Map<string, FileContent | null>();
    const read = async (path: string) => {
      const content = await this.#readFile(folder, path);
      files.set(path, content);
      return content;
    };
    const documents = new Map<TreeKind, Document>();
    const problems = new Map<TreeKind, string>();
    for (const tree of TREES) {
      try {
        documents.set(tree, await loadTree(folder, tree, read));
      } catch (error) {
        if (!(error instanceof UnreadableTree)) throw error;
        problems.set(tree, error.message);
      }
    }
    const history = await this.#history(folder, read);
    const noticeFiles = (await this.#stateFiles(folder)).filter(isNoticeFile);
    const notice = await noticeOf(this.#options.stateDirectory, noticeFiles);
    memory.cache.keepOnly(files);
    memory.loaded = { folder, documents, problems, history, files, noticeFiles, notice };
    return memory.loaded;
  }

  /** Reads the same files again, and looks for tickets and notices that are new. */
  async #isCurrent(known: Loaded, stateFiles: readonly string[]): Promise<boolean> {
    if (stateFiles.filter(isNoticeFile).join() !== known.noticeFiles.join()) return false;
    for (const [tree, { items }] of known.documents) {
      const withFolder = await ticketFolderIds(known.folder, tree);
      // Also catches a folder that a link has replaced, whose files must not be read again.
      const isOutdated = ({ id }: { id: string }) =>
        withFolder.has(id) !== known.files.has(ticketFile(known.folder, tree, id));
      if (items.some(isOutdated)) return false;
    }
    const contents = await Promise.all(
      [...known.files].map(async ([path, content]) => (await this.#readFile(known.folder, path)) === content),
    );
    return contents.every(Boolean);
  }

  /**
   * The user may link a tree to a file elsewhere. A linked ticket could come from a stranger's
   * repository. The callers read no ticket below a linked folder, because `ticketFolderIds` omits it.
   */
  #readFile(folder: string, path: string): Promise<FileContent | null> {
    const { cache } = this.#memoryOf(folder);
    const isTree = TREES.some((tree) => path === join(folder, treeFile(tree)));
    return isTree ? cache.readThroughLink(path) : cache.read(path);
  }

  /** Cleans up after a process that died. The caller must hold the lock, so no live process owns these files. */
  async #repair(folder: string): Promise<void> {
    if (!(await this.#stateFiles(folder)).some(isLeftover)) return;
    try {
      await this.#transaction(folder).recover();
      for (const name of (await this.#stateFiles(folder)).filter(isLeftover)) {
        await this.#options.disk.remove(join(this.#options.stateDirectory, name));
      }
    } catch (error) {
      throw new Error("An interrupted change of the plan could not be undone yet. The next read tries again.", {
        cause: error,
      });
    }
  }

  async #history(folder: string, read: (path: string) => Promise<FileContent | null>): Promise<History> {
    const path = this.#statePath(folder);
    const source = await read(path);
    const history = source === null ? EMPTY_HISTORY : parseState(source.text);
    if (history !== null) return history;
    await this.#options.disk.rename(path, keptStatePath(this.#statePrefix(folder), randomId()));
    await read(path);
    return EMPTY_HISTORY;
  }

  #readingOf(loaded: Loaded): Reading {
    const memory = this.#memoryOf(loaded.folder);
    if (memory.reading?.of !== loaded) memory.reading = { of: loaded, result: readingOf(loaded) };
    return memory.reading.result;
  }

  #occasion(): Occasion {
    return { now: this.#options.now(), newId: randomId };
  }

  #memoryOf(folder: string): FolderMemory {
    const memory = this.#memories.get(folder) ?? { cache: new FileCache(), shownNoticeFiles: [] };
    this.#memories.set(folder, memory);
    return memory;
  }

  #transaction(folder: string): Transaction {
    return new Transaction(this.#options.disk, transactionPaths(this.#statePrefix(folder)));
  }

  async #plansFolder(directory: string): Promise<string> {
    let ignoredOnly: string | null = null;
    for (let folder = directory; folder !== this.#options.home; folder = dirname(folder)) {
      const plans = join(folder, PLANS);
      const files = await treeFiles(plans);
      if (hasPlanTree(files)) return plans;
      if (files.size > 0) ignoredOnly ??= plans;
      if (dirname(folder) === folder) break;
    }
    return ignoredOnly ?? join(directory, PLANS);
  }

  #statePath(folder: string): string {
    return `${this.#statePrefix(folder)}.json`;
  }

  /** The names of all files that the store keeps for one plan start with this path and a dot. */
  #statePrefix(folder: string): string {
    return join(this.#options.stateDirectory, createHash("sha256").update(folder).digest("hex").slice(0, 16));
  }

  async #stateFiles(folder: string): Promise<string[]> {
    const prefix = `${basename(this.#statePrefix(folder))}.`;
    return [...(await folderNames(this.#options.stateDirectory))].filter((name) => name.startsWith(prefix)).toSorted();
  }
}

/** Null when the file is damaged, or comes from a newer version of the plugin. */
function parseState(source: string): History | null {
  try {
    const state: unknown = JSON.parse(source);
    if (suggestionStateSchema.safeParse(state).success) return EMPTY_HISTORY;
    const { version: _version, ...history } = stateSchema.parse(state);
    return history;
  } catch {
    return null;
  }
}

function stateOf(history: History): string {
  return `${JSON.stringify({ version: STATE_VERSION, ...history })}\n`;
}

function textOf(document: Document): string {
  const text = renderReadableTree(document);
  if (text === null) {
    throw new RejectedChange(`${treeFile(document.kind)} cannot hold this text. Remove unusual characters and try again.`);
  }
  return text;
}

async function loadTree(
  folder: string,
  tree: TreeKind,
  read: (path: string) => Promise<FileContent | null>,
): Promise<Document> {
  const source = await read(join(folder, treeFile(tree)));
  if (source === NOT_A_FILE) throw new UnreadableTree("It is a link to a missing file, or it is not a file.");
  const document = source === null ? emptyTree(tree) : parseTree(tree, validText(source));
  const withFolder = await ticketFolderIds(folder, tree);
  const items = await Promise.all(
    document.items.map(async (item) =>
      withFolder.has(item.id) ? { ...item, ticket: await readTicket(folder, tree, item.id, read) } : item,
    ),
  );
  return { ...document, items };
}

/** Decoding replaces invalid bytes, and the next change would write the replacement. */
function validText({ bytes, text }: FileContent): string {
  const encoded = Buffer.from(text);
  if (encoded.equals(bytes)) return text;
  const invalidAt = encoded.findIndex((byte, index) => byte !== bytes[index]);
  const line = bytes.subarray(0, invalidAt).filter((byte) => byte === NEWLINE).length + 1;
  throw new UnreadableTree(`Line ${line}: the text is not valid UTF-8.`);
}

function readingOf(loaded: Loaded): Reading {
  const { chats } = loaded.history;
  return {
    snapshot: {
      folder: loaded.folder,
      what: toTree("what", loaded),
      how: toTree("how", loaded),
      changes: changesOf(loaded),
      removals: removalsOf(loaded),
      batches: batchesOf(loaded),
      chats: chats.filter((chat) => hasItem(loaded, chat)),
      notice: loaded.notice,
    },
    removedChats: chats
      // An unreadable file says nothing about which items still exist.
      .filter((chat) => loaded.documents.has(chat.tree) && !hasItem(loaded, chat))
      .map(({ agentId }) => agentId),
  };
}

function toTree(kind: TreeKind, { documents, problems }: Loaded): Tree {
  const document = documents.get(kind);
  return {
    kind,
    title: (document ?? emptyTree(kind)).title,
    items: [...(document?.items ?? [])],
    intro: document?.intro ?? "",
    openQuestions: document ? openQuestions(document) : 0,
    steps: kind === "how" ? stepStatuses(documents) : {},
    problem: problems.get(kind) ?? null,
  };
}

function hasItem({ documents }: Project, { tree, itemId }: Chat): boolean {
  return documents.get(tree)?.items.some((item) => item.id === itemId) ?? false;
}

function hasPlanTree(files: ReadonlySet<string>): boolean {
  return TREES.some((tree) => files.has(treeFile(tree)));
}

/** Includes the trees with other names, which the plugin ignores. */
async function treeFiles(folder: string): Promise<Set<string>> {
  return new Set([...(await folderNames(folder))].filter((name) => TREE_FILE.test(name)));
}

/** Empty for a missing folder. */
async function folderNames(folder: string): Promise<Set<string>> {
  try {
    return new Set(await readdir(folder));
  } catch (error) {
    if (isMissing(error)) return new Set();
    throw error;
  }
}
