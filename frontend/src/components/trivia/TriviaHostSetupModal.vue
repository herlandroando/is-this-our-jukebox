<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import type { TriviaCategory, TriviaGameSettings, TriviaPresetItem } from "../../shared/types.ts";
import { personaAudio } from "../../shared/personaAudio.ts";
import UiIcon, { type IconName } from "../UiIcon.vue";
import TriviaPresetManagerModal from "./TriviaPresetManagerModal.vue";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "createGame", settings: TriviaGameSettings): void;
}>();

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef, () => props.isOpen);

interface CategoryItem extends Omit<TriviaCategory, "icon"> {
  icon: IconName;
  type?: string;
  songCount?: number;
}

const activeTab = ref<"preset" | "custom">("preset");
const isPresetManagerOpen = ref(false);

const categories = ref<CategoryItem[]>([
  {
    id: "room-vibe",
    name: "Room Queue & Vibe 🎧",
    description: "Built from your current queue and related Auto DJ picks!",
    icon: "radio",
    popularArtists: ["Queue & Related"],
  },
  {
    id: "pop-indo",
    name: "2000s Indo Pop (Nostalgia) 🎸",
    description: "Classic 2000s Indonesian pop anthems (Sheila On 7, Dewa 19, Padi).",
    icon: "cassette" as any,
    popularArtists: ["Sheila On 7", "Dewa 19", "Padi"],
  },
  {
    id: "indie-indo",
    name: "Modern Indo & Indie ✨",
    description: "Popular modern Indonesian & indie favorites (Hindia, Tulus, Bernadya).",
    icon: "sparkles",
    popularArtists: ["Hindia", "Tulus", "Bernadya"],
  },
  {
    id: "rock-indo",
    name: "Indonesian Rock Legends ⚡",
    description: "High-energy Indonesian rock classics (Slank, Jamrud, Kotak).",
    icon: "flame",
    popularArtists: ["Slank", "Jamrud", "Kotak"],
  },
  {
    id: "western-classics",
    name: "Rock & Western Classics 🌍",
    description: "Timeless global chart-toppers (Queen, Nirvana, Coldplay, Bruno Mars).",
    icon: "globe" as any,
    popularArtists: ["Queen", "Coldplay", "Bruno Mars"],
  },
  {
    id: "hits-00s",
    name: "2000s Global Throwbacks 💿",
    description: "Iconic 2000s international pop & rock hits (Maroon 5, Kelly Clarkson).",
    icon: "disc",
    popularArtists: ["Maroon 5", "Kelly Clarkson"],
  },
  {
    id: "kpop",
    name: "K-Pop Super Hits 💖",
    description: "Top K-Pop bangers across generations (BTS, BLACKPINK, NewJeans).",
    icon: "heart",
    popularArtists: ["BTS", "BLACKPINK", "NewJeans"],
  },
  {
    id: "anime-jp",
    name: "Anime OST & J-Pop 🌸",
    description: "Iconic anime openings & trending J-Pop (YOASOBI, Yorushika, Creepy Nuts).",
    icon: "tv" as any,
    popularArtists: ["YOASOBI", "Yorushika", "Akasaki"],
  },
  {
    id: "office-history",
    name: "Room History Favorites 🏢",
    description: "Guess the tracks your room plays the most!",
    icon: "crown",
    popularArtists: ["Room Favorites"],
  },
]);

const selectedCategoryId = ref("room-vibe");
const selectedRoundCount = ref(5);
const selectedDurationSec = ref(20);

// Custom Playlist State
const customPlaylistUrl = ref("");
const isCheckingCustomUrl = ref(false);
const customPlaylistPreview = ref<{
  valid: boolean;
  count: number;
  sampleTracks: Array<{ title: string; artist: string }>;
} | null>(null);
const customErrorMessage = ref("");

