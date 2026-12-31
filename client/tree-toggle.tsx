import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { TreeKind } from "../shared/contract.ts";
import { fontSize, type Theme, unseenColor } from "./controls.tsx";
import type { Marks, PerTree } from "./marks.ts";
import { countOf, TREE_NAMES } from "./rows.ts";
import { lookOf } from "./state-look.tsx";
import type { TreeIndex } from "./tree-index.ts";

export function TreeToggle({
  theme,
  shown,
  indexes,
  marks,
  onShow,
}: {
  theme: Theme;
  shown: TreeKind;
  indexes: PerTree<TreeIndex>;
  marks: PerTree<Marks>;
  onShow: (tree: TreeKind) => void;
}) {
  const { colors } = theme;
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        gap: 4,
        padding: 4,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 12,
        backgroundColor: colors.surface1,
      }}
    >
      {(["what", "how"] as const).map((tree) => (
        <Side
          key={tree}
          theme={theme}
          tree={tree}
          index={indexes[tree]}
          unseen={marks[tree].unseen.size}
          selected={shown === tree}
          onPress={() => onShow(tree)}
        />
      ))}
    </View>
  );
}

function Side({
  theme,
  tree,
  index,
  unseen,
  selected,
  onPress,
}: {
  theme: Theme;
  tree: TreeKind;
  index: TreeIndex;
  unseen: number;
  selected: boolean;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const { colors } = theme;
  const attention = attentionOf(index);
  const look = lookOf(theme, tree === "what" ? "open" : "ready");
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={`${TREE_NAMES[tree]}, ${attention.text}${unseen === 0 ? "" : `, ${unseen} not looked at`}`}
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        flex: 1,
        gap: 3,
        minWidth: 0,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: selected ? colors.foregroundMuted : "transparent",
        borderRadius: 8,
        backgroundColor: selected || hovered ? colors.surface2 : "transparent",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: selected ? colors.foreground : colors.foregroundMuted,
            fontSize: fontSize(theme, "base"),
            fontWeight: "600",
          }}
        >
          {TREE_NAMES[tree]}
        </Text>
        {unseen === 0 ? null : (
          <View
            style={{
              minWidth: 18,
              alignItems: "center",
              paddingHorizontal: 5,
              paddingVertical: 1,
              borderRadius: 9,
              backgroundColor: unseenColor(theme),
            }}
          >
            <Text style={{ color: colors.surface0, fontSize: fontSize(theme, "sm") - 1, fontWeight: "700" }}>
              {unseen}
            </Text>
          </View>
        )}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        {attention.count === 0 ? null : <Icon name={look.icon} size={12} color={look.ink} />}
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}
        >
          {attention.text}
        </Text>
      </View>
    </Pressable>
  );
}

function attentionOf(index: TreeIndex): { readonly count: number; readonly text: string } {
  const { kind, openQuestions, items, problem } = index.tree;
  if (problem !== null) return { count: 0, text: "Cannot be read" };
  if (kind === "what") {
    return { count: openQuestions, text: openQuestions === 0 ? "No open questions" : countOf(openQuestions, "open question") };
  }
  const ready = items.filter(
    ({ id }) => index.childrenOf(id).length === 0 && index.stateOf(id) === "ready",
  ).length;
  return { count: ready, text: ready === 0 ? "No ready steps" : countOf(ready, "ready step") };
}
