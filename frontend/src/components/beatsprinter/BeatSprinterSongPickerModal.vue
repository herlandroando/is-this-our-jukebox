<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import UiIcon from "../UiIcon.vue";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "selectSong", song: { videoId: string; title: string; artist: string; duration: number; thumbnail?: string }): void;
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
  loadOfficeTracks();
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});

const bsState = computed(() => jukeboxClient.beatSprinterState.value);
const pickerTimeLeft = computed(() => bsState.value?.pickerTimeLeft ?? null);

const activeTab = ref<"office" | "search">("office");
const selectedCategory = ref<string>("All");
const officeFilterQuery = ref("");

const officeTracks = ref<any[]>([]);
const isLoadingOfficeTracks = ref(false);

const searchQuery = ref("");
const searchResults = ref<any[]>([]);
const isSearching = ref(false);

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
    const res = await fetch("/api/tracks/top?limit=40");
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        officeTracks.value = data.map((t) => ({
          videoId: t.id,
          title: t.title,
          artist: t.artist,
          duration: t.duration || 210,
          thumbnail: t.thumbnail || "",
          category: "Room Favorites",
        }));
        isLoadingOfficeTracks.value = false;
        return;
      }
    }
  } catch {}

  // Fallback defaults
  officeTracks.value = [
    { videoId: "k1BfsO0mxWQ", title: "Dan...", artist: "Sheila On 7", duration: 286, category: "Indo Pop" },
    { videoId: "Y90xQ-bxkWU", title: "Sephia", artist: "Sheila On 7", duration: 295, category: "Indo Pop" },
    { videoId: "b3oOzsWjdvU", title: "Ada Apa Denganmu", artist: "Peterpan", duration: 282, category: "Indo Pop" },
    { videoId: "YKK5_OQiEa4", title: "Kangen", artist: "Dewa 19", duration: 310, category: "Indo Pop" },
    { videoId: "a2GiXfdn4jE", title: "Hati-Hati di Jalan", artist: "Tulus", duration: 242, category: "Indie Hits" },
    { videoId: "NE41kVB0swQ", title: "Ruang Rindu", artist: "Letto", duration: 212, category: "Indo Pop" },
  ];
  isLoadingOfficeTracks.value = false;
}

async function handleSearch() {
  const q = searchQuery.value.trim();
  if (!q) return;
  isSearching.value = true;
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    if (res.ok) {
      const data = await res.json();
      searchResults.value = Array.isArray(data) ? data : [];
    }
  } catch {
    searchResults.value = [];
  } finally {
    isSearching.value = false;
  }
}

