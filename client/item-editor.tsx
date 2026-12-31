import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type Ref, useContext, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Item, ItemKind, Operation } from "../shared/contract.ts";
import {
  Button,
  Card,
  CardSection,
  fontSize,
  Notice,
  TextEditor,
  type Theme,
  useControlHeight,
} from "./controls.tsx";
import { DraftsContext, type TextTask } from "./drafts.ts";
import { LinkPicker } from "./link-picker.tsx";
import type { PerTree } from "./marks.ts";
import { countOf, destinations, kindOfNewItem, KIND_NAMES, TREE_NAMES } from "./rows.ts";
import { lookOf } from "./state-look.tsx";
import type { TreeIndex } from "./tree-index.ts";

const WHAT_KINDS: readonly ItemKind[] = ["want", "question", "excluded"];
const FIELD_NAMES = { text: "Wording", answer: "Answer", note: "Note" } as const;

type Task = TextTask | { readonly type: "delete" };
type Save = (operation: Operation) => Promise<string | null>;

/** Holds the rare actions, so the info card stays short. */
export function ItemEditor({
  theme,
  indexes,
  item,
  tree,
  change,
  save,
  onAsk,
  onDeleted,
  onClose,
  ref,
}: {
  theme: Theme;
  indexes: PerTree<TreeIndex>;
  item: Item;
  tree: "what" | "how";
  /** For a change that leaves nothing to lose when it fails. */
  change: (operation: Operation) => void;
  /** Resolves with the reason when the plan did not change. */
  save: Save;
  onAsk: () => void;
  onDeleted: () => void;
  onClose: () => void;
  ref?: Ref<View>;
}) {
  const drafts = useContext(DraftsContext);
  const place = { tree, itemId: item.id };
  // opening the editor again continues the text that the user did not save
  const [task, setTask] = useState<Task | null>(() => drafts.at(place)?.task ?? null);
  const index = indexes[tree];
  const siblings = index.childrenOf(item.parentId);
  const moves = destinations(index.tree.items, item.id);
  const update = (changes: Extract<Operation, { type: "update" }>["changes"]) =>
    change({ type: "update", tree, id: item.id, changes });
  const close = () => setTask(null);
  const isSection = index.childrenOf(item.id).length > 0;

  if (task?.type === "delete") {
    return (
      <EditorCard ref={ref} theme={theme} title="Delete" onClose={onClose}>
        <CardSection theme={theme}>
          <DeleteConfirmation
            theme={theme}
            indexes={indexes}
            item={item}
            tree={tree}
            onConfirm={async () => {
              const problem = await save({ type: "remove", tree, id: item.id });
              if (problem === null) onDeleted();
              return problem;
            }}
            onCancel={close}
          />
        </CardSection>
      </EditorCard>
    );
  }
  if (task?.type === "field") {
    const { field } = task;
    return (
      <EditorCard ref={ref} theme={theme} title={FIELD_NAMES[field]} onClose={onClose}>
        <CardSection theme={theme}>
          <TextEditor
            theme={theme}
            label={FIELD_NAMES[field]}
            initial={item[field]}
            draft={drafts.at(place)?.text}
            onDraft={(text) => (text === null ? drafts.drop(place) : drafts.keep({ ...place, task, text }))}
            multiline={field === "note"}
            allowEmpty={field !== "text"}
            onSave={async (value) => {
              const problem = await save({ type: "update", tree, id: item.id, changes: { [field]: value } });
              if (problem === null) close();
              return problem;
            }}
            onCancel={close}
          />
        </CardSection>
      </EditorCard>
    );
  }
  if (task?.type === "add") {
    return (
      <EditorCard ref={ref} theme={theme} title={task.index === undefined ? "Add inside" : "Add below"} onClose={onClose}>
        <CardSection theme={theme}>
          <NewItemEditor
            theme={theme}
            tree={tree}
            itemId={item.id}
            task={task}
            save={async (operation) => {
              const problem = await save(operation);
              if (problem === null && task.index !== undefined) setTask({ ...task, index: task.index + 1 });
              return problem;
            }}
            onClose={close}
          />
        </CardSection>
      </EditorCard>
    );
  }
  return (
    <EditorCard ref={ref} theme={theme} title="Edit" onClose={onClose}>
      <CardSection theme={theme} title="Content">
        <Rows>
          <ActionRow
            theme={theme}
            icon="Pencil"
            label="Wording"
            onPress={() => setTask({ type: "field", field: "text" })}
          />
          {item.kind === "question" ? (
            <ActionRow
              theme={theme}
              icon="CircleCheck"
              label="Answer"
              value={item.answer === "" ? "None yet" : item.answer}
              onPress={() => setTask({ type: "field", field: "answer" })}
            />
          ) : null}
          <ActionRow
            theme={theme}
            icon="StickyNote"
            label="Note"
            value={item.note === "" ? "None" : item.note}
            onPress={() => setTask({ type: "field", field: "note" })}
          />
          {item.kind === "question" ? (
            <ActionRow theme={theme} icon="MessageSquareShare" label="Ask in the open chat" onPress={onAsk} />
          ) : null}
        </Rows>
      </CardSection>
      {tree === "what" ? (
        <CardSection theme={theme} title="Kind">
          <View role="radiogroup" aria-label="Kind" style={{ flexDirection: "row", gap: 6 }}>
            {WHAT_KINDS.map((kind) => (
              <Button
                key={kind}
                theme={theme}
                label={KIND_NAMES[kind]}
                tone={item.kind === kind ? "plain" : "quiet"}
                selected={item.kind === kind}
                onPress={() => update({ kind })}
                style={{ flexGrow: 1, flexBasis: 0, paddingHorizontal: 4 }}
              />
            ))}
          </View>
        </CardSection>
      ) : (
        <StepLinks theme={theme} indexes={indexes} item={item} save={save} />
      )}
      <CardSection theme={theme} title="Place">
        <View style={{ flexDirection: "row", gap: 6 }}>
          {(
            [
              ["up", "ArrowUp", "Move up"],
              ["down", "ArrowDown", "Move down"],
              ["out", "ArrowLeft", "Move out one level"],
              ["in", "ArrowRight", "Move into the item above"],
            ] as const
          ).map(([direction, icon, label]) => {
            const destination = moves[direction];
            return (
              <Button
                key={direction}
                theme={theme}
                icon={icon}
                label={label}
                hideLabel
                disabled={!destination}
                onPress={() =>
                  destination && change({ type: "move", tree, id: item.id, ...destination })
                }
                style={{ flexGrow: 1 }}
              />
            );
          })}
        </View>
        <Rows>
          <ActionRow
            theme={theme}
            icon="CornerDownRight"
            label={tree === "how" ? "Add a step inside" : "Add an item inside"}
            onPress={() => setTask({ type: "add", parentId: item.id })}
          />
          <ActionRow
            theme={theme}
            icon="Plus"
            label={tree === "how" ? "Add a step below" : "Add an item below"}
            onPress={() => setTask({ type: "add", parentId: item.parentId, index: siblings.indexOf(item) + 1 })}
          />
        </Rows>
      </CardSection>
      <CardSection theme={theme}>
        <Rows>
          <ActionRow
            theme={theme}
            icon="Trash2"
            label={isSection ? "Delete with everything inside" : "Delete"}
            danger
            onPress={() => setTask({ type: "delete" })}
          />
        </Rows>
      </CardSection>
    </EditorCard>
  );
}

