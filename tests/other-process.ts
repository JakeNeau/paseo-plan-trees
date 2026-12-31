import { join } from "node:path";
import { type Disk, NODE_DISK } from "../server/files.ts";
import { PlanStore } from "../server/store.ts";
import type { Operation } from "../shared/contract.ts";

/**
 * A second Paseo process for the tests. `pause` stops inside a change, right after it replaced the
 * What tree, until it receives a message. `add` adds items one call at a time.
 */
const [, , mode, home, prefix] = process.argv;
const root = join(home, "project");
const agent = { id: `agent-${prefix}`, name: "Other" };

const pausing: Disk = {
  ...NODE_DISK,
  async rename(from, to) {
    await NODE_DISK.rename(from, to);
    if (!to.endsWith("plan.what.md")) return;
    process.send!("paused");
    await new Promise((resolve) => process.once("message", resolve));
  },
};

const store = new PlanStore({
  stateDirectory: join(home, "state"),
  home,
  ...(mode === "pause" ? { disk: pausing } : {}),
});

if (mode === "pause") {
  await store.changeAsAgent(root, agent, [
    { type: "remove", tree: "what", id: "aaaaaa", reason: "Not needed." },
    { type: "add", tree: "how", id: "zzzzzz", parentId: null, kind: "step", text: "From the other process" },
  ]);
} else {
  for (let number = 10; number < 25; number++) {
    const id = `${prefix}${number}`;
    const operations: Operation[] = [
      { type: "add", tree: "what", id, parentId: null, kind: "want", text: id },
      { type: "add", tree: "how", id, parentId: null, kind: "step", text: id },
    ];
    await store.changeAsAgent(root, agent, operations);
  }
}
process.disconnect();
