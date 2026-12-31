import { useRpc } from "@getpaseo/plugin/client";
import { AgentChat, Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { startChatRpc } from "../shared/ai.ts";
import type { Batch, Item, TreeKind } from "../shared/contract.ts";
import { Button, fontSize, Notice, type Theme } from "./controls.tsx";
import { messageFor } from "./error-text.ts";
import { ModelNotice, useReadModel } from "./model-notice.tsx";
import { countOf } from "./rows.ts";
import type { Plans } from "./use-plans.ts";

/** Tall enough for a few messages above the composer. */
const INLINE_CONVERSATION_HEIGHT = 440;
const DOCK_WIDTH = 760;
const PLACEHOLDER = "Ask about this item, or say what to change";
const START_FAILED = "The message could not be sent. Try again.";

/** First messages that the user has not sent, by item. It outlives the chat box, so another selection loses no text. */
export type UnsentMessages = Map<string, string>;

export function useUnsentMessages(): UnsentMessages {
  return useRef<UnsentMessages>(new Map()).current;
}

interface ItemChatProps {
  theme: Theme;
  workspaceId: string;
  tree: TreeKind;
  item: Item;
  plans: Plans;
  unsent: UnsentMessages;
  /** A docked chat sits below a scroll view and shares the height with it. Any other chat scrolls with the content around it. */
  docked: boolean;
  /** Reports whether the focus is in the chat. */
  onFocusChange?: (focused: boolean) => void;
}

export function ItemChat(props: ItemChatProps) {
  // The key gives each item its own draft and its own pending message.
  return <Chat key={`${props.tree}/${props.item.id}`} {...props} />;
}

function Chat({ theme, workspaceId, tree, item, plans, unsent, docked, onFocusChange }: ItemChatProps) {
  // The snapshot reports a new chat only after the next read.
  const [startedAgentId, setStartedAgentId] = useState<string | null>(null);
  const known = plans.chats.find((chat) => chat.tree === tree && chat.itemId === item.id);
  const agentId = known?.agentId ?? startedAgentId;
  const batch = plans.snapshot?.batch ?? null;

  // Older apps have no AgentChat, although its type says that it always exists.
  if (typeof AgentChat !== "function") {
    return (
      <ChatFrame theme={theme} docked={docked}>
        <Notice theme={theme} icon="CircleAlert" title="Chat is not available">
          This version of the Paseo app cannot show a chat here. Update the app to use the chats of the plan.
        </Notice>
      </ChatFrame>
    );
  }
  if (agentId === null) {
    return (
      <ChatFrame key="first" theme={theme} docked={docked} onFocusChange={onFocusChange}>
        <FirstMessage
          theme={theme}
          workspaceId={workspaceId}
          tree={tree}
          itemId={item.id}
          unsent={unsent}
          onStarted={setStartedAgentId}
        />
      </ChatFrame>
    );
  }
  return (
    <ChatFrame key="conversation" theme={theme} docked={docked} isConversation onFocusChange={onFocusChange}>
      {batch && batch.count > 0 ? (
        <LastChange theme={theme} batch={batch} onUndo={(id) => plans.undo({ type: "batch", id })} />
      ) : null}
      <View
        style={{
          flex: 1,
          minHeight: 0,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface0,
          overflow: "hidden",
        }}
      >
        <AgentChat key={agentId} agentId={agentId} composer={{ controls: "none", placeholder: PLACEHOLDER }} />
      </View>
    </ChatFrame>
  );
}

function ChatFrame({
  theme,
  docked,
  isConversation = false,
  onFocusChange,
  children,
}: {
  theme: Theme;
  docked: boolean;
  /** A conversation scrolls itself, so it needs a height of its own. */
  isConversation?: boolean;
  onFocusChange?: (focused: boolean) => void;
  children: ReactNode;
}) {
  // React reports no blur when the focused element goes away with this view
  useEffect(
    () => () => onFocusChange?.(false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const content = (
    <View
      role="group"
      aria-label="Chat about this item"
      onFocus={() => onFocusChange?.(true)}
      onBlur={() => onFocusChange?.(false)}
      style={{
        width: "100%",
        gap: 8,
        ...(docked ? { maxWidth: DOCK_WIDTH, alignSelf: "center", padding: 12 } : {}),
        ...(isConversation ? (docked ? { flex: 1, minHeight: 0 } : { height: INLINE_CONVERSATION_HEIGHT }) : {}),
      }}
    >
      {children}
    </View>
  );
  if (!docked) return content;
  const edge = { borderTopWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 };
  if (isConversation) return <View style={{ flex: 1, minHeight: 0, ...edge }}>{content}</View>;
  // the list of models can be taller than the panel
  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0, maxHeight: "60%", ...edge }}>
      {content}
    </ScrollView>
  );
}

function FirstMessage({
  theme,
  workspaceId,
  tree,
  itemId,
  unsent,
  onStarted,
}: {
  theme: Theme;
  workspaceId: string;
  tree: TreeKind;
  itemId: string;
  unsent: UnsentMessages;
  onStarted: (agentId: string) => void;
}) {
  const { colors } = theme;
  const place = `${tree}/${itemId}`;
  const [message, setMessage] = useState(unsent.get(place) ?? "");
  const [needsModel, setNeedsModel] = useState(false);
  const readModel = useReadModel();
  const startChat = useRpc(startChatRpc);
  const [problem, setProblem] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: async () => {
      if ((await readModel()) === null) return "needs-model";
      const result = await startChat({ workspaceId, tree, itemId, message: message.trim() });
      // the user can select another item before the answer arrives, and then onSuccess does not run
      if (result.agentId !== null) unsent.delete(place);
      return result;
    },
    onMutate: () => setProblem(null),
    onSuccess: (result) => {
      if (result === "needs-model") setNeedsModel(true);
      else if (result.agentId === null) setProblem(result.refusal ?? START_FAILED);
      else onStarted(result.agentId);
    },
    onError: (error) => setProblem(messageFor(error, START_FAILED)),
  });
  const change = (text: string) => {
    unsent.set(place, text);
    setMessage(text);
  };

  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <TextInput
          accessibilityLabel="Message about this item"
          placeholder={PLACEHOLDER}
          placeholderTextColor={colors.foregroundMuted}
          value={message}
          onChangeText={change}
          editable={!start.isPending}
          multiline
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 60,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            color: colors.foreground,
            fontSize: fontSize(theme, "base"),
            textAlignVertical: "top",
          }}
        />
        <Button
          theme={theme}
          label={start.isPending ? "Sending" : "Send"}
          icon="Send"
          hideLabel
          tone="primary"
          disabled={start.isPending || needsModel || message.trim() === ""}
          onPress={() => start.mutate()}
        />
      </View>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
        The agent answers, or updates the ticket and both trees. You can undo its changes.
      </Text>
      {problem !== null ? (
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize(theme, "sm") }}>
          {problem}
        </Text>
      ) : null}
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
    </>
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
