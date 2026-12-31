import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsSection } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { fontSize } from "./controls.tsx";
import { AccountNote, ModelPicker } from "./model-notice.tsx";

/** Paseo scrolls and pads settings screens. */
export function SettingsScreen({ theme }: PluginSurfaceProps) {
  const { colors } = theme;
  return (
    <SettingsSection title="AI model">
      <View
        style={{
          gap: 12,
          padding: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
          AI search and new item chats use this model. They send plan text to its provider. A chat that already
          started keeps its model.
        </Text>
        <AccountNote theme={theme} />
        <ModelPicker theme={theme} />
      </View>
    </SettingsSection>
  );
}
