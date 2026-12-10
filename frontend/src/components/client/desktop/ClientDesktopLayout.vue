<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import type { MemberRole, QueueTrack, StatsTimeframe, TriviaGameState, VibeCheckState } from "../../../shared/types.ts";
import type { HeadphoneSyncStatus } from "../../../shared/useHeadphoneAudio.ts";
import DesktopHeader from "./DesktopHeader.vue";
import DesktopQueueSection from "./DesktopQueueSection.vue";
import CatalogView, { type CatalogLibrarySection } from "../../CatalogView.vue";
import LyricsView from "../../LyricsView.vue";
import UiIcon from "../../UiIcon.vue";
import ReactionDock from "../../ReactionDock.vue";
import ReactionOverlay from "../../ReactionOverlay.vue";
import JukeChanStage from "../../mascot/JukeChanStage.vue";
import PersonaCommandRibbon from "../../persona/PersonaCommandRibbon.vue";
import PersonaNowPlayingGauge from "../../persona/PersonaNowPlayingGauge.vue";
import PersonaOverlayPanel from "../../persona/PersonaOverlayPanel.vue";
import PersonaGameCatalogView from "../../persona/PersonaGameCatalogView.vue";
import ChatLogView from "../../chat/ChatLogView.vue";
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
  (e: "openChartsModal"): void;
  (e: "openWrapped", timeframe?: StatsTimeframe): void;
  (e: "openTriviaModal"): void;
  (e: "openLyricBombModal"): void;
  (e: "openBeatSprinterModal"): void;
  (e: "openMembers"): void;
}>();

const hasActiveArcadeGame = computed(() => {
  const t = props.triviaState?.status;
  const lb = jukeboxClient.lyricBombState.value?.status;
  const bs = jukeboxClient.beatSprinterState.value?.status;
  return Boolean((t && t !== "idle") || (lb && lb !== "idle") || (bs && bs !== "idle"));
});

const {
  onTabSwitch,
  onTrackRequested,
  onTrackUpvoted,
  onKaraokeToggled,
} = useJukeChanMood();

type OverlayType = "none" | "queue" | "catalog" | "lyrics" | "games" | "chat";
const activeOverlay = ref<OverlayType>(
  props.activeTab === "stage" ? "none" : (props.activeTab as OverlayType) || "queue"
);

watch(
  () => props.prefillSearchQuery,
  (newQ) => {
    if (newQ) {
      activeOverlay.value = "catalog";
    }
  }
);

watch(
  () => props.activeTab,
  (tab) => {
    if (tab === "stage" || tab === "none") {
      activeOverlay.value = "none";
    } else if (tab) {
      activeOverlay.value = tab;
      if (tab === "chat") {
        jukeboxClient.resetUnreadChatCount();
      }
    }
  }
);

function selectChannel(tab: OverlayType) {
  activeOverlay.value = tab;
  if (tab === "chat") {
    jukeboxClient.resetUnreadChatCount();
    onTabSwitch("queue");
  } else if (tab === "queue" || tab === "catalog" || tab === "lyrics") {
    onTabSwitch(tab);
  }
  emit("selectTab", tab);
}

