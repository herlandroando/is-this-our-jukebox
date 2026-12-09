import { ref, watch } from "vue";
import { getChangelog, getServerVersion } from "./api.ts";
import type { ChangelogEntry } from "./types.ts";
import { jukeboxClient } from "./ws.ts";

export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "2.1.0";
export const CLIENT_BUILD_ID = typeof __BUILD_ID__ !== "undefined" ? __BUILD_ID__ : "dev";

const LAST_SEEN_VERSION_KEY = "jukebox_last_seen_version";
const RELOAD_GUARD_KEY = "jukebox_reload_guard";
const RELOAD_LOOP_WINDOW_MS = 15_000;
const COUNTDOWN_SECONDS = 3;

const serverVersion = ref(APP_VERSION);
const serverBuildId = ref(CLIENT_BUILD_ID);
const updateAvailable = ref(false);
const updateReason = ref("");
const countdownSec = ref<number | null>(null);
const isDeferred = ref(false);
const deferReason = ref("");
const isLoopGuarded = ref(false);

const isChangelogOpen = ref(false);
const hasUnreadChangelog = ref(false);
const releases = ref<ChangelogEntry[]>([]);
const isLoadingChangelog = ref(false);

let countdownTimer: ReturnType<typeof setInterval> | null = null;
let lastHttpCheckAt = 0;
let initialized = false;
let pendingForceReload = false;

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  countdownSec.value = null;
}

function getDeferReason(): string | null {
  const isHostSurface =
    (typeof window !== "undefined" && window.location.pathname.startsWith("/host")) ||
    jukeboxClient.isAdmin.value;

  if (isHostSurface && jukeboxClient.state.value?.isPlaying) {
    return "Paused auto-reload while music is playing on room speakers";
  }

  const triviaStatus = jukeboxClient.triviaState.value?.status;
  if (triviaStatus && !["idle", "lobby", "game_over"].includes(triviaStatus)) {
    return "Paused auto-reload until Song Trivia finishes";
  }

  const lbStatus = jukeboxClient.lyricBombState.value?.status;
  if (lbStatus && !["idle", "lobby", "game_over"].includes(lbStatus)) {
    return "Paused auto-reload until Lyric Bomb finishes";
  }

  const bsStatus = jukeboxClient.beatSprinterState.value?.status;
  if (bsStatus && !["idle", "lobby", "game_over"].includes(bsStatus)) {
    return "Paused auto-reload until Beat Sprinter finishes";
  }

  return null;
}

function startCountdown() {
  if (countdownTimer) return;
  isDeferred.value = false;
  deferReason.value = "";
  countdownSec.value = COUNTDOWN_SECONDS;

  countdownTimer = setInterval(() => {
    const defer = getDeferReason();
    if (defer && !pendingForceReload) {
      stopCountdown();
      isDeferred.value = true;
      deferReason.value = defer;
      return;
    }

    if (countdownSec.value === null || countdownSec.value <= 1) {
      stopCountdown();
      triggerReloadNow();
      return;
    }

    countdownSec.value -= 1;
  }, 1000);
}

export function triggerReloadNow() {
  stopCountdown();
  try {
    sessionStorage.setItem(
      RELOAD_GUARD_KEY,
      JSON.stringify({
        targetKey: `${serverVersion.value}:${serverBuildId.value}`,
        at: Date.now(),
      })
    );
  } catch {}
  window.location.reload();
}

