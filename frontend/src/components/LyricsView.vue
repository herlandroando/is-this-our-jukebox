<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
import type { LyricsData, QueueTrack } from "../shared/types.ts";
import { fetchLyrics } from "../shared/api.ts";
import { jukeboxClient } from "../shared/ws.ts";
import SeekBar from "./SeekBar.vue";
import UiIcon from "./UiIcon.vue";

const props = defineProps<{
  track: QueueTrack | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  canSeek?: boolean;
  karaokeEnabled?: boolean;
  karaokeLevel?: number;
}>();

const emit = defineEmits<{
  (e: "seek", time: number): void;
  (e: "back"): void;
}>();

const lyricsData = ref<LyricsData | null>(null);
const isLoading = ref(false);
const viewMode = ref<"synced" | "plain">("synced");
const isCopied = ref(false);

const scrollContainerRef = ref<HTMLElement | null>(null);
const lineRefs = ref<HTMLElement[]>([]);

let abortController: AbortController | null = null;
let userIsScrolling = false;
let userScrollTimeout: ReturnType<typeof setTimeout> | null = null;

async function loadLyrics() {
  lineRefs.value = [];
  if (!props.track) {
    lyricsData.value = null;
    return;
  }

  if (abortController) abortController.abort();
  abortController = new AbortController();

  isLoading.value = true;
  try {
    const videoId =
      props.track.provider === "yt" && !props.track.id.startsWith("sc:") ? props.track.id : undefined;
    const data = await fetchLyrics(
      props.track.title,
      props.track.artist,
      {
        duration: props.track.duration,
        videoId,
      },
      abortController.signal
    );
    lyricsData.value = data;
    if (!data.synced && data.plain) {
      viewMode.value = "plain";
    } else if (data.synced) {
      viewMode.value = "synced";
      nextTick(() => {
        if (activeLineIndex.value >= 0) {
          scrollToActiveLine(activeLineIndex.value, "instant");
        }
      });
    }
  } catch (err: any) {
    if (err.name !== "AbortError") {
      lyricsData.value = null;
    }
  } finally {
    isLoading.value = false;
  }
}

watch(
  () => props.track?.id,
  () => {
    void loadLyrics();
  },
  { immediate: true }
);

const activeLineIndex = computed(() => {
  if (!lyricsData.value || !lyricsData.value.lines.length) return -1;
  const lines = lyricsData.value.lines;
  const time = props.currentTime;

  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= time) {
      active = i;
    } else {
      break;
    }
  }
  return active;
});

watch(activeLineIndex, (newIdx) => {
  if (viewMode.value !== "synced" || userIsScrolling || newIdx < 0) return;
  scrollToActiveLine(newIdx);
});

function scrollToActiveLine(idx: number, behavior: ScrollBehavior = "smooth") {
  nextTick(() => {
    const container = scrollContainerRef.value;
    const el = lineRefs.value[idx];
    if (!container || !el) return;

    const containerHeight = container.clientHeight;
    const elTop = el.offsetTop;
    const elHeight = el.clientHeight;

    const targetScroll = elTop - containerHeight / 2 + elHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetScroll),
      behavior,
    });
  });
}

function handleUserScroll() {
  userIsScrolling = true;
  if (userScrollTimeout) clearTimeout(userScrollTimeout);
  userScrollTimeout = setTimeout(() => {
    userIsScrolling = false;
  }, 2500);
}

function onLineClick(time: number, idx?: number) {
  if (props.canSeek) {
    emit("seek", time);
    if (idx !== undefined && idx >= 0) {
      userIsScrolling = false;
      scrollToActiveLine(idx, "smooth");
    }
  }
}

async function copyLyrics() {
  if (!lyricsData.value) return;
  const text =
    lyricsData.value.plain ||
    lyricsData.value.lines
      .map((l) => [l.text, l.romaji, l.translation].filter(Boolean).join("\n"))
      .filter(Boolean)
      .join("\n\n");

  try {
    await navigator.clipboard.writeText(text);
    isCopied.value = true;
    setTimeout(() => {
      isCopied.value = false;
    }, 2000);
  } catch (e) {
    console.warn("Could not copy lyrics", e);
  }
}

function toggleKaraoke() {
  jukeboxClient.send({
    type: "setKaraokeMode",
    enabled: !props.karaokeEnabled,
    level: props.karaokeLevel ?? 90,
  });
}

function setKaraokeLevel(level: number) {
  jukeboxClient.send({
    type: "setKaraokeMode",
    enabled: props.karaokeEnabled,
    level,
  });
}

onBeforeUnmount(() => {
  if (userScrollTimeout) clearTimeout(userScrollTimeout);
});
</script>

