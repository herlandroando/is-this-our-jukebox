<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import type { MemberRole, QueueTrack, TriviaGameState, VibeCheckState } from "../../../shared/types.ts";
import type { HeadphoneSyncStatus } from "../../../shared/useHeadphoneAudio.ts";
import MobileHeader from "./MobileHeader.vue";
import MobileDjDeck from "./MobileDjDeck.vue";
import MobileQueueSection from "./MobileQueueSection.vue";
import CatalogView, { type CatalogLibrarySection } from "../../CatalogView.vue";
import LyricsView from "../../LyricsView.vue";
import ReactionDock from "../../ReactionDock.vue";
import ReactionOverlay from "../../ReactionOverlay.vue";
import JukeChanStage from "../../mascot/JukeChanStage.vue";
import PersonaNowPlayingGauge from "../../persona/PersonaNowPlayingGauge.vue";
import PersonaGameCatalogView from "../../persona/PersonaGameCatalogView.vue";
import ChatLogView from "../../chat/ChatLogView.vue";
import UiIcon from "../../UiIcon.vue";
import { jukeboxClient } from "../../../shared/ws.ts";
import { useJukeChanMood } from "../../../shared/useJukeChanMood.ts";

const props = defineProps<{
  activeTab: "none" | "queue" | "catalog" | "stage" | "lyrics" | "games" | "chat";
  status: string;
  myRole: MemberRole;
  isHost?: boolean;
  isDjOrHost: boolean;
  vibeCheck?: VibeCheckState | null;
  hasVibeCheckVoted?: boolean;
  nickname: string;
  activeListeners: number;
  headphoneCount: number;
  nowPlaying: QueueTrack | null;
  isPlaying: boolean;
  karaokeEnabled: boolean;
  karaokeLevel: number;
  volume: number;
  currentTime: number;
  duration: number;
  isFavorite: boolean;
  isTunedIn: boolean;
  isMuted: boolean;
  personalVolume: number;
  isNormalized?: boolean;
  syncStatus: HeadphoneSyncStatus;
  driftMs: number;
  allowRemoteAudio: boolean;
  queue: QueueTrack[];
  currentClientId: string;
  prefillSearchQuery: string;
  prefillCatalogSection?: CatalogLibrarySection;
  triviaState?: TriviaGameState | null;
  showOsuMode?: boolean;
}>();

const emit = defineEmits<{
  (e: "selectTab", tab: "none" | "queue" | "catalog" | "stage" | "lyrics" | "games" | "chat"): void;
  (e: "openPasscodeModal"): void;
  (e: "updateNickname", nickname: string): void;
  (e: "toggleFavorite"): void;
  (e: "seek", time: number): void;
  (e: "lockedSeekClick"): void;
  (e: "togglePlay"): void;
  (e: "skip"): void;
  (e: "toggleVibeCheck"): void;
  (e: "toggleKaraoke"): void;
  (e: "setKaraokeLevel", level: number): void;
  (e: "updateVolume", val: number): void;
  (e: "tuneIn"): void;
  (e: "tuneOut"): void;
  (e: "toggleMute"): void;
  (e: "setPersonalVolume", vol: number): void;
  (e: "toggleNormalization"): void;
  (e: "openCatalog", query?: string, section?: CatalogLibrarySection): void;
  (e: "upvote", queueId: string): void;
  (e: "removeVote", queueId: string): void;
  (e: "removeTrack", queueId: string): void;
  (e: "openRhythmModal"): void;
  (e: "openLeaderboardModal"): void;
  (e: "openTriviaModal"): void;
  (e: "openLyricBombModal"): void;
  (e: "openBeatSprinterModal"): void;
  (e: "openGameHub"): void;
  (e: "openMembers"): void;
}>();

const {
  onTabSwitch,
  onTrackRequested,
  onTrackUpvoted,
  onKaraokeToggled,
} = useJukeChanMood();

type MobileTab = "queue" | "catalog" | "stage" | "lyrics" | "chat" | "games";
const currentTab = ref<MobileTab>(
  props.activeTab === "none" ? "stage" : (props.activeTab as MobileTab) || "queue"
);

