import { type PluginWorkspacePanelProps, useTabState } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { z } from "zod";

const treeViewSchema = z.object({
  /** The current section. Null shows the whole tree. */
  sectionId: z.string().nullable(),
  /** Null selects the tree itself. */
  selectedId: z.string().nullable(),
  query: z.string(),
});

const planViewSchema = z.object({
  shown: z.enum(["what", "how"]),
  what: treeViewSchema,
  how: treeViewSchema,
});

export type TreeView = z.infer<typeof treeViewSchema>;
export type PlanView = z.infer<typeof planViewSchema>;

const NEW_TREE_VIEW: TreeView = { sectionId: null, selectedId: null, query: "" };
const NEW_PLAN_VIEW: PlanView = { shown: "what", what: NEW_TREE_VIEW, how: NEW_TREE_VIEW };

/** What the panel shows. The tab remembers it. */
export function usePlanView(
  tab: PluginWorkspacePanelProps["tab"],
): [PlanView, (update: (current: PlanView) => PlanView) => void] {
  const [saved, save] = useTabState(tab, planViewSchema, NEW_PLAN_VIEW);
  // local state keeps the search field responsive and lets two updates in one press build on each other
  const [view, setView] = useState(saved);
  const [initial] = useState(saved);
  useEffect(() => {
    if (view !== initial) save(view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  return [view, setView];
}
