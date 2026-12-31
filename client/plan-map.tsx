import { Icon } from "@getpaseo/plugin/client/ui";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { fontSize, type Theme, TouchContext, UnseenMark } from "./controls.tsx";
import { layoutMap, type MapBlock, MIN_BLOCK_WIDTH, zoomStart } from "./map-layout.ts";
import type { Marks } from "./marks.ts";
import { countOf, TREE_NAMES } from "./rows.ts";
import { lookOf, Tint } from "./state-look.tsx";
import type { TreeIndex } from "./tree-index.ts";

const ZOOM_MS = 280;
/** Below this width a cut-off word says less than the marker alone. */
const MIN_TEXT_WIDTH = 72;
/** A section has no color to explain, so its name goes first when both do not fit. */
const MIN_SECTION_MARKER_WIDTH = 130;
const GAP = 2;

export function PlanMap({
  theme,
  index,
  marks,
  sectionId,
  selectedId,
  outlined,
  reducedMotion,
  onPress,
}: {
  theme: Theme;
  index: TreeIndex;
  marks: Marks;
  sectionId: string | null;
  selectedId: string | null;
  outlined: ReadonlySet<string>;
  reducedMotion: boolean;
  onPress: (block: MapBlock) => void;
}) {
  const [width, setWidth] = useState(0);
  const rowHeight = useContext(TouchContext) ? 44 : 34;
  const drawable = width >= MIN_BLOCK_WIDTH;
  const blocks = useMemo(
    () => (drawable ? layoutMap(index, sectionId, width) : []),
    [drawable, index, sectionId, width],
  );
  const whole = useMemo(
    () => (drawable ? layoutMap(index, null, width) : []),
    [drawable, index, width],
  );
  const { progress, start } = useZoom(blocks, sectionId, reducedMotion);
  const rows = blocks.reduce((most, { row }) => Math.max(most, row + 1), 0);
  const between = (from: number, to: number) =>
    progress.interpolate({ inputRange: [0, 1], outputRange: [from, to] });

  return (
    // React Native Web ignores an onLayout that appears after the first render, so this view stays mounted.
    <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)} style={{ gap: 6 }}>
      <Strip
        theme={theme}
        index={index}
        sectionId={sectionId}
        blocks={whole.filter(({ row }) => row === 1)}
        outlined={outlined}
      />
      <Animated.View
        role="group"
        aria-label={`Map of ${sectionId === null ? TREE_NAMES[index.tree.kind] : index.get(sectionId)?.text}`}
        style={{
          height: rows * rowHeight,
          overflow: "hidden",
          opacity: start ? 1 : between(0.25, 1),
        }}
      >
        {blocks.map((block) => {
          const from = start?.(block) ?? block;
          return (
            <Animated.View
              key={block.type === "item" ? `=${block.id}` : `+${block.ids[0]}`}
              style={{
                position: "absolute",
                height: rowHeight,
                left: between(from.left, block.left),
                width: between(from.width, block.width),
                top: between(from.row * rowHeight, block.row * rowHeight),
              }}
            >
              <Block
                theme={theme}
                index={index}
                marks={marks}
                block={block}
                selected={idsOf(block).includes(selectedId)}
                outlined={idsOf(block).some((id) => id !== null && outlined.has(id))}
                onPress={() => onPress(block)}
              />
            </Animated.View>
          );
        })}
      </Animated.View>
    </View>
  );
}

function idsOf(block: MapBlock): readonly (string | null)[] {
  return block.type === "item" ? [block.id] : block.ids;
}

function useZoom(blocks: readonly MapBlock[], sectionId: string | null, reducedMotion: boolean) {
  const progress = useRef(new Animated.Value(1)).current;
  const drawn = useRef<{ readonly blocks: readonly MapBlock[]; readonly sectionId: string | null }>({
    blocks,
    sectionId,
  });
  // a refresh or a new width redraws the map without a zoom, so only the section matters
  const start = useMemo(
    () => zoomStart(drawn.current.blocks, blocks),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sectionId],
  );
  useLayoutEffect(() => {
    if (drawn.current.sectionId === sectionId || reducedMotion) return;
    progress.setValue(0);
    const zoom = Animated.timing(progress, {
      toValue: 1,
      duration: ZOOM_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    });
    zoom.start();
    return () => {
      zoom.stop();
      progress.setValue(1);
    };
  }, [progress, reducedMotion, sectionId]);
  useLayoutEffect(() => {
    drawn.current = { blocks, sectionId };
  }, [blocks, sectionId]);
  return { progress, start };
}

