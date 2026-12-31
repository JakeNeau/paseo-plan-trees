import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { z } from "zod";
import { type Item, treeKindSchema } from "../shared/contract.ts";
import { type TicketDraft, ticketDraftSchema, withBody } from "../shared/ticket.ts";
import { type Absence, absenceOf } from "./absence.ts";
import {
  Button,
  Card,
  CardSection,
  EmptyState,
  fontSize,
  Notice,
  TextEditor,
  type Theme,
  TouchContext,
} from "./controls.tsx";
import { ItemHeading, LastChange, WaitingReasons } from "./info-card.tsx";
import { ItemChat, useUnsentMessages } from "./item-chat.tsx";
import { PlanNotices } from "./plan-notices.tsx";
import { TREE_NAMES } from "./rows.ts";
import { TicketChanges, TicketSections } from "./ticket-view.tsx";
import { indexTree, type TreeIndex } from "./tree-index.ts";
import { type Plans, usePlans } from "./use-plans.ts";

export const ticketParams = z.object({ tree: treeKindSchema, id: z.string() });

const NEW_TICKET = "## Summary\n\n\n## Background\n\n\n## Effect\n\n\n## Assumptions\n\n";
const READING_WIDTH = 760;
const LONGEST_TICKET = ticketDraftSchema.shape.body.maxLength ?? undefined;

// The ticket that the user started from, so a change made meanwhile is not overwritten.
interface Editing {
  readonly base: Item["ticket"];
}

export function TicketPanel({
  theme,
  layout,
  workspaceId,
  params,
  tab,
}: PluginWorkspacePanelProps<z.infer<typeof ticketParams>>) {
  const plans = usePlans(workspaceId);
  const { snapshot } = plans;
  const tree = snapshot?.[params.tree];
  const index = useMemo(() => (tree ? indexTree(tree) : null), [tree]);
  const item = index?.get(params.id);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [isModified, setIsModified] = useState(false);
  const unsent = useUnsentMessages();
  const lastPath = useRef<readonly Item[] | null>(null);
  useEffect(() => {
    if (index && item) lastPath.current = [...index.ancestorsOf(item.id), item];
  }, [index, item]);
  const { setModified, setTitle } = tab;
  const title = item?.text ?? null;
  useEffect(() => {
    if (title !== null) setTitle(title);
  }, [setTitle, title]);
  useEffect(() => {
    setModified(isModified);
    return () => setModified(false);
  }, [isModified, setModified]);

  if (!index && !plans.error) return <Loading />;
  const save = (ticket: TicketDraft | null, base: Item["ticket"]) =>
    plans.save({
      type: "update",
      tree: params.tree,
      id: params.id,
      changes: { ticket },
      ticketBase: base?.revision,
    });
  const absence = index && !item ? absenceOf(index, snapshot?.removals ?? [], lastPath.current) : null;
  return (
    <TouchContext.Provider value={layout.compact || layout.platform !== "web"}>
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <ScrollView
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ alignItems: "center", padding: layout.compact ? 12 : 16, paddingBottom: 32 }}
        >
          <View style={{ width: "100%", maxWidth: READING_WIDTH, gap: 12 }}>
            <PlanNotices theme={theme} plans={plans} />
            {index && item ? <TicketHeader key="header" theme={theme} index={index} item={item} plans={plans} /> : null}
            {absence ? (
              <AbsentItem key="absence" theme={theme} absence={absence} onRestore={(id) => plans.undo({ type: "removal", id })} />
            ) : null}
            {/* The editor stays when the item goes, so the text that the user typed is never lost. */}
            {editing ? (
              <TicketEditor
                key="editor"
                theme={theme}
                base={editing.base}
                current={item?.ticket}
                onRebase={(base) => setEditing({ base })}
                onSave={async (body) => {
                  const problem = await save(withBody(editing.base, body), editing.base);
                  if (problem === null) setEditing(null);
                  return problem;
                }}
                onDraft={(text) => setIsModified(text !== null)}
                onCancel={() => setEditing(null)}
              />
            ) : index && item ? (
              <TicketCard
                key="ticket"
                theme={theme}
                item={item}
                onEdit={() => setEditing({ base: item.ticket })}
                onAsk={() => plans.ask(ticketRequest(params.tree, item))}
                onRemove={() => save(null, item.ticket)}
              />
            ) : null}
            {snapshot ? null : (
              <EmptyState
                key="error"
                theme={theme}
                icon="TriangleAlert"
                title="The ticket did not load"
                action={<Button theme={theme} icon="RotateCw" label="Try again" onPress={plans.retry} />}
              >
                {plans.error?.message ?? ""}
              </EmptyState>
            )}
          </View>
        </ScrollView>
        {item ? (
          <ItemChat
            theme={theme}
            workspaceId={workspaceId}
            tree={params.tree}
            item={item}
            plans={plans}
            unsent={unsent}
            docked
          />
        ) : null}
      </View>
    </TouchContext.Provider>
  );
}

