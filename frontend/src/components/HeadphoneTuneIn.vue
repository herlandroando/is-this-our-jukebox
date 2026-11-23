<script setup lang="ts">
import { computed } from "vue";
import type { HeadphoneSyncStatus } from "../shared/useHeadphoneAudio.ts";
import UiIcon from "./UiIcon.vue";

const props = withDefaults(
  defineProps<{
    isTunedIn: boolean;
    isMuted: boolean;
    personalVolume: number;
    isNormalized?: boolean;
    syncStatus: HeadphoneSyncStatus;
    driftMs: number;
    hasTrack: boolean;
    isPlaying: boolean;
    compact?: boolean;
    allowRemoteAudio?: boolean;
  }>(),
  {
    isNormalized: false,
    compact: false,
    allowRemoteAudio: true,
  }
);

const emit = defineEmits<{
  (e: "tuneIn"): void;
  (e: "tuneOut"): void;
  (e: "toggleMute"): void;
  (e: "setVolume", volume: number): void;
  (e: "toggleNormalization"): void;
}>();

const statusColor = computed(() => {
  switch (props.syncStatus) {
    case "synced":
      return "text-emerald-400 bg-emerald-500/15 border-emerald-500/40";
    case "adjusting":
      return "text-amber-300 bg-amber-500/15 border-amber-500/40";
    case "connecting":
      return "text-[#00f0ff] bg-[#00f0ff]/15 border-[#00f0ff]/40";
    case "paused":
      return "text-slate-400 bg-white/10 border-white/15";
    case "error":
      return "text-rose-400 bg-rose-500/15 border-rose-500/40";
    default:
      return "text-slate-400 bg-white/10 border-white/15";
  }
});

const statusLabel = computed(() => {
  switch (props.syncStatus) {
    case "synced":
      return `Synced (${Math.abs(props.driftMs)}ms)`;
    case "adjusting":
      return "Re-aligning...";
    case "connecting":
      return "Buffering...";
    case "paused":
      return "Room Paused";
    case "error":
      return "Reconnecting...";
    default:
      return "Ready";
  }
});
</script>

