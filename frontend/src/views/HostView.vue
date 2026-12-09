<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import { useRoute } from "vue-router";
import { jukeboxClient } from "../shared/ws.ts";
import { whoami, getYouTubeAuthStatus } from "../shared/api.ts";
import { registerModal, registerSearchFocus } from "../shared/useModalStack.ts";
import YouTubeAuthModal from "../components/auth/YouTubeAuthModal.vue";
import AudioEngine from "../components/AudioEngine.vue";
import Visualizer from "../components/Visualizer.vue";
import QueueCard from "../components/QueueCard.vue";
import CatalogView, { type CatalogLibrarySection } from "../components/CatalogView.vue";
import LyricsView from "../components/LyricsView.vue";
import PlaylistPickerPopover from "../components/library/PlaylistPickerPopover.vue";
import QrPanel from "../components/QrPanel.vue";
import MemberDrawer from "../components/MemberDrawer.vue";
import UiIcon from "../components/UiIcon.vue";
import ReactionOverlay from "../components/ReactionOverlay.vue";
import ReactionDock from "../components/ReactionDock.vue";
import LeaderboardModal from "../components/rhythm/LeaderboardModal.vue";
import RhythmManiaModal from "../components/rhythm/RhythmManiaModal.vue";
import JukeChanStage from "../components/mascot/JukeChanStage.vue";
import PersonaCommandRibbon from "../components/persona/PersonaCommandRibbon.vue";
import PersonaNowPlayingGauge from "../components/persona/PersonaNowPlayingGauge.vue";
import PersonaOverlayPanel from "../components/persona/PersonaOverlayPanel.vue";
import PersonaGameCatalogView from "../components/persona/PersonaGameCatalogView.vue";
import { useJukeChanMood } from "../shared/useJukeChanMood.ts";
import { setSharedAnalyser, setPlaybackSync } from "../shared/jukechan/beatDriver.ts";
import { usePlaybackProgress } from "../shared/usePlaybackProgress.ts";
import { useFavorites } from "../shared/useFavorites.ts";
import { useOfficeLibrary } from "../shared/useOfficeLibrary.ts";
import { useAppUpdater } from "../shared/useAppUpdater.ts";
import { SHOW_OSU_MODE } from "../shared/config.ts";
import TriviaHostSetupModal from "../components/trivia/TriviaHostSetupModal.vue";
import TriviaModal from "../components/trivia/TriviaModal.vue";
import LyricBombModal from "../components/lyricbomb/LyricBombModal.vue";
import BeatSprinterModal from "../components/beatsprinter/BeatSprinterModal.vue";
import PersonaGameHubModal from "../components/persona/PersonaGameHubModal.vue";
import ChatLogView from "../components/chat/ChatLogView.vue";
import type { MemberRole, QueueTrack, SearchResult, TriviaGameSettings } from "../shared/types.ts";

const route = useRoute();

const token = computed(() => {
  const q = route.query.token;
  let candidate = "";
  if (typeof q === "string" && q.trim()) {
    candidate = q.trim();
  } else if (Array.isArray(q) && typeof q[0] === "string" && q[0].trim()) {
    candidate = q[0].trim();
  }
  if (candidate) {
    try {
      localStorage.setItem("jukebox_admin_token", candidate);
    } catch {
      // ignore
    }
    return candidate;
  }
  try {
    return localStorage.getItem("jukebox_admin_token") || "";
  } catch {
    return "";
  }
});

watch(
  token,
  (tok) => {
    if (tok) {
      jukeboxClient.setToken(tok);
    }
  },
  { immediate: true }
);

type HostOverlay = "none" | "queue" | "catalog" | "lyrics" | "games" | "studio" | "chat";
const activeOverlay = ref<HostOverlay>("queue");

const isMemberDrawerOpen = ref(false);
const isLeaderboardModalOpen = ref(false);
const isRhythmModalOpen = ref(false);
const isTriviaHostSetupOpen = ref(false);
const isTriviaModalOpen = ref(false);
const isTriviaCreating = ref(false);
const isLyricBombModalOpen = ref(false);
const isBeatSprinterModalOpen = ref(false);
const isGameHubOpen = ref(false);
const isYouTubeAuthModalOpen = ref(false);

const youtubeAuthStatus = computed(() => jukeboxClient.youtubeAuthStatus.value);
const triviaState = computed(() => jukeboxClient.triviaState.value);
const lbState = computed(() => jukeboxClient.lyricBombState.value);
const bsState = computed(() => jukeboxClient.beatSprinterState.value);

watch(
  () => jukeboxClient.beatSprinterState.value,
  (bss) => {
    if (bss && bss.status !== "idle") {
      isBeatSprinterModalOpen.value = true;
    } else if (!bss || bss.status === "idle") {
      isBeatSprinterModalOpen.value = false;
    }
  }
);

function onOpenBeatSprinterHost() {
  if (bsState.value && bsState.value.status !== "idle") {
    isBeatSprinterModalOpen.value = true;
  } else {
    if (!jukeboxClient.isAdmin.value && !token.value) {
      jukeboxClient.addToast(
        "Host session not verified or token expired. Please reload with your Host token.",
        "warning"
      );
    }
    jukeboxClient.createBeatSprinter();
    isBeatSprinterModalOpen.value = true;
  }
}

watch(
  () => jukeboxClient.lyricBombState.value,
  (lbs) => {
    if (lbs && lbs.status !== "idle") {
      isLyricBombModalOpen.value = true;
    } else if (!lbs || lbs.status === "idle") {
      isLyricBombModalOpen.value = false;
    }
  }
);

function onOpenLyricBombHost() {
  if (lbState.value && lbState.value.status !== "idle") {
    isLyricBombModalOpen.value = true;
  } else {
    jukeboxClient.createLyricBomb();
    isLyricBombModalOpen.value = true;
  }
}

watch(triviaState, (ts) => {
  if (ts && ts.status !== "idle") {
    isTriviaCreating.value = false;
    isTriviaModalOpen.value = true;
  } else if (!ts || ts.status === "idle") {
    isTriviaCreating.value = false;
    isTriviaModalOpen.value = false;
  }
});

watch(
  () => jukeboxClient.toasts.value.length,
  () => {
    const lastToast = jukeboxClient.toasts.value[jukeboxClient.toasts.value.length - 1];
    if (isTriviaCreating.value && lastToast && (lastToast.type === "error" || lastToast.type === "warning")) {
      isTriviaCreating.value = false;
    }
  }
);

function onOpenTriviaHost() {
  if (triviaState.value && triviaState.value.status !== "idle") {
    isTriviaModalOpen.value = true;
  } else {
    isTriviaHostSetupOpen.value = true;
  }
}

function onCreateTriviaGame(settings: TriviaGameSettings) {
  isTriviaHostSetupOpen.value = false;
  isTriviaCreating.value = true;
  jukeboxClient.createTriviaLobby(settings);

  setTimeout(() => {
    if (isTriviaCreating.value && (!triviaState.value || triviaState.value.status === "idle")) {
      isTriviaCreating.value = false;
    }
  }, 15000);
}

const prefillCatalogQuery = ref("");
const prefillCatalogSection = ref<CatalogLibrarySection>("discover");
const analyserNode = ref<AnalyserNode | null>(null);
const clientUrl = ref("");
const lanUrl = ref("");
const publicUrl = ref<string | null>(null);
const tunnelMode = ref("off");
const hostNickname = ref("Host DJ");

const { isFavorite, toggleFavorite } = useFavorites();
const {
  customPlaylists,
  autoMixes,
  autoDjPlaylistId,
  refreshPlaylists,
  formatRelativeTime,
} = useOfficeLibrary();

const {
  appVersion,
  clientBuildId,
  hasUnreadChangelog,
  openChangelog,
} = useAppUpdater();

const hostPickerTrack = ref<SearchResult | null>(null);
const hostPickerAnchor = ref<HTMLElement | null>(null);
const isHostPickerOpen = ref(false);

function openHostPlaylistPicker(track: SearchResult, event: MouseEvent) {
  hostPickerTrack.value = track;
  hostPickerAnchor.value = event.currentTarget as HTMLElement;
  isHostPickerOpen.value = true;
}

const crossfadeEnabled = ref(localStorage.getItem("jukebox_crossfade_enabled") !== "false");
const crossfadeDuration = ref(Number(localStorage.getItem("jukebox_crossfade_duration")) || 4);

const effectiveCrossfadeDuration = computed(() => {
  return crossfadeEnabled.value ? crossfadeDuration.value : 0;
});

