<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import { jukeboxClient } from "../shared/ws.ts";
import { registerModal, registerSearchFocus } from "../shared/useModalStack.ts";
import ClientDesktopLayout from "../components/client/desktop/ClientDesktopLayout.vue";
import ClientMobileLayout from "../components/client/mobile/ClientMobileLayout.vue";
import DjPasscodeModal from "../components/DjPasscodeModal.vue";
import RhythmManiaModal from "../components/rhythm/RhythmManiaModal.vue";
import ChartsWrappedModal, { type StatsModalTab } from "../components/stats/ChartsWrappedModal.vue";
import TriviaHostSetupModal from "../components/trivia/TriviaHostSetupModal.vue";
import TriviaModal from "../components/trivia/TriviaModal.vue";
import TriviaInvitationBanner from "../components/trivia/TriviaInvitationBanner.vue";
import LyricBombModal from "../components/lyricbomb/LyricBombModal.vue";
import LyricBombInvitationBanner from "../components/lyricbomb/LyricBombInvitationBanner.vue";
import BeatSprinterModal from "../components/beatsprinter/BeatSprinterModal.vue";
import BeatSprinterInvitationBanner from "../components/beatsprinter/BeatSprinterInvitationBanner.vue";
import MemberDrawer from "../components/MemberDrawer.vue";
import UiIcon from "../components/UiIcon.vue";
import { SHOW_OSU_MODE } from "../shared/config.ts";
import { usePlaybackProgress } from "../shared/usePlaybackProgress.ts";
import { useHeadphoneAudio } from "../shared/useHeadphoneAudio.ts";
import { useFavorites } from "../shared/useFavorites.ts";
import { useJukeChanMood } from "../shared/useJukeChanMood.ts";
import { setPlaybackSync } from "../shared/jukechan/beatDriver.ts";
import { useIsDesktop } from "../shared/useResponsive.ts";
import type { StatsTimeframe, TriviaGameSettings } from "../shared/types.ts";
import type { CatalogLibrarySection } from "../components/CatalogView.vue";

export type ClientTab = "none" | "queue" | "catalog" | "stage" | "lyrics" | "games" | "chat";
const activeTab = ref<ClientTab>("queue");
const isDesktop = useIsDesktop();

const isPasscodeModalOpen = ref(false);
const isRhythmModalOpen = ref(false);
const isLeaderboardModalOpen = ref(false);
const chartsInitialTab = ref<StatsModalTab>("overview");
const chartsInitialTimeframe = ref<StatsTimeframe>("week");

function openChartsModal(tab: StatsModalTab = "overview", tf: StatsTimeframe = "week") {
  chartsInitialTab.value = tab;
  chartsInitialTimeframe.value = tf;
  isLeaderboardModalOpen.value = true;
}
const isTriviaHostSetupOpen = ref(false);
const isTriviaModalOpen = ref(false);
const isTriviaCreating = ref(false);
const isLyricBombModalOpen = ref(false);
const isBeatSprinterModalOpen = ref(false);
const isMemberDrawerOpen = ref(false);
const prefillSearchQuery = ref("");
const prefillCatalogSection = ref<CatalogLibrarySection>("discover");

const triviaState = computed(() => jukeboxClient.triviaState.value);
const lbState = computed(() => jukeboxClient.lyricBombState.value);
const bsState = computed(() => jukeboxClient.beatSprinterState.value);

watch(bsState, (bss) => {
  if (bss && bss.status !== "idle" && currentClientId.value && bss.players[currentClientId.value]) {
    isBeatSprinterModalOpen.value = true;
  } else if (!bss || bss.status === "idle") {
    isBeatSprinterModalOpen.value = false;
  }
});

function onOpenBeatSprinterModal() {
  if (bsState.value && bsState.value.status !== "idle") {
    if (bsState.value.status === "lobby" && currentClientId.value && !bsState.value.players[currentClientId.value]) {
      jukeboxClient.joinBeatSprinter();
    }
    isBeatSprinterModalOpen.value = true;
  } else if (isDjOrHost.value) {
    jukeboxClient.createBeatSprinter();
    isBeatSprinterModalOpen.value = true;
  } else {
    jukeboxClient.addToast("No Beat Sprinter match has been opened by the Host/DJ yet.", "info");
  }
}

watch(lbState, (lbs) => {
  if (lbs && lbs.status !== "idle" && currentClientId.value && lbs.players[currentClientId.value]) {
    isLyricBombModalOpen.value = true;
  } else if (!lbs || lbs.status === "idle") {
    isLyricBombModalOpen.value = false;
  }
});

