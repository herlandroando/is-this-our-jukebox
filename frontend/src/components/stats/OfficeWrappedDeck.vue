<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type {
  ArcadeGameType,
  MemberRole,
  SearchResult,
  TrackMood,
  WrappedStoryPayload,
} from "../../shared/types.ts";
import { jukeboxClient } from "../../shared/ws.ts";
import { downloadWrappedPoster } from "../../shared/wrappedPosterCanvas.ts";
import JukeChanMini from "../mascot/JukeChanMini.vue";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  wrapped: WrappedStoryPayload;
  isActive: boolean;
  nickname?: string;
  isHostOrDj?: boolean;
  myRole?: MemberRole;
}>();

const currentSlide = ref(0);
const TOTAL_SLIDES = 6;

const SLIDE_TITLES = [
  "BROADCAST PULSE",
  "#1 ANTHEM",
  "MOOD DNA",
  "DJ SPOTLIGHT",
  "ARCADE CROWN",
  "FINAL POSTER",
];

const MOOD_COLORS: Record<TrackMood, string> = {
  hype: "#d4ff00",
  lofi: "#00f0ff",
  romance: "#ffb800",
  galau: "#ff3366",
};

const MOOD_LABELS: Record<TrackMood, string> = {
  hype: "⚡ HYPE ENERGY",
  lofi: "☕ MIDNIGHT LO-FI",
  romance: "🌸 CITY POP ROMANCE",
  galau: "🌧️ GALAU FEELS",
};

const GAME_NAMES: Record<ArcadeGameType, string> = {
  trivia: "Song Guess Trivia",
  lyricbomb: "Lyric Bomb",
  beatsprinter: "Beat Sprinter",
  rhythm: "Rhythm 4K",
};

const isListener = computed(() => props.myRole === "listener");

const activeJukeLine = computed(() => {
  const s = props.wrapped.slides;
  switch (currentSlide.value) {
    case 0:
      return s.intro.jukeLine;
    case 1:
      return s.anthem.jukeLine;
    case 2:
      return s.moodDna.jukeLine;
    case 3:
      return s.djSpotlight.jukeLine;
    case 4:
      return s.arcadeSpotlight.jukeLine;
    case 5:
    default:
      return "Save this poster PNG or drop the recap straight into Room Chat~ ✨";
  }
});

function prevSlide() {
  if (currentSlide.value > 0) {
    currentSlide.value -= 1;
  }
}

function nextSlide() {
  if (currentSlide.value < TOTAL_SLIDES - 1) {
    currentSlide.value += 1;
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (!props.isActive) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    prevSlide();
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    nextSlide();
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});

watch(
  () => [props.wrapped.timeframe, props.wrapped.scope],
  () => {
    currentSlide.value = 0;
  }
);

function handleQueueAnthem() {
  const track = props.wrapped.slides.anthem.track;
  if (!track || isListener.value) return;
  const sr: SearchResult = {
    id: track.id,
    provider: track.provider,
    permalink: track.permalink,
    title: track.title,
    artist: track.artist,
    thumbnail: track.thumbnail,
    duration: track.duration,
  };
  jukeboxClient.send({
    type: "requestTrack",
    track: sr,
    nickname: props.nickname,
  });
  jukeboxClient.addToast(`Queued #1 Anthem "${track.title}"`, "success");
}

function handleDownloadPoster() {
  downloadWrappedPoster(props.wrapped);
  jukeboxClient.addToast("Downloaded Office Wrapped PNG poster!", "success");
}

