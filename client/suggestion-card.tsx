import { useState } from "react";
import { Text, View } from "react-native";
import type { TicketDraft } from "../shared/ticket.ts";
import { Button, fontSize, TextEditor, type Theme } from "./controls.tsx";
import { editableText, type PendingSuggestion } from "./rows.ts";
import { TicketBrief, TicketChanges } from "./ticket-view.tsx";
import type { Decide } from "./use-plans.ts";

/** Shows everything that the user needs to decide on one suggested change. */
export function SuggestionCard({
  theme,
  suggestion,
  description,
  current,
  onDecide,
}: {
  theme: Theme;
  suggestion: PendingSuggestion;
  description: string;
  /** The ticket that the item has now. */
  current: TicketDraft | null;
  onDecide: Decide;
}) {
  const [editing, setEditing] = useState(false);
  const { colors } = theme;
  const { operation } = suggestion;
  const text = editableText(operation);
  const ticket = operation.type === "update" ? operation.changes.ticket : operation.type === "add" ? operation.ticket : null;
  const reason = operation.type === "add" ? undefined : operation.reason;
  const small = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  return (
    <View
      style={{
        gap: 6,
        marginVertical: 3,
        padding: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: colors.accent,
        backgroundColor: colors.surface1,
      }}
    >
      <Text style={small}>{`Suggested by ${suggestion.author}`}</Text>
      {editing && text !== null ? (
        <TextEditor
          theme={theme}
          label="Suggested wording"
          initial={text}
          saveLabel="Accept"
          multiline
          onSave={(wording) => onDecide(suggestion.id, "accept", wording)}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <Text style={{ color: colors.foreground, fontSize: fontSize(theme, "base") }}>
            {description}
          </Text>
          {reason ? <Text style={small}>{`Why: ${reason}`}</Text> : null}
          {!ticket ? null : current === null ? (
            <TicketBrief theme={theme} ticket={ticket} />
          ) : (
            <TicketChanges theme={theme} before={current} after={ticket} />
          )}
          {suggestion.problem === null ? null : (
            <Text style={{ ...small, color: colors.statusWarning }}>
              {`No longer applies. ${suggestion.problem}`}
            </Text>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {suggestion.problem === null ? (
              <Button
                theme={theme}
                label="Accept"
                tone="primary"
                onPress={() => onDecide(suggestion.id, "accept")}
              />
            ) : null}
            {suggestion.problem === null && text !== null ? (
              <Button theme={theme} label="Edit" onPress={() => setEditing(true)} />
            ) : null}
            <Button theme={theme} label="Reject" onPress={() => onDecide(suggestion.id, "reject")} />
          </View>
        </>
      )}
    </View>
  );
}