function evaluateRemoteVersion(
  nextVersion: string,
  nextBuildId: string,
  options?: { force?: boolean; reason?: string }
) {
  if (nextVersion) serverVersion.value = nextVersion;
  if (nextBuildId) serverBuildId.value = nextBuildId;

  const isVersionMismatch = Boolean(nextVersion && nextVersion !== APP_VERSION);
  const isBuildMismatch =
    !import.meta.env.DEV &&
    Boolean(
      nextBuildId &&
        nextBuildId !== "dev" &&
        CLIENT_BUILD_ID !== "dev" &&
        nextBuildId !== CLIENT_BUILD_ID
    );

  const force = Boolean(options?.force);

  if (!force && !isVersionMismatch && !isBuildMismatch) {
    try {
      const raw = sessionStorage.getItem(RELOAD_GUARD_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.targetKey === `${APP_VERSION}:${CLIENT_BUILD_ID}`) {
          sessionStorage.removeItem(RELOAD_GUARD_KEY);
        }
      }
    } catch {}
    return;
  }

  const targetKey = `${serverVersion.value}:${serverBuildId.value}`;
  if (!force) {
    try {
      const raw = sessionStorage.getItem(RELOAD_GUARD_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.targetKey === targetKey && Date.now() - Number(parsed?.at || 0) < RELOAD_LOOP_WINDOW_MS) {
          updateAvailable.value = true;
          isLoopGuarded.value = true;
          updateReason.value = options?.reason || `New update v${serverVersion.value} available`;
          return;
        }
      }
    } catch {}
  }

  updateAvailable.value = true;
  isLoopGuarded.value = false;
  pendingForceReload = force;
  updateReason.value =
    options?.reason ||
    (isVersionMismatch
      ? `Updated to v${serverVersion.value}`
      : `New office build (${serverBuildId.value}) ready`);

  const defer = !force ? getDeferReason() : null;
  if (defer) {
    stopCountdown();
    isDeferred.value = true;
    deferReason.value = defer;
  } else {
    startCountdown();
  }
}

export async function loadChangelog(force = false) {
  if (isLoadingChangelog.value) return;
  if (!force && releases.value.length > 0) return;

  isLoadingChangelog.value = true;
  try {
    const res = await getChangelog();
    if (Array.isArray(res.releases)) {
      releases.value = res.releases;
    }
  } catch (err) {
    console.warn("[updater] Failed to load changelog:", err);
  } finally {
    isLoadingChangelog.value = false;
  }
}

export function markChangelogSeen() {
  hasUnreadChangelog.value = false;
  try {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, APP_VERSION);
  } catch {}
}

export function openChangelog() {
  isChangelogOpen.value = true;
  markChangelogSeen();
  void loadChangelog();
}

export function closeChangelog() {
  isChangelogOpen.value = false;
  markChangelogSeen();
}

export async function checkVersionOnFocus() {
  const now = Date.now();
  if (now - lastHttpCheckAt < 30_000) return;
  lastHttpCheckAt = now;

  try {
    const info = await getServerVersion();
    evaluateRemoteVersion(info.version, info.buildId);
  } catch {}
}

export function initAppUpdater() {
  if (initialized) return;
  initialized = true;

  // Check if user just landed on a new version after an update
  try {
    const lastSeen = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    if (!lastSeen) {
      hasUnreadChangelog.value = true;
    } else if (lastSeen !== APP_VERSION) {
      hasUnreadChangelog.value = true;
      void loadChangelog().then(() => {
        isChangelogOpen.value = true;
      });
    }
  } catch {}

  jukeboxClient.onServerBuildInfo(({ version, buildId }) => {
    evaluateRemoteVersion(version, buildId);
  });

  jukeboxClient.onForceReload(({ version, buildId, reason, triggeredBy }) => {
    const label = triggeredBy ? `${triggeredBy} pushed an update` : reason;
    evaluateRemoteVersion(version, buildId, {
      force: true,
      reason: label || `Reloading to v${version}`,
    });
  });

  // Watch deferral conditions so deferred auto-reloads resume when audio/game finishes
  watch(
    () => [
      jukeboxClient.state.value?.isPlaying,
      jukeboxClient.triviaState.value?.status,
      jukeboxClient.lyricBombState.value?.status,
      jukeboxClient.beatSprinterState.value?.status,
    ],
    () => {
      if (!updateAvailable.value || !isDeferred.value || isLoopGuarded.value) return;
      if (!getDeferReason()) {
        startCountdown();
      }
    }
  );

  if (typeof window !== "undefined") {
    window.addEventListener("focus", () => {
      void checkVersionOnFocus();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        void checkVersionOnFocus();
      }
    });
  }
}

export function useAppUpdater() {
  return {
    appVersion: APP_VERSION,
    clientBuildId: CLIENT_BUILD_ID,
    serverVersion,
    serverBuildId,
    updateAvailable,
    updateReason,
    countdownSec,
    isDeferred,
    deferReason,
    isLoopGuarded,
    isChangelogOpen,
    hasUnreadChangelog,
    releases,
    isLoadingChangelog,
    triggerReloadNow,
    openChangelog,
    closeChangelog,
    loadChangelog,
  };
}
