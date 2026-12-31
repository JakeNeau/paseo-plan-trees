import { readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { TreeKind } from "../shared/contract.ts";
import { isMissing } from "./files.ts";
import { treeFile } from "./markdown.ts";

const PLANS = "plan-trees";
const TREES: readonly TreeKind[] = ["what", "how"];
const TREE_FILE = /^[a-z0-9][a-z0-9-]*\.(what|how)\.md$/;

export interface PlanPlace {
  /** The `plan-trees` folder to use. It may not exist yet. */
  readonly folder: string;
  /** Every `plan-trees` folder that a new plan can go in, with the default first. Empty when a plan exists. */
  readonly newPlanFolders: readonly string[];
}

/**
 * Finds the nearest plan in a workspace folder or above it. Repositories can be nested, so the
 * search ends at the outermost one. Outside a repository, only the workspace folder counts.
 */
export async function locatePlan(directory: string, home: string): Promise<PlanPlace> {
  const { folders, repositories } = await reachOf(directory, home);
  let ignoredOnly: string | null = null;
  for (const folder of folders) {
    const plans = join(folder, PLANS);
    const files = await treeFiles(plans);
    if (hasPlanTree(files)) return { folder: plans, newPlanFolders: [] };
    if (files.size > 0) ignoredOnly ??= plans;
  }
  if (ignoredOnly !== null) return { folder: ignoredOnly, newPlanFolders: [] };
  const newPlanFolders = [...new Set([directory, ...repositories])].toReversed().map((folder) => join(folder, PLANS));
  return { folder: newPlanFolders[0], newPlanFolders };
}

export async function hasPlan(plansFolder: string): Promise<boolean> {
  return hasPlanTree(await treeFiles(plansFolder));
}

/** Empty for a missing folder. */
export async function folderNames(folder: string): Promise<Set<string>> {
  try {
    return new Set(await readdir(folder));
  } catch (error) {
    if (isMissing(error)) return new Set();
    throw error;
  }
}

/** Both lists start with the innermost folder. */
async function reachOf(
  directory: string,
  home: string,
): Promise<{ readonly folders: readonly string[]; readonly repositories: readonly string[] }> {
  const candidates = foldersBelow(home, directory);
  const areRepositories = await Promise.all(candidates.map(isRepository));
  const outermost = areRepositories.lastIndexOf(true);
  return {
    folders: outermost === -1 ? [directory] : candidates.slice(0, outermost + 1),
    repositories: candidates.filter((_folder, index) => areRepositories[index]),
  };
}

/** The folder and those above it, without the home directory. */
function foldersBelow(home: string, directory: string): readonly string[] {
  const folders: string[] = [];
  for (let folder = directory; folder !== home; folder = dirname(folder)) {
    folders.push(folder);
    if (dirname(folder) === folder) break;
  }
  return folders;
}

/** In a worktree or a submodule, `.git` is a file. */
async function isRepository(folder: string): Promise<boolean> {
  try {
    await stat(join(folder, ".git"));
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function hasPlanTree(files: ReadonlySet<string>): boolean {
  return TREES.some((tree) => files.has(treeFile(tree)));
}

/** Includes the trees with other names, which the plugin ignores. */
async function treeFiles(folder: string): Promise<Set<string>> {
  return new Set([...(await folderNames(folder))].filter((name) => TREE_FILE.test(name)));
}
