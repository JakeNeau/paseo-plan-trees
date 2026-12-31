import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  Button,
  Card,
  CardSection,
  fontSize,
  Notice,
  type Theme,
  UnseenMark,
  useControlHeight,
} from "./controls.tsx";
import type { Marks } from "./marks.ts";
import type { Match } from "./matches.ts";
import { ModelNotice } from "./model-notice.tsx";
import { TREE_NAMES } from "./rows.ts";
import { lookOf } from "./state-look.tsx";
import type { TreeIndex } from "./tree-index.ts";
import type { useAiSearch } from "./use-ai-search.ts";

const FIRST_MATCHES = 5;

type AiSearch = ReturnType<typeof useAiSearch>;

export function SearchField({
  theme,
  index,
  query,
  ai,
  onChange,
  onClose,
}: {
  theme: Theme;
  index: TreeIndex;
  query: string;
  ai: AiSearch;
  onChange: (query: string) => void;
  onClose: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const height = useControlHeight();
  const { colors } = theme;
  const ask = () => {
    if (query.trim() !== "") ai.ask(query.trim());
  };
  return (
    <View accessibilityRole="search" style={{ flexDirection: "row", gap: 8 }}>
      <View
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: height,
          paddingLeft: 10,
          borderWidth: 1,
          borderColor: focused ? colors.accent : colors.border,
          borderRadius: 8,
          backgroundColor: colors.surface1,
        }}
      >
        <Icon name="Search" size={15} color={colors.foregroundMuted} />
        <TextInput
          accessibilityLabel={`Search ${TREE_NAMES[index.tree.kind]}`}
          placeholder="Search, or describe an item"
          placeholderTextColor={colors.foregroundMuted}
          value={query}
          onChangeText={onChange}
          onSubmitEditing={ask}
          submitBehavior="submit"
          returnKeyType="search"
          autoCapitalize="none"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            flex: 1,
            minWidth: 0,
            alignSelf: "stretch",
            paddingVertical: 0,
            color: colors.foreground,
            fontSize: fontSize(theme, "base"),
          }}
        />
        {query === "" ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close the search"
            onPress={onClose}
            style={{ width: height, height: height - 2, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="X" size={15} color={colors.foregroundMuted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

export function SearchResults({
  theme,
  index,
  marks,
  query,
  ai,
  matches,
  selectedId,
  onPick,
}: {
  theme: Theme;
  index: TreeIndex;
  marks: Marks;
  query: string;
  ai: AiSearch;
  matches: readonly Match[];
  selectedId: string | null;
  onPick: (id: string) => void;
}) {
  const [showingAll, setShowingAll] = useState(false);
  const { colors } = theme;
  const byWord = matches.filter(({ reason }) => reason === null);
  const byMeaning = matches.filter(({ reason }) => reason !== null);
  const shown = showingAll ? byWord : byWord.slice(0, FIRST_MATCHES);
  const rowsOf = (group: readonly Match[]) =>
    group.length === 0 ? null : (
      <View style={{ marginHorizontal: -8, gap: 2 }}>
        {group.map((match) => (
          <MatchRow
            key={match.itemId}
            theme={theme}
            index={index}
            marks={marks}
            match={match}
            selected={match.itemId === selectedId}
            onPress={() => onPick(match.itemId)}
          />
        ))}
      </View>
    );
  const muted = { color: colors.foregroundMuted, fontSize: fontSize(theme, "base") };
  const words = (
    <CardSection
      theme={theme}
      first
      title={byWord.length === 1 ? "1 word match" : `${byWord.length} word matches`}
    >
      {byWord.length === 0 ? <Text style={muted}>No item contains these words.</Text> : null}
      {rowsOf(shown)}
      {byWord.length > FIRST_MATCHES ? (
        <View style={{ flexDirection: "row" }}>
          <Button
            theme={theme}
            tone="quiet"
            icon={showingAll ? "ChevronUp" : "ChevronDown"}
            label={showingAll ? "Show fewer" : `Show all ${byWord.length}`}
            expanded={showingAll}
            onPress={() => setShowingAll(!showingAll)}
          />
        </View>
      ) : null}
    </CardSection>
  );
  if (ai.status === "needs-model") {
    return (
      <>
        <Card theme={theme} label="Search results">
          {words}
        </Card>
        <ModelNotice theme={theme} onChosen={() => ai.ask(query)} onCancel={ai.declineModel} />
      </>
    );
  }
  return (
    <Card theme={theme} label="Search results">
      {words}
      {ai.status === "idle" ? null : (
        <CardSection theme={theme} title="Found by AI">
          {ai.status === "running" ? (
            <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <ActivityIndicator size="small" color={colors.foregroundMuted} />
              <Text style={{ ...muted, flex: 1 }}>The model reads the tree. This can take a minute.</Text>
            </View>
          ) : ai.status === "failed" ? (
            <Notice
              theme={theme}
              icon="TriangleAlert"
              tone="danger"
              action={<Button theme={theme} icon="RotateCw" label="Try again" onPress={() => ai.ask(ai.question)} />}
            >
              {ai.message ?? "The model did not answer."}
            </Notice>
          ) : byMeaning.length === 0 ? (
            <Text style={muted}>
              {byWord.length === 0 ? "No item fits. Describe it in other words." : "No other item fits."}
            </Text>
          ) : (
            rowsOf(byMeaning)
          )}
        </CardSection>
      )}
    </Card>
  );
}

function MatchRow({
  theme,
  index,
  marks,
  match,
  selected,
  onPress,
}: {
  theme: Theme;
  index: TreeIndex;
  marks: Marks;
  match: Match;
  selected: boolean;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = useControlHeight();
  const { colors } = theme;
  const look = lookOf(theme, index.stateOf(match.itemId));
  const text = index.get(match.itemId)?.text ?? "";
  const path = [TREE_NAMES[index.tree.kind], ...index.ancestorsOf(match.itemId).map((item) => item.text)].join(" › ");
  const small = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[text, look.label, path, ...(match.reason === null ? [] : [match.reason])].join(". ")}
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        flexDirection: "row",
        gap: 10,
        minHeight: height,
        padding: 8,
        borderRadius: 8,
        backgroundColor: selected || hovered ? colors.surface2 : "transparent",
      }}
    >
      <View style={{ paddingTop: 3 }}>
        <Icon name={look.icon} size={15} color={look.ink} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.foreground, fontSize: fontSize(theme, "base") }}>{text}</Text>
        {match.reason === null ? null : (
          <Text style={{ color: colors.foreground, fontSize: fontSize(theme, "sm") }}>{match.reason}</Text>
        )}
        <Text numberOfLines={1} style={small}>
          {path}
        </Text>
      </View>
      <View style={{ paddingTop: 5 }}>
        <UnseenMark
          theme={theme}
          unseen={marks.unseen.has(match.itemId)}
          containing={marks.containing.has(match.itemId)}
        />
      </View>
    </Pressable>
  );
}
