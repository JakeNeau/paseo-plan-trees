import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type Ref, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Change, Item, Removal, Snapshot, UndoTarget } from "../shared/contract.ts";
import {
  Button,
  Card,
  CardSection,
  fontSize,
  type Theme,
  UnseenMark,
  unseenColor,
  useControlHeight,
} from "./controls.tsx";
import { linkingSteps } from "./item-editor.tsx";
import type { Marks, PerTree } from "./marks.ts";
import { countOf, KIND_NAMES, TREE_NAMES } from "./rows.ts";
import { lookOf, StateChip } from "./state-look.tsx";
import { summaryOf, type TreeIndex } from "./tree-index.ts";

export interface InfoCardActions {
  readonly undo: (target: UndoTarget) => void;
  readonly follow: (id: string) => void;
  /** Null zooms to the whole tree. */
  readonly zoom: (sectionId: string | null) => void;
  readonly openTicket: (id: string) => void;
  readonly toggleEditing: () => void;
  readonly openChat: () => void;
}

export function InfoCard({
  theme,
  tree,
  indexes,
  marks,
  snapshot,
  item,
  sectionId,
  editing,
  actions,
  ref,
}: {
  theme: Theme;
  tree: "what" | "how";
  indexes: PerTree<TreeIndex>;
  marks: PerTree<Marks>;
  snapshot: Snapshot;
  item: Item;
  sectionId: string | null;
  editing: boolean;
  actions: InfoCardActions;
  ref?: Ref<View>;
}) {
  const index = indexes[tree];
  const { colors } = theme;
  const change = snapshot.changes.find((other) => other.tree === tree && other.itemId === item.id);
  const removals = snapshot.removals.filter((other) => other.tree === tree && other.parentId === item.id);
  const summary = summaryOf(item);
  const isSection = index.childrenOf(item.id).length > 0;
  const zoomTarget = isSection ? item.id : item.parentId;
  const body = { color: colors.foreground, fontSize: fontSize(theme, "base"), lineHeight: fontSize(theme, "base") * 1.5 };
  return (
    <Card theme={theme} label={`Selected: ${item.text}`} ref={ref}>
      <CardSection theme={theme} first>
        <ItemHeading theme={theme} index={index} item={item} />
        {summary === null ? (
          <Text style={{ ...body, color: colors.foregroundMuted }}>
            {item.ticket === null ? "This item has no ticket." : "The ticket has no summary."}
          </Text>
        ) : (
          <Text style={body}>{summary}</Text>
        )}
        {item.note === "" ? null : (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ paddingTop: 2 }}>
              <Icon name="StickyNote" size={14} color={colors.foregroundMuted} />
            </View>
            <Text style={{ ...body, flex: 1, color: colors.foregroundMuted }}>{item.note}</Text>
          </View>
        )}
        <Progress theme={theme} index={index} id={item.id} />
        <WaitingReasons theme={theme} index={index} item={item} />
      </CardSection>
      {change ? (
        <LastChange
          theme={theme}
          change={change}
          onUndo={() => actions.undo({ type: "change", id: change.id })}
        />
      ) : null}
      <Removals theme={theme} removals={removals} onRestore={(id) => actions.undo({ type: "removal", id })} />
      <Links theme={theme} tree={tree} indexes={indexes} marks={marks} item={item} onFollow={actions.follow} />
      <CardSection theme={theme}>
        <ActionGrid>
          <Button theme={theme} tone="primary" icon="MessageCircle" label="Chat" onPress={actions.openChat} />
          {sectionId === zoomTarget ? null : (
            <Button
              theme={theme}
              icon="ZoomIn"
              label={isSection ? "Zoom in" : "Zoom to its section"}
              style={{ paddingHorizontal: 6 }}
              onPress={() => actions.zoom(zoomTarget)}
            />
          )}
          <Button
            theme={theme}
            icon="FileText"
            label={item.ticket === null ? "Add ticket" : "View ticket"}
            onPress={() => actions.openTicket(item.id)}
          />
          <Button
            theme={theme}
            icon="Pencil"
            label="Edit"
            selected={editing}
            expanded={editing}
            onPress={actions.toggleEditing}
          />
        </ActionGrid>
      </CardSection>
    </Card>
  );
}

