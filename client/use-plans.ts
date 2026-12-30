import { useComposers, useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { changeRpc, decideRpc, type Operation, readRpc, type Snapshot } from "../shared/contract.ts";

const REFRESH_MS = 2_000;

interface Versioned {
  readonly version: string;
  readonly snapshot: Snapshot;
}

export type Decide = (suggestionId: string, decision: "accept" | "reject", text?: string) => void;

export interface Plans {
  /** Undefined until the first read. */
  readonly snapshot: Snapshot | undefined;
  readonly error: Error | null;
  /** Shows a refusal or an error to the user, then reads the plans again. */
  readonly run: (request: () => Promise<{ refusal?: string | null } | void>) => void;
  readonly change: (operation: Operation) => void;
  readonly decide: Decide;
  /** Puts text in the focused chat's message box for the user to review. */
  readonly ask: (message: string) => void;
}

export function usePlans(workspaceId: string): Plans {
  const toast = useToast();
  const queries = useQueryClient();
  const [focusedComposer] = useComposers({ focused: true });
  const read = useRpc(readRpc);
  const change = useRpc(changeRpc);
  const decide = useRpc(decideRpc);

  const queryKey = ["plan-trees", workspaceId];
  const plans = useQuery({
    queryKey,
    queryFn: async (): Promise<Versioned> => {
      const previous = queries.getQueryData<Versioned>(queryKey);
      const { version, snapshot } = await read({ workspaceId, known: previous?.version });
      return snapshot === null ? previous! : { version, snapshot };
    },
    refetchInterval: REFRESH_MS,
  });
  const mutation = useMutation({
    // Changes to one file must reach the daemon in the order that the user made them.
    scope: { id: `plan-trees-${workspaceId}` },
    mutationFn: (request: Parameters<Plans["run"]>[0]) => request(),
    onSuccess: (outcome) => {
      if (outcome?.refusal) toast.error(outcome.refusal);
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => queries.invalidateQueries({ queryKey }),
  });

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
    error: plans.error,
    run: (request) => mutation.mutate(request),
    change: (operation) => mutation.mutate(() => change({ workspaceId, operation })),
    decide: (suggestionId, decision, text) =>
      mutation.mutate(() => decide({ workspaceId, suggestionId, decision, text })),
    ask: (message) => {
      insert(message).catch((error: Error) => toast.error(error.message));
    },
  };
}