function toggleCrossfade() {
  crossfadeEnabled.value = !crossfadeEnabled.value;
  localStorage.setItem("jukebox_crossfade_enabled", String(crossfadeEnabled.value));
}

function setCrossfadeDuration(val: number) {
  crossfadeDuration.value = val;
  localStorage.setItem("jukebox_crossfade_duration", String(val));
}

const state = computed(() => jukeboxClient.state.value);
const nowPlaying = computed(() => state.value?.nowPlaying ?? null);
const isPlaying = computed(() => state.value?.isPlaying ?? false);
const queue = computed(() => state.value?.queue ?? []);
const history = computed(() => state.value?.history ?? []);
const volume = computed(() => state.value?.volume ?? 80);
const autoDjEnabled = computed(() => state.value?.autoDjEnabled ?? true);
const karaokeEnabled = computed(() => state.value?.karaokeEnabled ?? false);
const karaokeLevel = computed(() => state.value?.karaokeLevel ?? 90);
const volumeNormalizationEnabled = computed(() => state.value?.volumeNormalizationEnabled ?? false);
const outputMode = computed(() => state.value?.outputMode ?? "browser");
const activeListeners = computed(() => state.value?.activeListeners ?? 1);
const members = computed(() => state.value?.members ?? []);
const headphoneCount = computed(() => members.value.filter((m) => m.isListening).length);
const status = computed(() => jukeboxClient.status.value);
const currentClientId = computed(() => jukeboxClient.clientId.value);
const guardrails = computed(() => state.value?.guardrails ?? null);
const vibeCheck = computed(() => state.value?.vibeCheck ?? null);
const hasVibeCheckVoted = computed(() => jukeboxClient.hasVibeCheckVoted.value);

const {
  currentTime,
  duration,
  seekTo,
  setDirectTime,
} = usePlaybackProgress({
  track: nowPlaying,
  isPlaying,
  onSeek: (time) => {
    jukeboxClient.send({ type: "seek", time, token: token.value });
  },
});

function onAudioTimeUpdate(cur: number, dur: number) {
  setDirectTime(cur, dur);
  setPlaybackSync(isPlaying.value, cur);
}

const allowRemoteAudio = computed(() => state.value?.allowRemoteAudio ?? true);

const {
  detectMood,
  onComboSurge,
  onMemberJoined,
  onTrackSkipped,
  onVibeCheckSkipped,
  onTabSwitch,
  onTrackRequested,
  onTrackUpvoted,
  onKaraokeToggled,
  startIdleLoop,
  stopIdleLoop,
} = useJukeChanMood();

let prevMemberIds = new Set<string>();
watch(
  members,
  (list) => {
    const currentIds = new Set(list.map((m) => m.clientId));
    if (prevMemberIds.size > 0 && list.length > prevMemberIds.size) {
      const newest = list.find((m) => !prevMemberIds.has(m.clientId));
      onMemberJoined(newest?.nickname);
    }
    prevMemberIds = currentIds;
  },
  { deep: true }
);

function selectChannel(tab: HostOverlay) {
  if (tab === "chat") {
    jukeboxClient.resetUnreadChatCount();
  }
  activeOverlay.value = tab;
  if (tab === "queue" || tab === "catalog" || tab === "lyrics") {
    onTabSwitch(tab);
  }
}

function toggleStageFocus() {
  if (activeOverlay.value === "none") {
    selectChannel("queue");
  } else {
    activeOverlay.value = "none";
  }
}

function bindModalToStack(isOpenRef: { value: boolean }, id: string) {
  let unreg: (() => void) | null = null;
  watch(
    () => isOpenRef.value,
    (open) => {
      if (unreg) {
        unreg();
        unreg = null;
      }
      if (open) {
        unreg = registerModal(id, () => {
          isOpenRef.value = false;
        });
      }
    },
    { immediate: true }
  );
  onBeforeUnmount(() => {
    if (unreg) {
      unreg();
      unreg = null;
    }
  });
}

bindModalToStack(isYouTubeAuthModalOpen, "host-yt-auth");
bindModalToStack(isMemberDrawerOpen, "host-members");
bindModalToStack(isGameHubOpen, "host-gamehub");
bindModalToStack(isLeaderboardModalOpen, "host-leaderboard");
bindModalToStack(isRhythmModalOpen, "host-rhythm");
bindModalToStack(isTriviaHostSetupOpen, "host-trivia-setup");
bindModalToStack(isTriviaModalOpen, "host-trivia");
bindModalToStack(isLyricBombModalOpen, "host-lyricbomb");
bindModalToStack(isBeatSprinterModalOpen, "host-beatsprinter");

let unregisterSearch: (() => void) | null = null;
let unsubscribeVibeCheck: (() => void) | null = null;
function onExternalOpenChat() {
  selectChannel("chat");
}

onMounted(() => {
  if (typeof window !== "undefined") {
    window.addEventListener("open-jukebox-chat", onExternalOpenChat);
  }
  unregisterSearch = registerSearchFocus(() => {
    if (activeOverlay.value !== "catalog") {
      selectChannel("catalog");
    }
    nextTick(() => {
      const searchInput = document.querySelector<HTMLInputElement>(
        '.search-input, input[type="text"][placeholder*="Search"]'
      );
      if (searchInput) {
        searchInput.focus();
        searchInput.select();
      }
    });
  });
});
onBeforeUnmount(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("open-jukebox-chat", onExternalOpenChat);
  }
  if (unregisterSearch) {
    unregisterSearch();
    unregisterSearch = null;
  }
});

function handleGlobalKeydown(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return;
  if (e.key === "1") selectChannel("queue");
  else if (e.key === "2") selectChannel("catalog");
  else if (e.key === "3") selectChannel("lyrics");
  else if (e.key === "4") selectChannel("games");
  else if (e.key === "5") selectChannel("studio");
  else if (e.key === "6") selectChannel("chat");
  else if (e.key === "0") toggleStageFocus();
}

function handleTrackRequested(track: { title: string }) {
  onTrackRequested(track.title);
}

function handleHostUpvote(queueId: string) {
  const item = queue.value.find((q) => q.queueId === queueId);
  onTrackUpvoted(item?.title);
  onUpvote(queueId);
}

watch(
  [nowPlaying, () => nowPlaying.value?.mood, () => nowPlaying.value?.genre],
  () => {
    detectMood(nowPlaying.value, analyserNode.value);
  },
  { immediate: true, deep: true }
);

watch(analyserNode, (node) => {
  if (node && nowPlaying.value) {
    detectMood(nowPlaying.value, node);
  }
});

onMounted(async () => {
  startIdleLoop();
  window.addEventListener("keydown", handleGlobalKeydown);
  unsubscribeVibeCheck = jukeboxClient.onVibeCheckSkipped(() => {
    onVibeCheckSkipped();
  });
  if (token.value) {
    jukeboxClient.setToken(token.value);
  }
  jukeboxClient.connect(token.value);

  jukeboxClient.onChat((msg) => {
    if (msg.category === "chat" && activeOverlay.value !== "chat") {
      const myId = jukeboxClient.clientId.value || (typeof localStorage !== "undefined" ? localStorage.getItem("jukebox_client_id") : "");
      if (!myId || msg.clientId !== myId) {
        jukeboxClient.unreadChatCount.value++;
      }
    }
  });

  getYouTubeAuthStatus().then((s) => {
    jukeboxClient.youtubeAuthStatus.value = s;
  });

  try {
    const info = await whoami();
    lanUrl.value = `http://${info.lanIp}:${info.port}/`;

    const isCustomOrigin =
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1" &&
      window.location.hostname !== info.lanIp;

    const detectedPublic = info.publicUrl || (isCustomOrigin ? `${window.location.origin}/` : null);
    publicUrl.value = detectedPublic;
    tunnelMode.value = info.tunnelMode || (detectedPublic ? (detectedPublic.includes("trycloudflare.com") ? "quick" : "named") : "off");
    clientUrl.value = detectedPublic || lanUrl.value;
  } catch (err) {
    console.warn("[host] whoami error:", err);
  }
});

onBeforeUnmount(() => {
  stopIdleLoop();
  window.removeEventListener("keydown", handleGlobalKeydown);
  if (unsubscribeVibeCheck) {
    unsubscribeVibeCheck();
    unsubscribeVibeCheck = null;
  }
});

watch(
  () => state.value?.publicUrl,
  (val) => {
    if (val) {
      publicUrl.value = val;
      if (state.value?.tunnelMode) tunnelMode.value = state.value.tunnelMode;
      clientUrl.value = val;
    }
  }
);