function handleShareToChat() {
  if (!props.isHostOrDj) return;
  jukeboxClient.shareWrappedRecap(props.wrapped.timeframe);
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- Segmented Story Progress Bar -->
    <div class="grid grid-cols-6 gap-1.5">
      <button
        v-for="(title, idx) in SLIDE_TITLES"
        :key="title"
        type="button"
        class="group flex flex-col gap-1 text-left cursor-pointer"
        :aria-label="`Go to slide ${idx + 1}: ${title}`"
        @click="currentSlide = idx"
      >
        <div
          class="h-1.5 rounded-full transition-all"
          :class="
            idx === currentSlide
              ? 'bg-[#d4ff00]'
              : idx < currentSlide
              ? 'bg-[#00f0ff]'
              : 'bg-white/15 group-hover:bg-white/35'
          "
        ></div>
        <span
          class="hidden sm:block text-[9px] font-mono font-bold uppercase tracking-wider truncate"
          :class="idx === currentSlide ? 'text-[#d4ff00]' : 'text-[#6c748a]'"
        >
          {{ idx + 1 }}. {{ title }}
        </span>
      </button>
    </div>

    <!-- Juke-chan Narrator Strip -->
    <div class="p-3 rounded-xl bg-[#161a25] border border-white/15 flex items-center gap-3">
      <JukeChanMini sizeClasses="w-12 h-12 sm:w-14 sm:h-14 shrink-0" />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 mb-0.5">
          <span class="px-1.5 py-0.2 rounded bg-[#d4ff00] text-[#090b10] font-mono font-bold text-[9px] uppercase">
            JUKE-CHAN // {{ wrapped.periodLabel.toUpperCase() }}
          </span>
        </div>
        <p class="text-xs sm:text-sm font-medium text-[#f4f6fb] leading-snug">
          “{{ activeJukeLine }}”
        </p>
      </div>
    </div>

    <!-- Active Story Slide Card -->
    <div class="p-4 sm:p-6 rounded-2xl bg-[#11141d] border-2 border-white/20 shadow-[4px_4px_0px_#000] min-h-[290px] flex flex-col justify-between gap-4">
      <!-- Slide 0: Intro -->
      <div v-if="currentSlide === 0" class="flex flex-col gap-4">
        <div>
          <span class="text-[11px] font-mono font-bold uppercase tracking-widest text-[#00f0ff]">
            SLIDE 01 // {{ wrapped.scope === 'mine' ? 'PERSONAL RECAP' : 'ROOM BROADCAST RECAP' }}
          </span>
          <h3 class="text-2xl sm:text-3xl font-display font-bold uppercase text-white mt-1">
            {{ wrapped.slides.poster.headline }}
          </h3>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div class="p-3.5 rounded-xl bg-[#161a25] border border-[#d4ff00]/50">
            <span class="text-[10px] font-mono text-[#9ba3b8] uppercase">TRACKS SPUN</span>
            <p class="text-3xl font-display font-bold text-[#d4ff00] tabular-nums mt-1">
              {{ wrapped.slides.intro.totalPlays }}
            </p>
          </div>
          <div class="p-3.5 rounded-xl bg-[#161a25] border border-[#00f0ff]/50">
            <span class="text-[10px] font-mono text-[#9ba3b8] uppercase">MINUTES LIVE</span>
            <p class="text-3xl font-display font-bold text-[#00f0ff] tabular-nums mt-1">
              {{ wrapped.slides.intro.totalMinutes }}m
            </p>
          </div>
          <div class="p-3.5 rounded-xl bg-[#161a25] border border-[#ffb800]/50">
            <span class="text-[10px] font-mono text-[#9ba3b8] uppercase">UNIQUE SONGS</span>
            <p class="text-3xl font-display font-bold text-[#ffb800] tabular-nums mt-1">
              {{ wrapped.slides.intro.uniqueTracks }}
            </p>
          </div>
          <div class="p-3.5 rounded-xl bg-[#161a25] border border-white/25">
            <span class="text-[10px] font-mono text-[#9ba3b8] uppercase">ARTISTS</span>
            <p class="text-3xl font-display font-bold text-white tabular-nums mt-1">
              {{ wrapped.slides.intro.uniqueArtists }}
            </p>
          </div>
        </div>
      </div>

      <!-- Slide 1: #1 Anthem -->
      <div v-else-if="currentSlide === 1" class="flex flex-col gap-4">
        <span class="text-[11px] font-mono font-bold uppercase tracking-widest text-[#d4ff00]">
          SLIDE 02 // #1 OFFICE ANTHEM
        </span>

        <div
          v-if="wrapped.slides.anthem.track"
          class="p-4 rounded-xl bg-[#161a25] border-2 border-[#d4ff00] flex flex-col sm:flex-row items-center gap-4"
        >
          <img
            v-if="wrapped.slides.anthem.track.thumbnail"
            :src="wrapped.slides.anthem.track.thumbnail"
            :alt="wrapped.slides.anthem.track.title"
            class="w-24 h-24 rounded-xl object-cover border-2 border-white/25 shrink-0"
          />
          <div class="min-w-0 flex-1 text-center sm:text-left">
            <p class="text-xl sm:text-2xl font-display font-bold text-white truncate">
              {{ wrapped.slides.anthem.track.title }}
            </p>
            <p class="text-sm text-[#9ba3b8] truncate">
              {{ wrapped.slides.anthem.track.artist }}
            </p>
            <div class="flex flex-wrap items-center justify-center sm:justify-start gap-2 mt-2 text-xs font-mono tabular-nums">
              <span class="px-2 py-0.5 rounded bg-[#d4ff00] text-[#090b10] font-bold">
                {{ wrapped.slides.anthem.track.playCount }} PLAYS
              </span>
              <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-white">
                ▲ {{ wrapped.slides.anthem.track.totalVotes }} VOTES
              </span>
              <span v-if="wrapped.slides.anthem.track.topRequester" class="text-[#00f0ff]">
                Championed by {{ wrapped.slides.anthem.track.topRequester }}
              </span>
            </div>
          </div>
          <button
            v-if="!isListener"
            type="button"
            class="px-4 py-2.5 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shrink-0 shadow-[3px_3px_0px_#000]"
            @click="handleQueueAnthem"
          >
            <UiIcon name="play" :size="14" />
            <span>QUEUE #1 ANTHEM</span>
          </button>
        </div>
        <p v-else class="text-sm text-[#9ba3b8] py-8 text-center">
          No #1 Anthem yet for this timeframe — queue up some tracks!
        </p>
      </div>

      <!-- Slide 2: Mood DNA & Peak Hour -->
      <div v-else-if="currentSlide === 2" class="flex flex-col gap-4">
        <span class="text-[11px] font-mono font-bold uppercase tracking-widest text-[#00f0ff]">
          SLIDE 03 // OFFICE MOOD DNA
        </span>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <span
              class="px-3 py-1 rounded-lg font-display font-bold text-base uppercase text-[#090b10]"
              :style="{ backgroundColor: MOOD_COLORS[wrapped.slides.moodDna.dominantMood] }"
            >
              {{ MOOD_LABELS[wrapped.slides.moodDna.dominantMood] }}
            </span>
          </div>
          <span
            v-if="wrapped.slides.moodDna.peakHour"
            class="px-3 py-1 rounded-lg bg-[#161a25] border border-[#00f0ff]/45 text-[#00f0ff] font-mono font-bold text-xs tabular-nums"
          >
            PEAK HOUR: {{ String(wrapped.slides.moodDna.peakHour.hour).padStart(2, '0') }}:00 ({{ wrapped.slides.moodDna.peakHour.plays }} PLAYS)
          </span>
        </div>

        <div v-if="wrapped.slides.moodDna.breakdown.length > 0" class="flex flex-col gap-2">
          <div
            v-for="m in wrapped.slides.moodDna.breakdown"
            :key="m.mood"
            class="flex items-center gap-3"
          >
            <span class="w-24 text-xs font-mono font-bold uppercase text-white">
              {{ m.mood }}
            </span>
            <div class="flex-1 h-4 rounded-md bg-[#090b10] border border-white/15 overflow-hidden">
              <div
                class="h-full"
                :style="{ width: `${Math.max(4, m.percent)}%`, backgroundColor: MOOD_COLORS[m.mood] }"
              ></div>
            </div>
            <span class="w-14 text-right font-mono font-bold text-xs text-white tabular-nums">
              {{ m.percent }}%
            </span>
          </div>
        </div>
        <p v-else class="text-sm text-[#9ba3b8] py-4">
          Play more tracks so Juke-chan can map your room's Mood DNA!
        </p>
      </div>

      <!-- Slide 3: DJ Crown & Superlatives -->
      <div v-else-if="currentSlide === 3" class="flex flex-col gap-4">
        <span class="text-[11px] font-mono font-bold uppercase tracking-widest text-[#ffb800]">
          SLIDE 04 // DJ CROWN & SUPERLATIVES
        </span>

        <div
          v-if="wrapped.slides.djSpotlight.topDj"
          class="p-4 rounded-xl bg-[#161a25] border-2 border-[#ffb800] flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <span class="text-[10px] font-mono font-bold uppercase text-[#ffb800]">👑 #1 OFFICE DJ</span>
            <p class="text-2xl font-display font-bold text-white">
              {{ wrapped.slides.djSpotlight.topDj.nickname }}
            </p>
            <p class="text-xs font-mono text-[#9ba3b8] tabular-nums">
              {{ wrapped.slides.djSpotlight.topDj.tracksPlayed }} tracks •
              {{ wrapped.slides.djSpotlight.topDj.totalUpvotes }} upvotes •
              {{ wrapped.slides.djSpotlight.topDj.totalReactions }} reactions
            </p>
          </div>
          <div class="px-3.5 py-2 rounded-xl bg-[#ffb800] text-[#090b10] font-display font-black text-xl tabular-nums">
            {{ wrapped.slides.djSpotlight.topDj.djScore.toLocaleString() }} PTS
          </div>
        </div>

        <div v-if="wrapped.slides.djSpotlight.superlatives.length > 0" class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div
            v-for="sup in wrapped.slides.djSpotlight.superlatives.slice(0, 4)"
            :key="sup.id"
            class="p-2.5 rounded-lg bg-[#161a25] border border-white/15 flex items-center justify-between gap-2"
          >
            <div class="min-w-0">
              <p class="text-xs font-display font-bold text-white">{{ sup.emoji }} {{ sup.title }}</p>
              <p class="text-xs text-[#00f0ff] truncate">{{ sup.recipientName }}</p>
            </div>
            <span class="text-[10px] font-mono font-bold text-[#d4ff00] shrink-0">{{ sup.statLabel }}</span>
          </div>
        </div>
      </div>

      <!-- Slide 4: Arcade Champion -->
      <div v-else-if="currentSlide === 4" class="flex flex-col gap-4">
        <span class="text-[11px] font-mono font-bold uppercase tracking-widest text-[#00f0ff]">
          SLIDE 05 // OFFICE ARCADE CHAMPION
        </span>

        <div
          v-if="wrapped.slides.arcadeSpotlight.champion"
          class="p-5 rounded-xl bg-[#161a25] border-2 border-[#00f0ff] flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <span class="text-[10px] font-mono font-bold uppercase text-[#00f0ff]">🏆 ARCADE MONARCH</span>
            <p class="text-2xl sm:text-3xl font-display font-bold text-white mt-0.5">
              {{ wrapped.slides.arcadeSpotlight.champion.nickname }}
            </p>
            <p class="text-xs font-mono text-[#9ba3b8] mt-1 tabular-nums">
              {{ wrapped.slides.arcadeSpotlight.champion.wins }} wins •
              {{ wrapped.slides.arcadeSpotlight.champion.podiums }} podiums •
              Best score {{ wrapped.slides.arcadeSpotlight.champion.bestScore.toLocaleString() }}
            </p>
            <p v-if="wrapped.slides.arcadeSpotlight.topGame" class="text-xs text-[#d4ff00] font-mono mt-1">
              Room Favorite Mode: {{ GAME_NAMES[wrapped.slides.arcadeSpotlight.topGame] }}
            </p>
          </div>
          <div class="px-4 py-2.5 rounded-xl bg-[#00f0ff] text-[#090b10] font-display font-black text-2xl tabular-nums">
            🏆 {{ wrapped.slides.arcadeSpotlight.champion.trophyPoints }} PTS
          </div>
        </div>
        <div v-else class="p-6 rounded-xl bg-[#161a25] border border-white/15 text-center text-sm text-[#9ba3b8]">
          No Arcade trophies earned in this period yet. Challenge coworkers in Song Guess, Lyric Bomb, or Beat Sprinter!
        </div>
      </div>

      <!-- Slide 5: Final Broadcast Poster -->
      <div v-else class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[11px] font-mono font-bold uppercase tracking-widest text-[#d4ff00]">
            SLIDE 06 // BROADCAST POSTER
          </span>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow-[2px_2px_0px_#000]"
              @click="handleDownloadPoster"
            >
              <UiIcon name="download" :size="13" />
              <span>SAVE PNG CARD</span>
            </button>
            <button
              v-if="isHostOrDj"
              type="button"
              class="px-3 py-1.5 rounded-lg bg-[#00f0ff] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow-[2px_2px_0px_#000]"
              @click="handleShareToChat"
            >
              <UiIcon name="share-2" :size="13" />
              <span>SHARE RECAP TO CHAT</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div class="p-3.5 rounded-xl bg-[#161a25] border border-[#d4ff00]/50 flex flex-col gap-2">
            <span class="text-[10px] font-mono font-bold uppercase text-[#d4ff00]">TOP 5 TRACKS</span>
            <div v-if="wrapped.slides.poster.topTracks.length === 0" class="text-xs text-[#6c748a]">
              No tracks yet.
            </div>
            <div
              v-for="(t, i) in wrapped.slides.poster.topTracks"
              :key="t.id"
              class="flex items-center justify-between gap-2 text-xs"
            >
              <span class="truncate text-white">
                <strong class="font-mono text-[#d4ff00]">#{{ i + 1 }}</strong> {{ t.title }}
              </span>
              <span class="font-mono text-[#9ba3b8] shrink-0 tabular-nums">{{ t.playCount }}x</span>
            </div>
          </div>

          <div class="p-3.5 rounded-xl bg-[#161a25] border border-[#00f0ff]/50 flex flex-col justify-between gap-2">
            <div>
              <span class="text-[10px] font-mono font-bold uppercase text-[#00f0ff]">ROOM CROWNS</span>
              <div class="mt-2 flex flex-col gap-1.5 text-xs">
                <div class="flex items-center justify-between">
                  <span class="text-[#9ba3b8]">👑 Top DJ</span>
                  <strong class="text-white">{{ wrapped.slides.poster.topDjName || '—' }}</strong>
                </div>
                <div class="flex items-center justify-between">
                  <span class="text-[#9ba3b8]">🏆 Arcade Champ</span>
                  <strong class="text-white">{{ wrapped.slides.poster.arcadeChampName || '—' }}</strong>
                </div>
                <div class="flex items-center justify-between">
                  <span class="text-[#9ba3b8]">🎧 Total Air Time</span>
                  <strong class="text-[#d4ff00] font-mono tabular-nums">{{ wrapped.slides.poster.totalMinutes }}m</strong>
                </div>
              </div>
            </div>
            <div v-if="wrapped.slides.poster.topArtists.length > 0" class="pt-2 border-t border-white/10">
              <span class="text-[10px] font-mono text-[#6c748a] uppercase">TOP ARTISTS:</span>
              <p class="text-xs text-white font-medium truncate mt-0.5">
                {{ wrapped.slides.poster.topArtists.map((a) => a.artist).join(" • ") }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- Slide Navigation Footer -->
      <div class="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
        <button
          type="button"
          :disabled="currentSlide === 0"
          class="px-3 py-1.5 rounded-lg bg-[#161a25] border border-white/20 text-xs font-display font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:border-white/50 text-white"
          @click="prevSlide"
        >
          <UiIcon name="chevron-left" :size="14" />
          <span>PREV</span>
        </button>

        <span class="text-xs font-mono text-[#9ba3b8] tabular-nums">
          {{ currentSlide + 1 }} / {{ TOTAL_SLIDES }}
        </span>

        <button
          type="button"
          :disabled="currentSlide === TOTAL_SLIDES - 1"
          class="px-3 py-1.5 rounded-lg bg-[#d4ff00] text-[#090b10] border border-white text-xs font-display font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white"
          @click="nextSlide"
        >
          <span>NEXT</span>
          <UiIcon name="chevron-right" :size="14" />
        </button>
      </div>
    </div>
  </div>
</template>
