import { useComposers, useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type Chat,
  changeRpc,
  markSeenRpc,
  type Operation,
  readRpc,
  type Snapshot,
  undoRpc,
  type UndoTarget,
} from "../shared/contract.ts";
import { messageFor } from "./error-text.ts";
import type { SeenIds } from "./marks.ts";

const REFRESH_MS = 2_000;
const NOT_READ = "The app could not read the plan from the host.";
const NOT_SAVED = "The change could not be saved. Try again.";

interface Versioned {
  readonly version: string;
  readonly snapshot: Snapshot;
  readonly newPlanFolders: readonly string[];
  readonly chats: readonly Chat[];
}

type Request = () => Promise<{ refusal?: string | null }>;

export interface Plans {
  /** Undefined until the first read. */
  readonly snapshot: Snapshot | undefined;
  /** Where the first item can create the plan, with the default first. Empty when a plan exists. */
  readonly newPlanFolders: readonly string[];
  /** The chats of the items that are in the trees. */
  readonly chats: readonly Chat[];
  /** Why the last read failed. The snapshot is then out of date. */
  readonly error: Error | null;
  readonly retry: () => void;
  readonly change: (operation: Operation) => void;
  /** Resolves with the reason when the plan did not change, and reports it nowhere else. */
  readonly save: (operation: Operation, newPlanFolder?: string) => Promise<string | null>;
  readonly undo: (target: UndoTarget) => void;
  /** Resolves with false when the marks stay. */
  readonly markSeen: (ids: SeenIds) => Promise<boolean>;
  /** Puts text in the focused chat's message box for the user to review. */
  readonly ask: (message: string) => void;
}

export function usePlans(workspaceId: string): Plans {
  const toast = useToast();
  const queries = useQueryClient();
  const [focusedComposer] = useComposers({ focused: true });
  const read = useRpc(readRpc);
  const change = useRpc(changeRpc);
  const undo = useRpc(undoRpc);
  const markSeen = useRpc(markSeenRpc);

  const queryKey = ["plan-trees", workspaceId];
  const plans = useQuery({
    queryKey,
    queryFn: async (): Promise<Versioned> => {
      const previous = queries.getQueryData<Versioned>(queryKey);
      const { version, snapshot, ...rest } = await read({ workspaceId, known: previous?.version }).catch((error) => {
        throw new Error(messageFor(error, NOT_READ));
      });
      return { version, snapshot: snapshot ?? previous!.snapshot, ...rest };
    },
    refetchInterval: REFRESH_MS,
    // the host can be this machine, which needs no internet connection
    networkMode: "always",
  });
  const mutation = useMutation({
    // Changes to one file must reach the daemon in the order that the user made them.
    scope: { id: `plan-trees-${workspaceId}` },
    networkMode: "always",
    mutationFn: async (request: Request): Promise<string | null> => {
      try {
        return (await request()).refusal ?? null;
      } catch (error) {
        return messageFor(error, NOT_SAVED);
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey }),
  });

  const send = (request: Request) => mutation.mutateAsync(request);
  const sendOrToast = async (request: Request): Promise<boolean> => {
    const problem = await send(request);
    if (problem !== null) toast.error(problem);
    return problem === null;
  };

  const insert = async (message: string) => {
    if (!focusedComposer) {
      toast.error("Open this panel in the Explorer beside a chat, then try again.");
      return;
    }
    focusedComposer.insertText(message);
    await focusedComposer.focus();
  };
  return {
    snapshot: plans.data?.snapshot,
    newPlanFolders: plans.data?.newPlanFolders ?? [],
    chats: plans.data?.chats ?? [],
    error: plans.error,
    retry: () => void plans.refetch(),
    change: (operation) => void sendOrToast(() => change({ workspaceId, operation })),
    save: (operation, newPlanFolder) => send(() => change({ workspaceId, operation, newPlanFolder })),
    undo: (target) => void sendOrToast(() => undo({ workspaceId, target })),
    markSeen: (ids) => sendOrToast(() => markSeen({ workspaceId, ...ids })),
    ask: (message) => {
      insert(message).catch((error) =>
        toast.error(messageFor(error, "The text did not reach the message box. Try again.")),
      );
    },
  };
}
