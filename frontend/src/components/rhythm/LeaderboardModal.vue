<script setup lang="ts">
import { ref, computed, onMounted, watch } from "vue";
import type { GlobalUserRanking, QueueTrack, RankedSongSummary, RhythmScoreEntry } from "../../shared/types.ts";
import { fetchAllRankedSongs, fetchGlobalRankings, fetchTrackLeaderboard } from "../../shared/api.ts";
import UiIcon from "../UiIcon.vue";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";

const props = defineProps<{
  currentTrack: QueueTrack | null;
  isOpen: boolean;
  onClose: () => void;
}>();

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef, () => props.isOpen);

type LeaderboardTab = "current" | "songs" | "global";
const activeTab = ref<LeaderboardTab>("current");

// State
const isLoading = ref(false);
const currentSongScores = ref<RhythmScoreEntry[]>([]);
const allSongs = ref<RankedSongSummary[]>([]);
const globalRankings = ref<GlobalUserRanking[]>([]);
const songSearchQuery = ref("");

// Detail for a selected song from the All Songs tab
const selectedSongDetail = ref<RankedSongSummary | null>(null);
const selectedSongScores = ref<RhythmScoreEntry[]>([]);
const isLoadingDetail = ref(false);

const filteredSongs = computed(() => {
  const q = songSearchQuery.value.trim().toLowerCase();
  if (!q) return allSongs.value;
  return allSongs.value.filter(
    (s) => s.trackTitle.toLowerCase().includes(q) || s.trackArtist.toLowerCase().includes(q)
  );
});

watch(
  () => props.isOpen,
  (open) => {
    if (open) {
      loadData();
    }
  }
);

watch(activeTab, () => {
  selectedSongDetail.value = null;
  loadData();
});

onMounted(() => {
  if (props.isOpen) {
    loadData();
  }
});

async function loadData() {
  isLoading.value = true;
  try {
    if (activeTab.value === "current") {
      if (props.currentTrack?.id) {
        currentSongScores.value = await fetchTrackLeaderboard(props.currentTrack.id, 20);
      } else {
        currentSongScores.value = [];
      }
    } else if (activeTab.value === "songs") {
      allSongs.value = await fetchAllRankedSongs();
    } else if (activeTab.value === "global") {
      globalRankings.value = await fetchGlobalRankings(25);
    }
  } catch (err) {
    console.error("Failed to load leaderboard data:", err);
  } finally {
    isLoading.value = false;
  }
}

