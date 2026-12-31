import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { type AiMatch, cancelSearchRpc, pollSearchRpc, startSearchRpc } from "../shared/ai.ts";
import type { TreeKind } from "../shared/contract.ts";
import { messageFor } from "./error-text.ts";
import { useReadModel } from "./model-notice.tsx";

const POLL_MS = 700;

interface SearchState {
  readonly status: "idle" | "needs-model" | "running" | "found" | "failed";
  readonly question: string;
  readonly matches: readonly AiMatch[];
  /** Why the search failed. Null in every other state. */
  readonly message: string | null;
}

export interface AiSearch extends SearchState {
  /** Replaces a search that still runs. */
  readonly ask: (question: string) => void;
  readonly discard: () => void;
}

const IDLE: SearchState = { status: "idle", question: "", matches: [], message: null };

export function useAiSearch(workspaceId: string, tree: TreeKind): AiSearch {
  const [state, setState] = useState(IDLE);
  const latest = useRef<symbol | null>(null);
  const readModel = useReadModel();
  const start = useRpc(startSearchRpc);
  const poll = useRpc(pollSearchRpc);
  const cancel = useRpc(cancelSearchRpc);

  const discard = () => {
    latest.current = null;
    setState(IDLE);
  };
  useEffect(
    () => () => {
      latest.current = null;
      setState(IDLE);
    },
    [workspaceId, tree],
  );

  const run = async (question: string, isLatest: () => boolean): Promise<SearchState | null> => {
    if ((await readModel()) === null) return { ...IDLE, status: "needs-model", question };
    if (!isLatest()) return null;
    const { searchId } = await start({ workspaceId, tree, question });
    try {
      while (isLatest()) {
        const result = await poll({ searchId });
        if (result.state === "found") {
          return { status: "found", question, matches: result.matches, message: null };
        }
        if (result.state === "failed") {
          return { status: "failed", question, matches: [], message: result.message };
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      return null;
    } finally {
      // Canceling a finished search does nothing.
      cancel({ searchId }).catch(() => undefined);
    }
  };

  const ask = (input: string) => {
    const question = input.trim();
    if (question === "") return;
    const search = Symbol(question);
    const isLatest = () => latest.current === search;
    latest.current = search;
    setState({ ...IDLE, status: "running", question });
    run(question, isLatest)
      .catch((error: unknown) => ({
        ...IDLE,
        status: "failed" as const,
        question,
        message: messageFor(error, "The search could not run."),
      }))
      .then((next) => {
        if (next !== null && isLatest()) setState(next);
      });
  };

  return { ...state, ask, discard };
}