<template>
  <!-- 1. COMPACT / MINI MODE (For floating persistent player or headers) -->
  <div
    v-if="compact"
    class="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#11141d]/95 border border-[#00f0ff]/35 shadow-lg backdrop-blur-md"
  >
    <div class="relative flex items-center justify-center text-[#00f0ff]">
      <UiIcon :name="isMuted ? 'volume-x' : 'headphones'" :size="15" />
      <span
        v-if="isTunedIn && isPlaying && !isMuted"
        class="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#d4ff00] animate-ping"
      ></span>
    </div>

    <div class="flex flex-col min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="text-xs font-bold text-[#00f0ff]">Headphones</span>
        <span class="text-[10px] font-mono px-1.5 py-0.2 rounded border" :class="statusColor">
          {{ statusLabel }}
        </span>
      </div>
    </div>

    <!-- Personal Mute Button -->
    <button
      class="w-7 h-7 rounded-lg bg-[#090b10] border flex items-center justify-center active:scale-90 transition-transform cursor-pointer ml-auto"
      :class="isMuted ? 'text-[#ffb800] border-[#ffb800]/50' : 'text-[#00f0ff] border-white/15 hover:text-white'"
      :title="isMuted ? 'Unmute Headphones' : 'Mute Headphones'"
      @click="emit('toggleMute')"
    >
      <UiIcon :name="isMuted ? 'volume-x' : 'volume-2'" :size="13" />
    </button>

    <!-- Mini Volume Slider -->
    <input
      type="range"
      min="0"
      max="100"
      :value="isMuted ? 0 : personalVolume"
      class="w-16 accent-[#00f0ff] cursor-pointer"
      :title="`Personal Volume: ${personalVolume}%`"
      @input="(e) => emit('setVolume', Number((e.target as HTMLInputElement).value))"
    />

    <!-- Disconnect / Leave -->
    <button
      class="w-6 h-6 rounded-lg bg-white/10 hover:bg-[#ff3366]/20 text-slate-400 hover:text-[#ff3366] flex items-center justify-center transition-all cursor-pointer"
      title="Stop listening on headphones"
      @click="emit('tuneOut')"
    >
      <UiIcon name="x" :size="12" />
    </button>
  </div>

  <!-- 2. FULL CARD MODE (For Now Playing section) -->
  <div v-else class="w-full">
    <!-- State A: Not Tuned In -> Invitation Banner -->
    <div
      v-if="!isTunedIn"
      class="group relative overflow-hidden p-3.5 sm:p-4 rounded-xl bg-[#161a25] border border-[#00f0ff]/30 hover:border-[#00f0ff]/60 transition-all duration-300 flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99]"
      @click="emit('tuneIn')"
    >
      <div class="flex items-center gap-3 min-w-0">
        <div
          class="w-10 h-10 rounded-xl bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform"
        >
          <UiIcon name="headphones" :size="20" :strokeWidth="2" />
        </div>
        <div class="flex flex-col min-w-0">
          <div class="flex items-center gap-1.5">
            <h4 class="text-xs sm:text-sm font-extrabold text-white tracking-tight">
              Listen on Headphones
            </h4>
            <span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold text-[#00f0ff] bg-[#00f0ff]/15 border border-[#00f0ff]/30">
              Silent Disco
            </span>
          </div>
          <p class="text-[11px] text-slate-400 truncate">
            Stream in real-time sync on your phone or laptop with personal volume.
          </p>
        </div>
      </div>

      <div
        v-if="allowRemoteAudio === false"
        class="px-3 py-1.5 rounded-lg bg-[#ffb800]/15 border border-[#ffb800]/35 text-[#ffb800] text-[11px] font-bold flex items-center gap-1.5 shrink-0"
        title="Host has paused remote headphone streaming to preserve internet bandwidth"
      >
        <UiIcon name="headphones" :size="12" />
        <span>Paused by Host</span>
      </div>
      <button
        v-else
        class="px-3.5 py-1.5 rounded-lg bg-[#00f0ff] hover:bg-white text-[#090b10] text-xs font-black shrink-0 active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
        @click.stop="emit('tuneIn')"
      >
        <span>Tune In</span>
        <UiIcon name="radio" :size="12" />
      </button>
    </div>

    <!-- State B: Tuned In -> Active Personal Audio Dock -->
    <div
      v-else
      class="relative overflow-hidden p-4 rounded-xl bg-[#161a25] border border-[#00f0ff]/40 flex flex-col gap-3 transition-all"
    >
      <!-- Top Row: Stream Status & Actions -->
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex items-center gap-2.5">
          <div class="relative w-8 h-8 rounded-lg bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] flex items-center justify-center shrink-0">
            <UiIcon :name="isMuted ? 'volume-x' : 'headphones'" :size="16" />
            <span
              v-if="isPlaying && !isMuted"
              class="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#d4ff00] animate-ping"
            ></span>
          </div>

          <div class="flex flex-col">
            <div class="flex items-center gap-1.5">
              <span class="text-xs font-extrabold text-white">Personal Stream Active</span>
              <span
                class="px-2 py-0.5 rounded text-[10px] font-mono font-bold border transition-colors"
                :class="statusColor"
              >
                {{ statusLabel }}
              </span>
            </div>
            <span class="text-[11px] text-slate-400">Independent audio for your headphones</span>
          </div>
        </div>

        <div class="flex items-center gap-1.5">
          <!-- Personal Volume Normalization -->
          <button
            class="px-2.5 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
            :class="isNormalized ? 'bg-[#10b981]/20 text-[#34d399] border-[#10b981]/50' : 'bg-[#090b10] text-slate-300 border-white/15 hover:text-white'"
            title="Toggle personal volume normalization (balances quiet and loud tracks)"
            @click="emit('toggleNormalization')"
          >
            <UiIcon name="sliders" :size="13" />
            <span>{{ isNormalized ? 'Norm ON' : 'Norm OFF' }}</span>
          </button>

          <!-- Personal Mute/Unmute -->
          <button
            class="px-2.5 py-1 rounded-lg bg-[#090b10] border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
            :class="isMuted ? 'text-[#ffb800] border-[#ffb800]/50' : 'text-slate-300 border-white/15 hover:text-white'"
            :title="isMuted ? 'Unmute personal headphones' : 'Mute personal headphones'"
            @click="emit('toggleMute')"
          >
            <UiIcon :name="isMuted ? 'volume-x' : 'volume-2'" :size="13" />
            <span>{{ isMuted ? 'Muted' : 'Mute' }}</span>
          </button>

          <!-- Disconnect Button -->
          <button
            class="px-2.5 py-1 rounded-lg bg-[#ff3366]/15 border border-[#ff3366]/35 text-xs font-semibold text-[#ff3366] hover:bg-[#ff3366] hover:text-white transition-all cursor-pointer flex items-center gap-1"
            title="Disconnect from headphone stream"
            @click="emit('tuneOut')"
          >
            <UiIcon name="x" :size="12" />
            <span>Leave</span>
          </button>
        </div>
      </div>

      <!-- Bottom Row: Personal Volume Control Slider & Quick Presets -->
      <div class="flex items-center justify-between gap-3 pt-2.5 border-t border-white/10 flex-wrap">
        <div class="flex items-center gap-2 flex-1 min-w-[200px]">
          <button
            class="text-slate-400 hover:text-white transition-colors cursor-pointer"
            :title="isMuted ? 'Unmute' : 'Mute'"
            @click="emit('toggleMute')"
          >
            <UiIcon :name="isMuted || personalVolume === 0 ? 'volume-x' : personalVolume > 50 ? 'volume-2' : 'volume-1'" :size="14" />
          </button>

          <input
            type="range"
            min="0"
            max="100"
            :value="isMuted ? 0 : personalVolume"
            class="flex-1 accent-[#00f0ff] cursor-pointer h-1.5 bg-white/10 rounded-lg"
            @input="(e) => emit('setVolume', Number((e.target as HTMLInputElement).value))"
          />

          <span class="text-xs font-mono font-bold tabular-nums text-[#00f0ff] w-10 text-right">
            {{ isMuted ? '0%' : `${personalVolume}%` }}
          </span>
        </div>

        <!-- Quick Volume Presets -->
        <div class="flex items-center gap-1">
          <button
            v-for="preset in [30, 60, 85, 100]"
            :key="preset"
            class="px-2 py-0.5 rounded text-[10px] font-mono font-medium border transition-all cursor-pointer"
            :class="!isMuted && personalVolume === preset ? 'bg-[#00f0ff] text-[#090b10] border-[#00f0ff] font-black' : 'bg-[#090b10] border-white/10 text-slate-400 hover:text-white'"
            @click="() => { if (isMuted) emit('toggleMute'); emit('setVolume', preset); }"
          >
            {{ preset }}%
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
