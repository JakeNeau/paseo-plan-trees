import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { RejectedChange } from "./operations.ts";

const LOCAL = ".local";
const run = promisify(execFile);

/** Holds what belongs to this copy of a plan only, such as marks and Undo records. */
export function localFolder(plansFolder: string): string {
  return join(plansFolder, LOCAL);
}

/** Every program that changes the plan must use this lock, so its name is part of the file format. */
export function lockPath(plansFolder: string): string {
  return join(localFolder(plansFolder), "lock");
}

/** Creates the folder so that Git ignores it, whatever the repository itself ignores. */
export async function prepareLocalFolder(plansFolder: string): Promise<void> {
  // a recovery writes to the paths in its journal, which must not come from someone else's commit
  if (await isTracked(plansFolder)) {
    throw new RejectedChange(
      `Git tracks ${LOCAL} in the plan-trees folder, but its content must come from this computer. Remove it from Git, or delete it if you do not know where it came from.`,
    );
  }
  const folder = localFolder(plansFolder);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, ".gitignore"), "*\n");
}

/** False outside a repository. */
async function isTracked(plansFolder: string): Promise<boolean> {
  try {
    // a file system that ignores case would also open “.LOCAL”
    const { stdout } = await run("git", ["-C", plansFolder, "ls-files", "--", `:(icase)${LOCAL}`]);
    return stdout !== "";
  } catch {
    return false;
  }
}
