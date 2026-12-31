import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, rmdir, stat, unlink } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/** Every way in which the store changes files, so a test can stop it at any step. */
export interface Disk {
  /** Resolves only after the content is safe from a power failure. */
  write(path: string, content: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  makeFolder(path: string): Promise<void>;
  /** Fails when the folder is not empty. */
  removeFolder(path: string): Promise<void>;
}

export const NODE_DISK: Disk = {
  async write(path, content) {
    const file = await open(path, "w");
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }
  },
  rename,
  remove: unlink,
  async makeFolder(path) {
    await mkdir(path, { recursive: true });
  },
  removeFolder: rmdir,
};

export interface FileContent {
  readonly bytes: Buffer;
  readonly text: string;
}

/** Stands for a link to a missing file, or for something that is not a file. */
export const NOT_A_FILE: FileContent = { bytes: Buffer.alloc(0), text: "" };

/** Returns the same object until the file changes, so a caller can compare contents by identity. */
export class FileCache {
  readonly #files = new Map<string, { readonly version: string; readonly content: FileContent }>();

  /** Null for a missing file. Also for a symbolic link, which could show a file from outside the project. */
  async read(path: string): Promise<FileContent | null> {
    const stats = await unlessMissing(lstat(path, { bigint: true }));
    return stats?.isFile() ? this.#readVersion(path, versionOf(stats)) : this.#forget(path);
  }

  /** Null only when nothing has this name. */
  async readThroughLink(path: string): Promise<FileContent | null> {
    const stats = await unlessMissing(stat(path, { bigint: true }));
    if (stats?.isFile()) return this.#readVersion(path, versionOf(stats));
    this.#forget(path);
    return (await unlessMissing(lstat(path))) === null ? null : NOT_A_FILE;
  }

  /** Forgets the files that the last reading no longer used. */
  keepOnly(paths: ReadonlyMap<string, unknown>): void {
    for (const path of this.#files.keys()) if (!paths.has(path)) this.#files.delete(path);
  }

  async #readVersion(path: string, version: string): Promise<FileContent | null> {
    const known = this.#files.get(path);
    if (known?.version === version) return known.content;
    const bytes = await readOptional(path);
    if (bytes === null) return this.#forget(path);
    const content = { bytes, text: bytes.toString("utf8") };
    this.#files.set(path, { version, content });
    return content;
  }

  #forget(path: string): null {
    this.#files.delete(path);
    return null;
  }
}

/** The change time also catches an edit that keeps the size and the modification time. */
function versionOf(stats: { ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }): string {
  return [stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join();
}

/** The file that a write must replace, so that a symbolic link stays a link. */
export async function linkTarget(path: string): Promise<string> {
  const stats = await unlessMissing(lstat(path));
  return stats?.isSymbolicLink() ? realpath(path) : path;
}

/** The first symbolic link on the way from `root` to a folder inside it. Null when there is none. */
export async function linkedFolder(root: string, folder: string): Promise<string | null> {
  const names = relative(root, folder).split(sep);
  const folders = names.map((_, index) => join(root, ...names.slice(0, index + 1)));
  const stats = await Promise.all(folders.map((path) => unlessMissing(lstat(path))));
  return folders.find((_, index) => stats[index]?.isSymbolicLink()) ?? null;
}

/** Null when the file does not exist. */
export async function readOptional(path: string): Promise<Buffer | null> {
  return unlessMissing(readFile(path));
}

async function unlessMissing<Result>(work: Promise<Result>): Promise<Result | null> {
  try {
    return await work;
  } catch (error) {
    if (isMissing(error) || (error as NodeJS.ErrnoException).code === "ELOOP") return null;
    throw error;
  }
}

export function randomId(): string {
  return randomBytes(3).toString("hex");
}

export function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}
