import { useRpc } from "@getpaseo/plugin/client";
import { AgentChat, Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Text, View } from "react-native";
import { startChatRpc } from "../shared/ai.ts";
import type { Batch, Item, TreeKind } from "../shared/contract.ts";
import { Button, fontSize, type Theme } from "./controls.tsx";
import { messageFor } from "./error-text.ts";
import { ModelNotice, useReadModel } from "./model-notice.tsx";
import { countOf } from "./rows.ts";

/** Leaves room for a few messages above the composer when the parent sets no height. */
const MIN_CONVERSATION_HEIGHT = 360;
const START_FAILED = "The chat could not start. Try again.";

interface ItemChatProps {
  theme: Theme;
  workspaceId: string;
  tree: TreeKind;
  item: Item;
  /** Null until the chat of the item starts. */
  agentId: string | null;
  /** The last changes by any agent, which can be another one than the agent of this chat. */
  batch: Batch | null;
  onUndo: (batchId: string) => void;
}

export function ItemChat(props: ItemChatProps) {
  // The key gives each item its own draft and its own pending message.
  return <Chat key={`${props.tree}/${props.item.id}`} {...props} />;
}

function Chat({ theme, workspaceId, tree, item, agentId, batch, onUndo }: ItemChatProps) {
  // The snapshot reports a new chat only after the next read.
  const [startedAgentId, setStartedAgentId] = useState<string | null>(null);
  const shownAgentId = agentId ?? startedAgentId;

  // Older apps have no AgentChat, although its type says that it always exists.
  if (typeof AgentChat !== "function") {
    return (
      <Card theme={theme} icon="CircleAlert" title="Chat is not available">
        <Detail theme={theme}>
          This version of the Paseo app cannot show a chat here. Update the app to use the chats of the plan.
        </Detail>
      </Card>
    );
  }
  if (shownAgentId === null) {
    return (
      <FirstMessage
        theme={theme}
        workspaceId={workspaceId}
        tree={tree}
        itemId={item.id}
        onStarted={setStartedAgentId}
      />
    );
  }
  return (
    <View style={{ flex: 1, gap: 8 }}>
      {batch && batch.count > 0 ? <LastChange theme={theme} batch={batch} onUndo={onUndo} /> : null}
      <View
        style={{
          flex: 1,
          minHeight: MIN_CONVERSATION_HEIGHT,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface0,
          overflow: "hidden",
        }}
      >
        <AgentChat
          key={shownAgentId}
          agentId={shownAgentId}
          composer={{ controls: "none", placeholder: "Reply about this item" }}
        />
      </View>
    </View>
  );
}

function FirstMessage({
  theme,
  workspaceId,
  tree,
  itemId,
  onStarted,
}: {
  theme: Theme;
  workspaceId: string;
  tree: TreeKind;
  itemId: string;
  onStarted: (agentId: string) => void;
}) {
  const { colors } = theme;
  const [message, setMessage] = useState("");
  const [needsModel, setNeedsModel] = useState(false);
  const readModel = useReadModel();
  const startChat = useRpc(startChatRpc);
  const [problem, setProblem] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: async () => {
      if ((await readModel()) === null) return "needs-model";
      return startChat({ workspaceId, tree, itemId, message: message.trim() });
    },
    onMutate: () => setProblem(null),
    onSuccess: (result) => {
      if (result === "needs-model") setNeedsModel(true);
      else if (result.agentId === null) setProblem(result.refusal ?? START_FAILED);
      else onStarted(result.agentId);
    },
    onError: (error) => setProblem(messageFor(error, START_FAILED)),
  });

  return (
    <View style={{ gap: 8 }}>
      <Card theme={theme} icon="MessagesSquare" title="Work out this item">
        <Detail theme={theme}>
          Describe what is unclear. The agent asks one question at a time, then updates both trees. You can undo
          its changes.
        </Detail>
        <TextInput
          accessibilityLabel="First message"
          placeholder="What do you want to work out?"
          placeholderTextColor={colors.foregroundMuted}
          value={message}
          onChangeText={setMessage}
          editable={!start.isPending}
          multiline
          style={{
            minHeight: 80,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface0,
            color: colors.foreground,
            fontSize: fontSize(theme, "base"),
            textAlignVertical: "top",
          }}
        />
        {problem !== null ? (
          <Text
            accessibilityRole="alert"
            style={{ color: colors.statusDanger, fontSize: fontSize(theme, "sm") }}
          >
            {problem}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Button
            theme={theme}
            label={start.isPending ? "Starting" : "Start chat"}
            icon="Send"
            tone="primary"
            disabled={start.isPending || needsModel || message.trim() === ""}
            onPress={() => start.mutate()}
          />
        </View>
      </Card>
      {needsModel ? (
        <ModelNotice
          theme={theme}
          onChosen={() => {
            setNeedsModel(false);
            start.mutate();
          }}
          onCancel={() => setNeedsModel(false)}
        />
      ) : null}
    </View>
  );
}

function LastChange({
  theme,
  batch,
  onUndo,
}: {
  theme: Theme;
  batch: Batch;
  onUndo: (batchId: string) => void;
}) {
  const { colors } = theme;
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Icon name="GitCompareArrows" size={14} color={colors.foregroundMuted} />
      <Text style={{ flex: 1, minWidth: 160, color: colors.foreground, fontSize: fontSize(theme, "sm") }}>
        {`The last change to the plan, by ${batch.author}, affected ${countOf(batch.count, "item")}`}
      </Text>
      {batch.canUndo ? (
        <Button theme={theme} label="Undo last change" icon="Undo2" onPress={() => onUndo(batch.id)} />
      ) : null}
    </View>
  );
}

function Card({
  theme,
  icon,
  title,
  children,
}: {
  theme: Theme;
  icon: string;
  title: string;
  children: ReactNode;
}) {
  const { colors } = theme;
  return (
    <View
      style={{
        gap: 10,
        padding: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon name={icon} size={16} color={colors.accent} />
        <Text
          style={{ flex: 1, color: colors.foreground, fontSize: fontSize(theme, "base"), fontWeight: "600" }}
        >
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

function Detail({ theme, children }: { theme: Theme; children: ReactNode }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>{children}</Text>
  );
}