function handleSelect(item: any) {
  emit("selectSong", {
    videoId: item.videoId || item.id,
    title: item.title,
    artist: item.artist,
    duration: item.duration || 210,
    thumbnail: item.thumbnail,
  });
  emit("close");
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      class="fixed inset-0 z-[60] flex items-center justify-center p-3 select-none"
    >
      <div class="fixed inset-0 bg-[#090b10]/85 backdrop-blur-sm" @click="emit('close')"></div>

      <div
        ref="modalRef"
        role="dialog"
        class="relative z-10 w-full max-w-2xl rounded-2xl bg-[#11141d] border border-white/15 p-4 sm:p-5 flex flex-col gap-4 shadow-[0_24px_64px_rgba(0,0,0,0.85)] max-h-[85vh] overflow-hidden"
      >
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-white/10 pb-3">
          <div class="flex items-center gap-2.5">
            <span class="w-2.5 h-2.5 rounded-full bg-[#00f0ff] animate-ping"></span>
            <div>
              <h2 class="text-lg sm:text-xl font-black uppercase text-white tracking-wider font-display">
                PICK A RACE TRACK
              </h2>
              <span class="text-xs font-mono text-[#00f0ff]">THE WHOLE ROOM WILL RACE TO YOUR PICK!</span>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <span
              class="px-2.5 py-1 rounded bg-[#00f0ff]/15 text-[#00f0ff] font-mono font-black text-[10px] border border-[#00f0ff]/35 uppercase tracking-wider"
            >
              FREE CHOICE
            </span>
            <button
              type="button"
              class="h-8 px-2.5 rounded-lg bg-[#090b10] text-slate-300 font-black text-xs uppercase hover:bg-[#ff3366] hover:text-white border border-white/15 cursor-pointer transition-colors"
              @click="emit('close')"
            >
              ✕
            </button>
          </div>
        </div>

        <!-- Action Ribbon: Quick Random Button -->
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="flex-1 h-10 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors"
            @click="emit('randomSong'); emit('close')"
          >
            <span>🎲 PICK RANDOM NOW</span>
          </button>
        </div>

        <!-- Tabs: Room Hits vs Search -->
        <div class="grid grid-cols-2 gap-2 border-b border-white/10 pb-2">
          <button
            type="button"
            :class="[
              'px-3 py-2 rounded-lg font-black text-xs uppercase transition-all cursor-pointer',
              activeTab === 'office'
                ? 'bg-[#00f0ff] text-[#090b10]'
                : 'bg-[#161a25] text-slate-400 hover:text-white'
            ]"
            @click="activeTab = 'office'"
          >
            🏢 ROOM HITS
          </button>
          <button
            type="button"
            :class="[
              'px-3 py-2 rounded-lg font-black text-xs uppercase transition-all cursor-pointer',
              activeTab === 'search'
                ? 'bg-[#00f0ff] text-[#090b10]'
                : 'bg-[#161a25] text-slate-400 hover:text-white'
            ]"
            @click="activeTab = 'search'"
          >
            🔍 SEARCH YOUTUBE
          </button>
        </div>

        <!-- Tab 1: Room Catalog -->
        <div v-if="activeTab === 'office'" class="flex flex-col gap-3 overflow-hidden flex-1">
          <div class="flex gap-2">
            <input
              v-model="officeFilterQuery"
              type="text"
              placeholder="Filter song / artist..."
              class="flex-1 h-9 rounded-lg bg-[#090b10] border border-white/15 px-3 text-xs text-white placeholder-slate-500 font-mono outline-none focus:border-[#00f0ff]"
            />
          </div>

          <!-- Song List -->
          <div class="flex-1 overflow-y-auto pr-1 flex flex-col gap-2 max-h-[45vh]">
            <div
              v-for="item in filteredOfficeTracks"
              :key="item.videoId"
              class="p-2.5 rounded-xl bg-[#161a25] border border-white/10 hover:border-[#00f0ff] flex items-center justify-between gap-3 cursor-pointer group transition-all"
              @click="handleSelect(item)"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="text-lg">🏎️</span>
                <div class="flex flex-col min-w-0">
                  <span class="text-xs font-black text-white truncate group-hover:text-[#00f0ff]">
                    {{ item.title }}
                  </span>
                  <span class="text-[10px] font-mono text-slate-400 truncate">
                    {{ item.artist }}
                  </span>
                </div>
              </div>

              <button
                type="button"
                class="px-3 py-1.5 rounded-lg bg-[#00f0ff] text-[#090b10] font-black text-[10px] uppercase shrink-0 group-hover:bg-white transition-colors"
              >
                PICK
              </button>
            </div>
          </div>
        </div>

        <!-- Tab 2: Search YouTube -->
        <div v-else class="flex flex-col gap-3 overflow-hidden flex-1">
          <form class="flex gap-2" @submit.prevent="handleSearch">
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Enter song title & artist..."
              class="flex-1 h-9 rounded-lg bg-[#090b10] border border-white/15 px-3 text-xs text-white placeholder-slate-500 font-mono outline-none focus:border-[#00f0ff]"
            />
            <button
              type="submit"
              class="px-4 rounded-lg bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs uppercase cursor-pointer"
            >
              {{ isSearching ? 'SEARCHING...' : 'SEARCH' }}
            </button>
          </form>

          <div class="flex-1 overflow-y-auto pr-1 flex flex-col gap-2 max-h-[45vh]">
            <div
              v-for="item in searchResults"
              :key="item.id"
              class="p-2.5 rounded-xl bg-[#161a25] border border-white/10 hover:border-[#00f0ff] flex items-center justify-between gap-3 cursor-pointer group transition-all"
              @click="handleSelect(item)"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="text-lg">🎵</span>
                <div class="flex flex-col min-w-0">
                  <span class="text-xs font-black text-white truncate group-hover:text-[#00f0ff]">
                    {{ item.title }}
                  </span>
                  <span class="text-[10px] font-mono text-slate-400 truncate">
                    {{ item.artist }}
                  </span>
                </div>
              </div>

              <button
                type="button"
                class="px-3 py-1.5 rounded-lg bg-[#00f0ff] text-[#090b10] font-black text-[10px] uppercase shrink-0 group-hover:bg-white transition-colors"
              >
                PICK
              </button>
            </div>
            <div v-if="searchResults.length === 0 && !isSearching" class="text-center py-6 text-xs text-slate-500 font-mono">
              Search for your favorite track with fun lyrics to race to!
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
