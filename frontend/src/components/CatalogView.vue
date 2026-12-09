<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue";
import type {
  CatalogPlaylistInfo,
  SearchFilterProvider,
  SearchResult,
  TopTrackResult,
  QueueTrack,
} from "../shared/types.ts";
import { resolveCatalogQuery, getRelatedTracks, getTopTracks } from "../shared/api.ts";
import { jukeboxClient } from "../shared/ws.ts";
import { useFavorites } from "../shared/useFavorites.ts";
import { useOfficeLibrary } from "../shared/useOfficeLibrary.ts";
import OfficePlaylistsPanel from "./library/OfficePlaylistsPanel.vue";
import FavoritesLibraryPanel from "./library/FavoritesLibraryPanel.vue";
import RecentlyPlayedPanel from "./library/RecentlyPlayedPanel.vue";
import PlaylistPickerPopover from "./library/PlaylistPickerPopover.vue";
import UiIcon from "./UiIcon.vue";

export type CatalogLibrarySection = "discover" | "playlists" | "favorites" | "recents";

const props = defineProps<{
  nickname: string;
  nowPlaying: QueueTrack | null;
  initialQuery?: string;
  initialSection?: CatalogLibrarySection;
}>();

const emit = defineEmits<{
  (e: "requestTrack", track: SearchResult): void;
}>();

const { favorites, isFavorite, toggleFavorite, recordUserRecent } = useFavorites();
const {
  customPlaylists,
  autoMixes,
  roomRecents,
  refreshPlaylists,
  refreshRoomFavorites,
  refreshRecents,
  formatRelativeTime,
  getPlaylistAccentStyle,
} = useOfficeLibrary();

const activeSection = ref<CatalogLibrarySection>(props.initialSection || "discover");

// Playlist Picker Popover state
const pickerTrack = ref<SearchResult | null>(null);
const pickerAnchor = ref<HTMLElement | null>(null);
const isPickerOpen = ref(false);

function openPlaylistPicker(track: SearchResult, event: MouseEvent) {
  pickerTrack.value = track;
  pickerAnchor.value = event.currentTarget as HTMLElement;
  isPickerOpen.value = true;
}

const query = ref(props.initialQuery || "");
const activeProvider = ref<SearchFilterProvider>("yt_music");
const isSearching = ref(false);
const searchResults = ref<SearchResult[]>([]);
const resolveMode = ref<"search" | "track" | "playlist">("search");
const playlistInfo = ref<CatalogPlaylistInfo | null>(null);
const relatedPlaylist = ref<{ id: string; url: string; label: string } | null>(null);
const shufflePlaylist = ref(false);
const isSelectionMode = ref(false);
const selectedIds = ref<Set<string>>(new Set());
const isQueuingPlaylist = ref(false);
const searchInputRef = ref<HTMLInputElement | null>(null);

// Recommendations & Library Shelves
const relatedTracks = ref<SearchResult[]>([]);
const isLoadingRelated = ref(false);
const topTracks = ref<TopTrackResult[]>([]);
const isLoadingTop = ref(false);

const requestedIds = ref<Set<string>>(new Set());

const serverState = computed(() => jukeboxClient.state.value);
const myRole = computed(() => jukeboxClient.myRole.value);
const isHost = computed(() => myRole.value === "host" || jukeboxClient.isAdmin.value);
const isDjOrHost = computed(() => isHost.value || myRole.value === "dj");
const isListener = computed(() => myRole.value === "listener");
const guardrails = computed(() => serverState.value?.guardrails);
const currentClientId = computed(() => jukeboxClient.clientId.value);
const activeQueueIds = computed(() => {
  const ids = new Set<string>();
  if (props.nowPlaying?.id) ids.add(props.nowPlaying.id);
  for (const t of serverState.value?.queue || []) {
    ids.add(t.id);
  }
  return ids;
});

const myPendingCount = computed(() => {
  const cid = currentClientId.value;
  if (!cid) return 0;
  return (serverState.value?.queue || []).filter(
    (t) => (t.requestedByClientId || t.voters?.[0]?.clientId) === cid
  ).length;
});

const remainingQuota = computed(() => {
  if (isHost.value) return 25;
  const cap = guardrails.value?.maxPendingPerClient ?? 3;
  if (cap <= 0) return 25;
  return Math.max(0, cap - myPendingCount.value);
});

const selectedTracks = computed(() => {
  if (!isSelectionMode.value || selectedIds.value.size === 0) {
    return searchResults.value;
  }
  return searchResults.value.filter((t) => selectedIds.value.has(t.id));
});

const batchQueueTargetCount = computed(() => {
  const pool = selectedTracks.value.filter((t) => !activeQueueIds.value.has(t.id));
  if (isHost.value) return Math.min(25, pool.length);
  const eligible = pool.filter((t) => !isOverDurationLimit(t));
  const cap = guardrails.value?.maxPendingPerClient ?? 3;
  return cap <= 0 ? Math.min(25, eligible.length) : Math.min(remainingQuota.value, eligible.length);
});

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let searchAbortController: AbortController | null = null;
let relatedAbortController: AbortController | null = null;

function isTrackInRoom(trackId: string): boolean {
  return activeQueueIds.value.has(trackId);
}

function isOverDurationLimit(track: SearchResult): boolean {
  if (isHost.value) return false;
  const maxSec = guardrails.value?.maxDurationSec ?? 480;
  return maxSec > 0 && track.duration > 0 && track.duration > maxSec;
}

