<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { personaAudio } from "../../shared/personaAudio.ts";
import UiIcon from "../UiIcon.vue";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "selectSong", song: { videoId: string; title: string; artist: string; duration: number; albumArt?: string }): void;
  (e: "randomSong"): void;
}>();

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef, () => props.isOpen);

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && props.isOpen) {
    emit("close");
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});

const lbState = computed(() => jukeboxClient.lyricBombState.value);
const pickerTimeLeft = computed(() => lbState.value?.pickerTimeLeft ?? null);

const activeTab = ref<"office" | "search">("office");
const selectedCategory = ref<string>("All");
const officeFilterQuery = ref("");

const officeTracks = ref<any[]>([]);
const isLoadingOfficeTracks = ref(false);

const searchQuery = ref("");
const searchResults = ref<any[]>([]);
const isSearching = ref(false);
const searchError = ref<string | null>(null);

// Validation state when user clicks a track
const validatingTrackId = ref<string | null>(null);
const validationErrors = ref<Record<string, string>>({});

function isTestSongItem(item: any): boolean {
  if (!item) return true;
  const id = String(item.videoId || item.trackId || item.id || "").toLowerCase();
  const title = String(item.title || "").toLowerCase();
  const artist = String(item.artist || "").toLowerCase();
  const thumb = String(item.thumbnail || "").toLowerCase();
  if (id.startsWith("test")) return true;
  if (
    title === "office chill anthem" ||
    title === "synthwave beats to focus" ||
    title.includes("lagu test") ||
    title.includes("test track") ||
    title.includes("testing")
  ) {
    return true;
  }
  if (artist === "the developers" || artist === "synthmaster" || artist === "artis test") {
    return true;
  }
  if (thumb.includes("example.com")) return true;
  return false;
}

const categories = computed(() => {
  const cats = new Set<string>(["All"]);
  for (const t of officeTracks.value) {
    if (t.category) cats.add(t.category);
  }
  return Array.from(cats);
});

const filteredOfficeTracks = computed(() => {
  let list = officeTracks.value;
  if (selectedCategory.value !== "All") {
    list = list.filter((t) => t.category === selectedCategory.value);
  }
  const q = officeFilterQuery.value.trim().toLowerCase();
  if (q) {
    list = list.filter(
      (t) =>
        String(t.title || "").toLowerCase().includes(q) ||
        String(t.artist || "").toLowerCase().includes(q)
    );
  }
  return list;
});

async function loadOfficeTracks() {
  isLoadingOfficeTracks.value = true;
  try {
    const res = await fetch("/api/lyricbomb/office-playlist");
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        officeTracks.value = data
          .filter((item) => !isTestSongItem(item))
          .map((item) => ({
            id: item.videoId || item.id,
            videoId: item.videoId || item.id,
            title: item.title,
            artist: item.artist,
            duration: item.duration || 210,
            thumbnail: item.thumbnail || "",
            badge:
              item.badge ||
              (item.playCount > 1 ? `🔥 Played ${item.playCount}x` : "🎵 Room Playlist"),
            category:
              item.category ||
              (item.playCount >= 2 ? "Most Played" : "Recently Played"),
          }));
        return;
      }
    }

    // Fallback to /api/tracks/top + /api/tracks/recent
    const [topRes, recentRes] = await Promise.all([
      fetch("/api/tracks/top?limit=40"),
      fetch("/api/tracks/recent?limit=30"),
    ]);
    const combined: any[] = [];
    const seenIds = new Set<string>();

    if (topRes.ok) {
      const topData = await topRes.json();
      if (Array.isArray(topData)) {
        for (const item of topData) {
          const vid = item.trackId || item.id;
          if (vid && !vid.startsWith("sc:") && !seenIds.has(vid) && !isTestSongItem(item)) {
            seenIds.add(vid);
            combined.push({
              id: vid,
              videoId: vid,
              title: item.title,
              artist: item.artist,
              duration: item.duration || 210,
              thumbnail: item.thumbnail,
              badge: item.playCount ? `🔥 Played ${item.playCount}x` : "Room Favorite",
              category: (item.playCount || 1) >= 2 ? "Most Played" : "Recently Played",
            });
          }
        }
      }
    }

    if (recentRes.ok) {
      const recentData = await recentRes.json();
      if (Array.isArray(recentData)) {
        for (const item of recentData) {
          const vid = item.trackId || item.id;
          if (vid && !vid.startsWith("sc:") && !seenIds.has(vid) && !isTestSongItem(item)) {
            seenIds.add(vid);
            combined.push({
              id: vid,
              videoId: vid,
              title: item.title,
              artist: item.artist,
              duration: item.duration || 210,
              thumbnail: item.thumbnail,
              badge: "⏱️ Recently Played",
              category: "Recently Played",
            });
          }
        }
      }
    }

    officeTracks.value = combined;
  } catch (err) {
    console.warn("Failed to load room playlist for Lyric Bomb:", err);
  } finally {
    isLoadingOfficeTracks.value = false;
  }
}

