import type { PluginClientContext } from "@getpaseo/plugin/client";
import { PlanPanel, ZOOM_OUT_ACTION, ZOOMED_SCOPE } from "./client/plan-panel.tsx";
import { SettingsScreen } from "./client/settings-screen.tsx";
import { TicketPanel, ticketParams } from "./client/ticket-panel.tsx";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "plan",
    title: "Plan",
    icon: "ListTree",
    locations: ["workspace", "explorer"],
    minWidth: 360,
    Component: PlanPanel,
  });
  client.addWorkspacePanel({
    id: "ticket",
    title: "Ticket",
    icon: "FileText",
    locations: ["workspace", "explorer"],
    minWidth: 360,
    params: ticketParams,
    identity: ({ tree, id }) => `${tree}#${id}`,
    Component: TicketPanel,
  });
  client.addSettingsScreen({
    id: "ai",
    title: "Plan Trees",
    icon: "ListTree",
    Component: SettingsScreen,
  });
  client.addAction({
    id: ZOOM_OUT_ACTION,
    title: "Go up one level in the plan",
    icon: "ArrowUp",
    context: "workspace",
  });
  client.addKeybinding({ action: ZOOM_OUT_ACTION, combo: "Escape", when: { scope: ZOOMED_SCOPE } });
  client.addCommandCenterItem({
    id: "open-plan",
    title: "Open plan",
    icon: "ListTree",
    keywords: ["tree", "what", "how", "steps"],
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "plan" });
    },
  });
  return () => {};
}