/** Stands for the tree itself, which has no ticket and no chat. */
export function TreeCard({
  theme,
  index,
  removals,
  editor,
  onAdd,
  onUndo,
  ref,
}: {
  theme: Theme;
  index: TreeIndex;
  removals: readonly Removal[];
  /** Replaces the button while the user adds an item. */
  editor: ReactNode;
  onAdd: () => void;
  onUndo: (target: UndoTarget) => void;
  ref?: Ref<View>;
}) {
  const { colors } = theme;
  const { kind, title, intro } = index.tree;
  return (
    <Card theme={theme} label={`Selected: ${TREE_NAMES[kind]}`} ref={ref}>
      <CardSection theme={theme} first>
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>{TREE_NAMES[kind]}</Text>
        <Text
          accessibilityRole="header"
          style={{ color: colors.foreground, fontSize: fontSize(theme, "xl"), fontWeight: "600" }}
        >
          {title === "" ? TREE_NAMES[kind] : title}
        </Text>
        {intro === "" ? null : <Markdown>{intro}</Markdown>}
        <Progress theme={theme} index={index} id={null} />
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "base") }}>
          Select an item to read what it is.
        </Text>
      </CardSection>
      <Removals theme={theme} removals={removals} onRestore={(id) => onUndo({ type: "removal", id })} />
      <CardSection theme={theme}>
        {editor ?? (
          <View style={{ flexDirection: "row" }}>
            <Button theme={theme} icon="Plus" label={kind === "how" ? "Add step" : "Add item"} onPress={onAdd} />
          </View>
        )}
      </CardSection>
    </Card>
  );
}

export function ItemHeading({ theme, index, item }: { theme: Theme; index: TreeIndex; item: Item }) {
  const { colors } = theme;
  const state = index.stateOf(item.id);
  // the state names a want or a question already, but not a step or an item inside an excluded one
  const needsKind = item.kind === "step" || (state === "excluded" && item.kind !== "excluded");
  return (
    <>
      <StateChip theme={theme} look={lookOf(theme, state)} prefix={needsKind ? KIND_NAMES[item.kind] : undefined} />
      <Text
        accessibilityRole="header"
        style={{
          color: colors.foreground,
          fontSize: fontSize(theme, "lg"),
          fontWeight: "600",
          lineHeight: fontSize(theme, "lg") * 1.35,
        }}
      >
        {item.text}
      </Text>
      {item.answer === "" ? null : (
        <View style={{ gap: 2, paddingLeft: 10, borderLeftWidth: 3, borderColor: colors.statusSuccess }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>Answer</Text>
          <Text style={{ color: colors.foreground, fontSize: fontSize(theme, "base") }}>{item.answer}</Text>
        </View>
      )}
    </>
  );
}

export function WaitingReasons({ theme, index, item }: { theme: Theme; index: TreeIndex; item: Item }) {
  const { colors } = theme;
  const reasons = index.tree.steps[item.id]?.reasons ?? [];
  return reasons.map((reason) => (
    <View key={reason} style={{ flexDirection: "row", gap: 8 }}>
      <View style={{ paddingTop: 2 }}>
        <Icon name="Hourglass" size={14} color={colors.statusWarning} />
      </View>
      <Text style={{ flex: 1, color: colors.foreground, fontSize: fontSize(theme, "base") }}>{reason}</Text>
    </View>
  ));
}

/** Two equal columns keep the actions aligned at every width. The first action fills its row when the count is odd. */
function ActionGrid({ children }: { children: readonly ReactNode[] }) {
  const actions = children.filter((child) => child !== null);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {actions.map((child, position) => (
        <View
          key={position}
          style={{ flexGrow: 1, flexBasis: position === 0 && actions.length % 2 === 1 ? "100%" : "40%" }}
        >
          {child}
        </View>
      ))}
    </View>
  );
}

function Progress({ theme, index, id }: { theme: Theme; index: TreeIndex; id: string | null }) {
  const { colors } = theme;
  const text = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  if (index.tree.kind === "what") {
    if (id !== null && index.stateOf(id) === "excluded") return null;
    const open = index.openQuestionsIn(id);
    return <Text style={text}>{open === 0 ? "No open questions" : `${countOf(open, "open question")} here or inside`}</Text>;
  }
  const steps = index.insideOf(id).filter((step) => index.childrenOf(step.id).length === 0);
  if (steps.length === 0) return null;
  const done = steps.filter((step) => index.stateOf(step.id) === "done").length;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Steps done"
      accessibilityValue={{ min: 0, max: steps.length, now: done }}
      style={{ gap: 6 }}
    >
      <Text style={text}>{`${done} of ${countOf(steps.length, "step")} done`}</Text>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.surface2, overflow: "hidden" }}>
        <View
          style={{ width: `${(done / steps.length) * 100}%`, height: 4, backgroundColor: colors.statusSuccess }}
        />
      </View>
    </View>
  );
}

