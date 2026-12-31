import type { PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import type { Snapshot } from "../shared/contract.ts";
import { type Place, type SeenIds, unseenIds } from "./marks.ts";

/** Paseo keeps a few background tabs mounted, so a mounted panel can be out of sight. */
export function isTabShown(
  { panes, tabs, focusedTabId, explorer }: PluginWorkspaceLayoutState,
  tabId: string,
  compact: boolean,
): boolean {
  const onTop = tabs.find(({ id, paneId }) => id === focusedTabId && paneId === null);
  if (onTop) return onTop.id === tabId;
  const pane = panes.find(({ activeTabId }) => activeTabId === tabId);
  if (!pane) return false;
  // the Explorer lies over the other panes on a phone
  return !(compact && explorer.visible && pane.kind !== "explorer");
}

/** Every condition for the user to be looking at the card of the selected item. */
export interface Attention {
  readonly isAppInFront: boolean;
  readonly isTabShown: boolean;
  readonly isCardShown: boolean;
}

/**
 * What the user now looks at for the first time, or null when there is nothing to mark.
 * `pending` holds the IDs that the panel already sent.
 */
export function newlySeen(
  snapshot: Snapshot,
  place: Place,
  attention: Attention,
  pending: ReadonlySet<string>,
): SeenIds | null {
  if (!attention.isAppInFront || !attention.isTabShown || !attention.isCardShown) return null;
  const unseen = unseenIds(snapshot, place);
  const isNew = (id: string) => !pending.has(id);
  const changeIds = unseen.changeIds.filter(isNew);
  const removalIds = unseen.removalIds.filter(isNew);
  return changeIds.length + removalIds.length === 0 ? null : { changeIds, removalIds };
}
