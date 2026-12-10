<script setup lang="ts">
import { computed, ref } from "vue";
import type {
  ChartTrackEntry,
  MemberRole,
  OfficeStatsSummary,
  SearchResult,
  TrackMood,
} from "../../shared/types.ts";
import { jukeboxClient } from "../../shared/ws.ts";
import { useFavorites } from "../../shared/useFavorites.ts";
import PlaylistPickerPopover from "../library/PlaylistPickerPopover.vue";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  summary: OfficeStatsSummary;
  nickname?: string;
  isHostOrDj?: boolean;
  myRole?: MemberRole;
}>();

const viewMode = ref<"songs" | "artists">("songs");
const pickerTrack = ref<SearchResult | null>(null);
const pickerAnchor = ref<HTMLElement | null>(null);
const isPickerOpen = ref(false);

const { isFavorite, toggleFavorite } = useFavorites();

const isListener = computed(() => props.myRole === "listener");

const MOOD_COLORS: Record<TrackMood, string> = {
  hype: "border-[#d4ff00]/50 text-[#d4ff00]",
  lofi: "border-[#00f0ff]/50 text-[#00f0ff]",
  romance: "border-[#ffb800]/50 text-[#ffb800]",
  galau: "border-[#ff3366]/50 text-[#ff3366]",
};

function toSearchResult(t: ChartTrackEntry): SearchResult {
  return {
    id: t.id,
    provider: t.provider,
    permalink: t.permalink,
    title: t.title,
    artist: t.artist,
    thumbnail: t.thumbnail,
    duration: t.duration,
  };
}

function handleQueueTrack(t: ChartTrackEntry) {
  if (isListener.value) {
    jukeboxClient.addToast("Listeners cannot queue songs.", "warning");
    return;
  }
  jukeboxClient.send({
    type: "requestTrack",
    track: toSearchResult(t),
    nickname: props.nickname,
  });
  jukeboxClient.addToast(`Queued "${t.title}"`, "success");
}

function handleToggleFav(t: ChartTrackEntry) {
  const added = toggleFavorite(toSearchResult(t));
  jukeboxClient.addToast(
    added ? `Starred "${t.title}"` : `Removed "${t.title}" from favorites`,
    "info"
  );
}

function openPlaylistPicker(t: ChartTrackEntry, event: MouseEvent) {
  pickerTrack.value = toSearchResult(t);
  pickerAnchor.value = event.currentTarget as HTMLElement;
  isPickerOpen.value = true;
}

function handleQueueTop10() {
  if (isListener.value || props.summary.topTracks.length === 0) return;
  const top10 = props.summary.topTracks.slice(0, 10).map(toSearchResult);
  jukeboxClient.requestPlaylist(top10, {
    playlistTitle: `Office Top ${top10.length} (${props.summary.periodLabel})`,
    nickname: props.nickname,
  });
}

