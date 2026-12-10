<script setup lang="ts">
import { computed } from "vue";
import type { MemberRole, QueueTrack, VibeCheckState } from "../../shared/types.ts";
import type { HeadphoneSyncStatus } from "../../shared/useHeadphoneAudio.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  track: QueueTrack | null;
  isPlaying: boolean;
  isDjOrHost: boolean;
  isHost?: boolean;
  userRole?: MemberRole;
  currentClientId?: string;
  vibeCheck?: VibeCheckState | null;
  hasVibeCheckVoted?: boolean;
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
  syncStatus?: HeadphoneSyncStatus;
  driftMs?: number;
  allowRemoteAudio?: boolean;
  hideHeadphoneToggle?: boolean;
}>();

const emit = defineEmits<{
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
}>();

const canSeekAndVolume = computed(() => Boolean(props.isHost));

const canDirectSkip = computed(() => {
  if (props.isHost) return true;
  if (props.userRole !== "dj" || !props.track) return false;
  const ownerId = props.track.requestedByClientId || props.track.voters?.[0]?.clientId;
  const isAuto = ownerId === "auto-dj" || props.track.requestedBy === "Auto-DJ 🎧";
  return isAuto || (Boolean(ownerId) && ownerId === props.currentClientId);
});

const canVibeCheck = computed(() => {
  return Boolean(props.track && props.userRole !== "listener");
});

const displayArtist = computed(() => {
  const a = props.track?.artist;
  if (!a || /^\d+:\d{2}(:\d{2})?$/.test(a.trim())) {
    const t = props.track?.title || "";
    if (t.includes(" - ")) {
      const parts = t.split(" - ");
      return parts[0].trim();
    }
    return "Office Jukebox";
  }
  return a;
});

const progressPercent = computed(() => {
  if (!props.duration || props.duration <= 0) return 0;
  return Math.min(100, Math.max(0, (props.currentTime / props.duration) * 100));
});

function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return "00:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function handleProgressClick(e: MouseEvent) {
  if (!canSeekAndVolume.value) {
    emit("lockedSeekClick");
    return;
  }
  const target = e.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const ratio = Math.max(0, Math.min(1, clickX / rect.width));
  emit("seek", ratio * (props.duration || 1));
}

function handleVolumeClick(e: MouseEvent) {
  if (!canSeekAndVolume.value) return;
  const target = e.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const ratio = Math.max(0, Math.min(1, clickX / rect.width));
  emit("updateVolume", Math.round(ratio * 100));
}
</script>

