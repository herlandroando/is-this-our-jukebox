import { ref } from "vue";

export type JukeChanRenderMode = "live2d" | "svg";

const STORAGE_KEY = "jukechan_render_mode";

function loadInitialRenderMode(): JukeChanRenderMode {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "svg" || saved === "live2d") {
        return saved;
      }
    }
  } catch {
    // Ignore storage access failures in restricted contexts
  }
  return "live2d";
}

export const jukeChanRenderMode = ref<JukeChanRenderMode>(loadInitialRenderMode());

export function setJukeChanRenderMode(mode: JukeChanRenderMode) {
  jukeChanRenderMode.value = mode;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage access failures
  }
}

export function toggleJukeChanRenderMode(): JukeChanRenderMode {
  const next: JukeChanRenderMode =
    jukeChanRenderMode.value === "live2d" ? "svg" : "live2d";
  setJukeChanRenderMode(next);
  return next;
}
