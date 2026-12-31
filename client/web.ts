import { Platform } from "react-native";

// the project has no DOM types, so other files cannot use these globals by mistake
interface EventSource {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}
declare const document: EventSource & { readonly visibilityState: string; hasFocus(): boolean };
declare const window: EventSource;

/** Always true on iOS and Android, where `AppState` answers this question. */
export function isPageInFront(): boolean {
  if (Platform.OS !== "web") return true;
  return document.visibilityState === "visible" && document.hasFocus();
}

/** Calls the listener when `isPageInFront` can have a new answer. Returns the function that stops it. */
export function onPageInFrontChange(listener: () => void): () => void {
  if (Platform.OS !== "web") return () => undefined;
  window.addEventListener("focus", listener);
  window.addEventListener("blur", listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    window.removeEventListener("focus", listener);
    window.removeEventListener("blur", listener);
    document.removeEventListener("visibilitychange", listener);
  };
}