function TicketHeader({ theme, index, item, plans }: { theme: Theme; index: TreeIndex; item: Item; plans: Plans }) {
  const { kind } = index.tree;
  const change = plans.snapshot?.changes.find((other) => other.tree === kind && other.itemId === item.id);
  const place = [TREE_NAMES[kind], ...index.ancestorsOf(item.id).map(({ text }) => text)].join(" › ");
  return (
    <Card theme={theme} label="Item">
      <CardSection theme={theme} first>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>{place}</Text>
        <ItemHeading theme={theme} index={index} item={item} />
        <WaitingReasons theme={theme} index={index} item={item} />
      </CardSection>
      {change?.ticketBefore === undefined ? null : (
        <LastChange theme={theme} change={change} onUndo={() => plans.undo({ type: "change", id: change.id })}>
          <TicketChanges theme={theme} before={change.ticketBefore} after={item.ticket} />
        </LastChange>
      )}
    </Card>
  );
}

function AbsentItem({
  theme,
  absence,
  onRestore,
}: {
  theme: Theme;
  absence: Absence;
  onRestore: (removalId: string) => void;
}) {
  if (absence.type === "unreadable") {
    return (
      <Card theme={theme}>
        <CardSection theme={theme} first>
          <Notice theme={theme} icon="TriangleAlert" tone="danger" title="The plan file cannot be read">
            {`The ticket returns when someone corrects the file. ${absence.problem}`}
          </Notice>
        </CardSection>
      </Card>
    );
  }
  if (absence.type === "removed") {
    const { removal, isInside } = absence;
    return (
      <Card theme={theme}>
        <EmptyState
          theme={theme}
          icon="FileX"
          title={`${removal.author} removed this item`}
          action={
            <Button
              theme={theme}
              tone="primary"
              icon="ArchiveRestore"
              label="Restore"
              onPress={() => onRestore(removal.id)}
            />
          }
        >
          {[...(isInside ? [`It was inside “${removal.text}”, which is gone too.`] : []), removal.reason].join(" ")}
        </EmptyState>
      </Card>
    );
  }
  return (
    <Card theme={theme}>
      <EmptyState theme={theme} icon="FileX" title="This item is not in the plan">
        {absence.type === "deleted"
          ? "It was deleted, and no agent removal is on record for it. You cannot restore it here."
          : "If an agent removed it, you can restore it from the card of the item that contained it."}
      </EmptyState>
    </Card>
  );
}