function performSearch() {
  if (searchAbortController) {
    searchAbortController.abort();
  }
  const q = query.value.trim();
  if (!q) {
    searchResults.value = [];
    resolveMode.value = "search";
    playlistInfo.value = null;
    relatedPlaylist.value = null;
    selectedIds.value = new Set();
    isSelectionMode.value = false;
    isSearching.value = false;
    return;
  }

  isSearching.value = true;
  searchAbortController = new AbortController();

  const provider = activeProvider.value;

  void (async () => {
    try {
      const resolved = await resolveCatalogQuery(q, provider, searchAbortController?.signal);
      resolveMode.value = resolved.mode;
      playlistInfo.value = resolved.playlist ?? null;
      relatedPlaylist.value = resolved.relatedPlaylist ?? null;
      searchResults.value = resolved.tracks;
      selectedIds.value = new Set();
      isSelectionMode.value = false;
    } catch (e: any) {
      if (e.name !== "AbortError") {
        console.warn("[catalog search] error:", e);
      }
    } finally {
      isSearching.value = false;
    }
  })();
}

watch(query, (val) => {
  if (debounceTimer) clearTimeout(debounceTimer);
  const isUrl = /^https?:\/\//i.test(val.trim());
  debounceTimer = setTimeout(performSearch, isUrl ? 100 : 280);
});

watch(activeProvider, () => {
  if (query.value.trim() && resolveMode.value === "search") {
    performSearch();
  }
});

watch(
  () => props.initialQuery,
  (val) => {
    if (val !== undefined && val !== query.value) {
      query.value = val;
      if (val.trim()) performSearch();
    }
  }
);

watch(
  () => props.initialSection,
  (sec) => {
    if (sec) {
      activeSection.value = sec;
      if (query.value.trim()) {
        query.value = "";
        searchResults.value = [];
      }
    }
  }
);

// Fetch shelves data
async function loadRelated() {
  if (relatedAbortController) relatedAbortController.abort();
  relatedAbortController = new AbortController();

  isLoadingRelated.value = true;
  try {
    const videoId =
      props.nowPlaying?.provider === "yt" && !props.nowPlaying?.id.startsWith("sc:")
        ? props.nowPlaying.id
        : undefined;
    const artist = props.nowPlaying?.artist;
    const list = await getRelatedTracks(videoId, artist, relatedAbortController.signal);
    relatedTracks.value = list;
  } catch (e: any) {
    if (e.name !== "AbortError") {
      console.warn("[catalog] related tracks error:", e);
    }
  } finally {
    isLoadingRelated.value = false;
  }
}

async function loadTop() {
  isLoadingTop.value = true;
  try {
    const list = await getTopTracks(20);
    topTracks.value = list;
  } catch (e) {
    console.warn("[catalog] top tracks error:", e);
  } finally {
    isLoadingTop.value = false;
  }
}

async function loadRecents() {
  await refreshRecents({ scope: "room", limit: 25 });
}

watch(
  () => props.nowPlaying?.id,
  () => {
    void loadRelated();
    void loadRecents();
  }
);

onMounted(() => {
  void loadRelated();
  void loadTop();
  void loadRecents();
  if (customPlaylists.value.length === 0 && autoMixes.value.length === 0) {
    void refreshPlaylists();
  }
  void refreshRoomFavorites();
});

function handleRequest(track: SearchResult) {
  const alreadyQueued = isTrackInRoom(track.id);
  const blockedByDuration = isOverDurationLimit(track);

  jukeboxClient.send({
    type: "requestTrack",
    track,
    nickname: props.nickname,
  });

  if (!alreadyQueued && !blockedByDuration && !isListener.value) {
    requestedIds.value.add(track.id);
    recordUserRecent(track);
    if (isHost.value || remainingQuota.value > 0) {
      jukeboxClient.addToast(`Queued "${track.title}"`, "success");
    }
    emit("requestTrack", track);
  }
}

function openRelatedPlaylist() {
  if (!relatedPlaylist.value) return;
  query.value = relatedPlaylist.value.url;
  performSearch();
}

function toggleTrackSelection(trackId: string) {
  const next = new Set(selectedIds.value);
  if (next.has(trackId)) {
    next.delete(trackId);
  } else {
    next.add(trackId);
  }
  selectedIds.value = next;
}

function toggleSelectAll() {
  if (selectedIds.value.size === searchResults.value.length) {
    selectedIds.value = new Set();
  } else {
    selectedIds.value = new Set(searchResults.value.map((t) => t.id));
  }
}

function handleQueuePlaylist() {
  if (isQueuingPlaylist.value || isListener.value) return;
  const tracksToQueue = selectedTracks.value;
  if (tracksToQueue.length === 0) return;

  isQueuingPlaylist.value = true;
  jukeboxClient.requestPlaylist(tracksToQueue, {
    playlistTitle: playlistInfo.value?.title || "Playlist",
    shuffle: shufflePlaylist.value,
    nickname: props.nickname,
  });

  setTimeout(() => {
    isQueuingPlaylist.value = false;
  }, 1200);
}

function handleToggleFavorite(track: SearchResult) {
  const added = toggleFavorite(track);
  if (added) {
    jukeboxClient.addToast("Saved to Favorites", "success");
  } else {
    jukeboxClient.addToast("Removed from Favorites", "info");
  }
}

function clearSearch() {
  query.value = "";
  searchResults.value = [];
  searchInputRef.value?.focus();
}

function onSearchInputKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    if (query.value) {
      e.preventDefault();
      clearSearch();
    }
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    const firstResultBtn = document.querySelector<HTMLElement>(
      ".search-results-section button, .shelf-card button"
    );
    firstResultBtn?.focus();
  }
}

