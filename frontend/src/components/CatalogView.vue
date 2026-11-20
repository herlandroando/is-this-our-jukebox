<script setup lang="ts">
import { ref, computed, watch, onMounted } from "vue";
import type { AudioProvider, QueueTrack, SearchFilterProvider, SearchResult, TopTrackResult } from "../shared/types.ts";
import { searchTracks, getRelatedTracks, getTopTracks, getRecentTracks } from "../shared/api.ts";
import { jukeboxClient } from "../shared/ws.ts";
import { useFavorites } from "../shared/useFavorites.ts";
import UiIcon from "./UiIcon.vue";

const props = defineProps<{
  nickname: string;
  nowPlaying: QueueTrack | null;
  initialQuery?: string;
}>();

const emit = defineEmits<{
  (e: "requestTrack", track: SearchResult): void;
}>();

const { favorites, isFavorite, toggleFavorite, recordUserRecent } = useFavorites();

const query = ref(props.initialQuery || "");
const activeProvider = ref<SearchFilterProvider>("yt_music");
const isSearching = ref(false);
const searchResults = ref<SearchResult[]>([]);
const searchInputRef = ref<HTMLInputElement | null>(null);

// Recommendations & Library Shelves
const relatedTracks = ref<SearchResult[]>([]);
const isLoadingRelated = ref(false);
const topTracks = ref<TopTrackResult[]>([]);
const isLoadingTop = ref(false);
const officeRecents = ref<SearchResult[]>([]);
const isLoadingRecents = ref(false);

const historyTab = ref<"recents" | "favorites">("recents");
const requestedIds = ref<Set<string>>(new Set());

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let searchAbortController: AbortController | null = null;
let relatedAbortController: AbortController | null = null;

function performSearch() {
  if (searchAbortController) {
    searchAbortController.abort();
  }
  const q = query.value.trim();
  if (!q) {
    searchResults.value = [];
    isSearching.value = false;
    return;
  }

  isSearching.value = true;
  searchAbortController = new AbortController();

  const provider = activeProvider.value;

  void (async () => {
    try {
      const list = await searchTracks(q, provider, searchAbortController?.signal);
      searchResults.value = list;
    } catch (e: any) {
      if (e.name !== "AbortError") {
        console.warn("[catalog search] error:", e);
      }
    } finally {
      isSearching.value = false;
    }
  })();
}

watch(query, () => {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(performSearch, 280);
});

