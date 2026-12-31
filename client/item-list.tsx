import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Item } from "../shared/contract.ts";
import { Card, CardSection, EmptyState, fontSize, type Theme, UnseenMark, useControlHeight } from "./controls.tsx";
import type { Marks } from "./marks.ts";
import { KIND_NAMES, TREE_NAMES } from "./rows.ts";
import { lookOf } from "./state-look.tsx";
import type { TreeIndex } from "./tree-index.ts";

/** Shows two levels of the current section. */
export function ItemList({
  theme,
  index,
  marks,
  sectionId,
  selectedId,
  outlined,
  onPress,
  onToggleDone,
  rowRef,
}: {
  theme: Theme;
  index: TreeIndex;
  marks: Marks;
  sectionId: string | null;
  selectedId: string | null;
  outlined: ReadonlySet<string>;
  onPress: (id: string) => void;
  onToggleDone: (item: Item) => void;
  rowRef: (id: string, row: View | null) => void;
}) {
  const items = index.childrenOf(sectionId);
  const section = sectionId === null ? TREE_NAMES[index.tree.kind] : index.get(sectionId)?.text;
  const row = (item: Item, level: 0 | 1) => (
    <Row
      key={item.id}
      theme={theme}
      index={index}
      marks={marks}
      item={item}
      level={level}
      selected={item.id === selectedId}
      outlined={outlined.has(item.id)}
      onPress={() => onPress(item.id)}
      onToggleDone={() => onToggleDone(item)}
      rowRef={(view) => rowRef(item.id, view)}
    />
  );
  return (
    <Card theme={theme} label={`Items in ${section}`}>
      <CardSection theme={theme} first title={`Inside ${section}`}>
        {items.length === 0 ? (
          <EmptyState theme={theme} icon="ListTree" title="Nothing here">
            This section contains no items.
          </EmptyState>
        ) : (
          <View style={{ marginHorizontal: -8, marginBottom: -6 }}>
            {items.map((item, position) => {
              const inside = index.childrenOf(item.id);
              const grouped = inside.length > 0 || index.childrenOf(items[position - 1]?.id ?? item.id).length > 0;
              return (
                <View
                  key={item.id}
                  style={{
                    paddingVertical: grouped ? 4 : 0,
                    borderTopWidth: position > 0 && grouped ? 1 : 0,
                    borderColor: theme.colors.border,
                  }}
                >
                  {row(item, 0)}
                  {inside.map((child) => row(child, 1))}
                </View>
              );
            })}
          </View>
        )}
      </CardSection>
    </Card>
  );
}

function Row({
  theme,
  index,
  marks,
  item,
  level,
  selected,
  outlined,
  onPress,
  onToggleDone,
  rowRef,
}: {
  theme: Theme;
  index: TreeIndex;
  marks: Marks;
  item: Item;
  level: 0 | 1;
  selected: boolean;
  outlined: boolean;
  onPress: () => void;
  onToggleDone: () => void;
  rowRef: (row: View | null) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = useControlHeight();
  const { colors } = theme;
  const state = index.stateOf(item.id);
  const look = lookOf(theme, state);
  const insideCount = level === 1 ? index.insideOf(item.id).length : 0;
  const isSection = index.childrenOf(item.id).length > 0;
  const unseen = marks.unseen.has(item.id);
  const containing = marks.containing.has(item.id);
  const muted = state === "excluded" || state === "done";
  const label = [
    `${KIND_NAMES[item.kind]}: ${item.text}`,
    look.label,
    ...(isSection ? ["section"] : []),
    ...(unseen ? ["not looked at"] : []),
    ...(containing ? ["contains items that you have not looked at"] : []),
  ].join(", ");
  return (
    <View
      ref={rowRef}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        paddingLeft: level * 22,
        borderRadius: 8,
        borderWidth: 1.5,
        borderStyle: outlined ? "dashed" : "solid",
        borderColor: outlined ? colors.foreground : "transparent",
        backgroundColor: selected || hovered ? colors.surface2 : "transparent",
      }}
    >
      {item.kind === "step" ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={`${item.text}, ${look.label.toLowerCase()}`}
          accessibilityHint={isSection ? "Done when every step inside it is done" : "Marks the step done or not done"}
          accessibilityState={{ checked: state === "done", disabled: isSection }}
          aria-checked={state === "done"}
          disabled={isSection}
          onPress={onToggleDone}
          style={({ pressed }) => ({
            width: height,
            height: height,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Icon name={look.icon} size={16} color={look.ink} />
        </Pressable>
      ) : (
        <View style={{ width: height, height, alignItems: "center", justifyContent: "center" }}>
          <Icon name={look.icon} size={16} color={look.ink} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        aria-selected={selected}
        onPress={onPress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: height,
          paddingVertical: 5,
          paddingRight: 8,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              color: muted ? colors.foregroundMuted : colors.foreground,
              fontSize: fontSize(theme, "base"),
              fontWeight: unseen || (level === 0 && isSection) ? "600" : "400",
              textDecorationLine: state === "excluded" ? "line-through" : "none",
            }}
          >
            {item.text}
          </Text>
          {item.answer === "" ? null : (
            <Text style={{ color: colors.statusSuccess, fontSize: fontSize(theme, "sm") }}>{item.answer}</Text>
          )}
        </View>
        {insideCount === 0 ? null : (
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
            {`${insideCount} inside`}
          </Text>
        )}
        <UnseenMark theme={theme} unseen={unseen} containing={containing} />
      </Pressable>
    </View>
  );
}
