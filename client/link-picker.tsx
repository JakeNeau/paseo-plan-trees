import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { fontSize, Notice, type Theme } from "./controls.tsx";
import { toggled } from "./rows.ts";

const MOST_OPTIONS = 40;

export interface LinkOption {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly icon: string;
  readonly iconColor: string;
}

interface OptionsProps {
  theme: Theme;
  empty: string;
  options: readonly LinkOption[];
  selected: readonly string[];
  /** A new choice replaces the old one. */
  single?: boolean;
  /** Resolves with the reason when the plan did not accept the selection. */
  onChange: (ids: readonly string[]) => Promise<string | null>;
}

export function LinkPicker({
  open,
  title,
  onClose,
  ...options
}: OptionsProps & {
  open: boolean;
  title: string;
  onClose: () => void;
}) {
  return (
    <Modal title={title} open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 4 }}>
        {open ? <Options {...options} /> : null}
      </Modal.Content>
    </Modal>
  );
}

function Options({
  theme,
  empty,
  options,
  selected,
  single = false,
  onChange,
}: OptionsProps) {
  const [filter, setFilter] = useState("");
  const [initial] = useState(selected);
  /** What the user chose here. Null shows what the plan contains. */
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // two presses can arrive before the next render, and the second must keep the first
  const latest = useRef<readonly string[] | null>(null);
  const unanswered = useRef(0);
  const choose = (ids: readonly string[] | null) => {
    latest.current = ids;
    setChosen(ids);
  };
  const press = async (id: string) => {
    const next = toggled(latest.current ?? selected, id, single);
    choose(next);
    setProblem(null);
    unanswered.current += 1;
    const reason = await onChange(next);
    unanswered.current -= 1;
    if (reason === null) return;
    setProblem(reason);
    if (unanswered.current === 0) choose(null);
  };
  const { colors } = theme;
  const words = filter.toLowerCase().split(/\s+/);
  const fitting = options
    .filter(({ label, path }) => words.every((word) => `${path} ${label}`.toLowerCase().includes(word)))
    .sort((a, b) => Number(initial.includes(b.id)) - Number(initial.includes(a.id)));
  const muted = { color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") };
  return (
    <>
      {options.length === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "base") }}>{empty}</Text>
      ) : (
        <TextInput
          accessibilityLabel="Filter the items"
          placeholder="Filter"
          placeholderTextColor={colors.foregroundMuted}
          value={filter}
          onChangeText={setFilter}
          style={{
            minHeight: 44,
            marginBottom: 8,
            paddingHorizontal: 12,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 8,
            backgroundColor: colors.surface0,
            color: colors.foreground,
            fontSize: fontSize(theme, "base"),
          }}
        />
      )}
      {problem === null ? null : (
        <View style={{ paddingBottom: 8 }}>
          <Notice theme={theme} icon="TriangleAlert" tone="danger" title="Not saved">
            {problem}
          </Notice>
        </View>
      )}
      {fitting.slice(0, MOST_OPTIONS).map(({ id, label, path, icon, iconColor }) => {
        const checked = (chosen ?? selected).includes(id);
        return (
          <Pressable
            key={id}
            accessibilityRole={single ? "radio" : "checkbox"}
            accessibilityLabel={`${label}, ${path}`}
            accessibilityState={{ checked }}
            aria-checked={checked}
            onPress={() => press(id)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              minHeight: 44,
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderRadius: 8,
              backgroundColor: checked || pressed ? colors.surface2 : "transparent",
            })}
          >
            <Icon name={icon} size={16} color={iconColor} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: colors.foreground, fontSize: fontSize(theme, "base") }}>{label}</Text>
              <Text numberOfLines={1} style={muted}>
                {path}
              </Text>
            </View>
            {checked ? <Icon name="Check" size={16} color={colors.foreground} /> : null}
          </Pressable>
        );
      })}
      {fitting.length > MOST_OPTIONS ? (
        <Text style={{ ...muted, padding: 8 }}>
          {`${fitting.length - MOST_OPTIONS} more. Type in the filter to find them.`}
        </Text>
      ) : null}
      {options.length > 0 && fitting.length === 0 ? (
        <Text style={{ ...muted, padding: 8 }}>No item contains these words.</Text>
      ) : null}
    </>
  );
}