function toggleRemoteAudio() {
  jukeboxClient.send({
    type: "toggleRemoteAudio",
    enabled: !allowRemoteAudio.value,
    token: token.value,
  });
}

function onAnalyserReady(node: AnalyserNode) {
  analyserNode.value = node;
  setSharedAnalyser(node);
}

// Transport controls
function togglePlay() {
  if (isPlaying.value) {
    jukeboxClient.send({ type: "pause", token: token.value });
  } else {
    jukeboxClient.send({ type: "play", token: token.value });
  }
}

function skip() {
  onTrackSkipped();
  jukeboxClient.send({ type: "skip", token: token.value });
}

function updateVolume(val: number) {
  jukeboxClient.send({ type: "volume", value: val, token: token.value });
}

function toggleAutoDj() {
  jukeboxClient.send({ type: "toggleAutoDj", enabled: !autoDjEnabled.value, token: token.value });
}

function toggleVolumeNormalization() {
  jukeboxClient.send({
    type: "toggleVolumeNormalization",
    enabled: !volumeNormalizationEnabled.value,
    token: token.value,
  });
}

function toggleKaraoke() {
  onKaraokeToggled(!karaokeEnabled.value);
  jukeboxClient.send({
    type: "setKaraokeMode",
    enabled: !karaokeEnabled.value,
    level: karaokeLevel.value,
    token: token.value,
  });
}

function setKaraokeLevel(level: number) {
  jukeboxClient.send({
    type: "setKaraokeMode",
    enabled: karaokeEnabled.value,
    level,
    token: token.value,
  });
}

function setOutputMode(mode: "browser" | "native") {
  jukeboxClient.send({ type: "setOutputMode", mode, token: token.value });
}

function removeTrack(queueId: string) {
  jukeboxClient.send({ type: "removeTrack", queueId, token: token.value });
}

function onUpvote(queueId: string) {
  jukeboxClient.send({ type: "upvoteTrack", queueId });
}

function onRemoveVote(queueId: string) {
  jukeboxClient.send({ type: "removeVote", queueId });
}

function onSetRole(targetClientId: string, role: MemberRole) {
  jukeboxClient.setMemberRole(targetClientId, role);
}

function onSetDjPasscode(passcode: string) {
  jukeboxClient.setDjPasscode(passcode);
}

function onResetAllRoles() {
  jukeboxClient.resetAllRoles();
}

function onUpdateGuardrails(patch: Partial<import("../shared/types.ts").RoomGuardrails>) {
  jukeboxClient.updateGuardrails(patch);
}

function toggleVibeCheck() {
  jukeboxClient.toggleVibeCheck();
}

const activeRoomTrackIds = computed(() => {
  const ids = new Set<string>();
  if (nowPlaying.value?.id) ids.add(nowPlaying.value.id);
  for (const t of queue.value) ids.add(t.id);
  return ids;
});

function queueRecentTrack(item: QueueTrack) {
  jukeboxClient.send({
    type: "requestTrack",
    track: {
      id: item.id,
      provider: item.provider,
      permalink: item.permalink,
      title: item.title,
      artist: item.artist,
      thumbnail: item.thumbnail,
      duration: item.duration,
    },
    nickname: hostNickname.value,
  });
  jukeboxClient.addToast(`Queued "${item.title}"`, "success");
}

function openCatalogSection(section: CatalogLibrarySection) {
  prefillCatalogQuery.value = "";
  prefillCatalogSection.value = section;
  selectChannel("catalog");
}

function saveHistoryAsPlaylist() {
  if (history.value.length === 0) return;
  jukeboxClient.createOfficePlaylist({
    name: `Room Rewind (${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })})`,
    description: "Saved directly from Host Recently Played history.",
    icon: "clock",
    accentColor: "cyan",
    isCollaborative: true,
    sourceType: "manual",
    tracks: history.value,
  });
}

const isSurging = ref(false);
const surgeEmoji = ref("🔥");
let surgeResetTimer: ReturnType<typeof setTimeout> | null = null;

function onMilestoneSurge(payload: { combo: number; emoji: string }) {
  isSurging.value = true;
  surgeEmoji.value = payload.emoji;
  onComboSurge(payload.combo, payload.emoji);
  if (surgeResetTimer) clearTimeout(surgeResetTimer);
  surgeResetTimer = setTimeout(() => {
    isSurging.value = false;
  }, 1800);
}
</script>