async function loadCategoriesFromApi() {
  try {
    const res = await fetch("/api/trivia/presets");
    if (res.ok) {
      const presets: TriviaPresetItem[] = await res.json();
      if (Array.isArray(presets) && presets.length > 0) {
        categories.value = presets
          .filter((p) => p.isEnabled)
          .map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            icon: (p.icon as IconName) || "music",
            type: p.type,
            songCount: p.songCount,
            popularArtists: [p.type === "dynamic" ? "Room" : "Playlist"],
          }));
      }
    }
  } catch (err) {
    console.warn("Failed to load categories from API:", err);
  }
}

async function checkCustomPlaylist() {
  personaAudio.playCursor();
  if (!customPlaylistUrl.value.trim()) {
    customErrorMessage.value = "Please paste a YouTube playlist URL first.";
    return;
  }

  isCheckingCustomUrl.value = true;
  customErrorMessage.value = "";
  customPlaylistPreview.value = null;

  try {
    const res = await fetch("/api/trivia/preview-playlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: customPlaylistUrl.value.trim() }),
    });
    const data = await res.json();
    if (data.valid && data.count > 0) {
      personaAudio.playSelect();
      customPlaylistPreview.value = data;
    } else {
      personaAudio.playMiss();
      customErrorMessage.value = "Playlist not found or has no playable songs.";
    }
  } catch (err: any) {
    personaAudio.playMiss();
    customErrorMessage.value = err?.message || "Failed to check playlist.";
  } finally {
    isCheckingCustomUrl.value = false;
  }
}

function selectCategory(id: string) {
  personaAudio.playCursor();
  selectedCategoryId.value = id;
}

function selectRoundCount(count: number) {
  personaAudio.playCursor();
  selectedRoundCount.value = count;
}

function selectDuration(dur: number) {
  personaAudio.playCursor();
  selectedDurationSec.value = dur;
}

function submitCreate() {
  personaAudio.playReady();
  if (activeTab.value === "custom") {
    if (!customPlaylistUrl.value.trim()) {
      customErrorMessage.value = "Please enter a playlist URL first!";
      return;
    }
    emit("createGame", {
      categoryId: "custom",
      customPlaylistUrl: customPlaylistUrl.value.trim(),
      roundCount: selectedRoundCount.value,
      roundDurationSec: selectedDurationSec.value,
    });
  } else {
    emit("createGame", {
      categoryId: selectedCategoryId.value,
      roundCount: selectedRoundCount.value,
      roundDurationSec: selectedDurationSec.value,
    });
  }
  emit("close");
}

function handleKeydown(e: KeyboardEvent) {
  if (!props.isOpen || isPresetManagerOpen.value) return;
  if (e.key === "Escape") {
    personaAudio.playCursor();
    emit("close");
  } else if (e.key === "Enter" && !isCheckingCustomUrl.value) {
    submitCreate();
  }
}

