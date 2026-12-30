import type { PluginClientContext } from "@getpaseo/plugin/client";
import { PlanPanel } from "./client/plan-panel.tsx";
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
    identity: ({ file, id }) => `${file}#${id}`,
    Component: TicketPanel,
  });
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
