import { settingsRpc } from "@getpaseo/plugin";
import { usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { accessNote, aiSettings, isLimitedProvider } from "../shared/settings.ts";
import { Button, fontSize, type Theme } from "./controls.tsx";
import { messageFor } from "./error-text.ts";

const { read: readSettingsRpc } = settingsRpc(aiSettings.id);

/** Reads the saved model from the host, because a cached value can be older than the last choice. */
export function useReadModel(): () => Promise<string | null> {
  const read = useRpc(readSettingsRpc);
  return async () => {
    const state = await read({});
    if (state.status !== "ready") return null;
    return aiSettings.schema.parse(state.values).model;
  };
}

/** Asks for the model before any plan text leaves the host. */
export function ModelNotice({
  theme,
  onChosen,
  onCancel,
}: {
  theme: Theme;
  /** Runs after the choice is saved. */
  onChosen: () => void;
  onCancel: () => void;
}) {
  const { colors } = theme;
  return (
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
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Icon name="Sparkles" size={16} color={colors.accent} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: colors.foreground, fontSize: fontSize(theme, "base"), fontWeight: "600" }}>
            Choose a model
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
            AI search and the item chats send plan text to the provider of this model. You can change the
            model later in the plugin settings.
          </Text>
          <AccountNote theme={theme} />
        </View>
      </View>
      <ModelPicker theme={theme} onChosen={onChosen} />
      <View style={{ flexDirection: "row" }}>
        <Button theme={theme} label="Cancel" onPress={onCancel} />
      </View>
    </View>
  );
}

export function AccountNote({ theme }: { theme: Theme }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
      The plugin uses the account that the provider already uses in Paseo. It needs no API key of its own.
    </Text>
  );
}

const LOAD_FAILED = "The models could not be loaded.";
const SAVE_FAILED = "The model could not be saved. Try again.";

interface ProviderModels {
  readonly id: string;
  readonly label: string;
  readonly models: readonly { readonly id: string; readonly label: string; readonly common: boolean }[];
}

/** Lists the models that the host reports, and saves the one that the user presses. */
export function ModelPicker({ theme, onChosen }: { theme: Theme; onChosen?: () => void }) {
  const { colors } = theme;
  const paseo = usePaseo();
  const settings = useSettings(aiSettings);
  const [showAll, setShowAll] = useState(false);
  const providers = useQuery({
    queryKey: ["plan-trees", "models"],
    queryFn: async (): Promise<ProviderModels[]> => {
      const { entries } = await paseo.providers.waitForReady();
      return entries
        .filter(({ enabled, status }) => enabled && status === "ready")
        .map(({ provider, label, models = [], shownModels = [] }) => ({
          id: provider,
          label: label ?? provider,
          models: models
            .filter(({ isSelectable }) => isSelectable !== false)
            .map((model) => ({
              id: `${provider}/${model.id}`,
              label: model.label,
              common: shownModels.length > 0 ? shownModels.includes(model.id) : !model.legacy,
            })),
        }))
        .filter(({ models }) => models.length > 0);
    },
  });

  const loadError = settings.status === "error" ? settings.error : providers.error;
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  useEffect(() => {
    setLoadProblem(loadError ? messageFor(loadError, LOAD_FAILED) : null);
  }, [loadError]);
  const { saveError } = settings;
  useEffect(() => {
    if (saveError) console.error("[plan-trees]", saveError);
  }, [saveError]);

  if (settings.status === "loading" || providers.isPending) {
    return <ActivityIndicator accessibilityLabel="Loading models" color={colors.foregroundMuted} />;
  }
  if (settings.status === "error" || providers.isError) {
    return (
      <View style={{ gap: 8, alignItems: "flex-start" }}>
        <Problem theme={theme}>{loadProblem ?? LOAD_FAILED}</Problem>
        <Button
          theme={theme}
          label="Try again"
          icon="RefreshCw"
          onPress={() => {
            void settings.reload();
            void providers.refetch();
          }}
        />
      </View>
    );
  }
  if (providers.data.length === 0) {
    return <Problem theme={theme}>This host has no provider that is ready. Set one up in Paseo first.</Problem>;
  }

  const chosen = settings.status === "ready" ? settings.values.model : null;
  const choose = async (model: string) => {
    if (await settings.save({ model }, settings.revision)) onChosen?.();
    // Another client may have saved first, and then the shown revision is out of date.
    else await settings.reload();
  };
  const isShown = (model: ProviderModels["models"][number]) =>
    showAll || model.common || model.id === chosen;
  const hasHidden = providers.data.some(({ models }) => models.some((model) => !isShown(model)));
  return (
    <View style={{ gap: 12 }}>
      {providers.data.map(({ id, label, models }) => (
        <View key={id} accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <ProviderIcon provider={id} size={14} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm"), fontWeight: "600" }}>
              {label}
            </Text>
          </View>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize(theme, "sm") }}>
            {accessNote(id)}
          </Text>
          <View
            style={{
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface0,
              overflow: "hidden",
            }}
          >
            {models.filter(isShown).map((model, index) => (
              <ModelRow
                key={model.id}
                theme={theme}
                label={model.label}
                chosen={model.id === chosen}
                disabled={settings.saving || !isLimitedProvider(id)}
                divided={index > 0}
                onPress={() => void choose(model.id)}
              />
            ))}
          </View>
        </View>
      ))}
      {hasHidden ? (
        <View style={{ flexDirection: "row" }}>
          <Button theme={theme} label="Show all models" onPress={() => setShowAll(true)} />
        </View>
      ) : null}
      {saveError ? <Problem theme={theme}>{SAVE_FAILED}</Problem> : null}
    </View>
  );
}

function ModelRow({
  theme,
  label,
  chosen,
  disabled,
  divided,
  onPress,
}: {
  theme: Theme;
  label: string;
  chosen: boolean;
  disabled: boolean;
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

function Problem({ theme, children }: { theme: Theme; children: string }) {
  return (
    <Text accessibilityRole="alert" style={{ color: theme.colors.statusDanger, fontSize: fontSize(theme, "sm") }}>
      {children}
    </Text>
  );
}