watch(
  () => props.isOpen,
  (open) => {
    if (open) {
      personaAudio.playSelect();
      loadCategoriesFromApi();
    }
  }
);

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
  if (props.isOpen) loadCategoriesFromApi();
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#090b10]/85 backdrop-blur-md select-none overflow-y-auto"
    @click.self="emit('close')"
  >
    <!-- Subtle Urban Grid Backdrop -->
    <div class="fixed inset-0 opacity-20 zz-grid-bg pointer-events-none"></div>

    <!-- Main Urban Broadcast Setup Modal -->
    <div
      ref="modalRef"
      role="dialog"
      aria-modal="true"
      aria-label="Guess the Song Match Setup"
      class="relative z-10 w-full max-w-2xl sm:max-w-3xl my-auto flex flex-col rounded-2xl bg-[#11141d] border border-white/15 shadow-[0_24px_64px_rgba(0,0,0,0.75)] text-slate-100 animate-in fade-in zoom-in-95 duration-200 overflow-visible"
    >
      <!-- Top Signal Tag -->
      <div
        class="absolute -top-3.5 left-4 bg-[#d4ff00] text-[#090b10] border border-[#090b10] px-3 py-1 rounded-md font-mono font-black text-[10px] sm:text-xs uppercase tracking-widest shadow-[0_4px_14px_rgba(212,255,0,0.3)] z-20 pointer-events-none flex items-center gap-1.5"
      >
        <span class="w-1.5 h-1.5 rounded-full bg-[#ff3366] animate-pulse"></span>
        <span>ARCADE // GUESS THE SONG SETUP</span>
      </div>

      <!-- Header Bar -->
      <header
        class="px-4 sm:px-6 pt-6 pb-3.5 border-b border-white/10 flex items-center justify-between shrink-0 bg-[#161a25] rounded-t-2xl relative z-10"
      >
        <div class="flex items-center gap-3">
          <div
            class="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#d4ff00]/15 border border-[#d4ff00]/40 text-[#d4ff00] flex items-center justify-center shadow-[0_0_20px_rgba(212,255,0,0.12)]"
          >
            <UiIcon name="sparkles" :size="20" />
          </div>
          <div class="leading-tight">
            <h2 class="text-base sm:text-xl font-black uppercase tracking-wider text-white font-display">
              GUESS THE SONG // MATCH SETUP
            </h2>
            <p class="text-[11px] sm:text-xs text-[#00f0ff] font-mono tracking-wider">
              PLAYLIST &amp; ROUND SETTINGS
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            title="Manage Category Presets"
            class="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-[#090b10] hover:bg-white/10 text-slate-200 hover:text-white border border-white/15 font-black text-[11px] uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            @click="isPresetManagerOpen = true; personaAudio.playCursor()"
          >
            <UiIcon name="sliders" :size="13" class="text-[#00f0ff]" />
            <span class="hidden sm:inline">PRESETS</span>
          </button>

          <button
            type="button"
            class="h-8 sm:h-9 px-3 rounded-lg bg-[#ff3366]/15 hover:bg-[#ff3366] text-[#ff3366] hover:text-white border border-[#ff3366]/40 font-black text-xs uppercase flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            title="Cancel (Esc)"
            aria-label="Cancel (Esc)"
            @click="emit('close'); personaAudio.playCursor()"
          >
            <span class="kbd-badge text-[9px] bg-[#090b10] text-slate-300 border-white/20">ESC</span>
            <span>CANCEL</span>
          </button>
        </div>
      </header>

      <!-- Scrollable Form Content -->
      <div class="p-4 sm:p-6 max-h-[72vh] overflow-y-auto space-y-4 sm:space-y-5">
        <!-- Audio Standby Notice -->
        <div
          class="relative p-3 rounded-xl bg-[#090b10]/80 border border-[#00f0ff]/30 flex items-center gap-3 overflow-hidden"
        >
          <div class="w-1 bg-[#00f0ff] absolute left-0 top-0 bottom-0"></div>
          <span class="text-lg pl-2 shrink-0">⏸️</span>
          <p class="text-[11px] sm:text-xs text-slate-200 leading-snug">
            <strong class="text-[#00f0ff] uppercase font-mono">QUEUE PAUSED SAFELY:</strong>
            Room music pauses automatically during the match and picks right back up when trivia finishes!
          </p>
        </div>

        <!-- Mode Tabs: Preset Categories vs Custom Playlist Link -->
        <div class="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#090b10] border border-white/10">
          <button
            type="button"
            class="py-2.5 px-3 rounded-lg font-black text-xs sm:text-sm uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5"
            :class="
              activeTab === 'preset'
                ? 'bg-[#d4ff00] text-[#090b10] shadow-[0_0_20px_rgba(212,255,0,0.25)]'
                : 'text-slate-400 hover:text-white hover:bg-white/5'
            "
            @click="activeTab = 'preset'; personaAudio.playCursor()"
          >
            <span>★ PICK A PRESET</span>
          </button>

          <button
            type="button"
            class="py-2.5 px-3 rounded-lg font-black text-xs sm:text-sm uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5"
            :class="
              activeTab === 'custom'
                ? 'bg-[#00f0ff] text-[#090b10] shadow-[0_0_20px_rgba(0,240,255,0.25)]'
                : 'text-slate-400 hover:text-white hover:bg-white/5'
            "
            @click="activeTab = 'custom'; personaAudio.playCursor()"
          >
            <span>🔗 CUSTOM PLAYLIST</span>
          </button>
        </div>

        <!-- TAB 1: Preset Grid -->
        <div v-if="activeTab === 'preset'" class="space-y-2.5">
          <div class="flex items-center justify-between text-xs font-black uppercase tracking-wider text-slate-300">
            <span>Choose Music Category</span>
            <button
              type="button"
              class="text-[#00f0ff] hover:text-[#d4ff00] cursor-pointer font-mono transition-colors"
              @click="isPresetManagerOpen = true; personaAudio.playCursor()"
            >
              [+ MANAGE PRESETS]
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 sm:max-h-60 overflow-y-auto pr-1">
            <button
              v-for="cat in categories"
              :key="cat.id"
              type="button"
              class="relative p-3 rounded-xl border text-left transition-all duration-150 flex flex-col gap-1 cursor-pointer active:scale-[0.98] overflow-hidden"
              :class="
                selectedCategoryId === cat.id
                  ? 'bg-[#d4ff00]/12 border-[#d4ff00] text-white shadow-[0_0_20px_rgba(212,255,0,0.12)]'
                  : 'bg-[#161a25] border-white/10 text-slate-300 hover:border-white/30 hover:bg-[#1c2130]'
              "
              @click="selectCategory(cat.id)"
            >
              <!-- Selected Pill -->
              <div
                v-if="selectedCategoryId === cat.id"
                class="absolute right-2.5 top-2.5 bg-[#d4ff00] text-[#090b10] px-1.5 py-0.5 rounded text-[9px] font-black uppercase font-mono"
              >
                SELECTED
              </div>

              <div class="flex items-center gap-2 w-full pr-16">
                <UiIcon
                  :name="cat.icon || 'music'"
                  :size="15"
                  :class="selectedCategoryId === cat.id ? 'text-[#d4ff00]' : 'text-[#00f0ff]'"
                />
                <span class="text-xs sm:text-sm font-black truncate uppercase">
                  {{ cat.name }}
                </span>
              </div>
              <p
                class="text-[11px] line-clamp-1 leading-normal"
                :class="selectedCategoryId === cat.id ? 'text-slate-200' : 'text-slate-400'"
              >
                {{ cat.description }}
              </p>
              <span
                v-if="cat.songCount"
                class="text-[10px] font-mono tracking-wider mt-0.5"
                :class="selectedCategoryId === cat.id ? 'text-[#d4ff00]' : 'text-[#00f0ff]/80'"
              >
                ★ {{ cat.songCount }} SONGS READY
              </span>
            </button>
          </div>
        </div>

        <!-- TAB 2: Custom Frequency Link -->
        <div v-else class="space-y-2.5 p-4 rounded-xl bg-[#090b10] border border-white/15">
          <label class="text-xs font-black uppercase tracking-wider text-[#00f0ff] flex items-center gap-1.5">
            <span>🔗 PLAYLIST LINK (YOUTUBE MUSIC / YOUTUBE)</span>
          </label>
          <div class="flex gap-2">
            <input
              v-model="customPlaylistUrl"
              type="text"
              placeholder="https://music.youtube.com/playlist?list=... or playlist ID"
              class="flex-1 px-3 py-2 rounded-lg bg-[#161a25] border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#00f0ff] font-mono"
              @keydown.enter="checkCustomPlaylist"
            />
            <button
              type="button"
              class="px-4 py-2 rounded-lg bg-[#00f0ff] hover:bg-white text-[#090b10] font-black text-xs uppercase tracking-wider transition cursor-pointer disabled:opacity-50 shrink-0 active:scale-95"
              :disabled="isCheckingCustomUrl"
              @click="checkCustomPlaylist"
            >
              {{ isCheckingCustomUrl ? "SCANNING..." : "SCAN 🔍" }}
            </button>
          </div>

          <p class="text-[11px] text-slate-400 leading-tight">
            Tracks will be pulled directly from this public playlist. Long compilations are filtered out automatically.
          </p>

          <!-- Preview Result -->
          <div
            v-if="customPlaylistPreview"
            class="p-3 rounded-lg bg-[#d4ff00]/10 border border-[#d4ff00]/40 text-xs text-white space-y-1"
          >
            <div class="font-black text-[#d4ff00] flex items-center gap-1 uppercase font-mono">
              <span>★ PLAYLIST READY: {{ customPlaylistPreview.count }} TRACKS FOUND!</span>
            </div>
            <div class="text-[11px] text-slate-300 space-y-0.5 font-mono">
              <div v-for="(trk, idx) in customPlaylistPreview.sampleTracks.slice(0, 3)" :key="idx" class="truncate">
                • {{ trk.title }} - {{ trk.artist }}
              </div>
            </div>
          </div>

          <div
            v-if="customErrorMessage"
            class="p-2.5 rounded-lg bg-[#ff3366]/15 border border-[#ff3366]/50 text-xs text-rose-200 font-bold"
          >
            ⚠️ {{ customErrorMessage }}
          </div>
        </div>

        <!-- 2. Rounds Count & 3. Duration Parameters -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 pt-1">
          <!-- Rounds Count -->
          <div class="space-y-1.5">
            <label class="text-[11px] sm:text-xs font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <span>🎯 NUMBER OF ROUNDS</span>
            </label>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="count in [5, 10, 15]"
                :key="count"
                type="button"
                class="py-2 rounded-lg border font-black text-xs sm:text-sm uppercase transition-all duration-150 cursor-pointer active:scale-95 font-mono"
                :class="
                  selectedRoundCount === count
                    ? 'bg-[#d4ff00] border-[#d4ff00] text-[#090b10] shadow-[0_0_16px_rgba(212,255,0,0.2)]'
                    : 'bg-[#161a25] border-white/10 text-slate-400 hover:text-white hover:border-white/30'
                "
                @click="selectRoundCount(count)"
              >
                {{ count }} SONGS
              </button>
            </div>
          </div>

          <!-- Duration -->
          <div class="space-y-1.5">
            <label class="text-[11px] sm:text-xs font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <span>⏱️ CLIP DURATION</span>
            </label>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="dur in [
                  { sec: 10, label: '10s' },
                  { sec: 20, label: '20s' },
                  { sec: 30, label: '30s' },
                ]"
                :key="dur.sec"
                type="button"
                class="py-2 rounded-lg border font-black text-xs sm:text-sm uppercase transition-all duration-150 cursor-pointer active:scale-95 font-mono"
                :class="
                  selectedDurationSec === dur.sec
                    ? 'bg-[#00f0ff] border-[#00f0ff] text-[#090b10] shadow-[0_0_16px_rgba(0,240,255,0.2)]'
                    : 'bg-[#161a25] border-white/10 text-slate-400 hover:text-white hover:border-white/30'
                "
                @click="selectDuration(dur.sec)"
              >
                {{ dur.label }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer CTA -->
      <footer
        class="p-3.5 sm:p-5 border-t border-white/10 flex items-center justify-between gap-3 bg-[#161a25] rounded-b-2xl shrink-0"
      >
        <button
          type="button"
          class="px-4 py-2 rounded-lg bg-[#090b10] hover:bg-white/10 text-slate-300 hover:text-white border border-white/15 text-xs font-black uppercase tracking-wider active:scale-95 transition cursor-pointer"
          @click="emit('close'); personaAudio.playCursor()"
        >
          CANCEL
        </button>

        <button
          type="button"
          class="flex-1 sm:flex-initial px-5 sm:px-7 py-2.5 sm:py-3 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-black text-xs sm:text-sm uppercase tracking-wider shadow-[0_8px_24px_rgba(212,255,0,0.25)] active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer"
          @click="submitCreate"
        >
          <span>SEND INVITE // START MATCH</span>
          <UiIcon name="zap" :size="15" />
        </button>
      </footer>
    </div>

    <!-- Nested Preset Manager Modal -->
    <TriviaPresetManagerModal
      :is-open="isPresetManagerOpen"
      @close="isPresetManagerOpen = false"
      @presets-changed="loadCategoriesFromApi"
    />
  </div>
</template>