let searchDebounce: any = null;
function handleSearchInput() {
  if (searchDebounce) clearTimeout(searchDebounce);
  const q = searchQuery.value.trim();
  if (!q) {
    searchResults.value = [];
    return;
  }
  searchDebounce = setTimeout(async () => {
    isSearching.value = true;
    searchError.value = null;
    try {
      const res = await fetch(`/api/lyricbomb/search?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const raw = await res.json();
        searchResults.value = Array.isArray(raw) ? raw.filter((item) => !isTestSongItem(item)) : [];
      } else {
        searchError.value = "Failed to search tracks. Try again.";
      }
    } catch (err: any) {
      searchError.value = err?.message || "Connection lost";
    } finally {
      isSearching.value = false;
    }
  }, 300);
}

function handleSurpriseMe() {
  personaAudio.playSelect();
  emit("randomSong");
}

async function chooseValidatedTrack(track: any) {
  const trackId = track.videoId || track.id;
  personaAudio.playCursor();
  validatingTrackId.value = trackId;
  delete validationErrors.value[trackId];

  try {
    const res = await fetch("/api/lyricbomb/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        videoId: trackId,
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        albumArt: track.thumbnail,
      }),
    });

    const data = await res.json();
    if (data.valid && data.songInfo) {
      emit("selectSong", {
        videoId: trackId,
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        albumArt: track.thumbnail,
      });
    } else {
      personaAudio.playMiss();
      validationErrors.value[trackId] =
        data.reason || "This track doesn't have time-synced lyrics yet. Please pick another song.";
    }
  } catch (err: any) {
    personaAudio.playMiss();
    validationErrors.value[trackId] = "Failed to verify lyrics: " + (err?.message || "Connection lost");
  } finally {
    validatingTrackId.value = null;
  }
}

watch(
  () => props.isOpen,
  (open) => {
    if (open) {
      loadOfficeTracks();
    }
  }
);

onMounted(() => {
  loadOfficeTracks();
});
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5 bg-[#090b10]/85 backdrop-blur-md animate-fadeIn select-none"
  >
    <div
      ref="modalRef"
      role="dialog"
      aria-modal="true"
      aria-label="Pick a Song for Lyric Bomb"
      class="bg-[#11141d] border border-white/15 w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden"
    >
      <!-- Header -->
      <div class="p-3.5 sm:p-5 bg-[#161a25] border-b border-white/10 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-10 h-10 rounded-xl bg-[#ff3366]/20 border border-[#ff3366]/40 text-[#ff3366] flex items-center justify-center font-black text-lg shrink-0">
            💣
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h2 class="text-sm sm:text-lg font-black uppercase tracking-wider text-white truncate font-display">
                Pick a Song for Lyric Bomb
              </h2>
              <span
                v-if="pickerTimeLeft !== null"
                class="px-2 py-0.5 rounded text-[10px] font-mono font-black border uppercase"
                :class="pickerTimeLeft <= 10 ? 'bg-[#ff3366] text-white border-[#ff3366] animate-pulse' : 'bg-[#ffb800]/15 text-[#ffb800] border-[#ffb800]/40'"
              >
                ⏳ {{ pickerTimeLeft }}s
              </span>
              <span
                v-else
                class="px-2 py-0.5 rounded text-[10px] font-mono font-black border uppercase bg-[#00f0ff]/15 text-[#00f0ff] border-[#00f0ff]/40"
              >
                🎧 Take Your Time
              </span>
            </div>
            <p class="text-[11px] text-[#00f0ff] font-mono truncate">
              Pick from songs already played in the room, or search YouTube Music!
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            @click="handleSurpriseMe"
            class="px-3 py-1.5 bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-[11px] uppercase tracking-wider rounded-lg active:scale-95 transition-all cursor-pointer flex items-center gap-1"
            title="Instantly pick a random song from the Room Playlist"
          >
            <span>🎲</span>
            <span class="hidden sm:inline">Surprise Me</span>
          </button>

          <button
            type="button"
            @click="$emit('close')"
            class="h-8 px-2.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
            aria-label="Close song picker (Esc)"
          >
            <span class="kbd-badge text-[9px]">Esc</span>
            <UiIcon name="x" class="w-4 h-4" />
          </button>
        </div>
      </div>

      <!-- Tab Buttons -->
      <div class="grid grid-cols-2 border-b border-white/10 bg-[#090b10] p-2 gap-2">
        <button
          type="button"
          @click="activeTab = 'office'; personaAudio.playCursor()"
          class="py-2 px-3 rounded-lg font-black text-[10px] sm:text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
          :class="activeTab === 'office' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-slate-400 hover:text-white bg-[#161a25]'"
        >
          <span>🎵 Room Playlist ({{ officeTracks.length }})</span>
        </button>
        <button
          type="button"
          @click="activeTab = 'search'; personaAudio.playCursor()"
          class="py-2 px-3 rounded-lg font-black text-[10px] sm:text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer"
          :class="activeTab === 'search' ? 'bg-[#00f0ff] text-[#090b10]' : 'text-slate-400 hover:text-white bg-[#161a25]'"
        >
          <span>🔍 Search New Song</span>
        </button>
      </div>

      <!-- Body / Scroll Area -->
      <div class="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3.5">
        <!-- TAB 1: ROOM PLAYLIST -->
        <div v-if="activeTab === 'office'" class="space-y-3">
          <div class="bg-[#d4ff00]/10 border border-[#d4ff00]/30 p-2.5 rounded-xl text-[11px] text-[#d4ff00] flex items-center justify-between gap-2">
            <span>🎵 Tracks recently played in this room. Lyrics will be verified automatically!</span>
          </div>

          <!-- Filter Bar & Category Pills -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                v-for="cat in categories"
                :key="cat"
                type="button"
                @click="selectedCategory = cat; personaAudio.playCursor()"
                class="px-3 py-1 rounded-full text-[10px] font-mono font-bold uppercase whitespace-nowrap border transition-all cursor-pointer"
                :class="selectedCategory === cat ? 'bg-[#d4ff00] text-[#090b10] border-[#d4ff00]' : 'bg-[#161a25] text-slate-300 border-white/15 hover:border-white/35'"
              >
                {{ cat }}
              </button>
            </div>

            <input
              v-model="officeFilterQuery"
              type="text"
              placeholder="Filter room tracks..."
              class="w-full sm:w-56 bg-[#090b10] border border-white/20 focus:border-[#d4ff00] px-3 py-1.5 rounded-lg text-xs text-white placeholder-slate-500 outline-none"
            />
          </div>

          <div v-if="isLoadingOfficeTracks" class="py-12 text-center text-slate-400 font-mono text-xs">
            Loading Room Playlist...
          </div>

          <div v-else-if="filteredOfficeTracks.length > 0" class="space-y-2">
            <div
              v-for="track in filteredOfficeTracks"
              :key="track.id"
              class="bg-[#161a25] border border-white/10 hover:border-[#d4ff00]/50 p-3 rounded-xl flex flex-col gap-2 transition-all"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-3 overflow-hidden">
                  <img
                    v-if="track.thumbnail"
                    :src="track.thumbnail"
                    class="w-11 h-11 rounded-lg object-cover border border-white/10 shrink-0"
                    alt="art"
                  />
                  <div class="overflow-hidden">
                    <span class="text-[9px] font-mono text-[#ffb800] uppercase">{{ track.badge }}</span>
                    <h4 class="text-sm font-black text-white truncate">{{ track.title }}</h4>
                    <p class="text-xs text-slate-400 truncate">{{ track.artist }}</p>
                  </div>
                </div>

                <button
                  type="button"
                  :disabled="validatingTrackId === track.id"
                  @click="chooseValidatedTrack(track)"
                  class="px-4 py-2 rounded-lg text-xs font-black uppercase tracking-wider shrink-0 transition-all bg-[#d4ff00] hover:bg-white text-[#090b10] cursor-pointer disabled:opacity-50 disabled:cursor-wait"
                >
                  <span v-if="validatingTrackId === track.id" class="animate-pulse">Checking Lyrics...</span>
                  <span v-else>Select Song</span>
                </button>
              </div>

              <div
                v-if="validationErrors[track.id]"
                class="bg-[#ff3366]/15 border border-[#ff3366]/40 p-2 rounded-lg text-[11px] text-rose-200 font-mono flex items-center gap-2"
              >
                <span>⚠️</span>
                <span>{{ validationErrors[track.id] }}</span>
              </div>
            </div>
          </div>

          <div v-else class="py-8 text-center text-slate-400 text-xs font-mono">
            No matching songs in the Room Playlist. Try the Search New Song tab!
          </div>
        </div>

        <!-- TAB 2: SEARCH YOUTUBE MUSIC -->
        <div v-else class="space-y-4">
          <!-- Input -->
          <div class="relative">
            <input
              v-model="searchQuery"
              @input="handleSearchInput"
              type="text"
              placeholder="Enter a song title or artist (e.g., Coldplay, YOASOBI, Queen, Sheila On 7)..."
              class="w-full bg-[#090b10] border border-white/20 focus:border-[#00f0ff] px-4 py-2.5 rounded-xl text-sm text-white placeholder-slate-500 outline-none"
            />
            <div v-if="isSearching" class="absolute right-3 top-3 text-[#00f0ff] text-xs font-mono animate-pulse">
              Searching songs...
            </div>
          </div>

          <div class="bg-[#00f0ff]/10 border border-[#00f0ff]/30 p-2.5 rounded-xl text-[11px] text-[#00f0ff] flex items-start gap-2">
            <span class="text-sm">💡</span>
            <span>Supports Indonesian, English, and Japanese/Anime tracks (with automatic Romaji!). Lyrics are verified as soon as you click "Select Song".</span>
          </div>

          <!-- Results -->
          <div v-if="searchResults.length > 0" class="space-y-2.5">
            <div
              v-for="track in searchResults"
              :key="track.id"
              class="bg-[#161a25] border border-white/10 hover:border-[#00f0ff]/50 p-3 rounded-xl flex flex-col gap-2 transition-all"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-3 overflow-hidden">
                  <img
                    v-if="track.thumbnail"
                    :src="track.thumbnail"
                    class="w-11 h-11 rounded-lg object-cover border border-white/10 shrink-0"
                    alt="art"
                  />
                  <div class="overflow-hidden">
                    <h4 class="text-sm font-black text-white truncate">{{ track.title }}</h4>
                    <p class="text-xs text-slate-400 truncate">{{ track.artist }}</p>
                  </div>
                </div>

                <button
                  type="button"
                  :disabled="validatingTrackId === track.id"
                  @click="chooseValidatedTrack(track)"
                  class="px-4 py-2 rounded-lg text-xs font-black uppercase tracking-wider shrink-0 transition-all bg-[#00f0ff] hover:bg-white text-[#090b10] cursor-pointer disabled:opacity-50 disabled:cursor-wait"
                >
                  <span v-if="validatingTrackId === track.id" class="flex items-center gap-1.5 animate-pulse">
                    <span>Checking lyrics...</span>
                  </span>
                  <span v-else>Select Song</span>
                </button>
              </div>

              <!-- Error Reason Banner if validation fails on this song -->
              <div
                v-if="validationErrors[track.id]"
                class="bg-[#ff3366]/15 border border-[#ff3366]/40 p-2 rounded-lg text-[11px] text-rose-200 font-mono flex items-center gap-2"
              >
                <span>⚠️</span>
                <span>{{ validationErrors[track.id] }}</span>
              </div>
            </div>
          </div>
          <div v-else-if="searchError" class="py-8 text-center text-[#ff3366] text-xs font-mono">
            {{ searchError }}
          </div>
          <div v-else-if="searchQuery.trim() && !isSearching" class="py-8 text-center text-slate-400 text-xs font-mono">
            No songs found. Try a different search or pick from the Room Playlist.
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes fadeIn {
  from { opacity: 0; transform: scale(0.98); }
  to { opacity: 1; transform: scale(1); }
}
.animate-fadeIn {
  animation: fadeIn 0.15s ease-out;
}
</style>