function Block({
  theme,
  index,
  marks,
  block,
  selected,
  outlined,
  onPress,
}: {
  theme: Theme;
  index: TreeIndex;
  marks: Marks;
  block: MapBlock;
  selected: boolean;
  outlined: boolean;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const { colors } = theme;
  const ids = idsOf(block);
  const unseen = ids.some((id) => marks.unseen.has(id));
  const containing = ids.some((id) => marks.containing.has(id));
  const { name, icon, color, strength, border, struck } = appearance(theme, index, block);
  const notes = [
    ...(unseen ? ["not looked at"] : []),
    ...(containing ? ["contains items that you have not looked at"] : []),
    ...(outlined ? ["outlined"] : []),
  ];
  const neutral = block.type === "item" && index.isNeutral(block.id);
  const showsText = block.width >= (neutral ? MIN_TEXT_WIDTH - 18 : MIN_TEXT_WIDTH);
  const showsMarker = !neutral || !showsText || block.width >= MIN_SECTION_MARKER_WIDTH;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, ...notes].join(", ")}
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({ flex: 1, padding: GAP / 2, opacity: pressed ? 0.7 : 1 })}
    >
      <View
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: showsText && block.type === "item" ? "flex-start" : "center",
          gap: 5,
          paddingHorizontal: showsText ? 7 : 0,
          borderRadius: 6,
          overflow: "hidden",
          backgroundColor: colors.surface0,
          borderWidth: selected || outlined ? 2 : 1,
          borderStyle: outlined && !selected ? "dashed" : "solid",
          borderColor: selected || outlined ? colors.foreground : hovered ? colors.foregroundMuted : border,
        }}
      >
        <Tint color={color} opacity={strength} />
        {icon && showsMarker ? (
          // React Native Web paints a bare icon below the tint
          <View>
            <Icon name={icon} size={13} color={struck ? colors.foregroundMuted : colors.foreground} />
          </View>
        ) : null}
        {block.type === "joined" ? (
          <Text
            numberOfLines={1}
            style={{ color: colors.foreground, fontSize: fontSize(theme, "sm"), fontWeight: "600" }}
          >
            {block.ids.length}
          </Text>
        ) : showsText ? (
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              color: struck ? colors.foregroundMuted : colors.foreground,
              fontSize: fontSize(theme, "sm"),
              fontWeight: block.row === 0 ? "600" : "400",
              textDecorationLine: struck ? "line-through" : "none",
            }}
          >
            {block.id === null ? TREE_NAMES[index.tree.kind] : index.get(block.id)?.text}
          </Text>
        ) : null}
      </View>
      <View style={{ position: "absolute", top: 3, right: 3, pointerEvents: "none" }}>
        <UnseenMark theme={theme} unseen={unseen} containing={containing} />
      </View>
    </Pressable>
  );
}

interface Appearance {
  readonly name: string;
  readonly icon: string | null;
  readonly color: string;
  readonly strength: number;
  readonly border: string;
  readonly struck: boolean;
}

function appearance(theme: Theme, index: TreeIndex, block: MapBlock): Appearance {
  const { colors } = theme;
  const neutral = { color: colors.surface2, strength: 1, border: colors.border, struck: false };
  if (block.type === "joined") {
    const section = block.sectionId === null ? TREE_NAMES[index.tree.kind] : index.get(block.sectionId)?.text;
    return { ...neutral, name: `${countOf(block.ids.length, "item")} in ${section}`, icon: null };
  }
  if (block.id === null) {
    return { ...neutral, name: `${TREE_NAMES[index.tree.kind]}, the whole tree`, icon: null };
  }
  const state = index.stateOf(block.id);
  const look = lookOf(theme, state);
  const text = index.get(block.id)?.text ?? "";
  const name = `${text}, ${look.label.toLowerCase()}${index.childrenOf(block.id).length > 0 ? ", section" : ""}`;
  if (index.isNeutral(block.id)) return { ...neutral, name, icon: look.icon };
  const struck = state === "excluded";
  return {
    name,
    icon: look.icon,
    color: look.color,
    strength: struck ? 0.5 : look.outlined ? 0.14 : 0.3,
    border: look.outlined ? look.color : colors.border,
    struck,
  };
}