function TicketEditor({
  theme,
  base,
  current,
  onRebase,
  onSave,
  onDraft,
  onCancel,
}: {
  theme: Theme;
  base: Item["ticket"];
  /** Undefined while the plan does not contain the item. */
  current: Item["ticket"] | undefined;
  onRebase: (base: Item["ticket"]) => void;
  onSave: (body: string) => Promise<string | null>;
  onDraft: (text: string | null) => void;
  onCancel: () => void;
}) {
  const isRevised = current !== undefined && current?.revision !== base?.revision;
  const obstacle =
    current === undefined ? (
      <Notice theme={theme} icon="TriangleAlert" tone="warning">
        You cannot save while the item is missing. Your text stays here, so you can copy it.
      </Notice>
    ) : isRevised ? (
      <Notice
        theme={theme}
        icon="TriangleAlert"
        tone="warning"
        title="The ticket changed while you edited it"
        action={<Button theme={theme} label="Replace it with my text" onPress={() => onRebase(current)} />}
      >
        Your text does not contain that change. Choose whether your text replaces it.
      </Notice>
    ) : null;
  return (
    <Card theme={theme} label="Ticket">
      <CardSection theme={theme} first title="Ticket in Markdown">
        <TextEditor
          theme={theme}
          label="Ticket in Markdown"
          initial={base?.body ?? NEW_TICKET}
          multiline
          minHeight={360}
          limit={LONGEST_TICKET}
          obstacle={obstacle}
          onSave={onSave}
          onDraft={onDraft}
          onCancel={onCancel}
        />
      </CardSection>
    </Card>
  );
}

function TicketCard({
  theme,
  item: { ticket },
  onEdit,
  onAsk,
  onRemove,
}: {
  theme: Theme;
  item: Item;
  onEdit: () => void;
  onAsk: () => void;
  /** Resolves with the reason when the ticket stays. */
  onRemove: () => Promise<string | null>;
}) {
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ask = <Button theme={theme} icon="MessageSquareShare" label="Ask in the open chat" onPress={onAsk} />;
  if (ticket === null) {
    return (
      <Card theme={theme} label="Ticket">
        <EmptyState
          theme={theme}
          icon="FileText"
          title="No ticket yet"
          action={
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
              <Button theme={theme} tone="primary" icon="Pencil" label="Write ticket" onPress={onEdit} />
              {ask}
            </View>
          }
        >
          A ticket describes the full scope of the item: what it is, why it is here, and what stays out.
        </EmptyState>
      </Card>
    );
  }
  const remove = async () => {
    const reason = await onRemove();
    setProblem(reason);
    if (reason === null) setConfirmingRemoval(false);
  };
  return (
    <Card theme={theme} label="Ticket">
      <TicketSections theme={theme} ticket={ticket} />
      <CardSection theme={theme}>
        {confirmingRemoval ? (
          <>
            <Notice theme={theme} icon="TriangleAlert" tone="danger">
              {ticket.mockups.length === 0
                ? "This removes the ticket from the plan."
                : "This removes the ticket and its mockups from the plan."}
            </Notice>
            {problem === null ? null : (
              <Notice theme={theme} icon="TriangleAlert" tone="danger" title="Not removed">
                {problem}
              </Notice>
            )}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button theme={theme} tone="danger" icon="Trash2" label="Remove ticket" onPress={remove} />
              <Button
                theme={theme}
                tone="quiet"
                label="Cancel"
                onPress={() => {
                  setProblem(null);
                  setConfirmingRemoval(false);
                }}
              />
            </View>
          </>
        ) : (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button theme={theme} tone="primary" icon="Pencil" label="Edit" onPress={onEdit} />
            {ask}
            <Button
              theme={theme}
              tone="quiet"
              icon="Trash2"
              label="Remove"
              accessibilityLabel="Remove the ticket"
              onPress={() => setConfirmingRemoval(true)}
            />
          </View>
        )}
      </CardSection>
    </Card>
  );
}

function ticketRequest(tree: "what" | "how", item: Item): string {
  const target = `“${item.text}” in our plan (tree ${tree}, item ${item.id})`;
  return item.ticket === null
    ? `Write the ticket for ${target}. Add it with plan_trees_change.\n`
    : `Work out the full details of the ticket for ${target}. Update it with plan_trees_change.\n`;
}
