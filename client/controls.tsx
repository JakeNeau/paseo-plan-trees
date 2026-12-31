import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { createContext, type ReactNode, type Ref, useContext, useState } from "react";
import { Pressable, type StyleProp, Text, View, type ViewStyle } from "react-native";
import { sizeNote } from "./rows.ts";

export type Theme = PluginWorkspacePanelProps["theme"];

const FONT_FALLBACKS = { sm: 12, base: 14, lg: 16, xl: 20 };

export function fontSize(theme: Theme, size: keyof typeof FONT_FALLBACKS): number {
  return theme.fontSize?.[size] ?? FONT_FALLBACKS[size];
}

/** Whether controls need the size of a fingertip. */
export const TouchContext = createContext(false);

export function useControlHeight(): number {
  return useContext(TouchContext) ? 44 : 32;
}

/** The mark of a change that the user has not looked at. */
export function unseenColor(theme: Theme): string {
  return theme.colors.statusDanger;
}

type Tone = "plain" | "primary" | "danger" | "quiet";

export function Button({
  theme,
  label,
  icon,
  onPress,
  tone = "plain",
  selected = false,
  disabled = false,
  hideLabel = false,
  accessibilityLabel = label,
  expanded,
  style,
}: {
  theme: Theme;
  label: string;
  icon?: string;
  onPress: () => void;
  tone?: Tone;
  selected?: boolean;
  disabled?: boolean;
  /** Keeps the label for screen readers only. */
  hideLabel?: boolean;
  /** Says more than the label where the label alone is ambiguous. */
  accessibilityLabel?: string;
  /** Set on a button that opens or closes something. */
  expanded?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [hovered, setHovered] = useState(false);
  const height = useControlHeight();
  const { colors } = theme;
  const color = {
    primary: colors.accentForeground,
    danger: colors.statusDanger,
    plain: colors.foreground,
    quiet: colors.foregroundMuted,
  }[tone];
  const background = {
    primary: colors.accent,
    danger: "transparent",
    plain: colors.surface2,
    quiet: "transparent",
  }[tone];
  const border = { primary: colors.accent, danger: colors.border, plain: colors.border, quiet: "transparent" }[
    tone
  ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, disabled, expanded }}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          minHeight: height,
          minWidth: height,
          paddingHorizontal: hideLabel ? 0 : 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: selected || (hovered && tone !== "quiet") ? colors.foregroundMuted : border,
          backgroundColor: selected || (hovered && tone === "quiet") ? colors.surface2 : background,
          opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={15} color={selected ? colors.foreground : color} /> : null}
      {hideLabel ? null : (
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: selected ? colors.foreground : color,
            fontSize: fontSize(theme, "sm"),
            fontWeight: "500",
          }}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Card({
  theme,
  children,
  label,
  style,
  ref,
}: {
  theme: Theme;
  children: ReactNode;
  /** Names the card for screen readers. */
  label?: string;
  style?: StyleProp<ViewStyle>;
  ref?: Ref<View>;
}) {
  const { colors } = theme;
  return (
    <View
      ref={ref}
      role="group"
      aria-label={label}
      style={[
        {
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 12,
          backgroundColor: colors.surface1,
          overflow: "hidden",
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** A part of a card. A line separates it from the part above. */
export function CardSection({
  theme,
  title,
  trailing,
  first = false,
  children,
}: {
  theme: Theme;
  title?: string;
  trailing?: ReactNode;
  first?: boolean;
  children?: ReactNode;
}) {
  return (
    <View
      style={{
        gap: 10,
        padding: 14,
        borderTopWidth: first ? 0 : 1,
        borderColor: theme.colors.border,
      }}
    >
      {title === undefined ? null : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <SectionTitle theme={theme}>{title}</SectionTitle>
          {trailing}
        </View>
      )}
      {children}
    </View>
  );
}

function SectionTitle({ theme, children }: { theme: Theme; children: string }) {
  return (
    <Text
      accessibilityRole="header"
      numberOfLines={1}
      style={{
        flex: 1,
        color: theme.colors.foregroundMuted,
        fontSize: fontSize(theme, "sm"),
        fontWeight: "600",
      }}
    >
      {children}
    </Text>
  );
}

/** A dot marks the item itself. A ring marks what is inside it. An item can have both. */
export function UnseenMark({
  theme,
  unseen,
  containing,
}: {
  theme: Theme;
  unseen: boolean;
  containing: boolean;
}) {
  if (!unseen && !containing) return null;
  const color = unseenColor(theme);
  return (
    <View
      style={{
        width: 11,
        height: 11,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        borderWidth: containing ? 1.5 : 0,
        borderColor: color,
        backgroundColor: theme.colors.surface0,
      }}
    >
      {unseen ? (
        <View
          style={{
            width: containing ? 5 : 9,
            height: containing ? 5 : 9,
            borderRadius: 5,
            backgroundColor: color,
          }}
        />
      ) : null}
    </View>
  );
}

export function Notice({
  theme,
  icon,
  tone = "muted",
  title,
  selectable = false,
  children,
  action,
}: {
  theme: Theme;
  icon: string;
  tone?: "muted" | "warning" | "danger";
  title?: string;
  /** Lets the user copy a part of the text, such as a path. */
  selectable?: boolean;
  children: string;
  action?: ReactNode;
}) {
  const { colors } = theme;
  const color = { muted: colors.foregroundMuted, warning: colors.statusWarning, danger: colors.statusDanger }[
    tone
  ];
  return (
    <View
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      style={{ flexDirection: "row", gap: 10 }}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon name={icon} size={15} color={color} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        {title === undefined ? null : (
          <Text style={{ color: colors.foreground, fontSize: fontSize(theme, "base"), fontWeight: "600" }}>
            {title}
          </Text>
        )}
        <Text
          selectable={selectable}
          style={{
            color: tone === "muted" ? colors.foregroundMuted : colors.foreground,
            fontSize: fontSize(theme, "base"),
            lineHeight: fontSize(theme, "base") * 1.45,
          }}
        >
          {children}
        </Text>
        {action ? <View style={{ flexDirection: "row", paddingTop: 4 }}>{action}</View> : null}
      </View>
    </View>
  );
}

export function EmptyState({
  theme,
  icon,
  title,
  children,
  action,
}: {
  theme: Theme;
  icon: string;
  title: string;
  children: string;
  action?: ReactNode;
}) {
  const { colors } = theme;
  return (
    <View style={{ alignItems: "center", gap: 10, paddingHorizontal: 24, paddingVertical: 36 }}>
      <View
        style={{
          width: 44,
          height: 44,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 22,
          backgroundColor: colors.surface2,
        }}
      >
        <Icon name={icon} size={20} color={colors.foregroundMuted} />
      </View>
      <Text
        accessibilityRole="header"
        style={{
          color: colors.foreground,
          fontSize: fontSize(theme, "lg"),
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          maxWidth: 380,
          color: colors.foregroundMuted,
          fontSize: fontSize(theme, "base"),
          lineHeight: fontSize(theme, "base") * 1.45,
          textAlign: "center",
        }}
      >
        {children}
      </Text>
      {action ? <View style={{ alignSelf: "stretch", alignItems: "center", paddingTop: 6 }}>{action}</View> : null}
    </View>
  );
}

/** One option of a radio group. */
export function OptionRow({
  theme,
  label,
  chosen,
  disabled = false,
  divided,
  onPress,
}: {
  theme: Theme;
  label: string;
  chosen: boolean;
  disabled?: boolean;
  divided: boolean;
  onPress: () => void;
}) {
  const { colors } = theme;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      aria-checked={chosen}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 36,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderTopWidth: divided ? 1 : 0,
        borderTopColor: colors.border,
        backgroundColor: pressed || chosen ? colors.surface2 : colors.surface0,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Text style={{ flex: 1, color: colors.foreground, fontSize: fontSize(theme, "base") }}>{label}</Text>
      {chosen ? <Icon name="Check" size={14} color={colors.accent} /> : null}
    </Pressable>
  );
}

/** Keeps the text until `onSave` succeeds. */
export function TextEditor({
  theme,
  label,
  initial = "",
  draft,
  saveLabel = "Save",
  multiline = false,
  allowEmpty = false,
  minHeight,
  limit,
  obstacle,
  onSave,
  onDraft,
  onCancel,
}: {
  theme: Theme;
  label: string;
  initial?: string;
  /** Text that the user typed earlier and did not save. */
  draft?: string;
  saveLabel?: string;
  multiline?: boolean;
  /** Lets the user clear a value that is optional. */
  allowEmpty?: boolean;
  minHeight?: number;
  /** The most characters that the text can have. */
  limit?: number;
  /** Shown while the text cannot be saved. */
  obstacle?: ReactNode;
  /** Resolves with the reason when the text was not saved. */
  onSave: (text: string) => Promise<string | null>;
  /** Receives null when nothing is unsaved. */
  onDraft: (text: string | null) => void;
  onCancel: () => void;
}) {
  const [original] = useState(initial);
  const [text, setText] = useState(draft ?? initial);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const height = useControlHeight();
  const { colors } = theme;
  const length = text.trim().length;
  const size = limit === undefined ? null : sizeNote(length, limit);
  const canSave = !saving && !obstacle && !size?.isTooLong && (allowEmpty || length > 0);
  const edit = (next: string) => {
    setText(next);
    onDraft(next === original ? null : next);
  };
  const cancel = () => {
    onDraft(null);
    onCancel();
  };
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setProblem(null);
    const reason = await onSave(text.trim());
    setSaving(false);
    setProblem(reason);
    if (reason !== null) return;
    onDraft(null);
    setText("");
  };
  return (
    <View style={{ alignSelf: "stretch", gap: 10 }}>
      <TextInput
        autoFocus
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={colors.foregroundMuted}
        value={text}
        onChangeText={edit}
        editable={!saving}
        multiline={multiline}
        submitBehavior={multiline ? "newline" : "submit"}
        onSubmitEditing={multiline ? undefined : save}
        onKeyPress={({ nativeEvent }) => {
          // Escape is easy to press by accident, so it never discards text
          if (nativeEvent.key === "Escape" && text === original) cancel();
        }}
        style={{
          color: colors.foreground,
          backgroundColor: colors.surface0,
          borderColor: problem !== null || size?.isTooLong ? colors.statusDanger : colors.accent,
          borderWidth: 1,
          borderRadius: 8,
          paddingHorizontal: 10,
          paddingVertical: 8,
          minHeight: minHeight ?? (multiline ? 88 : height),
          fontSize: fontSize(theme, "base"),
          textAlignVertical: multiline ? "top" : "center",
        }}
      />
      {problem === null ? null : (
        <Notice theme={theme} icon="TriangleAlert" tone="danger" title="Not saved">
          {problem}
        </Notice>
      )}
      {size === null ? null : size.isTooLong ? (
        <Notice theme={theme} icon="TriangleAlert" tone="danger">
          {size.text}
        </Notice>
      ) : (
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>{size.text}</Text>
      )}
      {saving ? null : obstacle}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          theme={theme}
          label={saving ? "Saving" : saveLabel}
          tone="primary"
          disabled={!canSave}
          onPress={save}
        />
        <Button
          theme={theme}
          label={text === original ? "Cancel" : "Discard"}
          tone="quiet"
          disabled={saving}
          onPress={cancel}
        />
      </View>
    </View>
  );
}