watch(activeProvider, () => {
  if (query.value.trim()) {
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
  isLoadingRecents.value = true;
  try {
    const list = await getRecentTracks(undefined, 20);
    officeRecents.value = list;
  } catch (e) {
    console.warn("[catalog] recents error:", e);
  } finally {
    isLoadingRecents.value = false;
  }
}

watch(
  () => props.nowPlaying?.id,
  () => {
    void loadRelated();
  }
);

onMounted(() => {
  void loadRelated();
  void loadTop();
  void loadRecents();
});

function handleRequest(track: SearchResult) {
  requestedIds.value.add(track.id);
  jukeboxClient.send({
    type: "requestTrack",
    track,
    nickname: props.nickname,
  });
  recordUserRecent(track);
  jukeboxClient.addToast(`Queued "${track.title}"`, "success");
  emit("requestTrack", track);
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

    <!-- VIEW STATE A: Active Search Results -->
    <div v-if="query.trim().length > 0" class="search-results-section flex flex-col gap-3">
      <div class="flex items-center justify-between px-1">
        <div class="font-display text-xs font-bold uppercase tracking-wider text-[#9ba3b8] flex items-center gap-1.5">
          <UiIcon name="search" :size="13" class="text-[#d4ff00]" />
          <span>Search Results ({{ searchResults.length }})</span>
        </div>
        <button class="text-xs font-display font-bold uppercase text-[#00f0ff] hover:underline cursor-pointer" @click="clearSearch">
          Back to Library
        </button>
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
          Couldn't find anything matching "<span class="text-white font-semibold">{{ query }}</span>". Try searching for artist name or track title.
        </p>
      </div>

      <!-- Populated Results List -->
      <transition-group v-else name="list" tag="div" class="flex flex-col gap-2">
        <div
          v-for="track in searchResults"
          :key="track.id"
          class="bg-[#11141d] border border-white/15 hover:border-[#d4ff00]/60 p-2.5 sm:p-3 rounded-xl flex items-center gap-3 transition-all shadow-[3px_3px_0px_#000]"
        >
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
              class="text-xs px-3 py-1.5 rounded-lg border font-display font-bold uppercase tracking-wider flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
              :class="requestedIds.has(track.id) ? 'bg-[#10b981] border-white text-[#090b10]' : 'bg-[#d4ff00] hover:bg-[#e2ff4d] border-white text-[#090b10]'"
              :aria-label="requestedIds.has(track.id) ? 'Track already queued' : 'Request track ' + track.title"
              @click="handleRequest(track)"
            >
              <UiIcon v-if="requestedIds.has(track.id)" name="check" :size="12" :strokeWidth="2.5" />
              <UiIcon v-else name="plus" :size="12" :strokeWidth="2.5" />
              <span>{{ requestedIds.has(track.id) ? 'Queued' : 'Queue' }}</span>
            </button>
          </div>
        </div>
      </transition-group>
    </div>

    <!-- VIEW STATE B: Multi-Shelf Music Library & Discovery -->
    <div v-else class="discovery-hub flex flex-col gap-6">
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
      </section>

      <!-- Shelf 2: Office Top Hits -->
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
                <span class="text-[#6c748a]">{{ formatDuration(track.duration) }}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Shelf 3: History & Saved Bookmarks -->
      <section class="flex flex-col gap-3 pt-1">
        <div class="flex items-center justify-between px-1">
          <div class="p-1 rounded-lg bg-[#090b10] border border-white/15 flex items-center gap-1">
            <button
              class="px-3 py-1 rounded-md font-display text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
              :class="historyTab === 'recents' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
              @click="historyTab = 'recents'"
            >
              Office Recents ({{ officeRecents.length }})
            </button>
            <button
              class="px-3 py-1 rounded-md font-display text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
              :class="historyTab === 'favorites' ? 'bg-[#ffb800] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
              @click="historyTab = 'favorites'"
            >
              Saved Favorites ({{ favorites.length }})
            </button>
          </div>
        </div>

        <!-- Recents List -->
        <div v-if="historyTab === 'recents'" class="flex flex-col gap-2">
          <div v-if="officeRecents.length === 0" class="bg-[#11141d] border border-white/15 p-6 rounded-xl text-center text-xs text-[#9ba3b8]">
            No recently played tracks yet. Add some to get the session started!
          </div>
          <div
            v-for="track in officeRecents"
            :key="track.id"
            class="bg-[#11141d] border border-white/15 hover:border-[#00f0ff]/50 p-2.5 rounded-xl flex items-center gap-3 transition-all"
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
              <div class="text-[11px] text-[#9ba3b8] truncate">{{ track.artist }}</div>
            </div>

            <button
              class="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1"
              @click="handleRequest(track)"
            >
              <UiIcon v-if="requestedIds.has(track.id)" name="check" :size="11" />
              <UiIcon v-else name="plus" :size="11" />
              <span>{{ requestedIds.has(track.id) ? 'Queued' : 'Add' }}</span>
            </button>
          </div>
        </div>

        <!-- Favorites List -->
        <div v-else class="flex flex-col gap-2">
          <div v-if="favorites.length === 0" class="bg-[#11141d] border border-white/15 p-6 rounded-xl text-center text-xs text-[#9ba3b8]">
            You haven't favorited any tracks yet. Tap the star icon on any song to save it!
          </div>
          <div
            v-for="track in favorites"
            :key="track.id"
            class="bg-[#11141d] border border-white/15 hover:border-[#ffb800]/50 p-2.5 rounded-xl flex items-center gap-3 transition-all"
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
              <div class="text-[11px] text-[#9ba3b8] truncate">{{ track.artist }}</div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button
                class="w-7 h-7 rounded-lg bg-[#161a25] border border-white/15 flex items-center justify-center text-[#ff3366] hover:bg-[#ff3366] hover:text-white active:scale-90 transition-colors cursor-pointer"
                title="Remove from favorites"
                @click="handleToggleFavorite(track)"
              >
                <UiIcon name="trash-2" :size="12" />
              </button>
              <button
                class="btn-primary text-xs px-3 py-1.5 flex items-center gap-1"
                @click="handleRequest(track)"
              >
                <UiIcon v-if="requestedIds.has(track.id)" name="check" :size="11" />
                <UiIcon v-else name="plus" :size="11" />
                <span>{{ requestedIds.has(track.id) ? 'Queued' : 'Add' }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
