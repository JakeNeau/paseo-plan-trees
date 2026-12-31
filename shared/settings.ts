import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Host scope, because the server starts the agents that use the model. */
export const aiSettings = defineSettings({
  id: "ai",
  scope: "host",
  version: 1,
  schema: z.object({
    /** In `provider/model` format. Null until the user chooses, because plan text goes to this model. */
    model: z
      .string()
      .regex(/^[^/]+\/.+$/)
      .nullable()
      .default(null),
  }),
});

/** Whether agents of a provider can read files although the plugin grants them no file tools. */
const FILE_ACCESS = { claude: "none", opencode: "none", codex: "read" } as const;

/** A provider that the plugin can limit to the plan tools. It uses no other provider. */
export type LimitedProvider = keyof typeof FILE_ACCESS;

export function isLimitedProvider(provider: string): provider is LimitedProvider {
  return Object.hasOwn(FILE_ACCESS, provider);
}

/** What the user must know about a provider before choosing one of its models. */
export function accessNote(provider: string): string {
  if (!isLimitedProvider(provider)) {
    return "Not available, because this provider cannot be limited to the plan tools.";
  }
  return FILE_ACCESS[provider] === "read"
    ? "Can read files on this host, but cannot change them."
    : "Cannot read files. Chats use only the plan tools.";
}