<template>
  <div class="host-container min-h-[100dvh] lg:h-[100dvh] lg:max-h-[100dvh] lg:overflow-hidden max-w-[1460px] mx-auto px-3 sm:px-5 lg:px-6 py-2.5 sm:py-3 text-[#f4f6fb] flex flex-col gap-3 select-none">
    <!-- Invisible Web Audio DSP Player -->
    <AudioEngine
      v-if="outputMode === 'browser'"
      :track="nowPlaying"
      :isPlaying="isPlaying && !isTriviaModalOpen && !isLyricBombModalOpen && !isBeatSprinterModalOpen"
      :volume="volume"
      :karaokeEnabled="karaokeEnabled"
      :karaokeLevel="karaokeLevel"
      :crossfadeDuration="effectiveCrossfadeDuration"
      :volumeNormalizationEnabled="volumeNormalizationEnabled"
      @analyserReady="onAnalyserReady"
      @timeUpdate="onAudioTimeUpdate"
    />

    <!-- =================================================================== -->
    <!-- URBAN ANIME BROADCAST TOP HEADER BAR                                -->
    <!-- =================================================================== -->
    <header class="shrink-0 px-3.5 sm:px-5 py-2.5 bg-[#11141d] border-2 border-white/18 rounded-xl flex items-center justify-between gap-3 shadow-[4px_4px_0px_#000000] relative z-30">
      <!-- Left: Brand Emblem & Live Telemetry -->
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-9 h-9 rounded-lg border-2 border-white flex items-center justify-center bg-[#d4ff00] shrink-0 shadow-[2px_2px_0px_#000] overflow-hidden">
          <img src="/logo.png" alt="IsThisOurJukebox Logo" class="w-full h-full object-cover p-0.5" />
        </div>

        <div class="flex flex-col min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <h1 class="font-display text-sm sm:text-base font-bold tracking-wide text-white leading-tight uppercase flex items-center gap-1.5">
              <span>ISTHISOURJUKEBOX</span>
              <button
                type="button"
                class="relative px-1.5 py-0.5 rounded bg-[#d4ff00] hover:bg-white text-[#090b10] font-mono font-extrabold text-[10px] cursor-pointer transition-colors"
                title="View Changelog & What's New"
                @click="openChangelog"
              >
                <span>v{{ appVersion }}</span>
                <span
                  v-if="hasUnreadChangelog"
                  class="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#00f0ff] border border-[#090b10]"
                ></span>
              </button>
            </h1>

            <span class="px-2 py-0.5 rounded bg-[#ffb800] text-[#090b10] border border-white/80 font-display text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
              <UiIcon name="crown" :size="11" />
              <span>HOST STUDIO</span>
            </span>
          </div>

          <div class="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-mono font-semibold text-[#9ba3b8]">
            <span
              class="w-2 h-2 rounded-full transition-all duration-300 shrink-0"
              :class="status === 'connected' ? 'bg-[#10b981] shadow-[0_0_8px_#10b981] animate-pulse' : 'bg-[#ffb800]'"
            ></span>
            <span class="text-white">{{ status === 'connected' ? 'LIVE ON AIR' : status.toUpperCase() }}</span>
            <span class="text-white/25">•</span>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 tabular-nums cursor-pointer hover:text-white transition-colors"
              title="View online members & Self Speaker listeners"
              @click="isMemberDrawerOpen = true"
            >
              <span>{{ members.length || activeListeners }} ONLINE</span>
              <span
                v-if="headphoneCount > 0"
                class="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-[#00f0ff] text-[#090b10] font-black text-[9px] uppercase tracking-wider"
              >
                <UiIcon name="headphones" :size="9" />
                <span>{{ headphoneCount }} SELF SPEAKER (~{{ headphoneCount * 128 }}k)</span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- Right: Host Broadcast Action Deck -->
      <div class="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
        <ReactionDock :compact="true" class="hidden 2xl:flex" @openChat="selectChannel('chat')" />

        <!-- Stage Focus / TV Mode Toggle -->
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          :class="
            activeOverlay === 'none'
              ? 'bg-[#d4ff00] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#f4f6fb] border-white/20 hover:border-[#d4ff00]'
          "
          title="Toggle TV / Stage Focus Mode (0)"
          aria-label="Toggle Stage Focus Mode"
          @click="toggleStageFocus"
        >
          <UiIcon name="tv" :size="13" />
          <span class="hidden sm:inline">{{ activeOverlay === 'none' ? 'CONSOLE' : 'TV FOCUS' }}</span>
        </button>

        <!-- Rhythm Game Leaderboard Button -->
        <button
          v-if="SHOW_OSU_MODE"
          type="button"
          class="h-8 px-2.5 bg-[#ffb800] hover:bg-[#ffc933] text-[#090b10] border border-white rounded-lg font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          title="View osu!mania 4K Leaderboard"
          aria-label="View osu!mania 4K Leaderboard"
          @click="isLeaderboardModalOpen = true"
        >
          <UiIcon name="trophy" :size="13" />
          <span class="hidden md:inline">RANK</span>
        </button>

        <!-- YouTube Bot Bypass Status & Auth Button -->
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          :class="
            youtubeAuthStatus?.hasCookies
              ? 'bg-[#10b981]/20 text-[#34d399] border-[#10b981]/50 hover:bg-[#10b981] hover:text-[#090b10]'
              : 'bg-[#ff3366] text-white border-white hover:bg-[#ff4d7a]'
          "
          title="YouTube Account & Anti-Bot Cookies Status"
          aria-label="YouTube Account & Anti-Bot Cookies Status"
          @click="isYouTubeAuthModalOpen = true"
        >
          <span
            class="w-2 h-2 rounded-full"
            :class="youtubeAuthStatus?.hasCookies ? 'bg-[#34d399] animate-pulse' : 'bg-white'"
          ></span>
          <span class="hidden sm:inline">YT:</span>
          <span>{{ youtubeAuthStatus?.hasCookies ? 'ACTIVE' : 'SIGN IN' }}</span>
        </button>

        <!-- Arcade Game Hub Button -->
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border border-white/25 bg-[#161a25] hover:bg-[#d4ff00] text-white hover:text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          title="Open Arcade Minigame Hub"
          aria-label="Open Arcade Minigame Hub"
          @click="isGameHubOpen = true"
        >
          <UiIcon name="gamepad" :size="14" />
          <span class="hidden sm:inline">ARCADE</span>
        </button>

        <!-- Room Member Management Drawer Button -->
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border border-[#00f0ff]/60 bg-[#00f0ff] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          title="Manage room members & DJ passcode"
          aria-label="Manage room members & DJ passcode"
          @click="isMemberDrawerOpen = true"
        >
          <UiIcon name="users" :size="13" />
          <span class="tabular-nums font-mono">{{ members.length || activeListeners }}</span>
          <span class="hidden sm:inline">MEMBERS</span>
        </button>

        <!-- Chat Trigger Button -->
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000] relative"
          :class="[
            activeOverlay === 'chat'
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : jukeboxClient.unreadChatCount.value > 0
              ? 'bg-[#ff3366] text-white border-white animate-pulse'
              : 'bg-[#161a25] text-[#f4f6fb] border-white/20 hover:border-white/50',
          ]"
          title="Open Chat & Activity Stream (6)"
          @click="selectChannel('chat')"
        >
          <UiIcon name="message-square" :size="13" />
          <span class="hidden sm:inline">CHAT</span>
          <span
            v-if="jukeboxClient.unreadChatCount.value > 0"
            class="px-1.5 py-0.5 rounded-full bg-white text-[#ff3366] font-mono font-bold text-[10px] leading-none"
          >
            {{ jukeboxClient.unreadChatCount.value > 99 ? '99+' : jukeboxClient.unreadChatCount.value }}
          </span>
        </button>
      </div>
    </header>

    <!-- =================================================================== -->
    <!-- MAIN PERSISTENT BROADCAST CONSOLE GRID                              -->
    <!-- =================================================================== -->
    <main class="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch relative overflow-hidden">
      <!-- LEFT BROADCAST DECK: Persistent Juke-chan Stage + Now Playing + Spectrum -->
      <section
        class="transition-all duration-300 flex flex-col gap-3 h-full min-h-0 overflow-hidden"
        :class="activeOverlay === 'none' ? 'lg:col-span-7' : 'lg:col-span-5'"
      >
        <!-- Juke-chan Live Stage -->
        <div class="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          <JukeChanStage
            class="flex-1 h-full min-h-0"
            :track="nowPlaying"
            :isPlaying="isPlaying"
            :compact="activeOverlay !== 'none'"
            :fullScreen="activeOverlay === 'none'"
            :interactive="true"
          />
        </div>

        <!-- Persistent Now Playing Audio Telemetry + Spectrum Visualizer -->
        <PersonaNowPlayingGauge
          class="shrink-0"
          :track="nowPlaying"
          :isPlaying="isPlaying"
          :isHost="true"
          :isDjOrHost="true"
          :userRole="'host'"
          :currentClientId="currentClientId"
          :vibeCheck="vibeCheck"
          :hasVibeCheckVoted="hasVibeCheckVoted"
          :karaokeEnabled="karaokeEnabled"
          :karaokeLevel="karaokeLevel"
          :volume="volume"
          :currentTime="currentTime"
          :duration="duration || nowPlaying?.duration || 0"
          :isFavorite="nowPlaying ? isFavorite(nowPlaying.id) : false"
          :isTunedIn="false"
          :isMuted="false"
          :personalVolume="volume"
          :hideHeadphoneToggle="true"
          @toggleFavorite="nowPlaying && toggleFavorite(nowPlaying)"
          @openLyrics="selectChannel('lyrics')"
          @seek="seekTo"
          @togglePlay="togglePlay"
          @skip="skip"
          @toggleVibeCheck="toggleVibeCheck"
          @toggleKaraoke="toggleKaraoke"
          @setKaraokeLevel="setKaraokeLevel"
          @updateVolume="updateVolume"
        >
          <template #visualizer>
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between text-[10px] font-mono">
                <div class="flex items-center gap-1.5 text-white">
                  <span class="px-1.5 py-0.5 rounded bg-[#00f0ff] text-[#090b10] text-[9px] font-bold">DSP</span>
                  <span class="tracking-wider text-[#9ba3b8]">SPECTRUM // {{ outputMode.toUpperCase() }}</span>
                  <span
                    v-if="volumeNormalizationEnabled"
                    class="px-1.5 py-0.5 rounded bg-[#10b981]/20 text-[#34d399] border border-[#10b981]/40 text-[9px] font-bold"
                  >
                    NORM ON
                  </span>
                </div>
                <span v-if="karaokeEnabled" class="text-[#ff3366] font-bold">
                  VOCAL CUT {{ karaokeLevel }}%
                </span>
                <span v-else class="text-[#d4ff00] font-bold">
                  {{ autoDjEnabled ? 'AUTO-DJ ON' : 'MANUAL DJ' }}
                </span>
              </div>
              <div class="h-8 bg-[#090b10] border border-white/15 rounded-lg overflow-hidden flex items-center justify-center px-1.5">
                <Visualizer :analyser="analyserNode" :isPlaying="isPlaying" />
              </div>
            </div>
          </template>
        </PersonaNowPlayingGauge>
      </section>

      <!-- RIGHT WORKSPACE CONSOLE: Channel Tabs + Active Panel OR TV Standby Deck -->
      <section
        class="transition-all duration-300 flex flex-col gap-3 min-w-0 h-full min-h-0 overflow-hidden"
        :class="activeOverlay === 'none' ? 'lg:col-span-5' : 'lg:col-span-7'"
      >
        <!-- Horizontal Tactical Channel Navigation Strip -->
        <div class="shrink-0 flex flex-wrap items-center gap-1.5 pb-0.5">
          <PersonaCommandRibbon
            label="Queue"
            icon="list-music"
            color="lime"
            :active="activeOverlay === 'queue'"
            :badge="queue.length"
            shortcut="1"
            :compactTab="true"
            @click="selectChannel('queue')"
          />
          <PersonaCommandRibbon
            label="Catalog"
            icon="sparkles"
            color="cyan"
            :active="activeOverlay === 'catalog'"
            shortcut="2"
            :compactTab="true"
            @click="selectChannel('catalog')"
          />
          <PersonaCommandRibbon
            label="Lyrics"
            icon="mic"
            color="lime"
            :active="activeOverlay === 'lyrics'"
            :badge="karaokeEnabled ? `${karaokeLevel}%` : undefined"
            shortcut="3"
            :compactTab="true"
            @click="selectChannel('lyrics')"
          />
          <PersonaCommandRibbon
            label="Arcade"
            icon="gamepad"
            color="red"
            :active="activeOverlay === 'games'"
            shortcut="4"
            :compactTab="true"
            @click="selectChannel('games')"
          />
          <PersonaCommandRibbon
            label="DSP Studio"
            icon="sliders"
            color="cyan"
            :active="activeOverlay === 'studio'"
            shortcut="5"
            :compactTab="true"
            @click="selectChannel('studio')"
          />
          <PersonaCommandRibbon
            label="Chat"
            icon="message-square"
            color="cyan"
            :active="activeOverlay === 'chat'"
            :badge="jukeboxClient.unreadChatCount.value > 0 ? jukeboxClient.unreadChatCount.value : undefined"
            :badgeVariant="jukeboxClient.unreadChatCount.value > 0 ? 'alert' : 'default'"
            shortcut="6"
            :compactTab="true"
            @click="selectChannel('chat')"
          />
        </div>

        <!-- =============================================================== -->
        <!-- TV / STAGE FOCUS STANDBY MODE: Big QR + Quick DSP + Up Next     -->
        <!-- =============================================================== -->
        <div v-if="activeOverlay === 'none'" class="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto pr-0.5">
          <!-- QR Connect Panel -->
          <QrPanel
            v-if="clientUrl"
            :url="clientUrl"
            :lanUrl="lanUrl"
            :publicUrl="publicUrl"
            :tunnelMode="tunnelMode"
          />

          <!-- Studio Quick Toggles -->
          <div class="bg-[#11141d] border-2 border-white/18 rounded-xl p-4 flex flex-col gap-3 shadow-[4px_4px_0px_#000] shrink-0">
            <div class="flex items-center justify-between border-b border-white/10 pb-2">
              <div class="flex items-center gap-2 font-display text-xs font-bold uppercase text-white tracking-wider">
                <UiIcon name="zap" :size="14" class="text-[#d4ff00]" />
                <span>STUDIO DSP // QUICK TOGGLES</span>
              </div>
              <button
                type="button"
                class="px-2.5 py-1 rounded bg-[#161a25] hover:bg-[#d4ff00] text-[#d4ff00] hover:text-[#090b10] border border-[#d4ff00]/40 text-[10px] font-display font-bold uppercase tracking-wider transition-colors cursor-pointer"
                @click="selectChannel('studio')"
              >
                FULL DSP CONFIG
              </button>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="py-2 px-3 rounded-lg border text-xs font-display font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer active:scale-95"
                :class="
                  autoDjEnabled
                    ? 'bg-[#d4ff00] text-[#090b10] border-white'
                    : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="toggleAutoDj"
              >
                <span>AUTO-DJ</span>
                <span>{{ autoDjEnabled ? 'ON' : 'OFF' }}</span>
              </button>

              <button
                type="button"
                class="py-2 px-3 rounded-lg border text-xs font-display font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer active:scale-95"
                :class="
                  crossfadeEnabled
                    ? 'bg-[#00f0ff] text-[#090b10] border-white'
                    : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="toggleCrossfade"
              >
                <span>XFADE</span>
                <span>{{ crossfadeEnabled ? `${crossfadeDuration}S` : 'OFF' }}</span>
              </button>

              <button
                type="button"
                class="py-2 px-3 rounded-lg border text-xs font-display font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer active:scale-95"
                :class="
                  outputMode === 'browser'
                    ? 'bg-[#ffb800] text-[#090b10] border-white'
                    : 'bg-[#161a25] text-[#00f0ff] border-[#00f0ff]/40'
                "
                @click="setOutputMode(outputMode === 'browser' ? 'native' : 'browser')"
              >
                <span>OUTPUT</span>
                <span>{{ outputMode.toUpperCase() }}</span>
              </button>

              <button
                type="button"
                class="py-2 px-3 rounded-lg border text-xs font-display font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer active:scale-95"
                :class="
                  allowRemoteAudio
                    ? 'bg-[#10b981] text-[#090b10] border-white'
                    : 'bg-[#ff3366] text-white border-white'
                "
                @click="toggleRemoteAudio"
              >
                <span>STREAM</span>
                <span>{{ allowRemoteAudio ? 'ON' : 'MUTE' }}</span>
              </button>

              <button
                type="button"
                class="col-span-2 py-2 px-3 rounded-lg border text-xs font-display font-bold uppercase tracking-wider flex items-center justify-between transition-all cursor-pointer active:scale-95"
                :class="
                  volumeNormalizationEnabled
                    ? 'bg-[#10b981] text-[#090b10] border-white'
                    : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
                "
                @click="toggleVolumeNormalization"
              >
                <span>VOLUME NORMALIZATION</span>
                <span>{{ volumeNormalizationEnabled ? 'ON' : 'OFF' }}</span>
              </button>
            </div>
          </div>

          <!-- Compact Up Next Preview -->
          <div class="bg-[#11141d] border-2 border-white/18 rounded-xl p-4 flex flex-col gap-2.5 shadow-[4px_4px_0px_#000] flex-1 min-h-0">
            <div class="flex items-center justify-between">
              <span class="font-display text-xs font-bold uppercase tracking-wider text-white">
                UP NEXT IN QUEUE ({{ queue.length }})
              </span>
              <button
                type="button"
                class="text-[11px] font-display font-bold text-[#d4ff00] hover:underline uppercase cursor-pointer"
                @click="selectChannel('queue')"
              >
                MANAGE QUEUE →
              </button>
            </div>

            <div v-if="queue.length === 0" class="flex-1 flex flex-col items-center justify-center text-center py-4 gap-2 text-[#9ba3b8]">
              <UiIcon name="list-music" :size="24" class="text-[#6c748a]" />
              <p class="text-xs">The queue is empty. Scan the QR code or open the Catalog to request a song.</p>
            </div>

            <div v-else class="flex flex-col gap-2 overflow-y-auto pr-1">
              <div
                v-for="(item, idx) in queue.slice(0, 4)"
                :key="item.queueId"
                class="flex items-center gap-2.5 p-2 rounded-lg bg-[#161a25] border border-white/10"
              >
                <span class="font-mono text-xs font-bold text-[#d4ff00] w-5 text-center">#{{ idx + 1 }}</span>
                <img v-if="item.thumbnail" :src="item.thumbnail" alt="" class="w-8 h-8 rounded object-cover shrink-0" />
                <div class="flex-1 min-w-0">
                  <div class="text-xs font-semibold text-white truncate">{{ item.title }}</div>
                  <div class="text-[10px] text-[#9ba3b8] truncate">Req: {{ item.requestedBy }}</div>
                </div>
                <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 font-mono text-[11px] font-bold text-[#00f0ff]">
                  ▲ {{ item.votes }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- =============================================================== -->
        <!-- ACTIVE WORKSPACE CONSOLE PANEL                                  -->
        <!-- =============================================================== -->
        <div v-else class="flex-1 min-h-0 flex flex-col overflow-hidden">
          <!-- 1. QUEUE & QR + RECENTLY PLAYED -->
          <PersonaOverlayPanel
            v-if="activeOverlay === 'queue'"
            title="QUEUE // UP NEXT"
            subtitle="VOTED PLAYLIST & ROOM QR"
            icon="list-music"
            color="lime"
            :badge="queue.length"
            class="h-full min-h-0"
            @close="toggleStageFocus"
          >
            <div class="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-4">
              <!-- Embedded Compact QR Share Banner -->
              <QrPanel
                v-if="clientUrl"
                :url="clientUrl"
                :lanUrl="lanUrl"
                :publicUrl="publicUrl"
                :tunnelMode="tunnelMode"
              />

              <!-- Empty Queue State -->
              <div
                v-if="queue.length === 0"
                class="bg-[#161a25] border-2 border-dashed border-white/20 rounded-xl p-6 flex flex-col items-center justify-center text-center gap-3.5"
              >
                <div class="w-12 h-12 rounded-xl bg-[#d4ff00] border-2 border-white flex items-center justify-center text-[#090b10] shadow-[3px_3px_0px_#000]">
                  <UiIcon name="disc" :size="26" />
                </div>
                <div class="flex flex-col gap-1 max-w-md">
                  <h4 class="font-display text-base font-bold uppercase text-white tracking-wide">
                    QUEUE EMPTY // STANDBY
                  </h4>
                  <p class="text-xs text-[#9ba3b8] leading-relaxed">
                    Everyone in the room can scan the QR code above to request and vote on tracks, or pick something from the catalog:
                  </p>
                </div>

                <button
                  type="button"
                  class="btn-primary text-xs px-4 py-2 flex items-center gap-2 cursor-pointer"
                  @click="selectChannel('catalog')"
                >
                  <UiIcon name="sparkles" :size="14" />
                  <span>OPEN MUSIC CATALOG</span>
                </button>
              </div>

              <!-- Active Queue Cards -->
              <transition-group v-else name="list" tag="div" class="flex flex-col gap-2.5">
                <QueueCard
                  v-for="item in queue"
                  :key="item.queueId"
                  :track="item"
                  :isAdmin="true"
                  :userRole="'host'"
                  :currentClientId="currentClientId"
                  @upvote="handleHostUpvote"
                  @removeVote="onRemoveVote"
                  @removeTrack="removeTrack"
                />
              </transition-group>

              <!-- Recently Played History Shelf -->
              <div
                v-if="history.length > 0"
                class="bg-[#161a25] border border-white/15 rounded-xl p-4 flex flex-col gap-3"
              >
                <div class="flex items-center justify-between gap-2 flex-wrap border-b border-white/10 pb-2.5">
                  <div class="flex items-center gap-2">
                    <span class="w-2 h-2 rounded-full bg-[#00f0ff]"></span>
                    <h3 class="font-display text-xs sm:text-sm font-bold uppercase tracking-wider text-white">
                      RECENTLY PLAYED
                    </h3>
                    <span class="text-[10px] font-mono font-bold text-[#00f0ff] uppercase tabular-nums">
                      {{ history.length }} TRACKS
                    </span>
                  </div>

                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      class="px-2 py-1 rounded bg-[#090b10] border border-white/15 hover:border-[#ffb800] text-[10px] font-display font-bold uppercase text-[#ffb800] flex items-center gap-1 cursor-pointer"
                      title="Save recent tracks into an Office Playlist"
                      @click="saveHistoryAsPlaylist"
                    >
                      <UiIcon name="folder-plus" :size="11" />
                      <span>Save Playlist</span>
                    </button>
                    <button
                      type="button"
                      class="px-2 py-1 rounded bg-[#090b10] border border-white/15 hover:border-[#00f0ff] text-[10px] font-display font-bold uppercase text-[#00f0ff] cursor-pointer"
                      @click="openCatalogSection('recents')"
                    >
                      Full History →
                    </button>
                  </div>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <div
                    v-for="item in history.slice(0, 8)"
                    :key="item.queueId"
                    class="bg-[#090b10] border border-white/15 hover:border-[#d4ff00]/60 rounded-lg p-2 flex items-center gap-2.5 transition-all"
                  >
                    <div class="w-9 h-9 rounded bg-[#11141d] border border-white/15 shrink-0 overflow-hidden">
                      <img v-if="item.thumbnail" :src="item.thumbnail" class="w-full h-full object-cover" alt="" />
                      <div v-else class="w-full h-full flex items-center justify-center text-[#6c748a]">
                        <UiIcon name="music" :size="14" />
                      </div>
                    </div>
                    <div class="flex-1 min-w-0 flex flex-col">
                      <span class="text-xs font-bold text-white truncate" :title="item.title">{{ item.title }}</span>
                      <span class="text-[10px] font-mono text-[#9ba3b8] truncate">
                        {{ item.artist }} · {{ formatRelativeTime(item.requestedAt) }}
                      </span>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        class="w-7 h-7 rounded border flex items-center justify-center cursor-pointer"
                        :class="isFavorite(item.id) ? 'bg-[#ffb800] text-[#090b10] border-white' : 'bg-[#161a25] border-white/15 text-[#9ba3b8] hover:text-[#ffb800]'"
                        title="Save to Favorites"
                        @click="toggleFavorite(item)"
                      >
                        <UiIcon :name="isFavorite(item.id) ? 'star-filled' : 'star'" :size="11" />
                      </button>
                      <button
                        type="button"
                        class="w-7 h-7 rounded bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#00f0ff] flex items-center justify-center cursor-pointer"
                        title="Add to Office Playlist"
                        @click="(e) => openHostPlaylistPicker(item, e)"
                      >
                        <UiIcon name="folder-plus" :size="11" />
                      </button>
                      <button
                        type="button"
                        class="w-7 h-7 rounded flex items-center justify-center font-bold cursor-pointer active:scale-90 shrink-0 border"
                        :class="activeRoomTrackIds.has(item.id) ? 'bg-[#10b981] text-[#090b10] border-white' : 'bg-[#d4ff00] hover:bg-white text-[#090b10] border-white'"
                        :title="activeRoomTrackIds.has(item.id) ? 'Already in room queue' : 'Queue again immediately'"
                        @click="queueRecentTrack(item)"
                      >
                        <UiIcon :name="activeRoomTrackIds.has(item.id) ? 'check' : 'plus'" :size="13" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </PersonaOverlayPanel>

          <!-- 2. CATALOG OVERLAY -->
          <PersonaOverlayPanel
            v-else-if="activeOverlay === 'catalog'"
            title="CATALOG // SEARCH & LIBRARY"
            subtitle="SEARCH, OFFICE PLAYLISTS, FAVORITES & RECENTS"
            icon="sparkles"
            color="cyan"
            class="h-full min-h-0"
            @close="toggleStageFocus"
          >
            <CatalogView
              class="flex-1 min-h-0 overflow-y-auto pr-1"
              :nickname="hostNickname"
              :nowPlaying="nowPlaying"
              :initialQuery="prefillCatalogQuery"
              :initialSection="prefillCatalogSection"
              @requestTrack="handleTrackRequested"
            />
          </PersonaOverlayPanel>

          <!-- 3. LYRICS OVERLAY -->
          <PersonaOverlayPanel
            v-else-if="activeOverlay === 'lyrics'"
            title="LYRICS // VOCAL KARAOKE"
            subtitle="LIVE SYNCED LYRICS"
            icon="mic"
            color="lime"
            class="h-full min-h-0"
            @close="toggleStageFocus"
          >
            <LyricsView
              class="flex-1 min-h-0 h-full"
              :track="nowPlaying"
              :currentTime="currentTime"
              :duration="duration"
              :isPlaying="isPlaying"
              :canSeek="true"
              :karaokeEnabled="karaokeEnabled"
              :karaokeLevel="karaokeLevel"
              @seek="seekTo"
              @back="selectChannel('queue')"
            />
          </PersonaOverlayPanel>

          <!-- 4. GAMES ARCADE OVERLAY -->
          <PersonaOverlayPanel
            v-else-if="activeOverlay === 'games'"
            title="ARCADE // GAME CENTER"
            subtitle="MINIGAME HUB"
            icon="gamepad"
            color="red"
            class="h-full min-h-0"
            @close="toggleStageFocus"
          >
            <PersonaGameCatalogView
              class="flex-1 min-h-0 overflow-y-auto pr-1"
              :isDjOrHost="true"
              :triviaState="triviaState"
              :showOsuMode="SHOW_OSU_MODE"
              @openTrivia="onOpenTriviaHost"
              @openLyricBomb="onOpenLyricBombHost"
              @openBeatSprinter="onOpenBeatSprinterHost"
              @openRhythm="isRhythmModalOpen = true"
              @openLeaderboard="isLeaderboardModalOpen = true"
            />
          </PersonaOverlayPanel>

          <!-- 5. STUDIO DSP CONFIG OVERLAY (Host Exclusive) -->
          <PersonaOverlayPanel
            v-else-if="activeOverlay === 'studio'"
            title="STUDIO // HOST DSP CONFIG"
            subtitle="BROADCAST_AUDIO_AND_ROOM_ENGINE"
            icon="sliders"
            color="cyan"
            class="h-full min-h-0"
            @close="toggleStageFocus"
          >
            <div class="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-3.5">
              <!-- Card 1: Auto-Radio DJ -->
              <div class="bg-[#161a25] border border-white/18 rounded-xl p-4 flex flex-col gap-3 shadow-[3px_3px_0px_#000]">
                <div class="flex items-center justify-between gap-4">
                  <div class="flex flex-col gap-1">
                    <div class="flex items-center gap-2">
                      <span class="px-1.5 py-0.5 rounded bg-[#d4ff00] text-[#090b10] text-[9px] font-mono font-bold uppercase">AI DJ</span>
                      <span class="font-display text-sm font-bold uppercase text-white">AUTO-RADIO DJ</span>
                    </div>
                    <span class="text-xs text-[#9ba3b8]">
                      Automatically queues recommended tracks or spins a pinned Office Playlist when the queue runs empty.
                    </span>
                  </div>

                  <button
                    type="button"
                    class="h-9 px-4 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition-all shrink-0"
                    :class="
                      autoDjEnabled
                        ? 'bg-[#d4ff00] text-[#090b10] border-white'
                        : 'bg-[#090b10] text-[#9ba3b8] border-white/25 hover:text-white'
                    "
                    @click="toggleAutoDj"
                  >
                    {{ autoDjEnabled ? 'ENABLED' : 'DISABLED' }}
                  </button>
                </div>

                <div class="pt-2.5 border-t border-white/10 flex items-center justify-between gap-3 flex-wrap">
                  <div class="flex items-center gap-1.5 text-xs font-mono font-bold text-[#00f0ff] uppercase">
                    <UiIcon name="pin" :size="12" />
                    <span>STATION SOURCE:</span>
                  </div>

                  <select
                    :value="autoDjPlaylistId || ''"
                    class="flex-1 min-w-[200px] max-w-xs h-9 px-2.5 rounded-lg bg-[#090b10] border border-white/20 focus:border-[#d4ff00] text-xs font-medium text-white outline-none cursor-pointer"
                    @focus="customPlaylists.length === 0 && autoMixes.length === 0 && refreshPlaylists()"
                    @change="(e) => jukeboxClient.setAutoDjSource((e.target as HTMLSelectElement).value || null)"
                  >
                    <option value="">Smart Room Radio (Related Tracks)</option>
                    <optgroup v-if="customPlaylists.length > 0" label="Saved Office Playlists">
                      <option v-for="pl in customPlaylists" :key="pl.id" :value="pl.id">
                        {{ pl.name }} ({{ pl.trackCount }} {{ pl.trackCount === 1 ? "track" : "tracks" }})
                      </option>
                    </optgroup>
                    <optgroup v-if="autoMixes.length > 0" label="Auto-Generated Office Mixes">
                      <option v-for="mix in autoMixes" :key="mix.id" :value="mix.id">
                        {{ mix.name }} ({{ mix.trackCount }} {{ mix.trackCount === 1 ? "track" : "tracks" }})
                      </option>
                    </optgroup>
                  </select>
                </div>
              </div>

              <!-- Card 2: Karaoke DSP Mode & Vocal Cut Slider -->
              <div class="bg-[#161a25] border border-white/18 rounded-xl p-4 flex flex-col gap-3 shadow-[3px_3px_0px_#000]">
                <div class="flex items-center justify-between gap-4">
                  <div class="flex flex-col gap-1">
                    <div class="flex items-center gap-2">
                      <span class="px-1.5 py-0.5 rounded bg-[#ff3366] text-white text-[9px] font-mono font-bold uppercase">VOCAL DSP</span>
                      <span class="font-display text-sm font-bold uppercase text-white">KARAOKE VOCAL REDUCER</span>
                    </div>
                    <span class="text-xs text-[#9ba3b8]">
                      Reduces center lead vocals in real time while keeping the bass punchy.
                    </span>
                  </div>

                  <button
                    type="button"
                    class="h-9 px-4 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition-all shrink-0"
                    :class="
                      karaokeEnabled
                        ? 'bg-[#ff3366] text-white border-white'
                        : 'bg-[#090b10] text-[#9ba3b8] border-white/25 hover:text-white'
                    "
                    @click="toggleKaraoke"
                  >
                    {{ karaokeEnabled ? `ACTIVE (${karaokeLevel}%)` : 'OFF' }}
                  </button>
                </div>

                <div
                  v-if="karaokeEnabled"
                  class="pt-2.5 border-t border-white/10 flex items-center justify-between gap-4"
                >
                  <span class="text-xs font-mono font-bold text-[#ff3366] uppercase">
                    VOCAL CUT LEVEL: <strong class="text-white">{{ karaokeLevel }}%</strong>
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    :value="karaokeLevel"
                    class="flex-1 max-w-[220px] accent-[#ff3366] cursor-pointer"
                    @input="(e) => setKaraokeLevel(Number((e.target as HTMLInputElement).value))"
                  />
                </div>
              </div>

              <!-- Card 3: Crossfade & Seamless Play -->
              <div class="bg-[#161a25] border border-white/18 rounded-xl p-4 flex flex-col gap-3 shadow-[3px_3px_0px_#000]">
                <div class="flex items-center justify-between gap-4">
                  <div class="flex flex-col gap-1">
                    <div class="flex items-center gap-2">
                      <span class="px-1.5 py-0.5 rounded bg-[#00f0ff] text-[#090b10] text-[9px] font-mono font-bold uppercase">TRANSITION</span>
                      <span class="font-display text-sm font-bold uppercase text-white">CROSSFADE & SEAMLESS PLAY</span>
                    </div>
                    <span class="text-xs text-[#9ba3b8]">
                      Smoothly blends between tracks with zero dead air.
                    </span>
                  </div>

                  <button
                    type="button"
                    class="h-9 px-4 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition-all shrink-0"
                    :class="
                      crossfadeEnabled
                        ? 'bg-[#00f0ff] text-[#090b10] border-white'
                        : 'bg-[#090b10] text-[#9ba3b8] border-white/25 hover:text-white'
                    "
                    @click="toggleCrossfade"
                  >
                    {{ crossfadeEnabled ? `${crossfadeDuration} SEC` : 'OFF' }}
                  </button>
                </div>

                <div
                  v-if="crossfadeEnabled"
                  class="pt-2.5 border-t border-white/10 flex items-center justify-between gap-4"
                >
                  <span class="text-xs font-mono font-bold text-[#00f0ff] uppercase">
                    OVERLAP DURATION: <strong class="text-white">{{ crossfadeDuration }}s</strong>
                  </span>
                  <input
                    type="range"
                    min="2"
                    max="8"
                    step="1"
                    :value="crossfadeDuration"
                    class="flex-1 max-w-[220px] accent-[#00f0ff] cursor-pointer"
                    @input="(e) => setCrossfadeDuration(Number((e.target as HTMLInputElement).value))"
                  />
                </div>
              </div>

              <!-- Card 3.5: Volume Normalization -->
              <div class="bg-[#161a25] border border-white/18 rounded-xl p-4 flex items-center justify-between gap-4 shadow-[3px_3px_0px_#000]">
                <div class="flex flex-col gap-1">
                  <div class="flex items-center gap-2">
                    <span class="px-1.5 py-0.5 rounded bg-[#10b981] text-[#090b10] text-[9px] font-mono font-bold uppercase">LEVELER</span>
                    <span class="font-display text-sm font-bold uppercase text-white">VOLUME NORMALIZATION</span>
                  </div>
                  <span class="text-xs text-[#9ba3b8]">
                    Balances quiet and loud tracks in real time with a transparent safety limiter so room volume stays consistent.
                  </span>
                </div>

                <button
                  type="button"
                  class="h-9 px-4 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition-all shrink-0"
                  :class="
                    volumeNormalizationEnabled
                      ? 'bg-[#10b981] text-[#090b10] border-white'
                      : 'bg-[#090b10] text-[#9ba3b8] border-white/25 hover:text-white'
                  "
                  @click="toggleVolumeNormalization"
                >
                  {{ volumeNormalizationEnabled ? 'ACTIVE' : 'OFF' }}
                </button>
              </div>

              <!-- Card 4: Audio Output Destination & Remote Headphone Stream -->
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div class="bg-[#161a25] border border-white/18 rounded-xl p-4 flex flex-col justify-between gap-3 shadow-[3px_3px_0px_#000]">
                  <div class="flex flex-col gap-1">
                    <span class="font-display text-xs font-bold uppercase text-white">AUDIO DESTINATION</span>
                    <span class="text-[11px] text-[#9ba3b8]">Choose Browser DSP output or the Native audio driver.</span>
                  </div>
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      class="flex-1 h-8 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer transition-all"
                      :class="
                        outputMode === 'browser'
                          ? 'bg-[#d4ff00] text-[#090b10] border-white'
                          : 'bg-[#090b10] text-[#9ba3b8] border-white/20 hover:text-white'
                      "
                      @click="setOutputMode('browser')"
                    >
                      BROWSER
                    </button>
                    <button
                      type="button"
                      class="flex-1 h-8 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer transition-all"
                      :class="
                        outputMode === 'native'
                          ? 'bg-[#00f0ff] text-[#090b10] border-white'
                          : 'bg-[#090b10] text-[#9ba3b8] border-white/20 hover:text-white'
                      "
                      @click="setOutputMode('native')"
                    >
                      NATIVE
                    </button>
                  </div>
                </div>

                <div class="bg-[#161a25] border border-white/18 rounded-xl p-4 flex flex-col justify-between gap-3 shadow-[3px_3px_0px_#000]">
                  <div class="flex flex-col gap-1">
                    <span class="font-display text-xs font-bold uppercase text-white">REMOTE HEADPHONE AUDIO</span>
                    <span class="text-[11px] text-[#9ba3b8]">
                      {{ allowRemoteAudio ? 'Listeners can tune in and stream audio to their headphones.' : 'Bandwidth Saver is ON (conserves host upload bandwidth).' }}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="w-full h-8 rounded-lg border font-display font-bold text-xs uppercase tracking-wider cursor-pointer transition-all"
                    :class="
                      allowRemoteAudio
                        ? 'bg-[#10b981] text-[#090b10] border-white'
                        : 'bg-[#ffb800] text-[#090b10] border-white'
                    "
                    @click="toggleRemoteAudio"
                  >
                    {{ allowRemoteAudio ? 'ALLOWED (ACTIVE)' : 'PAUSED (SAVER ON)' }}
                  </button>
                </div>
              </div>

              <!-- Card 6: System Version, Changelog & Push Client Reload -->
              <div class="bg-[#161a25] border border-white/18 rounded-xl p-4 flex items-center justify-between gap-4 flex-wrap shadow-[3px_3px_0px_#000]">
                <div class="flex flex-col gap-1 min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="px-1.5 py-0.5 rounded bg-[#d4ff00] text-[#090b10] text-[9px] font-mono font-bold uppercase">
                      v{{ appVersion }}
                    </span>
                    <span class="font-display text-sm font-bold uppercase text-white">
                      SYSTEM VERSION & CLIENT RELOAD
                    </span>
                  </div>
                  <span class="text-xs text-[#9ba3b8] font-mono truncate">
                    BUILD {{ clientBuildId }} · {{ members.length || activeListeners }} online browsers
                  </span>
                </div>

                <div class="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    class="h-9 px-3 rounded-lg bg-[#090b10] hover:border-[#00f0ff] border border-white/20 text-xs font-display font-bold uppercase text-[#00f0ff] cursor-pointer"
                    @click="openChangelog"
                  >
                    Changelog
                  </button>
                  <button
                    type="button"
                    class="h-9 px-3.5 rounded-lg bg-[#ffb800] hover:bg-white text-[#090b10] border border-white font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
                    @click="jukeboxClient.forceReloadClients(`Updated to v${appVersion}`)"
                  >
                    <UiIcon name="refresh-cw" :size="13" />
                    <span>Reload All Clients</span>
                  </button>
                </div>
              </div>
            </div>
          </PersonaOverlayPanel>

          <!-- 6. CHAT & ACTIVITY LOG OVERLAY -->
          <PersonaOverlayPanel
            v-else-if="activeOverlay === 'chat'"
            title="CHAT // ACTIVITY LOG"
            subtitle="COMMUNICATION & EVENT STREAM"
            icon="message-square"
            color="cyan"
            class="h-full min-h-0"
            @close="toggleStageFocus"
          >
            <ChatLogView
              class="flex-1 min-h-0 h-full"
              :currentClientId="currentClientId"
              myRole="host"
              nickname="Host DJ"
            />
          </PersonaOverlayPanel>
        </div>
      </section>
    </main>

    <!-- Member Management Drawer -->
    <MemberDrawer
      :isOpen="isMemberDrawerOpen"
      :members="members"
      :currentClientId="currentClientId"
      :isAdmin="true"
      :djPasscode="jukeboxClient.djPasscode.value"
      :guardrails="guardrails"
      @close="isMemberDrawerOpen = false"
      @setRole="onSetRole"
      @setDjPasscode="onSetDjPasscode"
      @resetAllRoles="onResetAllRoles"
      @updateGuardrails="onUpdateGuardrails"
    />

    <!-- Immersive Floating Reaction & Shoutout Stream Stage -->
    <ReactionOverlay
      positionClass="bottom-6 right-6"
      :currentClientId="currentClientId"
      :isChatOpen="activeOverlay === 'chat'"
      @milestone="onMilestoneSurge"
      @openChat="selectChannel('chat')"
    />

    <!-- osu!mania 4-Key Rhythm Game Modal -->
    <RhythmManiaModal
      :isOpen="isRhythmModalOpen"
      :track="nowPlaying"
      :isPlaying="isPlaying"
      :currentTime="currentTime"
      :nickname="hostNickname"
      :onClose="() => isRhythmModalOpen = false"
    />

    <!-- Office Rhythm Leaderboard Modal -->
    <LeaderboardModal
      :isOpen="isLeaderboardModalOpen"
      :currentTrack="nowPlaying"
      :onClose="() => isLeaderboardModalOpen = false"
    />

    <!-- Arcade Hub Modal -->
    <PersonaGameHubModal
      :isOpen="isGameHubOpen"
      :isDjOrHost="true"
      :triviaState="triviaState"
      :showOsuMode="SHOW_OSU_MODE"
      @close="isGameHubOpen = false"
      @openTrivia="onOpenTriviaHost"
      @openLyricBomb="onOpenLyricBombHost"
      @openBeatSprinter="onOpenBeatSprinterHost"
      @openRhythm="isRhythmModalOpen = true"
      @openLeaderboard="isLeaderboardModalOpen = true"
    />

    <!-- Lyric Bomb Game Modal -->
    <LyricBombModal
      :isOpen="isLyricBombModalOpen"
      @close="isLyricBombModalOpen = false"
    />

    <!-- Beat Sprinter Game Modal -->
    <BeatSprinterModal
      :isOpen="isBeatSprinterModalOpen"
      :isDjOrHost="true"
      @close="isBeatSprinterModalOpen = false"
    />

    <!-- Trivia Host Setup Modal -->
    <TriviaHostSetupModal
      :isOpen="isTriviaHostSetupOpen"
      @close="isTriviaHostSetupOpen = false"
      @createGame="onCreateTriviaGame"
    />

    <!-- Trivia Main Game Modal -->
    <TriviaModal
      :isOpen="isTriviaModalOpen"
      @close="isTriviaModalOpen = false"
    />

    <!-- YouTube Session & Anti-Bot Bypass Modal -->
    <YouTubeAuthModal
      :isOpen="isYouTubeAuthModalOpen"
      @close="isYouTubeAuthModalOpen = false"
    />

    <PlaylistPickerPopover
      :track="hostPickerTrack"
      :anchorEl="hostPickerAnchor"
      :isOpen="isHostPickerOpen"
      @close="isHostPickerOpen = false"
    />

    <!-- Full-Screen Loading Overlay while preparing Guess the Song -->
    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="opacity-0 scale-95"
      enter-to-class="opacity-100 scale-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100 scale-100"
      leave-to-class="opacity-0 scale-95"
    >
      <div
        v-if="isTriviaCreating"
        class="fixed inset-0 z-[100] flex flex-col items-center justify-center p-4 sm:p-6 bg-[#090b10]/90 backdrop-blur-xl select-none"
      >
        <div class="bg-[#11141d] p-8 sm:p-10 border-2 border-[#d4ff00] rounded-2xl max-w-md w-full flex flex-col items-center text-center shadow-[8px_8px_0px_#000] space-y-5">
          <div class="relative w-16 h-16 bg-[#d4ff00] text-[#090b10] border-2 border-white rounded-xl flex items-center justify-center shadow-[3px_3px_0px_#000] animate-bounce">
            <UiIcon name="gamepad" :size="30" />
          </div>

          <div class="space-y-2">
            <h3 class="font-display text-lg sm:text-xl font-bold uppercase text-white tracking-wide">
              SETTING UP GUESS THE SONG...
            </h3>
            <p class="text-xs sm:text-sm text-[#9ba3b8] leading-relaxed">
              Loading the playlist, shuffling questions, and preparing audio clips for the room.
            </p>
          </div>

          <div class="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-[#00f0ff] text-[#090b10] border border-white text-xs font-display font-bold uppercase tracking-wider">
            <span class="w-2 h-2 rounded-full bg-[#090b10] animate-ping"></span>
            <span>JUST A MOMENT</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>