function onOpenLyricBombModal() {
  if (lbState.value && lbState.value.status !== "idle") {
    if (lbState.value.status === "lobby" && currentClientId.value && !lbState.value.players[currentClientId.value]) {
      jukeboxClient.joinLyricBomb();
    }
    isLyricBombModalOpen.value = true;
  } else if (isDjOrHost.value) {
    jukeboxClient.createLyricBomb();
    isLyricBombModalOpen.value = true;
  } else {
    jukeboxClient.addToast("No Lyric Bomb match has been opened by the Host/DJ yet.", "info");
  }
}

watch(triviaState, (ts) => {
  if (ts && ts.status !== "idle" && currentClientId.value && ts.players[currentClientId.value]) {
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

function onOpenTriviaModal() {
  if (triviaState.value && triviaState.value.status !== "idle") {
    if (triviaState.value.status === "lobby" && currentClientId.value && !triviaState.value.players[currentClientId.value]) {
      jukeboxClient.joinTriviaLobby();
    }
    isTriviaModalOpen.value = true;
  } else if (isDjOrHost.value) {
    isTriviaHostSetupOpen.value = true;
  } else {
    jukeboxClient.addToast("No Guess the Song trivia match has been opened by the Host/DJ yet.", "info");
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

const { isFavorite, toggleFavorite } = useFavorites();
const nickname = ref(localStorage.getItem("jukebox_nickname") || "Anonymous");

const state = computed(() => jukeboxClient.state.value);
const nowPlaying = computed(() => state.value?.nowPlaying ?? null);
const isPlaying = computed(() => state.value?.isPlaying ?? false);
const queue = computed(() => state.value?.queue ?? []);
const members = computed(() => state.value?.members ?? []);
const activeListeners = computed(() => members.value.length || (state.value?.activeListeners ?? 1));
const headphoneCount = computed(
  () => members.value.filter((m) => m.isListening).length
);
const karaokeEnabled = computed(() => state.value?.karaokeEnabled ?? false);
const karaokeLevel = computed(() => state.value?.karaokeLevel ?? 90);
const status = computed(() => jukeboxClient.status.value);
const currentClientId = computed(() => jukeboxClient.clientId.value);
  const myRole = computed(() => jukeboxClient.myRole.value);
const isHost = computed(
  () => myRole.value === "host" || jukeboxClient.isAdmin.value
);
const isDjOrHost = computed(
  () => myRole.value === "dj" || isHost.value
);
const vibeCheck = computed(() => state.value?.vibeCheck ?? null);
const hasVibeCheckVoted = computed(() => jukeboxClient.hasVibeCheckVoted.value);
const guardrails = computed(() => state.value?.guardrails ?? null);
const volume = computed(() => state.value?.volume ?? 80);
const allowRemoteAudio = computed(() => state.value?.allowRemoteAudio ?? true);

const {
  isTunedIn,
  isMuted,
  personalVolume,
  isNormalized,
  syncStatus,
  driftMs,
  tuneIn,
  tuneOut,
  toggleMute,
  setPersonalVolume,
  toggleNormalization,
} = useHeadphoneAudio({
  track: nowPlaying,
  isPlaying,
});

watch(allowRemoteAudio, (allowed) => {
  if (!allowed && isTunedIn.value) {
    tuneOut();
  }
});

const {
  currentTime,
  duration,
  seekTo,
} = usePlaybackProgress({
  track: nowPlaying,
  isPlaying,
  onSeek: (time) => {
    jukeboxClient.send({ type: "seek", time });
  },
});

const {
  detectMood,
  onMemberJoined,
  onTrackSkipped,
  onVibeCheckSkipped,
  onTrackUpvoted,
  onKaraokeToggled,
  startIdleLoop,
  stopIdleLoop,
} = useJukeChanMood();

watch([isPlaying, currentTime], ([playing, cur]) => {
  setPlaybackSync(!!playing, cur);
});

let prevClientMemberIds = new Set<string>();
watch(
  () => state.value?.members ?? [],
  (list) => {
    const currentIds = new Set<string>(list.map((m) => m.clientId));
    if (prevClientMemberIds.size > 0 && list.length > prevClientMemberIds.size) {
      const newest = list.find((m) => !prevClientMemberIds.has(m.clientId));
      onMemberJoined(newest?.nickname);
    }
    prevClientMemberIds = currentIds;
  },
  { deep: true }
);

watch(
  [nowPlaying, () => nowPlaying.value?.mood, () => nowPlaying.value?.genre],
  () => {
    detectMood(nowPlaying.value);
  },
  { immediate: true, deep: true }
);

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

bindModalToStack(isPasscodeModalOpen, "client-passcode");
bindModalToStack(isMemberDrawerOpen, "client-members");
bindModalToStack(isLeaderboardModalOpen, "client-leaderboard");
bindModalToStack(isRhythmModalOpen, "client-rhythm");
bindModalToStack(isTriviaHostSetupOpen, "client-trivia-setup");
bindModalToStack(isTriviaModalOpen, "client-trivia");
bindModalToStack(isLyricBombModalOpen, "client-lyricbomb");
bindModalToStack(isBeatSprinterModalOpen, "client-beatsprinter");

function handleGlobalKeydown(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || (e.target as HTMLElement)?.isContentEditable) return;
  if (e.key === "1") activeTab.value = "queue";
  else if (e.key === "2") activeTab.value = "catalog";
  else if (e.key === "3") activeTab.value = "lyrics";
  else if (e.key === "4") activeTab.value = "games";
  else if (e.key === "5") activeTab.value = "chat";
  else if (e.key === "0") activeTab.value = activeTab.value === "none" ? "queue" : "none";
}

let unregisterSearch: (() => void) | null = null;
let unsubscribeChatNotice: (() => void) | null = null;
let unsubscribeVibeCheck: (() => void) | null = null;

onMounted(() => {
  startIdleLoop();
  jukeboxClient.connect();
  window.addEventListener("keydown", handleGlobalKeydown);

  unsubscribeVibeCheck = jukeboxClient.onVibeCheckSkipped(() => {
    onVibeCheckSkipped();
  });

  unsubscribeChatNotice = jukeboxClient.onChat((msg) => {
    if (msg.category === "chat" && activeTab.value !== "chat") {
      const myId = jukeboxClient.clientId.value || (typeof localStorage !== "undefined" ? localStorage.getItem("jukebox_client_id") : "");
      if (!myId || msg.clientId !== myId) {
        jukeboxClient.unreadChatCount.value++;
      }
    }
  });

  unregisterSearch = registerSearchFocus(() => {
    activeTab.value = "catalog";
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
  stopIdleLoop();
  window.removeEventListener("keydown", handleGlobalKeydown);
  if (unsubscribeChatNotice) {
    unsubscribeChatNotice();
    unsubscribeChatNotice = null;
  }
  if (unsubscribeVibeCheck) {
    unsubscribeVibeCheck();
    unsubscribeVibeCheck = null;
  }
  if (unregisterSearch) {
    unregisterSearch();
    unregisterSearch = null;
  }
});

function onUpdateNickname(name: string) {
  nickname.value = name;
  jukeboxClient.setNickname(name);
  jukeboxClient.addToast(`Nickname set to "${name}"`, "success");
}

function openCatalog(searchQuery: string = "", section: CatalogLibrarySection = "discover") {
  prefillSearchQuery.value = searchQuery;
  prefillCatalogSection.value = section;
  activeTab.value = "catalog";
}

function onUpvote(queueId: string) {
  const item = queue.value.find((q) => q.queueId === queueId);
  onTrackUpvoted(item?.title);
  jukeboxClient.send({ type: "upvoteTrack", queueId });
}

function onRemoveVote(queueId: string) {
  jukeboxClient.send({ type: "removeVote", queueId });
}

function onRemoveTrack(queueId: string) {
  jukeboxClient.send({ type: "removeTrack", queueId });
}

function togglePlay() {
  if (isPlaying.value) {
    jukeboxClient.send({ type: "pause" });
  } else {
    jukeboxClient.send({ type: "play" });
  }
}

function skip() {
  const track = nowPlaying.value;
  const ownerId = track?.requestedByClientId || track?.voters?.[0]?.clientId;
  const isOwnOrAuto =
    isHost.value ||
    (Boolean(track) &&
      (ownerId === "auto-dj" ||
        track?.requestedBy === "Auto-DJ 🎧" ||
        (Boolean(ownerId) && ownerId === currentClientId.value)));
  if (isOwnOrAuto) {
    onTrackSkipped();
  }
  jukeboxClient.send({ type: "skip" });
}

function toggleVibeCheck() {
  jukeboxClient.toggleVibeCheck();
}

function toggleKaraoke() {
  onKaraokeToggled(!karaokeEnabled.value);
  jukeboxClient.send({
    type: "setKaraokeMode",
    enabled: !karaokeEnabled.value,
    level: karaokeLevel.value,
  });
}

function setKaraokeLevel(level: number) {
  jukeboxClient.send({
    type: "setKaraokeMode",
    enabled: karaokeEnabled.value,
    level,
  });
}

function onLockedSeekBarClick() {
  jukeboxClient.addToast("Seek timeline is controlled by the Host speaker.", "info");
}

function updateVolume(val: number) {
  jukeboxClient.send({ type: "volume", value: val });
}

function onClaimRole(passcode: string) {
  jukeboxClient.claimRole(passcode);
  isPasscodeModalOpen.value = false;
}
</script>

<template>
  <div class="client-container min-h-[100dvh] lg:h-[100dvh] lg:max-h-[100dvh] lg:overflow-hidden max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 py-2.5 sm:py-3 text-[#f4f6fb] flex flex-col">
    <!-- Desktop Broadcast Console (>= 1024px) -->
    <div v-if="isDesktop" class="flex flex-col flex-1 min-h-0 h-full overflow-hidden">
      <ClientDesktopLayout
        class="flex-1 min-h-0 h-full"
        :activeTab="activeTab"
        :status="status"
        :myRole="myRole"
        :isHost="isHost"
        :isDjOrHost="isDjOrHost"
        :vibeCheck="vibeCheck"
        :hasVibeCheckVoted="hasVibeCheckVoted"
        :nickname="nickname"
        :activeListeners="activeListeners"
        :headphoneCount="headphoneCount"
        :nowPlaying="nowPlaying"
        :isPlaying="isPlaying"
        :karaokeEnabled="karaokeEnabled"
        :karaokeLevel="karaokeLevel"
        :volume="volume"
        :currentTime="currentTime"
        :duration="duration"
        :isFavorite="nowPlaying ? isFavorite(nowPlaying.id) : false"
        :isTunedIn="isTunedIn"
        :isMuted="isMuted"
        :personalVolume="personalVolume"
        :isNormalized="isNormalized"
        :syncStatus="syncStatus"
        :driftMs="driftMs"
        :allowRemoteAudio="allowRemoteAudio"
        :queue="queue"
        :currentClientId="currentClientId"
        :prefillSearchQuery="prefillSearchQuery"
        :prefillCatalogSection="prefillCatalogSection"
        :triviaState="triviaState"
        :showOsuMode="SHOW_OSU_MODE"
        @selectTab="activeTab = $event"
        @openPasscodeModal="isPasscodeModalOpen = true"
        @updateNickname="onUpdateNickname"
        @toggleFavorite="nowPlaying && toggleFavorite(nowPlaying)"
        @seek="seekTo"
        @lockedSeekClick="onLockedSeekBarClick"
        @togglePlay="togglePlay"
        @skip="skip"
        @toggleVibeCheck="toggleVibeCheck"
        @toggleKaraoke="toggleKaraoke"
        @setKaraokeLevel="setKaraokeLevel"
        @updateVolume="updateVolume"
        @tuneIn="tuneIn"
        @tuneOut="tuneOut"
        @toggleMute="toggleMute"
        @setPersonalVolume="setPersonalVolume"
        @toggleNormalization="toggleNormalization"
        @openCatalog="openCatalog"
        @upvote="onUpvote"
        @removeVote="onRemoveVote"
        @removeTrack="onRemoveTrack"
        @openRhythmModal="isRhythmModalOpen = true"
        @openLeaderboardModal="openChartsModal('arcade')"
        @openChartsModal="openChartsModal('overview')"
        @openWrapped="(tf) => openChartsModal('wrapped', tf || 'week')"
        @openTriviaModal="onOpenTriviaModal"
        @openLyricBombModal="onOpenLyricBombModal"
        @openBeatSprinterModal="onOpenBeatSprinterModal"
        @openMembers="isMemberDrawerOpen = true"
      />
    </div>

    <!-- Mobile App-Native Tabbed Flow (< 1024px) -->
    <div v-else class="flex flex-col flex-1 min-h-0">
      <ClientMobileLayout
        :activeTab="activeTab"
        :status="status"
        :myRole="myRole"
        :isHost="isHost"
        :isDjOrHost="isDjOrHost"
        :vibeCheck="vibeCheck"
        :hasVibeCheckVoted="hasVibeCheckVoted"
        :nickname="nickname"
        :activeListeners="activeListeners"
        :headphoneCount="headphoneCount"
        :nowPlaying="nowPlaying"
        :isPlaying="isPlaying"
        :karaokeEnabled="karaokeEnabled"
        :karaokeLevel="karaokeLevel"
        :volume="volume"
        :currentTime="currentTime"
        :duration="duration"
        :isFavorite="nowPlaying ? isFavorite(nowPlaying.id) : false"
        :isTunedIn="isTunedIn"
        :isMuted="isMuted"
        :personalVolume="personalVolume"
        :isNormalized="isNormalized"
        :syncStatus="syncStatus"
        :driftMs="driftMs"
        :allowRemoteAudio="allowRemoteAudio"
        :queue="queue"
        :currentClientId="currentClientId"
        :prefillSearchQuery="prefillSearchQuery"
        :prefillCatalogSection="prefillCatalogSection"
        :triviaState="triviaState"
        :showOsuMode="SHOW_OSU_MODE"
        @selectTab="activeTab = $event"
        @openPasscodeModal="isPasscodeModalOpen = true"
        @updateNickname="onUpdateNickname"
        @toggleFavorite="nowPlaying && toggleFavorite(nowPlaying)"
        @seek="seekTo"
        @lockedSeekClick="onLockedSeekBarClick"
        @togglePlay="togglePlay"
        @skip="skip"
        @toggleVibeCheck="toggleVibeCheck"
        @toggleKaraoke="toggleKaraoke"
        @setKaraokeLevel="setKaraokeLevel"
        @updateVolume="updateVolume"
        @tuneIn="tuneIn"
        @tuneOut="tuneOut"
        @toggleMute="toggleMute"
        @setPersonalVolume="setPersonalVolume"
        @toggleNormalization="toggleNormalization"
        @openCatalog="openCatalog"
        @upvote="onUpvote"
        @removeVote="onRemoveVote"
        @removeTrack="onRemoveTrack"
        @openRhythmModal="isRhythmModalOpen = true"
        @openLeaderboardModal="openChartsModal('arcade')"
        @openChartsModal="openChartsModal('overview')"
        @openWrapped="(tf) => openChartsModal('wrapped', tf || 'week')"
        @openTriviaModal="onOpenTriviaModal"
        @openLyricBombModal="onOpenLyricBombModal"
        @openBeatSprinterModal="onOpenBeatSprinterModal"
        @openMembers="isMemberDrawerOpen = true"
      />
    </div>

    <!-- Floating Game Invitation Banners -->
    <TriviaInvitationBanner @join="onOpenTriviaModal" />
    <LyricBombInvitationBanner @join="onOpenLyricBombModal" />
    <BeatSprinterInvitationBanner @join="onOpenBeatSprinterModal" />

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

    <!-- Beat Sprinter Main Game Modal -->
    <BeatSprinterModal
      :isOpen="isBeatSprinterModalOpen"
      :isDjOrHost="isDjOrHost"
      @close="isBeatSprinterModalOpen = false"
    />

    <!-- Lyric Bomb Main Game Modal -->
    <LyricBombModal
      :isOpen="isLyricBombModalOpen"
      @close="isLyricBombModalOpen = false"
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
        <div class="bg-[#11141d] p-8 sm:p-10 rounded-2xl border-2 border-[#d4ff00] max-w-md w-full flex flex-col items-center text-center shadow-[8px_8px_0px_#000] space-y-5">
          <div class="relative w-16 h-16 rounded-xl bg-[#d4ff00] text-[#090b10] border-2 border-white flex items-center justify-center shadow-[3px_3px_0px_#000] animate-bounce">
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

    <!-- DJ / Host Passcode Claim Modal -->
    <DjPasscodeModal
      :isOpen="isPasscodeModalOpen"
      :currentRole="myRole"
      @close="isPasscodeModalOpen = false"
      @claimRole="onClaimRole"
    />

    <!-- osu!mania 4-Key Rhythm Game Modal -->
    <RhythmManiaModal
      :isOpen="isRhythmModalOpen"
      :track="nowPlaying"
      :isPlaying="isPlaying"
      :currentTime="currentTime"
      :nickname="nickname"
      :onClose="() => isRhythmModalOpen = false"
    />

    <!-- Office Charts, Wrapped & Unified Hall of Fame Modal -->
    <ChartsWrappedModal
      :isOpen="isLeaderboardModalOpen"
      :initialTab="chartsInitialTab"
      :initialTimeframe="chartsInitialTimeframe"
      :currentClientId="currentClientId"
      :nickname="nickname"
      :isHostOrDj="isDjOrHost"
      :myRole="myRole"
      :onClose="() => isLeaderboardModalOpen = false"
    />

    <!-- Read-Only Online Members Drawer -->
    <MemberDrawer
      :isOpen="isMemberDrawerOpen"
      :members="members"
      :currentClientId="currentClientId"
      :isAdmin="false"
      :guardrails="guardrails"
      :chatMedia="jukeboxClient.chatMediaStatus.value"
      @close="isMemberDrawerOpen = false"
    />
  </div>
</template>