watch(
  () => props.prefillSearchQuery,
  (newQ) => {
    if (newQ) {
      currentTab.value = "catalog";
    }
  }
);

watch(
  () => props.activeTab,
  (tab) => {
    if (tab === "none") {
      currentTab.value = "stage";
    } else if (tab) {
      currentTab.value = tab as MobileTab;
      if (tab === "chat") {
        jukeboxClient.resetUnreadChatCount();
      }
    }
  }
);

function selectMobileTab(tab: MobileTab) {
  currentTab.value = tab;
  if (tab === "chat") {
    jukeboxClient.resetUnreadChatCount();
  } else if (tab === "queue" || tab === "catalog" || tab === "lyrics") {
    onTabSwitch(tab);
  }
  emit("selectTab", tab);
}

function handleTrackRequested(track: { title: string }) {
  onTrackRequested(track.title);
}

function handleUpvote(queueId: string) {
  const item = props.queue.find((q) => q.queueId === queueId);
  onTrackUpvoted(item?.title);
  emit("upvote", queueId);
}

function handleToggleKaraoke() {
  onKaraokeToggled(!props.karaokeEnabled);
  emit("toggleKaraoke");
}

function onExternalOpenChat() {
  selectMobileTab("chat");
}

onMounted(() => {
  if (typeof window !== "undefined") {
    window.addEventListener("open-jukebox-chat", onExternalOpenChat);
  }
});

onBeforeUnmount(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("open-jukebox-chat", onExternalOpenChat);
  }
});

const progressPercent = computed(() => {
  if (!props.duration || props.duration <= 0) return 0;
  return Math.min(100, Math.max(0, (props.currentTime / props.duration) * 100));
});

const canDirectSkip = computed(() => {
  if (props.isHost) return true;
  if (props.myRole !== "dj" || !props.nowPlaying) return false;
  const ownerId = props.nowPlaying.requestedByClientId || props.nowPlaying.voters?.[0]?.clientId;
  const isAuto = ownerId === "auto-dj" || props.nowPlaying.requestedBy === "Auto-DJ 🎧";
  return isAuto || (Boolean(ownerId) && ownerId === props.currentClientId);
});
</script>