<template>
  <div class="zz-telemetry-deck relative z-20 bg-[#11141d] border-2 border-white/18 rounded-xl p-3.5 sm:p-4 flex flex-col gap-3 shadow-[5px_5px_0px_#000000] select-none">
    <!-- Top Now Playing Track Row -->
    <div class="flex items-center gap-3 min-w-0">
      <div class="relative w-12 h-12 rounded-lg overflow-hidden bg-[#090b10] border border-white/20 shrink-0">
        <img
          v-if="track?.thumbnail"
          :src="track.thumbnail"
          :alt="track.title"
          class="w-full h-full object-cover"
        />
        <div v-else class="w-full h-full flex items-center justify-center text-[#6c748a]">
          <UiIcon name="disc" :size="22" />
        </div>
        <span
          v-if="isPlaying"
          class="absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-[#d4ff00] border border-[#090b10] animate-pulse"
        ></span>
      </div>

      <div class="flex-1 min-w-0 flex flex-col gap-0.5">
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase tracking-wider shrink-0"
            :class="isPlaying ? 'bg-[#ff3366] text-white' : 'bg-[#161a25] text-[#9ba3b8] border border-white/15'"
          >
            {{ isPlaying ? "ON AIR" : "STANDBY" }}
          </span>
          <h3 class="font-display text-sm sm:text-base font-bold text-white truncate" :title="track?.title">
            {{ track ? track.title : "RADIO SILENCE // QUEUE A TRACK" }}
          </h3>
        </div>

        <div class="flex items-center gap-2 text-xs text-[#9ba3b8] truncate">
          <span class="text-[#00f0ff] font-semibold truncate">{{ displayArtist }}</span>
          <span v-if="track?.requestedBy" class="text-[10px] font-mono text-[#9ba3b8] shrink-0">
            • REQ: {{ track.requestedBy }}
          </span>
        </div>
      </div>

      <!-- Silent Disco Headphone Toggle (Client) -->
      <div v-if="!hideHeadphoneToggle" class="shrink-0">
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border font-display text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
          :class="[
            isTunedIn
              ? 'bg-[#d4ff00] text-[#090b10] border-white shadow-[2px_2px_0px_#000]'
              : allowRemoteAudio === false
              ? 'bg-[#161a25] text-[#6c748a] border-white/10'
              : 'bg-[#161a25] text-[#00f0ff] border-[#00f0ff]/40 hover:border-[#00f0ff]',
          ]"
          :title="isTunedIn ? 'Disconnect headphone stream' : 'Listen via personal headphones (Silent Disco)'"
          @click="isTunedIn ? emit('tuneOut') : emit('tuneIn')"
        >
          <UiIcon name="headphones" :size="13" />
          <span class="hidden sm:inline">{{ isTunedIn ? "TUNED IN" : "TUNE IN" }}</span>
        </button>
      </div>
    </div>

    <!-- Active Headphone Personal Controls (when Tuned In on desktop/stage) -->
    <div
      v-if="!hideHeadphoneToggle && isTunedIn"
      class="flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#d4ff00]/35 text-xs"
    >
      <div class="flex items-center gap-2 min-w-0">
        <span class="w-2 h-2 rounded-full bg-[#10b981] animate-pulse shrink-0"></span>
        <span class="font-mono text-[10px] font-bold text-[#d4ff00] uppercase truncate">
          HEADPHONE SYNC {{ driftMs ? `(${Math.abs(driftMs)}ms)` : "OK" }}
        </span>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="px-1.5 py-0.5 rounded border font-mono text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer active:scale-95"
          :class="
            isNormalized
              ? 'bg-[#10b981] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
          "
          title="Toggle personal volume normalization (balances quiet and loud songs)"
          @click="emit('toggleNormalization')"
        >
          NORM {{ isNormalized ? "ON" : "OFF" }}
        </button>
        <button
          type="button"
          class="text-[#9ba3b8] hover:text-white cursor-pointer"
          :title="isMuted ? 'Unmute personal' : 'Mute personal'"
          @click="emit('toggleMute')"
        >
          <UiIcon :name="isMuted ? 'volume-x' : 'volume-2'" :size="13" />
        </button>
        <input
          type="range"
          min="0"
          max="100"
          :value="isMuted ? 0 : personalVolume"
          class="w-20 accent-[#d4ff00] cursor-pointer h-1.5"
          @input="(e) => emit('setPersonalVolume', Number((e.target as HTMLInputElement).value))"
        />
        <span class="font-mono text-[10px] tabular-nums text-white w-8 text-right">
          {{ isMuted ? "0%" : `${personalVolume}%` }}
        </span>
      </div>
    </div>

    <!-- Active Vocal Cut Level Slider (inline when Karaoke Mode is enabled) -->
    <div
      v-if="karaokeEnabled"
      class="flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#ff3366]/45 text-xs"
    >
      <div class="flex items-center gap-2 shrink-0">
        <span class="w-2 h-2 rounded-full bg-[#ff3366] animate-pulse shrink-0"></span>
        <span class="font-mono text-[10px] font-bold text-[#ff3366] uppercase">
          VOCAL CUT
        </span>
      </div>
      <div class="flex items-center gap-2 flex-1 justify-end min-w-0">
        <input
          type="range"
          min="0"
          max="100"
          step="5"
          :value="karaokeLevel"
          aria-label="Vocal cut reduction level"
          class="flex-1 max-w-[160px] accent-[#ff3366] cursor-pointer h-1.5"
          @input="(e) => emit('setKaraokeLevel', Number((e.target as HTMLInputElement).value))"
        />
        <span class="font-mono text-[10px] tabular-nums text-[#ff3366] font-bold w-8 text-right">
          {{ karaokeLevel }}%
        </span>
      </div>
    </div>

    <!-- Audio Progress Telemetry Seeker -->
    <div class="flex flex-col gap-1">
      <div class="flex items-center justify-between text-[11px] font-mono">
        <span class="text-[#9ba3b8] uppercase tracking-wider font-semibold flex items-center gap-1">
          <span>PLAYBACK</span>
          <UiIcon v-if="!canSeekAndVolume" name="lock" :size="10" class="text-[#6c748a]" />
        </span>
        <span class="text-[#d4ff00] font-bold tabular-nums">
          {{ formatTime(currentTime) }} / {{ formatTime(duration) }}
        </span>
      </div>

      <div
        class="h-2.5 bg-[#090b10] border rounded-full overflow-hidden relative group"
        :class="canSeekAndVolume ? 'border-white/25 cursor-pointer hover:border-[#d4ff00]' : 'border-white/10 cursor-default'"
        :title="canSeekAndVolume ? 'Click to seek playback' : 'Seek timeline is controlled by Host'"
        @click="handleProgressClick"
      >
        <div
          class="h-full bg-gradient-to-r from-[#d4ff00] to-[#00f0ff] transition-all duration-150 relative rounded-full"
          :style="{ width: `${progressPercent}%` }"
        ></div>
      </div>
    </div>

    <!-- Master Volume + Optional Visualizer Slot -->
    <div class="flex items-center gap-3">
      <div class="flex-1 flex flex-col gap-1">
        <div class="flex items-center justify-between text-[10px] font-mono">
          <span class="text-[#9ba3b8] uppercase tracking-wider font-semibold flex items-center gap-1">
            <span>MASTER VOLUME</span>
            <UiIcon v-if="!canSeekAndVolume" name="lock" :size="9" class="text-[#6c748a]" />
          </span>
          <span class="text-[#00f0ff] font-bold tabular-nums">{{ volume }}%</span>
        </div>
        <div
          class="h-2 bg-[#090b10] border rounded-full overflow-hidden"
          :class="canSeekAndVolume ? 'border-white/20 cursor-pointer hover:border-[#00f0ff]' : 'border-white/10 cursor-default'"
          :title="canSeekAndVolume ? 'Click to adjust Master Volume' : 'Speaker volume is controlled by Host'"
          @click="handleVolumeClick"
        >
          <div
            class="h-full bg-[#00f0ff] transition-all duration-150 rounded-full"
            :style="{ width: `${volume}%` }"
          ></div>
        </div>
      </div>
    </div>

    <slot name="visualizer" />

    <!-- Transport Controls Row -->
    <div class="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
      <div class="flex items-center gap-1.5 sm:gap-2 flex-wrap">
        <!-- Play / Pause -->
        <button
          type="button"
          class="h-8 px-3 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          :class="[
            isPlaying
              ? 'bg-[#ff3366] text-white border-white'
              : 'bg-[#d4ff00] text-[#090b10] border-white',
          ]"
          :title="isDjOrHost ? (isPlaying ? 'Pause' : 'Play') : 'Only the DJ or Host can control playback'"
          :aria-label="isPlaying ? 'Pause playback' : 'Start playback'"
          @click="emit('togglePlay')"
        >
          <UiIcon :name="isPlaying ? 'pause' : 'play'" :size="13" />
          <span>{{ isPlaying ? "PAUSE" : "PLAY" }}</span>
        </button>

        <!-- Direct Skip (Host always; DJ only for own track or Auto-DJ) -->
        <template v-if="canDirectSkip">
          <button
            type="button"
            class="h-8 px-2.5 bg-[#161a25] hover:bg-[#1e2433] border border-white/25 hover:border-white text-white rounded-lg font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
            :title="isHost ? 'Skip track (Host)' : 'Skip your track / Auto-DJ'"
            aria-label="Skip to next track"
            @click="emit('skip')"
          >
            <UiIcon name="skip-forward" :size="12" />
            <span>SKIP</span>
          </button>

          <!-- Read-only crowd Vibe Check telemetry when coworkers have voted -->
          <span
            v-if="(vibeCheck?.voteCount ?? 0) > 0"
            class="h-8 px-2 rounded-lg bg-[#090b10] border border-[#00f0ff]/35 text-[#00f0ff] font-mono text-[10px] font-bold uppercase flex items-center gap-1 tabular-nums"
            title="Active crowd Vibe Check skip votes"
          >
            <UiIcon name="zap" :size="11" />
            <span>VIBE {{ vibeCheck?.voteCount ?? 0 }}/{{ vibeCheck?.requiredVotes ?? 2 }}</span>
          </span>
        </template>

        <!-- Anonymous Crowd Vibe Check (Vote-to-Skip for non-direct-skippers) -->
        <button
          v-else-if="canVibeCheck"
          type="button"
          class="h-8 px-2.5 rounded-lg border font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          :class="[
            hasVibeCheckVoted
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#00f0ff] border-[#00f0ff]/40 hover:border-[#00f0ff] hover:text-white',
          ]"
          title="Anonymous Vibe Check — click to vote or unvote to skip this track"
          aria-label="Vote to skip track anonymously"
          @click="emit('toggleVibeCheck')"
        >
          <UiIcon name="zap" :size="12" />
          <span class="hidden sm:inline">{{ hasVibeCheckVoted ? "VOTED" : "VIBE SKIP" }}</span>
          <span class="font-mono text-[10px] font-black tabular-nums px-1 py-0.2 rounded bg-black/25">
            {{ vibeCheck?.voteCount ?? 0 }}/{{ vibeCheck?.requiredVotes ?? 2 }}
          </span>
        </button>

        <!-- Vocal Cut -->
        <button
          type="button"
          class="h-8 px-2.5 rounded-lg border font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          :class="[
            karaokeEnabled
              ? 'bg-[#ff3366] text-white border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/20 hover:text-white hover:border-white/40',
          ]"
          title="Karaoke Mode (Vocal Reducer)"
          aria-label="Toggle karaoke vocal cut"
          @click="emit('toggleKaraoke')"
        >
          <UiIcon name="mic" :size="12" />
          <span class="hidden sm:inline">VOCAL</span>
        </button>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="h-8 w-8 rounded-lg border flex items-center justify-center transition-all cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          :class="[
            isFavorite
              ? 'bg-[#ffb800] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/20 hover:text-[#ffb800] hover:border-[#ffb800]/50',
          ]"
          :title="isFavorite ? 'Remove from Favorites' : 'Add to Favorites'"
          :aria-label="isFavorite ? 'Remove from Favorites' : 'Add to Favorites'"
          @click="emit('toggleFavorite')"
        >
          <UiIcon :name="isFavorite ? 'star-filled' : 'star'" :size="13" />
        </button>
      </div>
    </div>
  </div>
</template>