async function viewSongScores(song: RankedSongSummary) {
  selectedSongDetail.value = song;
  isLoadingDetail.value = true;
  try {
    selectedSongScores.value = await fetchTrackLeaderboard(song.trackId, 15);
  } catch (err) {
    console.error("Failed to fetch song scores:", err);
  } finally {
    isLoadingDetail.value = false;
  }
}
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#090b10]/85 backdrop-blur-md animate-in fade-in duration-200"
    @click.self="onClose"
  >
    <div
      ref="modalRef"
      role="dialog"
      aria-modal="true"
      aria-label="Room Leaderboard"
      class="bg-[#11141d] border border-white/15 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-[0_24px_64px_rgba(0,0,0,0.85)] overflow-hidden animate-in zoom-in-95 duration-200 text-white"
    >
      <!-- Header -->
      <div class="px-5 py-4 border-b border-white/10 bg-[#161a25] flex items-center justify-between">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-[#ffb800]/15 border border-[#ffb800]/40 text-[#ffb800] flex items-center justify-center text-xl">
            🏆
          </div>
          <div>
            <h2 class="font-black text-lg sm:text-xl tracking-tight font-display uppercase">Room Leaderboard</h2>
            <p class="text-xs text-slate-400 font-mono">HALL OF FAME // RHYTHM MANIA 4K</p>
          </div>
        </div>
        <button
          @click="onClose"
          class="h-8 px-2.5 rounded-lg bg-[#090b10] border border-white/15 hover:bg-white/10 flex items-center gap-1.5 text-slate-400 hover:text-white transition-colors cursor-pointer text-xs"
          aria-label="Close leaderboard modal (Esc)"
        >
          <span class="kbd-badge text-[9px]">Esc</span>
          <span>✕</span>
        </button>
      </div>

      <!-- Tab Navigation -->
      <div role="tablist" class="flex border-b border-white/10 bg-[#090b10]/60 px-5 pt-2">
        <button
          role="tab"
          :aria-selected="activeTab === 'current'"
          @click="activeTab = 'current'"
          class="pb-2.5 px-3 font-bold text-xs sm:text-sm border-b-2 transition-all cursor-pointer"
          :class="
            activeTab === 'current'
              ? 'border-[#d4ff00] text-[#d4ff00]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          "
        >
          🎵 Now Playing
        </button>
        <button
          role="tab"
          :aria-selected="activeTab === 'songs'"
          @click="activeTab = 'songs'"
          class="pb-2.5 px-3 font-bold text-xs sm:text-sm border-b-2 transition-all cursor-pointer"
          :class="
            activeTab === 'songs'
              ? 'border-[#00f0ff] text-[#00f0ff]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          "
        >
          📚 All Songs
        </button>
        <button
          role="tab"
          :aria-selected="activeTab === 'global'"
          @click="activeTab = 'global'"
          class="pb-2.5 px-3 font-bold text-xs sm:text-sm border-b-2 transition-all cursor-pointer"
          :class="
            activeTab === 'global'
              ? 'border-[#ffb800] text-[#ffb800]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          "
        >
          👑 Top Players
        </button>
      </div>

      <!-- Tab Content Area -->
      <div class="flex-1 overflow-y-auto p-4 sm:p-5">
        <!-- TAB 1: NOW PLAYING -->
        <div v-if="activeTab === 'current'">
          <div v-if="currentTrack" class="flex items-center gap-3 p-3 bg-[#161a25] rounded-xl border border-white/10 mb-4">
            <img
              v-if="currentTrack.thumbnail"
              :src="currentTrack.thumbnail"
              class="w-12 h-12 rounded-lg object-cover border border-white/10"
            />
            <div class="truncate flex-1">
              <div class="font-bold text-sm truncate text-white">{{ currentTrack.title }}</div>
              <div class="text-xs text-slate-400 truncate">{{ currentTrack.artist }}</div>
            </div>
          </div>

          <div v-if="isLoading" class="text-center py-10 text-slate-500 text-sm">
            Loading scores...
          </div>
          <div
            v-else-if="currentSongScores.length === 0"
            class="text-center py-12 px-4 rounded-xl bg-[#090b10]/60 border border-dashed border-white/15 text-slate-400 text-sm"
          >
            <div class="text-3xl mb-2">🎮</div>
            <div class="font-bold text-slate-200">No Records for This Track Yet</div>
            <p class="text-xs text-slate-500 mt-1">
              Be the first in the room to set a 4K Mania score on this song!
            </p>
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="(score, idx) in currentSongScores"
              :key="score.id"
              class="flex items-center justify-between p-3 rounded-xl bg-[#161a25] border border-white/10 hover:border-white/25 transition-all text-xs sm:text-sm"
            >
              <div class="flex items-center gap-3 truncate">
                <span
                  class="w-6 text-center font-black font-mono"
                  :class="idx === 0 ? 'text-[#ffb800]' : idx === 1 ? 'text-slate-300' : idx === 2 ? 'text-amber-500' : 'text-slate-500'"
                >
                  {{ idx + 1 }}.
                </span>
                <span
                  class="w-8 h-8 rounded-lg font-black flex items-center justify-center text-xs shrink-0"
                  :class="
                    score.grade === 'SS' || score.grade === 'S'
                      ? 'bg-[#ffb800] text-[#090b10] font-extrabold'
                      : score.grade === 'A'
                      ? 'bg-[#d4ff00] text-[#090b10] font-bold'
                      : score.grade === 'B'
                      ? 'bg-[#00f0ff] text-[#090b10] font-bold'
                      : 'bg-[#090b10] text-white border border-white/15'
                  "
                >
                  {{ score.grade }}
                </span>
                <div class="truncate">
                  <div class="font-bold truncate text-white flex items-center gap-1.5">
                    <span>{{ score.nickname }}</span>
                    <span v-if="idx === 0" class="text-xs">👑</span>
                  </div>
                  <div class="text-[11px] text-slate-400">
                    Acc: <span class="text-[#d4ff00] font-semibold">{{ score.accuracy }}%</span> • Combo: {{ score.maxCombo }}x
                  </div>
                </div>
              </div>

              <div class="text-right shrink-0">
                <div class="font-mono font-black text-sm sm:text-base text-white">
                  {{ score.score.toLocaleString() }}
                </div>
                <div class="text-[10px] text-slate-400 uppercase font-semibold">
                  {{ score.difficulty }}
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB 2: ALL SONGS (BROWSER) -->
        <div v-else-if="activeTab === 'songs'">
          <!-- Search input -->
          <div class="relative mb-4">
            <input
              v-model="songSearchQuery"
              type="text"
              placeholder="Search songs or artists..."
              class="w-full bg-[#090b10] border border-white/15 rounded-xl py-2.5 px-4 pl-10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#00f0ff] transition-colors"
            />
            <span class="absolute left-3.5 top-3 text-slate-500 text-sm">🔍</span>
          </div>

          <!-- Song Detail Modal Layer -->
          <div v-if="selectedSongDetail" class="mb-5 p-4 bg-[#090b10] border border-[#00f0ff]/40 rounded-xl">
            <div class="flex items-center justify-between pb-3 border-b border-white/10 mb-3">
              <div class="truncate">
                <div class="text-xs text-[#00f0ff] font-mono font-bold uppercase tracking-wider">Track Top 10 Records</div>
                <h3 class="font-bold text-sm sm:text-base truncate">{{ selectedSongDetail.trackTitle }}</h3>
              </div>
              <button
                @click="selectedSongDetail = null"
                class="text-xs px-2.5 py-1 bg-[#161a25] hover:bg-white/10 rounded-lg text-slate-300 border border-white/15 cursor-pointer"
              >
                ✕ Back
              </button>
            </div>

            <div v-if="isLoadingDetail" class="text-center py-6 text-slate-500 text-xs">
              Loading details...
            </div>
            <div v-else-if="selectedSongScores.length === 0" class="text-center py-6 text-slate-500 text-xs">
              No scores yet.
            </div>
            <div v-else class="space-y-1.5 max-h-64 overflow-y-auto">
              <div
                v-for="(s, idx) in selectedSongScores"
                :key="s.id"
                class="flex items-center justify-between p-2 rounded-lg bg-[#161a25] border border-white/10 text-xs"
              >
                <div class="flex items-center gap-2 truncate">
                  <span class="font-bold text-slate-500 w-4">{{ idx + 1 }}.</span>
                  <span class="font-bold truncate">{{ s.nickname }}</span>
                </div>
                <div class="flex items-center gap-3">
                  <span class="text-slate-400">{{ s.accuracy }}%</span>
                  <span class="font-mono font-bold text-[#d4ff00]">{{ s.score.toLocaleString() }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Songs List -->
          <div v-if="isLoading" class="text-center py-10 text-slate-500 text-sm">
            Loading songs...
          </div>
          <div
            v-else-if="filteredSongs.length === 0"
            class="text-center py-12 text-slate-500 text-sm"
          >
            No songs match your search.
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="song in filteredSongs"
              :key="song.trackId"
              @click="viewSongScores(song)"
              class="flex items-center justify-between p-3 rounded-xl bg-[#161a25] border border-white/10 hover:border-[#00f0ff]/60 transition-all cursor-pointer group"
            >
              <div class="flex items-center gap-3 truncate">
                <img
                  v-if="song.trackThumbnail"
                  :src="song.trackThumbnail"
                  class="w-11 h-11 rounded-lg object-cover bg-[#090b10] shrink-0"
                />
                <div class="truncate">
                  <div class="font-bold text-sm text-white group-hover:text-[#00f0ff] transition-colors truncate">
                    {{ song.trackTitle }}
                  </div>
                  <div class="text-xs text-slate-400 truncate">
                    {{ song.trackArtist }} • <span class="text-slate-500">{{ song.totalPlays }} plays</span>
                  </div>
                </div>
              </div>

              <div class="text-right shrink-0 pl-3">
                <div class="flex items-center gap-1 justify-end">
                  <span class="text-xs text-[#ffb800]">👑</span>
                  <span class="text-xs font-bold text-[#ffb800] truncate max-w-[100px]">{{ song.topPlayer }}</span>
                </div>
                <div class="font-mono font-bold text-xs text-slate-300">
                  {{ song.topScore.toLocaleString() }}
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB 3: TOP PLAYERS (HALL OF FAME) -->
        <div v-else-if="activeTab === 'global'">
          <div v-if="isLoading" class="text-center py-10 text-slate-500 text-sm">
            Loading rankings...
          </div>
          <div
            v-else-if="globalRankings.length === 0"
            class="text-center py-12 text-slate-500 text-sm"
          >
            No player records yet.
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="(user, idx) in globalRankings"
              :key="user.nickname"
              class="flex items-center justify-between p-3.5 rounded-xl border transition-all"
              :class="
                idx === 0
                  ? 'bg-[#ffb800]/10 border-[#ffb800]/50'
                  : idx === 1
                  ? 'bg-[#161a25] border-slate-400/35'
                  : idx === 2
                  ? 'bg-[#161a25] border-amber-700/40'
                  : 'bg-[#161a25] border-white/10'
              "
            >
              <div class="flex items-center gap-3 truncate">
                <div
                  class="w-7 h-7 rounded-lg flex items-center justify-center font-mono font-black text-xs shrink-0"
                  :class="
                    idx === 0
                      ? 'bg-[#ffb800] text-[#090b10]'
                      : idx === 1
                      ? 'bg-slate-300 text-[#090b10]'
                      : idx === 2
                      ? 'bg-amber-600 text-white'
                      : 'bg-[#090b10] text-slate-400 border border-white/10'
                  "
                >
                  {{ idx + 1 }}
                </div>

                <div class="truncate">
                  <div class="font-black text-sm text-white flex items-center gap-1.5 truncate">
                    <span>{{ user.nickname }}</span>
                    <span v-if="idx === 0" class="text-xs text-[#ffb800]">👑 Grandmaster</span>
                  </div>
                  <div class="text-[11px] text-slate-400 flex items-center gap-2">
                    <span v-if="user.crownsCount > 0" class="text-[#ffb800] font-bold">
                      👑 {{ user.crownsCount }} {{ user.crownsCount === 1 ? 'Song' : 'Songs' }}
                    </span>
                    <span>Acc: {{ user.avgAccuracy }}%</span>
                    <span>• {{ user.totalPlays }} {{ user.totalPlays === 1 ? 'Game' : 'Games' }}</span>
                  </div>
                </div>
              </div>

              <div class="text-right shrink-0">
                <div class="text-[10px] text-slate-400 uppercase font-semibold font-mono">Total Score</div>
                <div class="font-mono font-black text-sm sm:text-base text-[#d4ff00]">
                  {{ user.totalScore.toLocaleString() }}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