function toggleStageFocus() {
  if (activeOverlay.value === "none") {
    selectChannel("queue");
  } else {
    selectChannel("none");
  }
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
  selectChannel("chat");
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
</script>

<template>
  <div class="client-desktop-layout flex flex-col gap-3 h-full max-h-full min-h-0 overflow-hidden select-none">
    <!-- Top Broadcast Header -->
    <DesktopHeader
      class="shrink-0"
      :status="status"
      :myRole="myRole"
      :nickname="nickname"
      :activeListeners="activeListeners"
      :headphoneCount="headphoneCount"
      :activeTab="activeTab"
      @openPasscodeModal="emit('openPasscodeModal')"
      @updateNickname="emit('updateNickname', $event)"
      @toggleStageFocus="toggleStageFocus"
      @openChartsModal="emit('openChartsModal')"
      @openMembers="emit('openMembers')"
    />

    <!-- Persistent Broadcast Console Grid -->
    <div class="flex-1 min-h-0 grid grid-cols-12 gap-4 items-stretch relative overflow-hidden">
      <!-- LEFT BROADCAST DECK: Juke-chan Stage + Persistent Now Playing + Reaction Dock -->
      <div
        class="transition-all duration-300 flex flex-col gap-3 h-full min-h-0 overflow-hidden"
        :class="activeOverlay === 'none' ? 'col-span-7 xl:col-span-8' : 'col-span-5 xl:col-span-5'"
      >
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

        <!-- Always-Visible Audio Telemetry & Headphone Deck -->
        <PersonaNowPlayingGauge
          class="shrink-0"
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
      </div>

      <!-- RIGHT WORKSPACE CONSOLE: Channel Tabs + Active Panel OR Stage Focus Info -->
      <div
        class="transition-all duration-300 flex flex-col gap-3 min-w-0 h-full min-h-0 overflow-hidden"
        :class="activeOverlay === 'none' ? 'col-span-5 xl:col-span-4' : 'col-span-7 xl:col-span-7'"
      >
        <!-- Horizontal Tactical Channel Bar -->
        <div class="zz-channel-dock shrink-0 flex flex-wrap items-center gap-1">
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
            shortcut="3"
            :compactTab="true"
            @click="selectChannel('lyrics')"
          />
          <PersonaCommandRibbon
            label="Arcade"
            icon="gamepad"
            color="red"
            :active="activeOverlay === 'games'"
            :liveDot="hasActiveArcadeGame"
            shortcut="4"
            :compactTab="true"
            @click="selectChannel('games')"
          />
          <PersonaCommandRibbon
            label="Chat"
            icon="message-square"
            color="cyan"
            :active="activeOverlay === 'chat'"
            :badge="jukeboxClient.unreadChatCount.value > 0 ? jukeboxClient.unreadChatCount.value : undefined"
            :badgeVariant="jukeboxClient.unreadChatCount.value > 0 ? 'alert' : 'default'"
            shortcut="5"
            :compactTab="true"
            @click="selectChannel('chat')"
          />
        </div>

        <!-- STAGE FOCUS STANDBY MODE -->
        <div v-if="activeOverlay === 'none'" class="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto pr-0.5">
          <!-- Room Reactions Dock -->
          <div class="bg-[#11141d] border-2 border-white/18 rounded-xl p-4 shadow-[4px_4px_0px_#000] shrink-0">
            <div class="flex items-center justify-between text-xs font-display font-bold uppercase text-white mb-2.5 pb-1.5 border-b border-white/10">
              <span class="flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full bg-[#ff3366]"></span>
                <span>ROOM EMOTES</span>
              </span>
              <span class="text-[10px] font-mono text-[#00f0ff]">1-TAP REACTION</span>
            </div>
            <ReactionDock class="w-full" />
          </div>

          <!-- Up Next Queue Preview -->
          <div class="bg-[#11141d] border-2 border-white/18 rounded-xl p-4 flex flex-col gap-2.5 shadow-[4px_4px_0px_#000] flex-1 min-h-0">
            <div class="flex items-center justify-between">
              <span class="font-display text-xs font-bold uppercase tracking-wider text-white">
                UP NEXT ({{ queue.length }})
              </span>
              <button
                type="button"
                class="text-[11px] font-display font-bold text-[#d4ff00] hover:underline uppercase cursor-pointer"
                @click="selectChannel('queue')"
              >
                OPEN FULL QUEUE →
              </button>
            </div>

            <div v-if="queue.length === 0" class="flex-1 flex flex-col items-center justify-center text-center py-6 gap-2 text-[#9ba3b8]">
              <UiIcon name="list-music" :size="24" class="text-[#6c748a]" />
              <p class="text-xs">Queue is empty. Open the Catalog to request a song!</p>
              <button type="button" class="btn-primary text-xs px-3.5 py-1.5 mt-1" @click="selectChannel('catalog')">
                BROWSE CATALOG
              </button>
            </div>

            <div v-else class="flex flex-col gap-2 overflow-y-auto pr-1">
              <div
                v-for="(item, idx) in queue.slice(0, 5)"
                :key="item.queueId"
                class="flex items-center gap-2.5 p-2 rounded-lg bg-[#161a25] border border-white/10"
              >
                <span class="font-mono text-xs font-bold text-[#d4ff00] w-5 text-center">#{{ idx + 1 }}</span>
                <img v-if="item.thumbnail" :src="item.thumbnail" alt="" class="w-8 h-8 rounded object-cover shrink-0" />
                <div class="flex-1 min-w-0">
                  <div class="text-xs font-semibold text-white truncate">{{ item.title }}</div>
                  <div class="text-[10px] text-[#9ba3b8] truncate">Req: {{ item.requestedBy }}</div>
                </div>
                <button
                  type="button"
                  class="px-2 py-1 rounded bg-[#090b10] hover:bg-[#d4ff00] hover:text-[#090b10] border border-white/15 font-mono text-[11px] font-bold text-[#00f0ff] transition-colors cursor-pointer"
                  @click="handleUpvote(item.queueId)"
                >
                  ▲ {{ item.votes }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- ACTIVE WORKSPACE PANEL -->
        <div v-else class="flex-1 min-h-0 flex flex-col overflow-hidden">
          <!-- 1. QUEUE -->
          <PersonaOverlayPanel
            v-if="activeOverlay === 'queue'"
            title="QUEUE // UP NEXT"
            subtitle="VOTED ROOM PLAYLIST"
            icon="list-music"
            color="lime"
            :badge="queue.length"
            class="h-full min-h-0"
          >
            <template #actions>
              <button
                v-if="queue.length > 0 && myRole !== 'listener'"
                type="button"
                class="h-8 px-2.5 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] border border-white font-display font-bold text-[11px] uppercase tracking-wider flex items-center gap-1 cursor-pointer active:scale-95 transition-all shadow-[2px_2px_0px_#000]"
                title="Request a song from the Catalog"
                @click="emit('openCatalog', '', 'discover'); selectChannel('catalog')"
              >
                <UiIcon name="plus" :size="12" :strokeWidth="2.5" />
                <span>Request</span>
              </button>
            </template>

            <div class="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
              <DesktopQueueSection
                class="flex-1 min-h-0 overflow-y-auto pr-1"
                :queue="queue"
                :nickname="nickname"
                :myRole="myRole"
                :currentClientId="currentClientId"
                @openCatalog="emit('openCatalog', $event, 'discover'); selectChannel('catalog')"
                @openCatalogSection="emit('openCatalog', '', $event); selectChannel('catalog')"
                @upvote="handleUpvote"
                @removeVote="emit('removeVote', $event)"
                @removeTrack="emit('removeTrack', $event)"
              />
              <div class="shrink-0 pt-2 border-t border-white/10">
                <ReactionDock class="w-full" />
              </div>
            </div>
          </PersonaOverlayPanel>

          <!-- 2. CATALOG -->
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
              :nickname="nickname"
              :nowPlaying="nowPlaying"
              :initialQuery="prefillSearchQuery"
              :initialSection="prefillCatalogSection"
              @requestTrack="handleTrackRequested"
            />
          </PersonaOverlayPanel>

          <!-- 3. LYRICS -->
          <PersonaOverlayPanel
            v-else-if="activeOverlay === 'lyrics'"
            title="LYRICS // VOCAL KARAOKE"
            subtitle="LIVE SYNCED LYRICS"
            icon="mic"
            color="lime"
            class="h-full min-h-0"
          >
            <LyricsView
              class="flex-1 min-h-0 h-full"
              :track="nowPlaying"
              :currentTime="currentTime"
              :duration="duration"
              :isPlaying="isPlaying"
              :canSeek="Boolean(isHost)"
              :karaokeEnabled="karaokeEnabled"
              :karaokeLevel="karaokeLevel"
              :hideTransportFooter="true"
              @seek="emit('seek', $event)"
            />
          </PersonaOverlayPanel>

          <!-- 4. GAMES ARCADE -->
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
              :isDjOrHost="isDjOrHost"
              :triviaState="triviaState"
              :showOsuMode="showOsuMode ?? true"
              @openTrivia="emit('openTriviaModal')"
              @openLyricBomb="emit('openLyricBombModal')"
              @openBeatSprinter="emit('openBeatSprinterModal')"
              @openRhythm="emit('openRhythmModal')"
              @openLeaderboard="emit('openLeaderboardModal')"
            />
          </PersonaOverlayPanel>

          <!-- 5. CHAT & ACTIVITY LOG -->
          <PersonaOverlayPanel
            v-else-if="activeOverlay === 'chat'"
            title="CHAT // ACTIVITY LOG"
            subtitle="ROOM CHAT & EVENT FEED"
            icon="message-square"
            color="cyan"
            class="h-full min-h-0"
            @close="toggleStageFocus"
          >
            <ChatLogView
              class="flex-1 min-h-0 h-full"
              :currentClientId="currentClientId"
              :myRole="myRole"
              :nickname="nickname"
              @openWrapped="emit('openWrapped', $event)"
            />
          </PersonaOverlayPanel>
        </div>
      </div>
    </div>

    <!-- Immersive Floating Reaction Stream -->
    <ReactionOverlay
      positionClass="bottom-8 right-8"
      :currentClientId="currentClientId"
      :isChatOpen="activeOverlay === 'chat'"
      @openChat="selectChannel('chat')"
    />
  </div>
</template>
