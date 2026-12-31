import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { isPageInFront, onPageInFrontChange } from "./web.ts";

/** Whether the user can be looking at the app: it is on screen and has the focus. */
export function isAppInFront(): boolean {
  return AppState.currentState === "active" && isPageInFront();
}

export function useAppInFront(): boolean {
  return useSyncExternalStore(subscribe, isAppInFront);
}

function subscribe(listener: () => void): () => void {
  const subscription = AppState.addEventListener("change", listener);
  const stopPage = onPageInFrontChange(listener);
  return () => {
    subscription.remove();
    stopPage();
  };
}
