import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Disk } from "./files.ts";

/**
 * Problems that the user must know about. Each one is a kept copy in the state folder, so a notice
 * exists exactly as long as the file it points to, and also survives a damaged state file.
 */
const KEPT_COPY = /\.kept-(completed|undone|journal|state)-[0-9a-f]+\.(?:md|json)$/;
/** An empty file beside the kept copy. Its name holds the time when the user had seen the notice. */
const SEEN_MARKER = /^(.*\.kept-.*)\.seen-(\d+)$/;

const KEPT_DAYS = 30;
const DAY_MS = 86_400_000;

export function isNoticeFile(name: string): boolean {
  return KEPT_COPY.test(name) || SEEN_MARKER.test(name);
}

/** For a state file that nobody can read. */
export function keptStatePath(prefix: string, id: string): string {
  return `${prefix}.kept-state-${id}.json`;
}

/** Null when the user has seen everything. */
export async function noticeOf(stateDirectory: string, files: readonly string[]): Promise<string | null> {
  const notices = await Promise.all(unseen(files).map((name) => sentencesOf(join(stateDirectory, name))));
  return notices.length === 0 ? null : notices.join("\n");
}

export async function dismissNotices(
  disk: Disk,
  stateDirectory: string,
  files: readonly string[],
  now: Date,
): Promise<void> {
  for (const name of unseen(files)) {
    await disk.write(join(stateDirectory, `${name}.seen-${now.getTime()}`), Buffer.alloc(0));
  }
}

/** Removes the copies that the user has known about for long enough. */
export async function removeOldCopies(
  disk: Disk,
  stateDirectory: string,
  files: readonly string[],
  now: Date,
): Promise<void> {
  for (const { marker, copy, seenAt } of markersOf(files)) {
    if (now.getTime() - seenAt < KEPT_DAYS * DAY_MS) continue;
    // Without its marker, the copy would show its notice again.
    if (files.includes(copy)) await disk.remove(join(stateDirectory, copy));
    await disk.remove(join(stateDirectory, marker));
  }
}

function unseen(files: readonly string[]): string[] {
  const seen = new Set(markersOf(files).map(({ copy }) => copy));
  return files.filter((name) => KEPT_COPY.test(name) && !seen.has(name));
}

function markersOf(files: readonly string[]): { marker: string; copy: string; seenAt: number }[] {
  return files.flatMap((marker) => {
    const match = SEEN_MARKER.exec(marker);
    return match ? [{ marker, copy: match[1], seenAt: Number(match[2]) }] : [];
  });
}

async function sentencesOf(path: string): Promise<string> {
  const kind = KEPT_COPY.exec(path)?.[1];
  if (kind === "state") {
    return `The marks, Undo records, and chats of this plan were lost, because their file was damaged. The old file is at ${path}.`;
  }
  if (kind === "journal") {
    return `A change to the plan was interrupted, and its recovery file is damaged. Check both trees. The file is at ${path}.`;
  }
  const [firstLine] = (await readFile(path, "utf8")).split("\n", 1);
  return `${firstLine} The earlier content is at ${path}.`;
}
