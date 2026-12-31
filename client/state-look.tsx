import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { fontSize, type Theme } from "./controls.tsx";
import type { ItemState } from "./tree-index.ts";

export interface StateLook {
  readonly icon: string;
  readonly label: string;
  /** Fills the block of an innermost item. */
  readonly color: string;
  /** Some themes give the accent and success colors the same hue, so an outline separates them. */
  readonly outlined: boolean;
  /** Readable on every surface, unlike the accent. */
  readonly ink: string;
}

export function lookOf({ colors }: Theme, state: ItemState): StateLook {
  switch (state) {
    case "want":
      return { icon: "Circle", label: "Want", color: colors.accent, outlined: true, ink: colors.foregroundMuted };
    case "ready":
      return { icon: "CirclePlay", label: "Ready", color: colors.accent, outlined: true, ink: colors.foreground };
    case "open":
      return {
        icon: "CircleHelp",
        label: "Open question",
        color: colors.statusWarning,
        outlined: false,
        ink: colors.statusWarning,
      };
    case "waiting":
      return {
        icon: "Hourglass",
        label: "Waiting",
        color: colors.statusWarning,
        outlined: false,
        ink: colors.statusWarning,
      };
    case "answered":
      return {
        icon: "CircleCheck",
        label: "Answered",
        color: colors.statusSuccess,
        outlined: false,
        ink: colors.statusSuccess,
      };
    case "done":
      return {
        icon: "CircleCheck",
        label: "Done",
        color: colors.statusSuccess,
        outlined: false,
        ink: colors.statusSuccess,
      };
    case "excluded":
      return {
        icon: "Ban",
        label: "Not included",
        color: colors.surface2,
        outlined: false,
        ink: colors.foregroundMuted,
      };
  }
}

/** Theme colors can use any notation, so opacity makes the tint instead of an alpha channel. */
export function Tint({ color, opacity }: { color: string; opacity: number }) {
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        pointerEvents: "none",
        backgroundColor: color,
        opacity,
      }}
    />
  );
}

export function StateChip({ theme, look, prefix }: { theme: Theme; look: StateLook; prefix?: string }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        overflow: "hidden",
        backgroundColor: theme.colors.surface2,
      }}
    >
      <Icon name={look.icon} size={13} color={look.ink} />
      <Text style={{ color: theme.colors.foreground, fontSize: fontSize(theme, "sm"), fontWeight: "500" }}>
        {prefix === undefined ? look.label : `${prefix}, ${look.label.toLowerCase()}`}
      </Text>
    </View>
  );
}