function handleSaveAsPlaylist() {
  if (!props.isHostOrDj || props.summary.topTracks.length === 0) return;
  const tracks = props.summary.topTracks.slice(0, 20).map(toSearchResult);
  jukeboxClient.createOfficePlaylist({
    name: `Office Chart — ${props.summary.periodLabel}`,
    description: `Top ${tracks.length} most-played tracks (${props.summary.periodLabel})`,
    icon: "trophy",
    accentColor: "amber",
    isCollaborative: true,
    sourceType: "manual",
    tracks,
  });
  jukeboxClient.addToast(
    `Saved "Office Chart — ${props.summary.periodLabel}" to Office Playlists!`,
    "success"
  );
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- Top Controls Bar -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="inline-flex rounded-lg bg-[#090b10] border border-white/15 p-0.5">
        <button
          type="button"
          class="px-3 py-1.5 rounded-md font-display font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors"
          :class="
            viewMode === 'songs'
              ? 'bg-[#d4ff00] text-[#090b10]'
              : 'text-[#9ba3b8] hover:text-white'
          "
          @click="viewMode = 'songs'"
        >
          TOP SONGS ({{ summary.topTracks.length }})
        </button>
        <button
          type="button"
          class="px-3 py-1.5 rounded-md font-display font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors"
          :class="
            viewMode === 'artists'
              ? 'bg-[#00f0ff] text-[#090b10]'
              : 'text-[#9ba3b8] hover:text-white'
          "
          @click="viewMode = 'artists'"
        >
          TOP ARTISTS ({{ summary.topArtists.length }})
        </button>
      </div>

      <div v-if="viewMode === 'songs' && summary.topTracks.length > 0" class="flex flex-wrap items-center gap-2">
        <button
          v-if="!isListener"
          type="button"
          class="px-3 py-1.5 rounded-lg bg-[#161a25] border border-[#d4ff00]/60 hover:bg-[#d4ff00] text-[#d4ff00] hover:text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-colors"
          @click="handleQueueTop10"
        >
          <UiIcon name="play" :size="12" />
          <span>QUEUE TOP {{ Math.min(10, summary.topTracks.length) }}</span>
        </button>
        <button
          v-if="isHostOrDj"
          type="button"
          class="px-3 py-1.5 rounded-lg bg-[#ffb800] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-colors"
          @click="handleSaveAsPlaylist"
        >
          <UiIcon name="folder-plus" :size="12" />
          <span>SAVE AS PLAYLIST</span>
        </button>
      </div>
    </div>

    <!-- Top Songs List -->
    <div v-if="viewMode === 'songs'" class="flex flex-col gap-2">
      <div
        v-if="summary.topTracks.length === 0"
        class="p-8 rounded-xl bg-[#11141d] border border-white/15 text-center text-sm text-[#9ba3b8]"
      >
        No songs played in this timeframe yet. Request a track to kick off the chart!
      </div>

      <div
        v-for="(track, idx) in summary.topTracks"
        :key="track.id"
        class="p-2.5 sm:p-3 rounded-xl bg-[#11141d] border transition-colors flex items-center gap-2.5 sm:gap-3"
        :class="
          idx === 0
            ? 'border-[#d4ff00]/70 bg-[#161a25]'
            : idx === 1
            ? 'border-[#00f0ff]/45'
            : idx === 2
            ? 'border-[#ffb800]/45'
            : 'border-white/12 hover:border-white/30'
        "
      >
        <!-- Rank -->
        <div
          class="w-7 sm:w-8 text-center font-mono font-black text-sm sm:text-base tabular-nums shrink-0"
          :class="
            idx === 0
              ? 'text-[#d4ff00]'
              : idx === 1
              ? 'text-[#00f0ff]'
              : idx === 2
              ? 'text-[#ffb800]'
              : 'text-[#6c748a]'
          "
        >
          #{{ idx + 1 }}
        </div>

        <!-- Thumb -->
        <img
          v-if="track.thumbnail"
          :src="track.thumbnail"
          :alt="track.title"
          class="w-11 h-11 rounded-lg object-cover border border-white/15 shrink-0"
        />
        <div
          v-else
          class="w-11 h-11 rounded-lg bg-[#090b10] border border-white/15 flex items-center justify-center shrink-0"
        >
          <UiIcon name="music" :size="16" class="text-[#9ba3b8]" />
        </div>

        <!-- Info -->
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-xs sm:text-sm font-bold text-white truncate">{{ track.title }}</span>
            <span
              v-if="track.mood"
              class="hidden sm:inline-block px-1.5 py-0.2 rounded border text-[9px] font-mono font-bold uppercase shrink-0"
              :class="MOOD_COLORS[track.mood]"
            >
              {{ track.mood }}
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#9ba3b8]">
            <span class="truncate max-w-[180px] sm:max-w-[260px]">{{ track.artist }}</span>
            <span class="text-[#6c748a] font-mono tabular-nums">{{ formatDuration(track.duration) }}</span>
            <span v-if="track.topRequester" class="hidden md:inline text-[#6c748a]">
              by {{ track.topRequester }}
            </span>
          </div>
        </div>

        <!-- Telemetry Counters -->
        <div class="hidden sm:flex items-center gap-2.5 text-[11px] font-mono tabular-nums shrink-0">
          <span class="px-2 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#d4ff00] font-bold">
            {{ track.playCount }}x
          </span>
          <span class="text-[#9ba3b8]" title="Total upvotes">▲ {{ track.totalVotes }}</span>
          <span v-if="track.totalReactions > 0" class="text-[#ffb800]" title="Live reactions">
            ✨ {{ track.totalReactions }}
          </span>
          <span v-if="track.starCount > 0" class="text-[#00f0ff]" title="Room stars">
            ★ {{ track.starCount }}
          </span>
        </div>

        <!-- Actions -->
        <div class="flex items-center gap-1 shrink-0">
          <span class="sm:hidden px-1.5 py-0.5 rounded bg-[#090b10] border border-white/15 text-[#d4ff00] font-mono font-bold text-[10px] tabular-nums">
            {{ track.playCount }}x
          </span>
          <button
            type="button"
            class="h-8 w-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors"
            :class="
              isFavorite(track.id)
                ? 'bg-[#ffb800]/20 border-[#ffb800] text-[#ffb800]'
                : 'bg-[#161a25] border-white/15 text-[#9ba3b8] hover:text-white'
            "
            :title="isFavorite(track.id) ? 'Remove Favorite' : 'Add to Favorites'"
            :aria-label="`Favorite ${track.title}`"
            @click="handleToggleFav(track)"
          >
            <UiIcon :name="isFavorite(track.id) ? 'star-filled' : 'star'" :size="13" />
          </button>

          <button
            v-if="!isListener"
            type="button"
            class="h-8 w-8 rounded-lg bg-[#161a25] border border-white/15 hover:border-[#00f0ff] text-[#9ba3b8] hover:text-[#00f0ff] flex items-center justify-center cursor-pointer transition-colors"
            title="Add to Office Playlist"
            :aria-label="`Add ${track.title} to playlist`"
            @click="openPlaylistPicker(track, $event)"
          >
            <UiIcon name="folder-plus" :size="13" />
          </button>

          <button
            v-if="!isListener"
            type="button"
            class="h-8 px-2.5 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-[11px] uppercase tracking-wider flex items-center gap-1 cursor-pointer transition-colors"
            title="Queue this track"
            @click="handleQueueTrack(track)"
          >
            <UiIcon name="plus" :size="12" />
            <span class="hidden md:inline">QUEUE</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Top Artists List -->
    <div v-else class="flex flex-col gap-2">
      <div
        v-if="summary.topArtists.length === 0"
        class="p-8 rounded-xl bg-[#11141d] border border-white/15 text-center text-sm text-[#9ba3b8]"
      >
        No artist history in this timeframe yet.
      </div>

      <div
        v-for="(artist, idx) in summary.topArtists"
        :key="artist.artist"
        class="p-3 rounded-xl bg-[#11141d] border border-white/15 flex items-center gap-3"
      >
        <div
          class="w-8 text-center font-mono font-black text-base tabular-nums shrink-0"
          :class="
            idx === 0
              ? 'text-[#d4ff00]'
              : idx === 1
              ? 'text-[#00f0ff]'
              : idx === 2
              ? 'text-[#ffb800]'
              : 'text-[#6c748a]'
          "
        >
          #{{ idx + 1 }}
        </div>

        <img
          v-if="artist.topTrackThumbnail"
          :src="artist.topTrackThumbnail"
          :alt="artist.artist"
          class="w-11 h-11 rounded-lg object-cover border border-white/15 shrink-0"
        />
        <div
          v-else
          class="w-11 h-11 rounded-lg bg-[#161a25] border border-white/15 flex items-center justify-center font-display font-bold text-white shrink-0"
        >
          {{ artist.artist.slice(0, 2).toUpperCase() }}
        </div>

        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="text-sm font-bold text-white truncate">{{ artist.artist }}</span>
            <span
              v-if="artist.dominantMood"
              class="px-1.5 py-0.2 rounded border text-[9px] font-mono font-bold uppercase shrink-0"
              :class="MOOD_COLORS[artist.dominantMood]"
            >
              {{ artist.dominantMood }}
            </span>
          </div>
          <p class="text-[11px] font-mono text-[#9ba3b8] tabular-nums">
            {{ artist.uniqueTracks }} track{{ artist.uniqueTracks === 1 ? "" : "s" }} •
            {{ Math.round(artist.totalDurationSec / 60) }} mins spun
          </p>
        </div>

        <span class="px-2.5 py-1 rounded-lg bg-[#161a25] border border-[#00f0ff]/40 text-[#00f0ff] font-mono font-bold text-xs tabular-nums shrink-0">
          {{ artist.playCount }} PLAYS
        </span>
      </div>
    </div>

    <PlaylistPickerPopover
      :track="pickerTrack"
      :anchorEl="pickerAnchor"
      :isOpen="isPickerOpen"
      @close="isPickerOpen = false"
    />
  </div>
</template>
