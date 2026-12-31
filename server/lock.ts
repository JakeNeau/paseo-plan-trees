import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

const RETRY_MS = 20;
const SQLITE_BUSY = 5;

/** Another process holds the lock, and is alive. */
export class LockTimeout extends Error {}

/**
 * Runs the work while no other process holds the lock on this path.
 *
 * SQLite locks the file through the operating system, which releases the lock when the process
 * ends in any way. No lock can therefore be stale, and nothing depends on process IDs. The file
 * stays empty. It must never be deleted, because two processes could then lock different files.
 */
export async function withLock<Result>(
  path: string,
  timeoutMs: number,
  work: () => Promise<Result>,
): Promise<Result> {
  const lock = new DatabaseSync(path);
  try {
    await acquire(lock, timeoutMs);
    return await work();
  } finally {
    lock.close();
  }
}

async function acquire(lock: DatabaseSync, timeoutMs: number): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!tryAcquire(lock)) {
    if (performance.now() >= deadline) throw new LockTimeout();
    await sleep(RETRY_MS);
  }
}

function tryAcquire(lock: DatabaseSync): boolean {
  try {
    lock.exec("BEGIN EXCLUSIVE");
    return true;
  } catch (error) {
    if ((error as { errcode?: number }).errcode === SQLITE_BUSY) return false;
    throw error;
  }
}