/** Shows where the current section sits in the whole tree. */
function Strip({
  theme,
  index,
  sectionId,
  blocks,
  outlined,
}: {
  theme: Theme;
  index: TreeIndex;
  sectionId: string | null;
  blocks: readonly MapBlock[];
  outlined: ReadonlySet<string>;
}) {
  const { colors } = theme;
  const position = positionOf(index, sectionId, blocks);
  const hasMatch = (id: string | null) =>
    id !== null && [...outlined].some((match) => index.isWithin(match, id));
  return (
    <View
      role="list"
      aria-label={`Sections of ${TREE_NAMES[index.tree.kind]}`}
      style={{ height: 24, pointerEvents: "none" }}
    >
      {blocks.map((block) => {
        const ids = idsOf(block);
        const matched = ids.some(hasMatch);
        const name =
          block.type === "item" && block.id !== null ? index.get(block.id)?.text : countOf(ids.length, "item");
        const isCurrent = sectionId !== null && ids.some((id) => id !== null && index.isWithin(sectionId, id));
        const showsText = block.width >= MIN_TEXT_WIDTH;
        return (
          <View
            key={ids[0]}
            role="listitem"
            aria-label={[name, ...(isCurrent ? ["contains the current section"] : [])].join(", ")}
            style={{
              position: "absolute",
              // a box without a label looks broken, so a narrow section is a plain bar
              top: showsText ? 0 : 10,
              height: showsText ? 18 : 8,
              left: block.left + GAP / 2,
              width: block.width - GAP,
              justifyContent: "center",
              paddingHorizontal: showsText ? 4 : 0,
              borderRadius: showsText ? 4 : 3,
              borderWidth: matched ? 1.5 : 0,
              borderStyle: "dashed",
              borderColor: colors.foreground,
              backgroundColor: showsText ? colors.surface2 : colors.border,
              overflow: "hidden",
            }}
          >
            {showsText ? (
              <Text
                numberOfLines={1}
                style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") - 1 }}
              >
                {name}
              </Text>
            ) : null}
          </View>
        );
      })}
      {position ? (
        <View
          style={{
            position: "absolute",
            top: 20,
            height: 3,
            left: position.left,
            width: Math.max(position.width, 6),
            borderRadius: 2,
            backgroundColor: colors.foreground,
          }}
        />
      ) : null}
    </View>
  );
}

function positionOf(
  index: TreeIndex,
  sectionId: string | null,
  blocks: readonly MapBlock[],
): { readonly left: number; readonly width: number } | null {
  const last = blocks.at(-1);
  if (!last) return null;
  if (sectionId === null) return { left: 0, width: last.left + last.width };
  const topId = index.ancestorsOf(sectionId)[0]?.id ?? sectionId;
  const block = blocks.find((candidate) => idsOf(candidate).includes(topId));
  if (!block) return null;
  if (block.type === "joined") return block;
  const leaves = index.insideOf(topId).filter(({ id }) => index.childrenOf(id).length === 0);
  const before = leaves.findIndex(({ id }) => index.isWithin(id, sectionId));
  const scale = block.width / leaves.length;
  return { left: block.left + before * scale, width: index.leavesOf(sectionId) * scale };
}

export function MapLegend({ theme, index, marks }: { theme: Theme; index: TreeIndex; marks: Marks }) {
  const states = index.tree.kind === "what" ? (["want", "open", "answered"] as const) : (["ready", "waiting", "done"] as const);
  const text = { color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 6 }}>
      {states.map((state) => {
        const look = lookOf(theme, state);
        return (
          <View key={state} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <View
              style={{
                width: 18,
                height: 18,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 4,
                borderWidth: 1,
                borderColor: look.outlined ? look.color : "transparent",
                overflow: "hidden",
              }}
            >
              <Tint color={look.color} opacity={look.outlined ? 0.14 : 0.3} />
              <View>
                <Icon name={look.icon} size={11} color={theme.colors.foreground} />
              </View>
            </View>
            <Text style={text}>{look.label}</Text>
          </View>
        );
      })}
      {marks.unseen.size === 0 ? null : (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <UnseenMark theme={theme} unseen containing={false} />
            <Text style={text}>Not looked at</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <UnseenMark theme={theme} unseen={false} containing />
            <Text style={text}>Contains some</Text>
          </View>
        </>
      )}
    </View>
  );
}
