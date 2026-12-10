<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from "vue";
import type { ChatEphemeralVoiceMetadata } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  voice: ChatEphemeralVoiceMetadata;
  isOwn?: boolean;
  nowMs?: number;
}>();

const isPlaying = ref(false);
const currentTime = ref(0);
const totalDuration = ref(Math.max(0.3, props.voice.durationSec || 1));
const loadError = ref(false);

let audioEl: HTMLAudioElement | null = null;

const audioSrc = computed(() => props.voice.mediaUrl || props.voice.dataUrl || "");

const isExpired = computed(() => {
  if (!audioSrc.value || Boolean(props.voice.expired) || loadError.value) return true;
  if (typeof props.voice.expiresAt === "number") {
    const now = props.nowMs ?? Date.now();
    if (props.voice.expiresAt <= now) return true;
  }
  return false;
});

const ttlBadge = computed(() => {
  if (typeof props.voice.expiresAt !== "number") return "LIVE";
  const diffMs = props.voice.expiresAt - (props.nowMs ?? Date.now());
  if (diffMs <= 0) return "Expired";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "<1m left";
  if (mins < 60) return `${mins}m left`;
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 48) return `${hours}h left`;
  return `${Math.round(hours / 24)}d left`;
});

const bars = computed(() => {
  if (Array.isArray(props.voice.peaks) && props.voice.peaks.length > 0) {
    return props.voice.peaks;
  }
  return [24, 48, 72, 42, 85, 62, 34, 70, 92, 55, 40, 78, 66, 36, 58, 82, 46, 30];
});

const progressRatio = computed(() => {
  if (!totalDuration.value) return 0;
  return Math.max(0, Math.min(1, currentTime.value / totalDuration.value));
});

function formatSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function cleanupAudio() {
  if (audioEl) {
    audioEl.pause();
    audioEl.src = "";
    audioEl = null;
  }
  isPlaying.value = false;
}

watch(isExpired, (expired) => {
  if (expired) {
    cleanupAudio();
  }
});

function ensureAudio() {
  if (audioEl || !audioSrc.value) return;
  audioEl = new Audio(audioSrc.value);
  audioEl.addEventListener("loadedmetadata", () => {
    if (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      totalDuration.value = audioEl.duration;
    }
  });
  audioEl.addEventListener("timeupdate", () => {
    if (audioEl) {
      currentTime.value = audioEl.currentTime;
    }
  });
  audioEl.addEventListener("ended", () => {
    isPlaying.value = false;
    currentTime.value = 0;
  });
  audioEl.addEventListener("pause", () => {
    isPlaying.value = false;
  });
  audioEl.addEventListener("play", () => {
    isPlaying.value = true;
  });
  audioEl.addEventListener("error", () => {
    loadError.value = true;
    cleanupAudio();
  });
}

function togglePlay() {
  if (isExpired.value) return;
  ensureAudio();
  if (!audioEl) return;
  if (isPlaying.value) {
    audioEl.pause();
  } else {
    void audioEl.play().catch(() => {});
  }
}

function seekToBar(index: number) {
  if (isExpired.value) return;
  ensureAudio();
  if (!audioEl || !totalDuration.value) return;
  const ratio = index / Math.max(1, bars.value.length);
  audioEl.currentTime = ratio * totalDuration.value;
  currentTime.value = audioEl.currentTime;
}

onBeforeUnmount(() => {
  cleanupAudio();
});
</script>

<template>
  <!-- Expired History Placeholder -->
  <div
    v-if="isExpired"
    class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono"
    :class="
      isOwn
        ? 'bg-black/15 border-[#090b10]/25 text-[#090b10]/80'
        : 'bg-[#090b10] border-white/15 text-[#9ba3b8]'
    "
  >
    <UiIcon name="mic" :size="12" />
    <span>Voice note ({{ Math.round(voice.durationSec || 0) }}s) · expired</span>
  </div>

  <!-- Live Ephemeral Player -->
  <div
    v-else
    class="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg border min-w-[205px] max-w-[270px]"
    :class="
      isOwn
        ? 'bg-[#090b10]/15 border-[#090b10]/30 text-[#090b10]'
        : 'bg-[#090b10] border-[#00f0ff]/40 text-white'
    "
  >
    <button
      type="button"
      class="w-7 h-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95"
      :class="
        isOwn
          ? 'bg-[#090b10] text-[#d4ff00]'
          : 'bg-[#00f0ff] text-[#090b10]'
      "
      :title="isPlaying ? 'Pause voice note' : 'Play voice note'"
      @click="togglePlay"
    >
      <UiIcon :name="isPlaying ? 'pause' : 'play'" :size="12" />
    </button>

    <div class="flex-1 flex flex-col gap-1 min-w-0">
      <div class="flex items-center gap-[2px] h-6 cursor-pointer">
        <div
          v-for="(peak, idx) in bars"
          :key="idx"
          class="flex-1 rounded-full transition-colors duration-100"
          :class="
            idx / bars.length <= progressRatio
              ? isOwn
                ? 'bg-[#090b10]'
                : 'bg-[#00f0ff]'
              : isOwn
                ? 'bg-[#090b10]/30'
                : 'bg-white/25'
          "
          :style="{ height: `${Math.max(18, peak)}%` }"
          @click="seekToBar(idx)"
        />
      </div>

      <div class="flex items-center justify-between text-[9px] font-mono tabular-nums opacity-85">
        <span>{{ formatSec(isPlaying ? currentTime : totalDuration) }}</span>
        <span
          class="px-1 rounded text-[8px] font-bold uppercase tracking-wider"
          :class="
            voice.expiresAt
              ? isOwn
                ? 'bg-[#090b10]/15 text-[#090b10]'
                : 'bg-[#00f0ff]/15 text-[#00f0ff]'
              : isOwn
                ? 'bg-[#090b10]/15'
                : 'bg-[#ff3366]/20 text-[#ff3366]'
          "
        >
          {{ ttlBadge }}
        </span>
      </div>
    </div>
  </div>
</template>