<template>
  <div class="client-mobile-layout flex flex-col gap-2.5 min-h-[100dvh] pb-28 select-none">
    <!-- Mobile Broadcast Top Header -->
    <MobileHeader
      :status="status"
      :myRole="myRole"
      :nickname="nickname"
      :activeListeners="activeListeners"
      :headphoneCount="headphoneCount"
      :queueCount="queue.length"
      @openPasscodeModal="emit('openPasscodeModal')"
      @updateNickname="emit('updateNickname', $event)"
      @openChat="selectMobileTab('chat')"
      @openGameHub="selectMobileTab('games')"
      @openMembers="emit('openMembers')"
    />

    <!-- Persistent Compact Now-Playing Mini Deck (Visible when NOT on Stage tab) -->
    <div
      v-if="currentTab !== 'stage'"
      class="bg-[#11141d] border-2 border-white/18 rounded-xl p-2.5 flex flex-col gap-2 shadow-[4px_4px_0px_#000] shrink-0"
    >
      <div class="flex items-center gap-2.5 min-w-0">
        <!-- Tap Artwork to Jump to Full Juke-chan Stage -->
        <button
          type="button"
          class="relative w-10 h-10 rounded-lg overflow-hidden bg-[#090b10] border border-[#d4ff00]/60 shrink-0 cursor-pointer active:scale-95"
          title="Open Juke-chan Stage & Full Player"
          @click="selectMobileTab('stage')"
        >
          <img
            v-if="nowPlaying?.thumbnail"
            :src="nowPlaying.thumbnail"
            :alt="nowPlaying.title"
            class="w-full h-full object-cover"
          />
          <div v-else class="w-full h-full flex items-center justify-center text-[#d4ff00]">
            <UiIcon name="disc" :size="18" />
          </div>
          <span
            v-if="isPlaying"
            class="absolute bottom-0.5 right-0.5 w-2 h-2 rounded-full bg-[#d4ff00] animate-pulse"
          ></span>
        </button>

        <!-- Track Info -->
        <div
          class="flex-1 min-w-0 flex flex-col cursor-pointer"
          @click="selectMobileTab('stage')"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="px-1 py-0.2 rounded text-[8px] font-mono font-bold bg-[#ff3366] text-white uppercase shrink-0">
              {{ isPlaying ? "LIVE" : "IDLE" }}
            </span>
            <span class="font-display text-xs font-bold text-white truncate">
              {{ nowPlaying ? nowPlaying.title : "Radio Standby" }}
            </span>
          </div>
          <span class="text-[10px] text-[#00f0ff] truncate">
            {{ nowPlaying?.artist || "Tap to open Stage & Juke-chan" }}
          </span>
        </div>

        <!-- 1-Tap Anonymous Vibe Check Button -->
        <button
          v-if="nowPlaying && myRole !== 'listener'"
          type="button"
          class="h-8 px-2 rounded-lg border font-mono font-bold text-[10px] uppercase flex items-center gap-1 shrink-0 cursor-pointer active:scale-95"
          :class="
            hasVibeCheckVoted
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#00f0ff] border-[#00f0ff]/40'
          "
          title="Vibe Check Anonim (vote ganti lagu)"
          @click="emit('toggleVibeCheck')"
        >
          <UiIcon name="zap" :size="11" />
          <span>{{ vibeCheck?.voteCount ?? 0 }}/{{ vibeCheck?.requiredVotes ?? 2 }}</span>
        </button>

        <!-- 1-Tap Headphone Tune-In Button -->
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border font-display font-bold text-[10px] uppercase flex items-center gap-1 shrink-0 cursor-pointer active:scale-95"
          :class="
            isTunedIn
              ? 'bg-[#d4ff00] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#00f0ff] border-[#00f0ff]/40'
          "
          @click="isTunedIn ? emit('tuneOut') : emit('tuneIn')"
        >
          <UiIcon name="headphones" :size="12" />
          <span>{{ isTunedIn ? "ON" : "TUNE" }}</span>
        </button>

        <!-- Expand Stage Button -->
        <button
          type="button"
          class="h-8 px-2 rounded-lg bg-[#161a25] border border-white/20 text-white font-display font-bold text-[10px] uppercase flex items-center gap-1 shrink-0 cursor-pointer active:scale-95"
          @click="selectMobileTab('stage')"
        >
          <UiIcon name="tv" :size="12" />
        </button>
      </div>

      <!-- Micro Progress Strip -->
      <div class="h-1 w-full bg-[#090b10] rounded-full overflow-hidden">
        <div
          class="h-full bg-gradient-to-r from-[#d4ff00] to-[#00f0ff] transition-all duration-200"
          :style="{ width: `${progressPercent}%` }"
        ></div>
      </div>
    </div>

    <!-- IN-PLACE APP-NATIVE WORKSPACE VIEWPORT -->
    <main class="flex-1 min-h-0 flex flex-col">
      <!-- TAB 1: QUEUE (Default Home) -->
      <div v-if="currentTab === 'queue'" class="flex flex-col gap-3">
        <MobileQueueSection
          :queue="queue"
          :nickname="nickname"
          :activeListeners="activeListeners"
          :headphoneCount="headphoneCount"
          :myRole="myRole"
          :currentClientId="currentClientId"
          @openCatalog="emit('openCatalog', $event, 'discover'); selectMobileTab('catalog')"
          @openCatalogSection="emit('openCatalog', '', $event); selectMobileTab('catalog')"
          @upvote="handleUpvote"
          @removeVote="emit('removeVote', $event)"
          @removeTrack="emit('removeTrack', $event)"
        />
      </div>

      <!-- TAB 2: CATALOG -->
      <div v-else-if="currentTab === 'catalog'" class="flex flex-col">
        <CatalogView
          :nickname="nickname"
          :nowPlaying="nowPlaying"
          :initialQuery="prefillSearchQuery"
          :initialSection="prefillCatalogSection"
          @requestTrack="handleTrackRequested"
        />
      </div>

      <!-- TAB 3: FULL JUKE-CHAN STAGE & CONTROLS -->
      <div v-else-if="currentTab === 'stage'" class="flex flex-col gap-3">
        <JukeChanStage
          :track="nowPlaying"
          :isPlaying="isPlaying"
          :compact="false"
          :fullScreen="false"
          :interactive="true"
        />

        <PersonaNowPlayingGauge
          :track="nowPlaying"
          :isPlaying="isPlaying"
          :isHost="isHost"
          :isDjOrHost="isDjOrHost"
          :userRole="myRole"
          :currentClientId="currentClientId"
          :vibeCheck="vibeCheck"
          :hasVibeCheckVoted="hasVibeCheckVoted"
          :karaokeEnabled="karaokeEnabled"
          :karaokeLevel="karaokeLevel"
          :volume="volume"
          :currentTime="currentTime"
          :duration="duration"
          :isFavorite="isFavorite"
          :isTunedIn="isTunedIn"
          :isMuted="isMuted"
          :personalVolume="personalVolume"
          :isNormalized="isNormalized"
          :syncStatus="syncStatus"
          :driftMs="driftMs"
          :allowRemoteAudio="allowRemoteAudio"
          @toggleFavorite="emit('toggleFavorite')"
          @openLyrics="selectMobileTab('lyrics')"
          @seek="emit('seek', $event)"
          @lockedSeekClick="emit('lockedSeekClick')"
          @togglePlay="emit('togglePlay')"
          @skip="emit('skip')"
          @toggleVibeCheck="emit('toggleVibeCheck')"
          @toggleKaraoke="handleToggleKaraoke"
          @setKaraokeLevel="emit('setKaraokeLevel', $event)"
          @updateVolume="emit('updateVolume', $event)"
          @tuneIn="emit('tuneIn')"
          @tuneOut="emit('tuneOut')"
          @toggleMute="emit('toggleMute')"
          @setPersonalVolume="emit('setPersonalVolume', $event)"
          @toggleNormalization="emit('toggleNormalization')"
        />

        <MobileDjDeck
          v-if="isDjOrHost && nowPlaying"
          :isPlaying="isPlaying"
          :karaokeEnabled="karaokeEnabled"
          :karaokeLevel="karaokeLevel"
          :volume="volume"
          :canDirectSkip="canDirectSkip"
          :vibeCheck="vibeCheck"
          :hasVibeCheckVoted="hasVibeCheckVoted"
          @togglePlay="emit('togglePlay')"
          @skip="emit('skip')"
          @toggleKaraoke="handleToggleKaraoke"
          @setKaraokeLevel="emit('setKaraokeLevel', $event)"
          @updateVolume="emit('updateVolume', $event)"
        />

        <ReactionDock :compact="true" class="w-full" @openChat="selectMobileTab('chat')" />
      </div>

      <!-- TAB 4: LYRICS -->
      <div v-else-if="currentTab === 'lyrics'" class="flex flex-col h-[calc(100dvh-14.5rem)] min-h-[380px]">
        <LyricsView
          class="flex-1 min-h-0 h-full"
          :track="nowPlaying"
          :currentTime="currentTime"
          :duration="duration"
          :isPlaying="isPlaying"
          :canSeek="Boolean(isHost)"
          :karaokeEnabled="karaokeEnabled"
          :karaokeLevel="karaokeLevel"
          @seek="emit('seek', $event)"
          @back="selectMobileTab('queue')"
        />
      </div>

      <!-- TAB 5: CHAT & LOG -->
      <div v-else-if="currentTab === 'chat'" class="flex flex-col h-[calc(100dvh-14.5rem)] min-h-[380px] rounded-xl overflow-hidden border-2 border-white/18">
        <ChatLogView
          class="flex-1 min-h-0 h-full"
          :currentClientId="currentClientId"
          :myRole="myRole"
          :nickname="nickname"
        />
      </div>

      <!-- TAB 6: ARCADE GAMES -->
      <div v-else-if="currentTab === 'games'" class="flex flex-col">
        <PersonaGameCatalogView
          :isDjOrHost="isDjOrHost"
          :triviaState="triviaState"
          :showOsuMode="showOsuMode ?? true"
          @openTrivia="emit('openTriviaModal')"
          @openLyricBomb="emit('openLyricBombModal')"
          @openBeatSprinter="emit('openBeatSprinterModal')"
          @openRhythm="emit('openRhythmModal')"
          @openLeaderboard="emit('openLeaderboardModal')"
        />
      </div>
    </main>

    <!-- DOCKED APP-NATIVE BOTTOM NAVIGATION BAR -->
    <nav
      aria-label="Mobile Navigation"
      class="fixed inset-x-2 z-40 bg-[#11141d]/95 border-2 border-white/20 rounded-xl p-1.5 shadow-[5px_5px_0px_#000000] flex items-center justify-between gap-1 backdrop-blur-md"
      style="bottom: calc(0.5rem + env(safe-area-inset-bottom, 0px));"
    >
      <!-- Queue -->
      <button
        type="button"
        class="flex-1 min-h-[48px] rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer active:scale-95"
        :class="[
          currentTab === 'queue'
            ? 'bg-[#d4ff00] text-[#090b10] border-white'
            : 'bg-[#161a25] text-[#9ba3b8] border-white/10 hover:text-white',
        ]"
        @click="selectMobileTab('queue')"
      >
        <UiIcon name="list-music" :size="15" />
        <span>QUEUE ({{ queue.length }})</span>
      </button>

      <!-- Catalog -->
      <button
        type="button"
        class="flex-1 min-h-[48px] rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer active:scale-95"
        :class="[
          currentTab === 'catalog'
            ? 'bg-[#00f0ff] text-[#090b10] border-white'
            : 'bg-[#161a25] text-[#9ba3b8] border-white/10 hover:text-white',
        ]"
        @click="selectMobileTab('catalog')"
      >
        <UiIcon name="search" :size="15" />
        <span>CATALOG</span>
      </button>

      <!-- Stage -->
      <button
        type="button"
        class="flex-1 min-h-[48px] rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer active:scale-95"
        :class="[
          currentTab === 'stage'
            ? 'bg-[#d4ff00] text-[#090b10] border-white'
            : 'bg-[#161a25] text-[#9ba3b8] border-white/10 hover:text-white',
        ]"
        @click="selectMobileTab('stage')"
      >
        <UiIcon name="radio" :size="15" />
        <span>STAGE</span>
      </button>

      <!-- Lyrics -->
      <button
        type="button"
        class="flex-1 min-h-[48px] rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer active:scale-95"
        :class="[
          currentTab === 'lyrics'
            ? 'bg-[#d4ff00] text-[#090b10] border-white'
            : 'bg-[#161a25] text-[#9ba3b8] border-white/10 hover:text-white',
        ]"
        @click="selectMobileTab('lyrics')"
      >
        <UiIcon name="mic" :size="15" />
        <span>LYRICS</span>
      </button>

      <!-- Chat -->
      <button
        type="button"
        class="flex-1 min-h-[48px] rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer active:scale-95 relative"
        :class="[
          currentTab === 'chat'
            ? 'bg-[#00f0ff] text-[#090b10] border-white'
            : jukeboxClient.unreadChatCount.value > 0
            ? 'bg-[#ff3366] text-white border-white animate-pulse'
            : 'bg-[#161a25] text-[#9ba3b8] border-white/10 hover:text-white',
        ]"
        @click="selectMobileTab('chat')"
      >
        <UiIcon name="message-square" :size="15" />
        <span>CHAT</span>
        <span
          v-if="jukeboxClient.unreadChatCount.value > 0"
          class="absolute -top-1.5 -right-1 px-1.5 py-0.5 rounded-full bg-white text-[#ff3366] font-mono font-bold text-[9px] border border-[#ff3366] leading-none"
        >
          {{ jukeboxClient.unreadChatCount.value > 99 ? '99+' : jukeboxClient.unreadChatCount.value }}
        </span>
      </button>
    </nav>

    <!-- Reaction Stream Overlay -->
    <ReactionOverlay
      positionClass="bottom-[4.75rem] right-2"
      :compact="true"
      :currentClientId="currentClientId"
      :isChatOpen="currentTab === 'chat'"
      @openChat="selectMobileTab('chat')"
    />
  </div>
</template>