export function LastChange({
  theme,
  change,
  onUndo,
  children,
}: {
  theme: Theme;
  change: Change;
  onUndo: () => void;
  /** Shows the change itself, below its description. */
  children?: ReactNode;
}) {
  return (
    <CardSection
      theme={theme}
      title="Last change"
      trailing={<Byline theme={theme} author={change.author} at={change.changedAt} />}
    >
      <Description
        theme={theme}
        title={change.summary.length > 0 ? change.summary.join(" ") : change.added ? "Added." : "Changed."}
        reasons={change.reasons}
      />
      {children}
      {change.undoProblem === null ? (
        <View style={{ flexDirection: "row" }}>
          <Button theme={theme} icon="Undo2" label="Undo this change" onPress={onUndo} />
        </View>
      ) : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
          {change.undoProblem}
        </Text>
      )}
    </CardSection>
  );
}

function Removals({
  theme,
  removals,
  onRestore,
}: {
  theme: Theme;
  removals: readonly Removal[];
  onRestore: (id: string) => void;
}) {
  if (removals.length === 0) return null;
  return (
    <CardSection theme={theme} title="Removed from here">
      {removals.map((removal) => (
        <View key={removal.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Description
              theme={theme}
              title={`“${removal.text}”${removal.inside === 0 ? "" : ` and ${countOf(removal.inside, "item")} inside it`}`}
              reasons={[removal.reason]}
            />
            <Byline theme={theme} author={removal.author} at={removal.removedAt} />
          </View>
          <Button
            theme={theme}
            icon="ArchiveRestore"
            label="Restore"
            accessibilityLabel={`Restore ${removal.text}`}
            onPress={() => onRestore(removal.id)}
          />
        </View>
      ))}
    </CardSection>
  );
}

function Description({ theme, title, reasons }: { theme: Theme; title: string; reasons: readonly string[] }) {
  const { colors } = theme;
  const size = fontSize(theme, "base");
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: colors.foreground, fontSize: size, fontWeight: "500", lineHeight: size * 1.4 }}>
        {title}
      </Text>
      {reasons
        .filter((reason) => reason !== "")
        .map((reason) => (
          <Text key={reason} style={{ color: colors.foregroundMuted, fontSize: size, lineHeight: size * 1.4 }}>
            {reason}
          </Text>
        ))}
    </View>
  );
}

function Byline({ theme, author, at }: { theme: Theme; author: string; at: string }) {
  const time = new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
      {`${author}, ${time}`}
    </Text>
  );
}

function Links({
  theme,
  tree,
  indexes,
  marks,
  item,
  onFollow,
}: {
  theme: Theme;
  tree: "what" | "how";
  indexes: PerTree<TreeIndex>;
  marks: PerTree<Marks>;
  item: Item;
  onFollow: (id: string) => void;
}) {
  if (tree === "what") {
    const steps = linkingSteps(indexes, item.id).filter((step) => step.what === item.id);
    if (steps.length === 0) return null;
    return (
      <CardSection theme={theme} title="Built by">
        {steps.map((step) => (
          <LinkRow key={step.id} theme={theme} index={indexes.how} target={step} onPress={() => onFollow(step.id)} />
        ))}
      </CardSection>
    );
  }
  const linked = item.what === null ? undefined : indexes.what.get(item.what);
  if (!linked) return null;
  const unseen = [linked, ...indexes.what.insideOf(linked.id)].filter(({ id }) => marks.what.unseen.has(id)).length;
  return (
    <CardSection theme={theme} title="Delivers">
      <LinkRow theme={theme} index={indexes.what} target={linked} onPress={() => onFollow(linked.id)} />
      {unseen === 0 ? null : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <UnseenMark theme={theme} unseen containing={false} />
          <Text style={{ flex: 1, color: unseenColor(theme), fontSize: fontSize(theme, "sm") }}>
            {`This step relies on ${countOf(unseen, "item")} that you have not looked at.`}
          </Text>
        </View>
      )}
    </CardSection>
  );
}

function LinkRow({
  theme,
  index,
  target,
  onPress,
}: {
  theme: Theme;
  index: TreeIndex;
  target: Item;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = useControlHeight();
  const { colors } = theme;
  const look = lookOf(theme, index.stateOf(target.id));
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${target.text}, ${look.label.toLowerCase()}, in ${TREE_NAMES[index.tree.kind]}`}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: height + 4,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: hovered ? colors.foregroundMuted : colors.border,
        borderRadius: 8,
        backgroundColor: colors.surface0,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={look.icon} size={15} color={look.ink} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: fontSize(theme, "base") }}>{target.text}</Text>
      <Icon name="ArrowRight" size={14} color={colors.foregroundMuted} />
    </Pressable>
  );
}
