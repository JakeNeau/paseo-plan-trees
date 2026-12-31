import { View } from "react-native";
import { Notice, type Theme } from "./controls.tsx";
import type { Plans } from "./use-plans.ts";

/** Says what the user must know about the plan as a whole. */
export function PlanNotices({ theme, plans }: { theme: Theme; plans: Plans }) {
  const notice = plans.snapshot?.notice ?? null;
  // without a snapshot the panel shows the error in place of the plan
  const isOutdated = plans.snapshot !== undefined && plans.error !== null;
  if (!isOutdated && notice === null) return null;
  return (
    <View
      style={{
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
      }}
    >
      {isOutdated ? (
        <Notice theme={theme} icon="CloudOff" tone="warning" selectable>
          {`The plan may be out of date. ${plans.error?.message}`}
        </Notice>
      ) : null}
      {notice === null ? null : (
        <Notice theme={theme} icon="Info" tone="warning" selectable>
          {notice}
        </Notice>
      )}
    </View>
  );
}
