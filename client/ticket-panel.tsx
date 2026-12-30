import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { z } from "zod";
import type { Item, Tree } from "../shared/contract.ts";
import { withBody } from "../shared/ticket.ts";
import { Button, fontSize, Message, TextEditor, type Theme } from "./controls.tsx";
import { describeChange, KIND_NAMES } from "./rows.ts";
import { SuggestionCard } from "./suggestion-card.tsx";
import { FullTicket } from "./ticket-view.tsx";
import { type Plans, usePlans } from "./use-plans.ts";

export const ticketParams = z.object({ file: z.string(), id: z.string() });

const NEW_TICKET = "## Summary\n\n\n## Background\n\n\n## Effect\n\n\n## Assumptions\n\n";

export function TicketPanel({
  theme,
  workspaceId,
  params,
  tab,
}: PluginWorkspacePanelProps<z.infer<typeof ticketParams>>) {
  const plans = usePlans(workspaceId);
  const { colors } = theme;
  const tree = plans.snapshot?.trees.find(({ file }) => file === params.file);
  const item = tree?.items.find(({ id }) => id === params.id);
  const { setTitle } = tab;
  const title = item?.text ?? null;
  useEffect(() => setTitle(title), [setTitle, title]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
    >
      {tree && item ? (
        <TicketOf theme={theme} tree={tree} item={item} plans={plans} />
      ) : (
        <Message theme={theme} color={plans.error ? colors.statusDanger : colors.foregroundMuted}>
          {plans.error?.message ??
            (plans.snapshot ? "This item is no longer in the plan." : "Reading the ticket…")}
        </Message>
      )}
    </ScrollView>
  );
}

function TicketOf({
  theme,
  tree,
  item,
  plans,
}: {
  theme: Theme;
  tree: Tree;
  item: Item;
  plans: Plans;
}) {
  // The revision that the user started from, so a change made meanwhile is not overwritten.
  const [editing, setEditing] = useState<{ readonly base: Item["ticket"] } | null>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const { colors } = theme;
  const { ticket } = item;
  const small = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  const step = tree.steps[item.id];
  const suggestions = (plans.snapshot?.suggestions ?? []).filter(
    ({ operation }) =>
      operation.file === tree.file && operation.type !== "add" && operation.id === item.id,
  );
  const place = [tree.title, ...ancestorsOf(tree, item).map(({ text }) => text)].join(" › ");

  return (
    <>
      <View style={{ gap: 4 }}>
        <Text style={small}>{place}</Text>
        <Text
          accessibilityRole="header"
          style={{ color: colors.foreground, fontSize: fontSize(theme, "lg"), fontWeight: "600" }}
        >
          {item.text}
        </Text>
        <Text style={small}>{[KIND_NAMES[item.kind], ...(step ? [step.state] : [])].join(", ")}</Text>
        {item.answer === "" ? null : (
          <Text style={{ color: colors.statusSuccess, fontSize: fontSize(theme, "base") }}>{item.answer}</Text>
        )}
        {(step?.reasons ?? []).map((reason) => (
          <Text key={reason} style={{ ...small, color: colors.statusWarning }}>
            {reason}
          </Text>
        ))}
      </View>
      {suggestions.map((suggestion) => (
        <SuggestionCard
          key={suggestion.id}
          theme={theme}
          suggestion={suggestion}
          description={describeChange(suggestion.operation, tree, plans.snapshot?.trees ?? [])}
          current={ticket}
          onDecide={plans.decide}
        />
      ))}
      {editing ? (
        <TextEditor
          theme={theme}
          label="Ticket in Markdown"
          initial={editing.base?.body ?? NEW_TICKET}
          multiline
          onSave={(body) => {
            plans.change({
              type: "update",
              file: tree.file,
              id: item.id,
              changes: { ticket: withBody(editing.base, body) },
              ticketBase: editing.base?.revision,
            });
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <>
          {ticket === null ? (
            <Message theme={theme} color={colors.foregroundMuted}>
              This item has no ticket yet.
            </Message>
          ) : (
            <FullTicket theme={theme} ticket={ticket} />
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Button
              theme={theme}
              label={ticket === null ? "Write ticket" : "Edit"}
              onPress={() => setEditing({ base: ticket })}
            />
            <Button
              theme={theme}
              label="Ask in chat"
              onPress={() => plans.ask(ticketRequest(tree, item))}
            />
            {ticket === null ? null : (
              <Button
                theme={theme}
                tone="danger"
                label={confirmingRemoval ? "Remove the ticket and its mockups" : "Remove ticket"}
                onPress={() => {
                  if (confirmingRemoval) {
                    plans.change({
                      type: "update",
                      file: tree.file,
                      id: item.id,
                      changes: { ticket: null },
                      ticketBase: ticket.revision,
                    });
                  }
                  setConfirmingRemoval(!confirmingRemoval);
                }}
              />
            )}
          </View>
        </>
      )}
    </>
  );
}

function ticketRequest(tree: Tree, item: Item): string {
  const target = `“${item.text}” in our plan (${tree.file}, item ${item.id})`;
  return item.ticket === null
    ? `Write the ticket for ${target}. Suggest it with plan_trees_change.\n`
    : `Work out the full details of the ticket for ${target}. Suggest them with plan_trees_change.\n`;
}

/** Outermost first. */
function ancestorsOf(tree: Tree, item: Item): Item[] {
  const parent = tree.items.find(({ id }) => id === item.parentId);
  return parent ? [...ancestorsOf(tree, parent), parent] : [];
}