/** Stays open after each item, so the user can add several. */
export function NewItemEditor({
  theme,
  tree,
  itemId,
  task,
  save,
  onClose,
}: {
  theme: Theme;
  tree: "what" | "how";
  /** The item whose card holds this editor. Null for the card of the tree. */
  itemId: string | null;
  task: Extract<TextTask, { type: "add" }>;
  save: Save;
  onClose: () => void;
}) {
  const drafts = useContext(DraftsContext);
  const place = { tree, itemId };
  const { parentId, index } = task;
  return (
    <TextEditor
      theme={theme}
      draft={drafts.at(place)?.text}
      onDraft={(text) => (text === null ? drafts.drop(place) : drafts.keep({ ...place, task, text }))}
      label={tree === "how" ? "New step" : "New want, or a question that ends with ?"}
      saveLabel="Add"
      onSave={(text) =>
        save({ type: "add", tree, id: newItemId(), parentId, index, kind: kindOfNewItem(tree, text), text })
      }
      onCancel={onClose}
    />
  );
}

function newItemId(): string {
  return Math.random().toString(36).slice(2, 8).padEnd(6, "0");
}

function EditorCard({
  theme,
  title,
  onClose,
  children,
  ref,
}: {
  theme: Theme;
  title: string;
  onClose: () => void;
  children: ReactNode;
  ref?: Ref<View>;
}) {
  return (
    <Card ref={ref} theme={theme} label={title}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 14, paddingRight: 8, paddingVertical: 6 }}>
        <Text
          accessibilityRole="header"
          style={{
            flex: 1,
            color: theme.colors.foreground,
            fontSize: fontSize(theme, "base"),
            fontWeight: "600",
          }}
        >
          {title}
        </Text>
        <Button theme={theme} tone="quiet" icon="X" label="Close the editor" hideLabel onPress={onClose} />
      </View>
      {children}
    </Card>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <View style={{ marginHorizontal: -8, marginVertical: -4 }}>{children}</View>;
}

