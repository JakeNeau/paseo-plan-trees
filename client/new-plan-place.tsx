import { Text, View } from "react-native";
import { CardSection, fontSize, OptionRow, type Theme } from "./controls.tsx";

/** Lets the user choose the folder that the first item creates. */
export function NewPlanPlace({
  theme,
  folders,
  chosen,
  onChoose,
}: {
  theme: Theme;
  folders: readonly string[];
  chosen: string;
  onChoose: (folder: string) => void;
}) {
  const { colors } = theme;
  const title = "Where to keep the plan";
  return (
    <CardSection theme={theme} title={title}>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
        The first item creates this folder. Workspaces inside its parent folder can share the plan.
      </Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={title}
        style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}
      >
        {folders.map((folder, index) => (
          <OptionRow
            key={folder}
            theme={theme}
            label={folder}
            chosen={folder === chosen}
            divided={index > 0}
            onPress={() => onChoose(folder)}
          />
        ))}
      </View>
    </CardSection>
  );
}