<template>
  <div class="lyrics-page relative h-full min-h-0 flex flex-col rounded-xl bg-[#090b10] overflow-hidden border border-white/15 text-[#f4f6fb]">
    <!-- Ambient Backlight -->
    <div
      class="ambient-glow"
      :style="{
        backgroundImage: track?.thumbnail ? `url(${track.thumbnail})` : 'none',
        opacity: isPlaying ? '0.28' : '0.14'
      }"
    ></div>

    <!-- Lyrics Top Navigation Header -->
    <header class="relative z-10 shrink-0 px-4 py-3 sm:px-5 border-b border-white/12 flex items-center justify-between gap-3 backdrop-blur-md bg-[#11141d]/90">
      <div class="flex items-center gap-3 min-w-0">
        <button
          class="w-8 h-8 rounded-lg bg-[#161a25] border border-white/20 flex items-center justify-center text-[#9ba3b8] hover:text-[#d4ff00] hover:border-[#d4ff00] shrink-0 active:scale-90 transition-all cursor-pointer"
          title="Back to Queue"
          aria-label="Back to Queue"
          @click="emit('back')"
        >
          <UiIcon name="list-music" :size="15" />
        </button>

        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-9 h-9 rounded-lg overflow-hidden bg-[#090b10] shrink-0 border border-white/20">
            <img v-if="track?.thumbnail" :src="track.thumbnail" class="w-full h-full object-cover" alt="" />
            <div v-else class="w-full h-full flex items-center justify-center text-[#6c748a]">
              <UiIcon name="disc" :size="16" />
            </div>
          </div>
          <div class="flex flex-col min-w-0">
            <h3 class="font-display text-xs sm:text-sm font-bold text-white truncate" :title="track?.title">
              {{ track?.title || "No Track Playing" }}
            </h3>
            <p class="text-[11px] text-[#00f0ff] truncate font-medium">{{ track?.artist || "Office Speakers" }}</p>
          </div>
        </div>
      </div>

      <!-- Controls & Actions -->
      <div class="flex items-center gap-1.5 shrink-0">
        <div v-if="lyricsData?.synced && lyricsData?.plain" class="p-0.5 rounded-lg bg-[#090b10] border border-white/15 flex items-center text-xs">
          <button
            class="px-2.5 py-1 rounded-md font-display text-[11px] font-bold uppercase transition-all cursor-pointer"
            :class="viewMode === 'synced' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
            @click="viewMode = 'synced'"
          >
            Synced
          </button>
          <button
            class="px-2.5 py-1 rounded-md font-display text-[11px] font-bold uppercase transition-all cursor-pointer"
            :class="viewMode === 'plain' ? 'bg-[#00f0ff] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
            @click="viewMode = 'plain'"
          >
            Full Text
          </button>
        </div>

        <button
          v-if="lyricsData?.lines.length || lyricsData?.plain"
          class="px-2.5 py-1.5 rounded-lg bg-[#161a25] border border-white/15 hover:border-[#00f0ff] flex items-center gap-1 text-[11px] font-semibold text-[#f4f6fb] active:scale-90 transition-all cursor-pointer"
          :title="isCopied ? 'Copied' : 'Copy lyrics'"
          @click="copyLyrics"
        >
          <UiIcon v-if="isCopied" name="check" :size="12" class="text-[#d4ff00]" />
          <UiIcon v-else name="copy" :size="12" />
          <span class="hidden sm:inline">{{ isCopied ? "Copied" : "Copy" }}</span>
        </button>
      </div>
    </header>

    <!-- Synced Lyrics Main Canvas -->
    <main
      ref="scrollContainerRef"
      class="lyrics-canvas relative z-10 flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-[26vh] scroll-smooth text-center select-none"
      @scroll="handleUserScroll"
    >
      <div v-if="isLoading" class="min-h-[240px] my-auto flex flex-col items-center justify-center gap-3">
        <div class="w-12 h-12 rounded-full bg-[#d4ff00]/15 border border-[#d4ff00]/40 flex items-center justify-center text-[#d4ff00] animate-spin">
          <UiIcon name="disc" :size="24" />
        </div>
        <p class="font-mono text-xs font-bold text-[#d4ff00] tracking-wider uppercase">SYNCING LYRICS STREAM...</p>
      </div>

      <div v-else-if="lyricsData?.instrumental" class="min-h-[240px] my-auto flex flex-col items-center justify-center gap-3 text-center">
        <div class="w-14 h-14 rounded-xl bg-[#00f0ff]/15 border border-[#00f0ff]/40 flex items-center justify-center text-[#00f0ff]">
          <UiIcon name="music" :size="28" />
        </div>
        <h4 class="font-display text-base font-bold uppercase text-white">Instrumental Track</h4>
        <p class="text-xs text-[#9ba3b8] max-w-xs">Enjoy the melody! No vocals recorded for this song.</p>
      </div>

      <div v-else-if="!lyricsData || (!lyricsData.lines.length && !lyricsData.plain)" class="min-h-[240px] my-auto flex flex-col items-center justify-center gap-3 text-center">
        <div class="w-14 h-14 rounded-xl bg-[#161a25] border border-white/15 flex items-center justify-center text-[#9ba3b8]">
          <UiIcon name="mic" :size="28" />
        </div>
        <h4 class="font-display text-base font-bold uppercase text-white">No Lyrics Available</h4>
        <p class="text-xs text-[#9ba3b8] max-w-xs">
          Couldn't find synchronized lyrics for "<span class="text-white">{{ track?.title }}</span>".
        </p>
      </div>

      <div v-else-if="viewMode === 'synced' && lyricsData.lines.length" class="flex flex-col gap-6 sm:gap-7 max-w-md mx-auto">
        <div
          v-for="(line, idx) in lyricsData.lines"
          :key="idx"
          :ref="(el) => { if (el) lineRefs[idx] = el as HTMLElement; }"
          class="lyric-line-wrapper transition-all duration-300 cursor-pointer"
          :class="{
            'lyric-line-active text-[#d4ff00] scale-[1.04]': idx === activeLineIndex,
            'text-[#6c748a] opacity-45 hover:opacity-75': idx < activeLineIndex,
            'text-[#9ba3b8] opacity-65 hover:opacity-95': idx > activeLineIndex,
            'cursor-pointer': canSeek,
          }"
          @click="onLineClick(line.time, idx)"
        >
          <div class="flex flex-col items-center gap-1">
            <span class="text-lg sm:text-2xl font-extrabold tracking-tight leading-snug transition-transform">
              {{ line.text || "♪" }}
            </span>
            <span v-if="line.romaji" class="text-xs sm:text-sm font-semibold text-[#00f0ff] tracking-wide font-mono">
              {{ line.romaji }}
            </span>
            <span v-if="line.translation" class="text-xs sm:text-sm text-[#9ba3b8]">
              {{ line.translation }}
            </span>
          </div>
        </div>
      </div>

      <div v-else class="max-w-md mx-auto text-left bg-[#11141d] border border-white/15 p-5 sm:p-6 rounded-xl">
        <pre class="font-sans text-xs sm:text-sm text-[#f4f6fb] whitespace-pre-wrap leading-relaxed">{{ lyricsData.plain || lyricsData.lines.map((l) => [l.text, l.romaji, l.translation].filter(Boolean).join('\n')).join('\n\n') }}</pre>
      </div>
    </main>

    <!-- Embedded Bottom Controls & Scrubber -->
    <footer class="relative z-10 shrink-0 p-4 border-t border-white/12 backdrop-blur-xl bg-[#11141d]/95 flex flex-col gap-3">
      <SeekBar
        :currentTime="currentTime"
        :duration="duration || track?.duration || 0"
        :isPlaying="isPlaying"
        :canSeek="canSeek"
        :compact="false"
        @seek="(t) => emit('seek', t)"
      />

      <div class="flex items-center justify-between gap-3 pt-1 flex-wrap">
        <div class="flex items-center gap-2">
          <button
            class="px-3 py-1.5 rounded-lg border font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
            :class="karaokeEnabled ? 'bg-[#ff3366] border-white text-white' : 'bg-[#161a25] border-white/20 text-[#9ba3b8] hover:text-white'"
            @click="toggleKaraoke"
          >
            <UiIcon name="mic" :size="13" />
            <span>Karaoke Vocal Cut</span>
            <span
              v-if="karaokeEnabled"
              class="w-1.5 h-1.5 rounded-full bg-white animate-pulse ml-0.5"
            ></span>
          </button>
        </div>

        <div v-if="karaokeEnabled" class="flex items-center gap-2 text-xs">
          <span class="text-[#ff3366] font-mono font-bold text-[11px]">{{ karaokeLevel ?? 90 }}%</span>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            :value="karaokeLevel ?? 90"
            class="w-20 sm:w-28 accent-[#ff3366] cursor-pointer"
            @input="(e) => setKaraokeLevel(Number((e.target as HTMLInputElement).value))"
          />
        </div>

        <div class="text-[10px] font-mono text-[#6c748a] ml-auto">
          {{ lyricsData?.source ? `SYNCED VIA ${lyricsData.source.toUpperCase()}` : 'SYNCED KARAOKE ENGINE' }}
        </div>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.ambient-glow {
  position: absolute;
  inset: -35px;
  background-size: cover;
  background-position: center;
  filter: blur(65px) saturate(1.4);
  pointer-events: none;
  z-index: 0;
  transition: opacity 0.8s ease;
}

.lyrics-canvas::-webkit-scrollbar {
  width: 4px;
}
.lyrics-canvas::-webkit-scrollbar-track {
  background: transparent;
}
.lyrics-canvas::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.16);
  border-radius: 9999px;
}
.lyrics-canvas::-webkit-scrollbar-thumb:hover {
  background: #d4ff00;
}

.lyric-line-wrapper {
  will-change: transform, opacity;
  padding: 0.25rem 0.5rem;
  border-radius: 0.5rem;
}

.lyric-line-wrapper:hover {
  background: rgba(255, 255, 255, 0.04);
}

.lyric-line-active span:first-child {
  text-shadow: 0 0 18px rgba(212, 255, 0, 0.5), 0 0 32px rgba(0, 240, 255, 0.3);
}
</style>