function formatDuration(sec: number): string {
  if (!sec || isNaN(sec)) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function handleImageError(e: Event, track: SearchResult) {
  const target = e.target as HTMLImageElement;
  if (!target) return;
  const cleanId = track.id.replace(/^sc:/, "");
  const fallbackUrl = `https://i.ytimg.com/vi/${cleanId}/hqdefault.jpg`;
  if (target.src !== fallbackUrl) {
    target.src = fallbackUrl;
  }
}
</script>

<template>
  <div class="catalog-page flex flex-col gap-5 text-[#f4f6fb]">
    <!-- Sticky Search Panel with Tactical Controls -->
    <div class="sticky top-1 z-20 bg-[#11141d]/95 p-3.5 sm:p-4 rounded-xl border-2 border-white/18 flex flex-col gap-3 shadow-[4px_4px_0px_#000] backdrop-blur-xl">
      <!-- HUD Header Tag -->
      <div class="flex items-center justify-between px-0.5 text-[10px] font-mono font-bold tracking-wider uppercase text-[#9ba3b8]">
        <span class="flex items-center gap-1.5 text-[#d4ff00]">
          <span class="w-1.5 h-1.5 rounded-full bg-[#d4ff00] animate-pulse"></span>
          <span>MUSIC CATALOG // SEARCH</span>
        </span>
        <span class="text-[#00f0ff] hidden sm:inline">1-TAP QUEUE</span>
      </div>

      <!-- Search Input Capsule -->
      <div class="relative flex items-center bg-[#090b10] border-2 border-white/18 rounded-lg px-3.5 py-2.5 transition-all focus-within:border-[#d4ff00]">
        <div class="text-[#9ba3b8] shrink-0 mr-2.5">
          <UiIcon name="search" :size="17" />
        </div>
        <input
          ref="searchInputRef"
          v-model="query"
          type="text"
          placeholder="Search songs, artists, or paste a YouTube/SoundCloud link..."
          aria-label="Search songs, artists, or audio links"
          class="w-full bg-transparent border-none outline-none text-sm text-white placeholder-[#6c748a] font-medium search-input"
          @keydown="onSearchInputKeydown"
        />
        <span v-if="!query" class="kbd-badge ml-2 shrink-0 hidden sm:inline-flex" title="Press '/' to focus search">/</span>
        <button
          v-if="query"
          class="w-6 h-6 rounded-md bg-white/10 hover:bg-[#ff3366] text-[#9ba3b8] hover:text-white flex items-center justify-center shrink-0 ml-1 active:scale-90 transition-all cursor-pointer"
          title="Clear search (Esc)"
          aria-label="Clear search"
          @click="clearSearch"
        >
          <UiIcon name="x" :size="12" />
        </button>
      </div>

      <!-- Provider Filter Chips -->
      <div class="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
        <div class="flex items-center gap-1.5">
          <button
            class="px-3 py-1 rounded-md border font-display text-xs font-bold uppercase tracking-wider transition-all active:scale-95 cursor-pointer"
            :class="activeProvider === 'yt_music' ? 'bg-[#d4ff00] text-[#090b10] border-white' : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'"
            @click="activeProvider = 'yt_music'"
          >
            YT Music
          </button>
          <button
            class="px-3 py-1 rounded-md border font-display text-xs font-bold uppercase tracking-wider transition-all active:scale-95 cursor-pointer"
            :class="activeProvider === 'yt_normal' ? 'bg-[#00f0ff] text-[#090b10] border-white' : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'"
            @click="activeProvider = 'yt_normal'"
          >
            YT Video
          </button>
          <button
            class="px-3 py-1 rounded-md border font-display text-xs font-bold uppercase tracking-wider transition-all active:scale-95 cursor-pointer"
            :class="activeProvider === 'sc' ? 'bg-[#ffb800] text-[#090b10] border-white' : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'"
            @click="activeProvider = 'sc'"
          >
            SoundCloud
          </button>
        </div>

        <div v-if="isSearching" class="flex items-center gap-1.5 text-xs text-[#00f0ff] animate-pulse font-mono font-bold">
          <UiIcon name="radio" :size="12" />
          <span>SEARCHING...</span>
        </div>
      </div>
    </div>

    <!-- VIEW STATE A: Active Search / Link / Playlist Results -->
    <div v-if="query.trim().length > 0" class="search-results-section flex flex-col gap-3">
      <div class="flex items-center justify-between px-1">
        <div class="font-display text-xs font-bold uppercase tracking-wider text-[#9ba3b8] flex items-center gap-1.5">
          <UiIcon :name="resolveMode === 'playlist' ? 'list-music' : 'search'" :size="13" class="text-[#d4ff00]" />
          <span>
            {{ resolveMode === 'playlist' ? `Playlist Tracks (${searchResults.length})` : `Search Results (${searchResults.length})` }}
          </span>
        </div>
        <button class="text-xs font-display font-bold uppercase text-[#00f0ff] hover:underline cursor-pointer" @click="clearSearch">
          Back to Library
        </button>
      </div>

      <!-- Smart Detection Banner for watch?v=...&list=... -->
      <div
        v-if="relatedPlaylist && !isSearching"
        class="bg-[#00f0ff]/10 border border-[#00f0ff]/45 rounded-xl p-3 flex items-center justify-between gap-3 flex-wrap shadow-[3px_3px_0px_#000]"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-8 h-8 rounded-lg bg-[#00f0ff]/20 border border-[#00f0ff]/50 flex items-center justify-center text-[#00f0ff] shrink-0">
            <UiIcon name="list-music" :size="15" />
          </div>
          <div class="min-w-0">
            <div class="text-xs font-display font-bold uppercase tracking-wider text-[#00f0ff]">
              {{ relatedPlaylist.label }}
            </div>
            <div class="text-[11px] text-[#cbd5e1]">
              This link points to a YouTube playlist or mix. Open the full tracklist?
            </div>
          </div>
        </div>
        <button
          type="button"
          class="px-3 py-1.5 rounded-lg bg-[#00f0ff] hover:bg-white text-[#090b10] border border-white font-display text-xs font-bold uppercase tracking-wider cursor-pointer active:scale-95 transition-all shrink-0"
          @click="openRelatedPlaylist"
        >
          Open Playlist
        </button>
      </div>

      <!-- Playlist Header & Batch Queue Controls -->
      <div
        v-if="resolveMode === 'playlist' && playlistInfo && searchResults.length > 0 && !isSearching"
        class="bg-[#161a25] border-2 border-[#d4ff00]/50 rounded-xl p-3.5 flex flex-col gap-3 shadow-[4px_4px_0px_#000]"
      >
        <div class="flex items-start justify-between gap-3 flex-wrap">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap mb-1">
              <span
                class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase text-white"
                :class="playlistInfo.source === 'yt' ? 'bg-[#ff3366]' : 'bg-[#ff7a00]'"
              >
                {{ playlistInfo.source === 'yt' ? 'YouTube Playlist' : 'SoundCloud Set' }}
              </span>
              <span
                class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border"
                :class="
                  isHost
                    ? 'bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/40'
                    : isListener || remainingQuota === 0
                      ? 'bg-[#ff3366]/15 text-[#ff8aa6] border-[#ff3366]/40'
                      : 'bg-[#00f0ff]/15 text-[#00f0ff] border-[#00f0ff]/40'
                "
              >
                <template v-if="isHost">HOST BATCH: MAX 25 TRACKS/CLICK</template>
                <template v-else-if="isListener">LISTENER: LISTEN-ONLY MODE</template>
                <template v-else-if="remainingQuota === 0">QUOTA FULL (WAIT FOR YOUR TURN)</template>
                <template v-else>QUOTA LEFT: {{ remainingQuota }}/{{ guardrails?.maxPendingPerClient ?? 3 }} TRACKS</template>
              </span>
            </div>
            <h3 class="font-display text-sm sm:text-base font-bold text-white truncate" :title="playlistInfo.title">
              {{ playlistInfo.title }}
            </h3>
            <p class="text-[11px] text-[#9ba3b8] truncate">
              {{ playlistInfo.author ? `${playlistInfo.author} · ` : '' }}{{ searchResults.length }} tracks loaded
            </p>
          </div>
        </div>

        <div class="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-white/10">
          <div class="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              class="px-2.5 py-1.5 rounded-lg border font-display text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
              :class="
                shufflePlaylist
                  ? 'bg-[#00f0ff] text-[#090b10] border-white'
                  : 'bg-[#090b10] text-[#9ba3b8] border-white/15 hover:text-white'
              "
              @click="shufflePlaylist = !shufflePlaylist"
            >
              <UiIcon name="shuffle" :size="12" />
              <span>Shuffle {{ shufflePlaylist ? 'ON' : 'OFF' }}</span>
            </button>

            <button
              type="button"
              class="px-2.5 py-1.5 rounded-lg border font-display text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
              :class="
                isSelectionMode
                  ? 'bg-[#ffb800] text-[#090b10] border-white'
                  : 'bg-[#090b10] text-[#9ba3b8] border-white/15 hover:text-white'
              "
              @click="isSelectionMode = !isSelectionMode"
            >
              <UiIcon name="check" :size="12" />
              <span>Select Tracks</span>
            </button>

            <button
              v-if="isSelectionMode"
              type="button"
              class="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-white/15 text-[11px] font-mono font-bold text-[#9ba3b8] hover:text-white cursor-pointer"
              @click="toggleSelectAll"
            >
              {{ selectedIds.size === searchResults.length ? 'Clear All' : 'Select All' }}
            </button>

            <button
              v-if="isDjOrHost"
              type="button"
              class="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#ffb800]/40 hover:border-[#ffb800] text-[11px] font-display font-bold uppercase text-[#ffb800] flex items-center gap-1 cursor-pointer"
              @click="
                jukeboxClient.createOfficePlaylist({
                  name: playlistInfo.title || 'Imported Playlist',
                  description: playlistInfo.author ? `Imported from ${playlistInfo.author}` : 'Imported to Office Playlists',
                  accentColor: 'amber',
                  isCollaborative: true,
                  sourceType: 'imported',
                  tracks: selectedTracks,
                })
              "
            >
              <UiIcon name="folder-plus" :size="12" />
              <span>Save Office Playlist</span>
            </button>
          </div>

          <button
            type="button"
            :disabled="isListener || isQueuingPlaylist || batchQueueTargetCount === 0"
            class="px-3.5 py-1.5 rounded-lg border font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed active:scale-95"
            :class="
              batchQueueTargetCount > 0 && !isListener
                ? 'bg-[#d4ff00] hover:bg-white text-[#090b10] border-white shadow-[2px_2px_0px_#000]'
                : 'bg-[#090b10] text-[#6c748a] border-white/15'
            "
            @click="handleQueuePlaylist"
          >
            <UiIcon name="plus" :size="13" :strokeWidth="2.5" />
            <span v-if="isSelectionMode && selectedIds.size > 0">
              Queue Selected ({{ batchQueueTargetCount }})
            </span>
            <span v-else>
              Queue Playlist ({{ batchQueueTargetCount }})
            </span>
          </button>
        </div>
      </div>

      <!-- Loading State -->
      <div v-if="isSearching && searchResults.length === 0" class="bg-[#11141d] border border-white/15 p-8 rounded-xl flex flex-col items-center justify-center gap-3 text-center">
        <div class="w-10 h-10 rounded-full bg-[#d4ff00]/15 border border-[#d4ff00]/40 flex items-center justify-center text-[#d4ff00] animate-spin">
          <UiIcon name="disc" :size="22" />
        </div>
        <p class="text-xs font-mono text-[#9ba3b8]">TUNING ANTENNA & FETCHING TRACKS...</p>
      </div>

      <!-- No Results State -->
      <div v-else-if="!isSearching && searchResults.length === 0" class="bg-[#11141d] border-2 border-dashed border-white/15 p-8 rounded-xl flex flex-col items-center justify-center text-center gap-2">
        <UiIcon name="search" :size="28" class="text-[#6c748a] mb-1" />
        <h4 class="font-display text-sm font-bold uppercase text-white">No Tracks Found</h4>
        <p class="text-xs text-[#9ba3b8] max-w-xs">
          Couldn't find anything matching "<span class="text-white font-semibold">{{ query }}</span>". Try searching for artist name, track title, or a public YouTube/SoundCloud playlist link.
        </p>
      </div>

      <!-- Populated Results List -->
      <transition-group v-else name="list" tag="div" class="flex flex-col gap-2">
        <div
          v-for="track in searchResults"
          :key="track.id"
          class="bg-[#11141d] border border-white/15 hover:border-[#d4ff00]/60 p-2.5 sm:p-3 rounded-xl flex items-center gap-3 transition-all shadow-[3px_3px_0px_#000]"
          :class="{ 'border-[#ffb800]/60 bg-[#ffb800]/5': isSelectionMode && selectedIds.has(track.id) }"
        >
          <!-- Optional Selection Checkbox -->
          <button
            v-if="resolveMode === 'playlist' && isSelectionMode"
            type="button"
            class="w-5 h-5 rounded border flex items-center justify-center shrink-0 cursor-pointer transition-all"
            :class="
              selectedIds.has(track.id)
                ? 'bg-[#ffb800] border-white text-[#090b10]'
                : 'bg-[#090b10] border-white/25 text-transparent hover:border-white/60'
            "
            :aria-label="`Select ${track.title}`"
            @click="toggleTrackSelection(track.id)"
          >
            <UiIcon name="check" :size="12" :strokeWidth="3" />
          </button>

          <!-- Thumbnail with Provider Badge -->
          <div class="relative w-12 h-12 rounded-lg overflow-hidden bg-[#090b10] shrink-0 border border-white/15">
            <img
              v-if="track.thumbnail"
              :src="track.thumbnail"
              :alt="track.title"
              class="w-full h-full object-cover"
              loading="lazy"
              @error="(e) => handleImageError(e, track)"
            />
            <div v-else class="w-full h-full flex items-center justify-center text-[#6c748a]">
              <UiIcon name="disc" :size="18" />
            </div>
            <span
              class="absolute bottom-0.5 right-0.5 px-1 py-0.2 rounded text-[8px] font-mono font-bold uppercase text-white tracking-wider"
              :class="track.provider === 'yt' ? 'bg-[#ff3366]' : 'bg-[#ff7a00]'"
            >
              {{ track.provider }}
            </span>
          </div>

          <!-- Metadata -->
          <div class="flex-1 min-w-0 flex flex-col gap-0.5">
            <div class="text-xs sm:text-sm font-bold text-white truncate leading-snug" :title="track.title">
              {{ track.title }}
            </div>
            <div class="flex items-center gap-2 text-[11px] text-[#9ba3b8] truncate">
              <span class="truncate">{{ track.artist }}</span>
              <span v-if="track.duration" class="tabular-nums text-[#6c748a] shrink-0 font-mono">
                • {{ formatDuration(track.duration) }}
              </span>
              <span
                v-if="isOverDurationLimit(track)"
                class="px-1.5 py-0.2 rounded bg-[#ff3366]/15 border border-[#ff3366]/40 text-[#ff8aa6] text-[9px] font-mono font-bold shrink-0"
                title="Melebihi batas durasi jam kerja untuk non-Host"
              >
                &gt; {{ Math.round((guardrails?.maxDurationSec ?? 480) / 60) }}m
              </span>
              <span
                v-else-if="isTrackInRoom(track.id)"
                class="px-1.5 py-0.2 rounded bg-[#10b981]/15 border border-[#10b981]/40 text-[#10b981] text-[9px] font-mono font-bold shrink-0"
              >
                In Room
              </span>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="flex items-center gap-1.5 shrink-0">
            <button
              class="w-8 h-8 rounded-lg border flex items-center justify-center active:scale-90 transition-all cursor-pointer"
              :class="isFavorite(track.id) ? 'text-[#090b10] bg-[#ffb800] border-white' : 'bg-[#161a25] border-white/15 text-[#9ba3b8] hover:text-[#ffb800]'"
              :title="isFavorite(track.id) ? 'Remove Favorite' : 'Save to Favorites'"
              :aria-label="isFavorite(track.id) ? 'Remove from favorites' : 'Save to favorites'"
              @click="handleToggleFavorite(track)"
            >
              <UiIcon v-if="isFavorite(track.id)" name="star-filled" :size="13" />
              <UiIcon v-else name="star" :size="13" />
            </button>

            <button
              v-if="!isListener"
              type="button"
              class="w-8 h-8 rounded-lg bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#00f0ff] flex items-center justify-center active:scale-90 transition-all cursor-pointer"
              title="Add to Office Playlist"
              :aria-label="`Add ${track.title} to Office Playlist`"
              @click="(e) => openPlaylistPicker(track, e)"
            >
              <UiIcon name="folder-plus" :size="13" />
            </button>

            <button
              class="text-xs px-3 py-1.5 rounded-lg border font-display font-bold uppercase tracking-wider flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
              :class="
                isTrackInRoom(track.id) || requestedIds.has(track.id)
                  ? 'bg-[#10b981] border-white text-[#090b10]'
                  : 'bg-[#d4ff00] hover:bg-[#e2ff4d] border-white text-[#090b10]'
              "
              :aria-label="isTrackInRoom(track.id) || requestedIds.has(track.id) ? 'Track already queued' : 'Request track ' + track.title"
              @click="handleRequest(track)"
            >
              <UiIcon v-if="isTrackInRoom(track.id) || requestedIds.has(track.id)" name="check" :size="12" :strokeWidth="2.5" />
              <UiIcon v-else name="plus" :size="12" :strokeWidth="2.5" />
              <span>{{ isTrackInRoom(track.id) || requestedIds.has(track.id) ? 'Queued' : 'Queue' }}</span>
            </button>
          </div>
        </div>
      </transition-group>
    </div>

    <!-- VIEW STATE B: Search & Library Hub -->
    <div v-else class="discovery-hub flex flex-col gap-5">
      <!-- 4-Tab Library Navigation Strip -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#090b10] border border-white/15">
        <button
          type="button"
          class="min-h-[40px] px-2.5 rounded-lg font-display text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          :class="activeSection === 'discover' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white hover:bg-[#161a25]'"
          @click="activeSection = 'discover'"
        >
          <UiIcon name="sparkles" :size="13" />
          <span>Discover</span>
        </button>

        <button
          type="button"
          class="min-h-[40px] px-2.5 rounded-lg font-display text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          :class="activeSection === 'playlists' ? 'bg-[#00f0ff] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white hover:bg-[#161a25]'"
          @click="activeSection = 'playlists'"
        >
          <UiIcon name="list-music" :size="13" />
          <span>Playlists</span>
          <span class="font-mono text-[10px] opacity-80 tabular-nums">({{ customPlaylists.length + autoMixes.length }})</span>
        </button>

        <button
          type="button"
          class="min-h-[40px] px-2.5 rounded-lg font-display text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          :class="activeSection === 'favorites' ? 'bg-[#ffb800] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white hover:bg-[#161a25]'"
          @click="activeSection = 'favorites'"
        >
          <UiIcon name="star-filled" :size="13" />
          <span>Favorites</span>
          <span class="font-mono text-[10px] opacity-80 tabular-nums">({{ favorites.length }})</span>
        </button>

        <button
          type="button"
          class="min-h-[40px] px-2.5 rounded-lg font-display text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          :class="activeSection === 'recents' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white hover:bg-[#161a25]'"
          @click="activeSection = 'recents'"
        >
          <UiIcon name="clock" :size="13" />
          <span>Recents</span>
          <span class="font-mono text-[10px] opacity-80 tabular-nums">({{ roomRecents.length }})</span>
        </button>
      </div>

      <!-- TAB 1: DISCOVER -->
      <template v-if="activeSection === 'discover'">
        <!-- Shelf 1: Related to Current Song -->
        <section v-if="nowPlaying || relatedTracks.length > 0" class="flex flex-col gap-2.5">
          <div class="flex items-center justify-between px-1">
            <div class="flex items-center gap-2">
              <div class="w-6 h-6 rounded-md bg-[#00f0ff]/15 border border-[#00f0ff]/40 flex items-center justify-center text-[#00f0ff]">
                <UiIcon name="sparkles" :size="13" />
              </div>
              <h3 class="font-display text-xs sm:text-sm font-bold uppercase tracking-wide text-white flex items-center gap-1.5">
                <span>Related to Now Playing</span>
                <span v-if="nowPlaying" class="font-sans text-[11px] font-normal normal-case text-[#9ba3b8] truncate max-w-[150px] sm:max-w-[220px]">
                  ({{ nowPlaying.title }})
                </span>
              </h3>
            </div>
          </div>

          <div class="shelf-scroll">
            <div
              v-for="track in relatedTracks"
              :key="track.id"
              class="shelf-card bg-[#11141d] border border-white/15 w-40 sm:w-44 p-2.5 rounded-xl flex flex-col gap-2 shrink-0 shadow-[3px_3px_0px_#000]"
            >
              <div class="relative w-full aspect-square rounded-lg overflow-hidden bg-[#090b10] border border-white/10 group">
                <img
                  v-if="track.thumbnail"
                  :src="track.thumbnail"
                  :alt="track.title"
                  class="w-full h-full object-cover select-none"
                  loading="lazy"
                  @error="(e) => handleImageError(e, track)"
                />
                <div v-else class="w-full h-full flex items-center justify-center text-[#6c748a]">
                  <UiIcon name="disc" :size="28" />
                </div>
                <button
                  class="absolute bottom-2 right-2 w-8 h-8 rounded-lg flex items-center justify-center shadow-[2px_2px_0px_#000] active:scale-90 transition-all border border-white cursor-pointer"
                  :class="requestedIds.has(track.id) ? 'bg-[#10b981] text-[#090b10]' : 'bg-[#d4ff00] hover:bg-white text-[#090b10]'"
                  :title="`Request ${track.title}`"
                  @click="handleRequest(track)"
                >
                  <UiIcon v-if="requestedIds.has(track.id)" name="check" :size="14" :strokeWidth="2.5" />
                  <UiIcon v-else name="plus" :size="14" :strokeWidth="2.5" />
                </button>
              </div>

              <div class="flex flex-col min-w-0">
                <h4 class="text-xs font-bold text-white truncate leading-tight" :title="track.title">
                  {{ track.title }}
                </h4>
                <p class="text-[11px] text-[#9ba3b8] truncate mt-0.5">
                  {{ track.artist }}
                </p>
                <div class="flex items-center justify-between text-[10px] text-[#6c748a] mt-1">
                  <span class="font-mono tabular-nums">{{ formatDuration(track.duration) }}</span>
                  <div class="flex items-center gap-1.5">
                    <button
                      v-if="!isListener"
                      type="button"
                      class="hover:text-[#00f0ff] transition-colors cursor-pointer"
                      title="Add to Office Playlist"
                      @click.stop="(e) => openPlaylistPicker(track, e)"
                    >
                      <UiIcon name="folder-plus" :size="12" />
                    </button>
                    <button
                      class="hover:text-[#ffb800] transition-colors cursor-pointer"
                      :class="isFavorite(track.id) ? 'text-[#ffb800]' : 'text-[#6c748a]'"
                      @click.stop="handleToggleFavorite(track)"
                    >
                      <UiIcon v-if="isFavorite(track.id)" name="star-filled" :size="12" />
                      <UiIcon v-else name="star" :size="12" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Shelf 2: Office Charts & Top Hits -->
        <section v-if="topTracks.length > 0" class="flex flex-col gap-2.5">
          <div class="flex items-center justify-between px-1">
            <div class="flex items-center gap-2">
              <div class="w-6 h-6 rounded-md bg-[#ffb800]/15 border border-[#ffb800]/40 flex items-center justify-center text-[#ffb800]">
                <UiIcon name="crown" :size="13" />
              </div>
              <h3 class="font-display text-xs sm:text-sm font-bold uppercase tracking-wide text-white">Office Charts & Top Hits</h3>
            </div>
            <span class="text-[11px] text-[#d4ff00] font-mono font-bold tabular-nums">{{ topTracks.length }} HITS</span>
          </div>

          <div class="shelf-scroll">
            <div
              v-for="(track, index) in topTracks"
              :key="track.id"
              class="shelf-card bg-[#11141d] border border-white/15 w-40 sm:w-44 p-2.5 rounded-xl flex flex-col gap-2 shrink-0 shadow-[3px_3px_0px_#000]"
            >
              <div class="relative w-full aspect-square rounded-lg overflow-hidden bg-[#090b10] border border-white/10">
                <img
                  v-if="track.thumbnail"
                  :src="track.thumbnail"
                  :alt="track.title"
                  class="w-full h-full object-cover select-none"
                  loading="lazy"
                  @error="(e) => handleImageError(e, track)"
                />
                <div v-else class="w-full h-full flex items-center justify-center text-[#6c748a]">
                  <UiIcon name="disc" :size="28" />
                </div>

                <!-- Rank Badge -->
                <span
                  class="absolute top-1.5 left-1.5 px-2 py-0.5 rounded font-display text-[10px] font-bold tracking-wider uppercase shadow-[2px_2px_0px_#000]"
                  :class="index === 0 ? 'bg-[#ffb800] text-[#090b10]' : index === 1 ? 'bg-[#f4f6fb] text-[#090b10]' : index === 2 ? 'bg-[#00f0ff] text-[#090b10]' : 'bg-[#090b10]/90 text-white border border-white/20'"
                >
                  #{{ index + 1 }}
                </span>

                <button
                  class="absolute bottom-2 right-2 w-8 h-8 rounded-lg flex items-center justify-center shadow-[2px_2px_0px_#000] active:scale-90 transition-all border border-white cursor-pointer"
                  :class="requestedIds.has(track.id) ? 'bg-[#10b981] text-[#090b10]' : 'bg-[#d4ff00] hover:bg-white text-[#090b10]'"
                  :title="`Request ${track.title}`"
                  @click="handleRequest(track)"
                >
                  <UiIcon v-if="requestedIds.has(track.id)" name="check" :size="14" :strokeWidth="2.8" />
                  <UiIcon v-else name="plus" :size="14" :strokeWidth="2.8" />
                </button>
              </div>

              <div class="flex flex-col min-w-0">
                <h4 class="text-xs font-bold text-white truncate leading-tight" :title="track.title">
                  {{ track.title }}
                </h4>
                <p class="text-[11px] text-[#9ba3b8] truncate mt-0.5">
                  {{ track.artist }}
                </p>
                <div class="flex items-center justify-between text-[10px] text-[#ffb800] mt-1 font-mono font-semibold">
                  <span class="tabular-nums">{{ track.playCount }} plays</span>
                  <div class="flex items-center gap-1.5">
                    <button
                      v-if="!isListener"
                      type="button"
                      class="text-[#6c748a] hover:text-[#00f0ff] transition-colors cursor-pointer"
                      title="Add to Office Playlist"
                      @click.stop="(e) => openPlaylistPicker(track, e)"
                    >
                      <UiIcon name="folder-plus" :size="12" />
                    </button>
                    <button
                      type="button"
                      class="hover:text-[#ffb800] transition-colors cursor-pointer"
                      :class="isFavorite(track.id) ? 'text-[#ffb800]' : 'text-[#6c748a]'"
                      @click.stop="handleToggleFavorite(track)"
                    >
                      <UiIcon v-if="isFavorite(track.id)" name="star-filled" :size="12" />
                      <UiIcon v-else name="star" :size="12" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Shelf 3: Office Playlists & Auto-Mixes Preview -->
        <section v-if="customPlaylists.length + autoMixes.length > 0" class="flex flex-col gap-2.5">
          <div class="flex items-center justify-between px-1">
            <div class="flex items-center gap-2">
              <div class="w-6 h-6 rounded-md bg-[#d4ff00]/15 border border-[#d4ff00]/40 flex items-center justify-center text-[#d4ff00]">
                <UiIcon name="list-music" :size="13" />
              </div>
              <h3 class="font-display text-xs sm:text-sm font-bold uppercase tracking-wide text-white">
                Office Playlists & Auto-Mixes
              </h3>
            </div>
            <button
              type="button"
              class="text-xs font-display font-bold uppercase text-[#00f0ff] hover:underline cursor-pointer"
              @click="activeSection = 'playlists'"
            >
              Open All →
            </button>
          </div>

          <div class="shelf-scroll">
            <div
              v-for="pl in [...customPlaylists, ...autoMixes].slice(0, 8)"
              :key="pl.id"
              class="shelf-card bg-[#11141d] border w-44 sm:w-48 p-3 rounded-xl flex flex-col gap-2.5 shrink-0 shadow-[3px_3px_0px_#000]"
              :class="getPlaylistAccentStyle(pl.accentColor).border"
            >
              <div class="flex items-center justify-between gap-2">
                <div
                  class="w-9 h-9 rounded-lg border flex items-center justify-center shrink-0"
                  :class="getPlaylistAccentStyle(pl.accentColor).iconBox"
                >
                  <UiIcon :name="(pl.icon as any) || 'list-music'" :size="16" />
                </div>
                <span class="font-mono text-[10px] font-bold text-[#9ba3b8] tabular-nums">
                  {{ pl.trackCount }} tracks
                </span>
              </div>

              <div class="min-w-0">
                <h4 class="font-display text-xs font-bold text-white truncate">{{ pl.name }}</h4>
                <p class="text-[11px] text-[#9ba3b8] truncate">{{ pl.badge || (pl.isCollaborative ? "Collaborative" : "Curated") }}</p>
              </div>

              <div class="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  :disabled="isListener || pl.trackCount === 0"
                  class="flex-1 min-h-[36px] px-2.5 rounded-md bg-[#d4ff00] hover:bg-white text-[#090b10] border border-white font-display text-[11px] font-bold uppercase flex items-center justify-center gap-1 disabled:opacity-45 cursor-pointer"
                  @click="jukeboxClient.requestPlaylist(pl.tracks, { playlistTitle: pl.name, shuffle: true, nickname })"
                >
                  <UiIcon name="shuffle" :size="11" />
                  <span>Spin</span>
                </button>
                <button
                  type="button"
                  class="min-h-[36px] px-2.5 rounded-md bg-[#161a25] border border-white/15 text-[11px] font-display font-bold uppercase text-white hover:border-[#00f0ff] cursor-pointer"
                  @click="activeSection = 'playlists'"
                >
                  View
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- Shelf 4: Jump Back In (Latest 5 Recently Played) -->
        <section class="flex flex-col gap-2.5 pt-1">
          <div class="flex items-center justify-between px-1">
            <div class="flex items-center gap-2">
              <div class="w-6 h-6 rounded-md bg-[#00f0ff]/15 border border-[#00f0ff]/40 flex items-center justify-center text-[#00f0ff]">
                <UiIcon name="clock" :size="13" />
              </div>
              <h3 class="font-display text-xs sm:text-sm font-bold uppercase tracking-wide text-white">
                Recently Played
              </h3>
            </div>
            <button
              type="button"
              class="text-xs font-display font-bold uppercase text-[#00f0ff] hover:underline cursor-pointer"
              @click="activeSection = 'recents'"
            >
              Full History ({{ roomRecents.length }}) →
            </button>
          </div>

          <div v-if="roomRecents.length === 0" class="bg-[#11141d] border border-white/15 p-5 rounded-xl text-center text-xs text-[#9ba3b8]">
            No recently played tracks yet. Queue a track or spin an Office Mix to get started!
          </div>

          <div v-else class="bg-[#11141d] border border-white/15 rounded-xl divide-y divide-white/10 overflow-hidden">
            <div
              v-for="track in roomRecents.slice(0, 5)"
              :key="track.id"
              class="p-2.5 flex items-center gap-3 hover:bg-[#171b26] transition-colors"
            >
              <div class="w-10 h-10 rounded-lg overflow-hidden bg-[#090b10] shrink-0 border border-white/10">
                <img
                  v-if="track.thumbnail"
                  :src="track.thumbnail"
                  :alt="track.title"
                  class="w-full h-full object-cover"
                  loading="lazy"
                  @error="(e) => handleImageError(e, track)"
                />
                <div v-else class="w-full h-full flex items-center justify-center text-[#6c748a]">
                  <UiIcon name="disc" :size="16" />
                </div>
              </div>

              <div class="flex-1 min-w-0 flex flex-col gap-0.5">
                <div class="text-xs font-bold text-white truncate" :title="track.title">{{ track.title }}</div>
                <div class="text-[11px] text-[#9ba3b8] truncate">
                  {{ track.artist }}
                  <span class="font-mono text-[#00f0ff]"> · {{ formatRelativeTime(track.lastPlayedAt) }}</span>
                </div>
              </div>

              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer"
                  :class="isFavorite(track.id) ? 'bg-[#ffb800] text-[#090b10] border-white' : 'bg-[#161a25] border-white/15 text-[#9ba3b8] hover:text-[#ffb800]'"
                  @click="handleToggleFavorite(track)"
                >
                  <UiIcon :name="isFavorite(track.id) ? 'star-filled' : 'star'" :size="12" />
                </button>
                <button
                  v-if="!isListener"
                  type="button"
                  class="w-8 h-8 rounded-lg bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#00f0ff] flex items-center justify-center cursor-pointer"
                  title="Add to Office Playlist"
                  @click="(e) => openPlaylistPicker(track, e)"
                >
                  <UiIcon name="folder-plus" :size="12" />
                </button>
                <button
                  type="button"
                  class="min-h-[32px] px-3 rounded-lg border font-display text-xs font-bold uppercase flex items-center gap-1 cursor-pointer"
                  :class="
                    isTrackInRoom(track.id) || requestedIds.has(track.id)
                      ? 'bg-[#10b981] border-white text-[#090b10]'
                      : 'bg-[#d4ff00] hover:bg-white border-white text-[#090b10]'
                  "
                  @click="handleRequest(track)"
                >
                  <UiIcon :name="isTrackInRoom(track.id) || requestedIds.has(track.id) ? 'check' : 'plus'" :size="11" />
                  <span>{{ isTrackInRoom(track.id) || requestedIds.has(track.id) ? 'Queued' : 'Queue' }}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </template>

      <!-- TAB 2: OFFICE PLAYLISTS -->
      <OfficePlaylistsPanel
        v-else-if="activeSection === 'playlists'"
        :nickname="nickname"
        :activeQueueIds="activeQueueIds"
        :requestedIds="requestedIds"
        :isHost="isHost"
        :isDjOrHost="isDjOrHost"
        :isListener="isListener"
        :remainingQuota="remainingQuota"
        :maxPendingPerClient="guardrails?.maxPendingPerClient ?? 3"
        :maxDurationSec="guardrails?.maxDurationSec ?? 480"
        @requestTrack="handleRequest"
        @openPlaylistPicker="openPlaylistPicker"
      />

      <!-- TAB 3: FAVORITES -->
      <FavoritesLibraryPanel
        v-else-if="activeSection === 'favorites'"
        :nickname="nickname"
        :activeQueueIds="activeQueueIds"
        :requestedIds="requestedIds"
        :isDjOrHost="isDjOrHost"
        :isListener="isListener"
        @requestTrack="handleRequest"
        @openPlaylistPicker="openPlaylistPicker"
      />

      <!-- TAB 4: RECENTLY PLAYED -->
      <RecentlyPlayedPanel
        v-else-if="activeSection === 'recents'"
        :nickname="nickname"
        :activeQueueIds="activeQueueIds"
        :requestedIds="requestedIds"
        :isDjOrHost="isDjOrHost"
        :isListener="isListener"
        @requestTrack="handleRequest"
        @openPlaylistPicker="openPlaylistPicker"
      />
    </div>

    <PlaylistPickerPopover
      :track="pickerTrack"
      :anchorEl="pickerAnchor"
      :isOpen="isPickerOpen"
      @close="isPickerOpen = false"
    />
  </div>
</template>