function ActionRow({
  theme,
  icon,
  label,
  value,
  danger = false,
  onPress,
}: {
  theme: Theme;
  icon: string;
  label: string;
  value?: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = useControlHeight();
  const { colors } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value === undefined ? label : `${label}: ${value}`}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: height,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: hovered || pressed ? colors.surface2 : "transparent",
      })}
    >
      <Icon name={icon} size={15} color={danger ? colors.statusDanger : colors.foregroundMuted} />
      <Text
        style={{ color: danger ? colors.statusDanger : colors.foreground, fontSize: fontSize(theme, "base") }}
      >
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: colors.foregroundMuted,
          fontSize: fontSize(theme, "sm"),
          textAlign: "right",
        }}
      >
        {value ?? ""}
      </Text>
      {danger ? null : <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />}
    </Pressable>
  );
}

function StepLinks({
  theme,
  indexes,
  item,
  save,
}: {
  theme: Theme;
  indexes: PerTree<TreeIndex>;
  item: Item;
  save: Save;
}) {
  const [picking, setPicking] = useState<"what" | "waits" | null>(null);
  const { what, how } = indexes;
  const link = (changes: { what: string | null } | { waits: string[] }) =>
    save({ type: "update", tree: "how", id: item.id, changes });
  const optionsFrom = (index: TreeIndex) => (option: Item) => {
    const look = lookOf(theme, index.stateOf(option.id));
    const path = [TREE_NAMES[index.tree.kind], ...index.ancestorsOf(option.id).map(({ text }) => text)];
    return { id: option.id, label: option.text, path: path.join(" › "), icon: look.icon, iconColor: look.ink };
  };
  // a step cannot wait for itself, for a step inside it, or for a step that contains it
  const possibleWaits = how
    .insideOf(null)
    .filter(({ id }) => !how.isWithin(id, item.id) && !how.isWithin(item.id, id));
  const linked = item.what === null ? null : (what.get(item.what)?.text ?? "Item no longer exists");
  return (
    <CardSection theme={theme} title="Links">
      <Rows>
        <ActionRow
          theme={theme}
          icon="Target"
          label="Delivers"
          value={linked ?? "Nothing"}
          onPress={() => setPicking("what")}
        />
        <ActionRow
          theme={theme}
          icon="Hourglass"
          label="Waits for"
          value={item.waits.length === 0 ? "Nothing" : countOf(item.waits.length, "step")}
          onPress={() => setPicking("waits")}
        />
      </Rows>
      <LinkPicker
        theme={theme}
        open={picking === "what"}
        title="What does this step deliver?"
        empty="Add an item to What I want first."
        single
        options={what.insideOf(null).map(optionsFrom(what))}
        selected={item.what === null ? [] : [item.what]}
        onChange={async ([id]) => {
          const problem = await link({ what: id ?? null });
          if (problem === null) setPicking(null);
          return problem;
        }}
        onClose={() => setPicking(null)}
      />
      <LinkPicker
        theme={theme}
        open={picking === "waits"}
        title="Which steps must be done first?"
        empty="There is no other step to wait for."
        options={possibleWaits.map(optionsFrom(how))}
        selected={item.waits}
        onChange={(waits) => link({ waits: [...waits] })}
        onClose={() => setPicking(null)}
      />
    </CardSection>
  );
}

function DeleteConfirmation({
  theme,
  indexes,
  item,
  tree,
  onConfirm,
  onCancel,
}: {
  theme: Theme;
  indexes: PerTree<TreeIndex>;
  item: Item;
  tree: "what" | "how";
  /** Resolves with the reason when nothing was deleted. */
  onConfirm: () => Promise<string | null>;
  onCancel: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = async () => {
    setDeleting(true);
    setProblem(await onConfirm());
    setDeleting(false);
  };
  const inside = indexes[tree].insideOf(item.id).length;
  const linking = tree === "what" ? linkingSteps(indexes, item.id).length : 0;
  const sentences = [
    `This deletes “${item.text}”${inside === 0 ? "" : ` and the ${countOf(inside, "item")} inside it`}, with every ticket.`,
    ...(linking === 0
      ? []
      : [
          linking === 1
            ? "1 step links to what you delete. That step loses its link."
            : `${linking} steps link to what you delete. Those steps lose their links.`,
        ]),
  ];
  return (
    <View style={{ gap: 14 }}>
      <Notice theme={theme} icon="TriangleAlert" tone={linking === 0 ? "danger" : "warning"}>
        {sentences.join(" ")}
      </Notice>
      {problem === null ? null : (
        <Notice theme={theme} icon="TriangleAlert" tone="danger" title="Not deleted">
          {problem}
        </Notice>
      )}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button theme={theme} tone="danger" icon="Trash2" label="Delete" disabled={deleting} onPress={confirm} />
        <Button theme={theme} tone="quiet" label="Cancel" onPress={onCancel} />
      </View>
    </View>
  );
}

/** Steps that link the What item or anything inside it. */
export function linkingSteps({ what, how }: PerTree<TreeIndex>, id: string): readonly Item[] {
  return how.insideOf(null).filter((step) => step.what !== null && what.isWithin(step.what, id));
}
