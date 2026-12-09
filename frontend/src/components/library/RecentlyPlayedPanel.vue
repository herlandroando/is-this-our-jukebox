<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import type { RecentTrackResult, SearchResult } from "../../shared/types.ts";
import { useFavorites } from "../../shared/useFavorites.ts";
import { useOfficeLibrary } from "../../shared/useOfficeLibrary.ts";
import { jukeboxClient } from "../../shared/ws.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  nickname: string;
  activeQueueIds: Set<string>;
  requestedIds: Set<string>;
  isDjOrHost: boolean;
  isListener: boolean;
}>();

const emit = defineEmits<{
  (e: "requestTrack", track: SearchResult): void;
  (e: "openPlaylistPicker", track: SearchResult, event: MouseEvent): void;
}>();

const { isFavorite, toggleFavorite } = useFavorites();
const {
  roomRecents,
  myRecents,
  isLoadingRecents,
  refreshRecents,
  formatDuration,
  formatRelativeTime,
  getMoodBadge,
} = useOfficeLibrary();

const scope = ref<"room" | "mine">("room");
const filterQuery = ref("");
const isQueuingBatch = ref(false);

const activeRecents = computed<RecentTrackResult[]>(() => {
  const source = scope.value === "room" ? roomRecents.value : myRecents.value;
  const q = filterQuery.value.trim().toLowerCase();
  if (!q) return source;
  return source.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      (t.lastRequestedBy || "").toLowerCase().includes(q)
  );
});

function loadCurrentScope() {
  void refreshRecents({ scope: scope.value, limit: 50 });
}

watch(scope, loadCurrentScope);

// Live auto-refresh whenever the room advances to a new track
watch(
  () => jukeboxClient.state.value?.nowPlaying?.queueId,
  () => {
    loadCurrentScope();
  }
);

onMounted(() => {
  void refreshRecents({ scope: "room", limit: 50 });
  void refreshRecents({ scope: "mine", limit: 50 });
});

function handleToggleFavorite(track: SearchResult) {
  const added = toggleFavorite(track);
  jukeboxClient.addToast(added ? "Saved to Favorites" : "Removed from Favorites", added ? "success" : "info");
}

function replayRecentMix() {
  if (props.isListener || activeRecents.value.length === 0 || isQueuingBatch.value) return;
  isQueuingBatch.value = true;
  jukeboxClient.requestPlaylist(activeRecents.value.slice(0, 15), {
    playlistTitle: scope.value === "room" ? "Recently Played Mix" : "My Recent Picks",
    shuffle: true,
    nickname: props.nickname,
  });
  setTimeout(() => {
    isQueuingBatch.value = false;
  }, 1000);
}

function saveRecentsAsPlaylist() {
  if (!props.isDjOrHost || activeRecents.value.length === 0) return;
  jukeboxClient.createOfficePlaylist({
    name: scope.value === "room" ? "Office Recent Rewind" : `${props.nickname}'s Rewind`,
    description: "Saved from Recently Played room history.",
    icon: "clock",
    accentColor: "cyan",
    isCollaborative: true,
    sourceType: "manual",
    tracks: activeRecents.value.slice(0, 20),
  });
}

function handleImageError(e: Event, track: SearchResult) {
  const target = e.target as HTMLImageElement;
  if (!target) return;
  const cleanId = track.id.replace(/^sc:/, "");
  const fallback = `https://i.ytimg.com/vi/${cleanId}/hqdefault.jpg`;
  if (target.src !== fallback) target.src = fallback;
}
</script>

<template>
  <div class="recently-played-panel flex flex-col gap-3.5">
    <!-- Top Controls -->
    <div class="flex items-center justify-between gap-2.5 flex-wrap">
      <div class="p-1 rounded-lg bg-[#090b10] border border-white/15 flex items-center gap-1">
        <button
          type="button"
          class="px-3 py-1.5 rounded-md font-display text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
          :class="scope === 'room' ? 'bg-[#00f0ff] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
          @click="scope = 'room'"
        >
          Room History ({{ roomRecents.length }})
        </button>
        <button
          type="button"
          class="px-3 py-1.5 rounded-md font-display text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
          :class="scope === 'mine' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
          @click="scope = 'mine'"
        >
          My Requests ({{ myRecents.length }})
        </button>
      </div>

      <div class="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          class="min-h-[34px] px-2.5 rounded-lg bg-[#161a25] border border-white/15 hover:border-[#00f0ff] text-xs font-display font-bold uppercase text-[#9ba3b8] hover:text-white flex items-center gap-1 cursor-pointer"
          title="Refresh history"
          @click="loadCurrentScope"
        >
          <UiIcon name="refresh-cw" :size="12" :class="{ 'animate-spin': isLoadingRecents }" />
          <span>Refresh</span>
        </button>

        <button
          v-if="activeRecents.length > 0 && !isListener"
          type="button"
          :disabled="isQueuingBatch"
          class="min-h-[34px] px-2.5 rounded-lg bg-[#00f0ff] hover:bg-white text-[#090b10] border border-white font-display text-[11px] font-bold uppercase flex items-center gap-1 cursor-pointer disabled:opacity-45"
          @click="replayRecentMix"
        >
          <UiIcon name="shuffle" :size="11" />
          <span>Replay Mix</span>
        </button>

        <button
          v-if="isDjOrHost && activeRecents.length > 0"
          type="button"
          class="min-h-[34px] px-2.5 rounded-lg bg-[#090b10] hover:border-[#d4ff00] text-[#d4ff00] border border-white/15 font-display text-[11px] font-bold uppercase flex items-center gap-1 cursor-pointer"
          @click="saveRecentsAsPlaylist"
        >
          <UiIcon name="folder-plus" :size="12" />
          <span>Save Playlist</span>
        </button>
      </div>
    </div>

    <!-- Filter Search -->
    <div class="relative flex items-center bg-[#090b10] border border-white/15 focus-within:border-[#00f0ff] rounded-lg px-3 py-2">
      <UiIcon name="search" :size="14" class="text-[#9ba3b8] mr-2 shrink-0" />
      <input
        v-model="filterQuery"
        type="text"
        placeholder="Filter recently played by song, artist, or coworker..."
        class="w-full bg-transparent border-none outline-none text-xs text-white placeholder-[#6c748a]"
      />
      <button
        v-if="filterQuery"
        type="button"
        class="text-[#9ba3b8] hover:text-white cursor-pointer"
        aria-label="Clear filter"
        @click="filterQuery = ''"
      >
        <UiIcon name="x" :size="13" />
      </button>
    </div>

    <!-- Empty State -->
    <div
      v-if="activeRecents.length === 0"
      class="bg-[#11141d] border-2 border-dashed border-white/15 p-6 rounded-xl text-center flex flex-col items-center gap-2"
    >
      <UiIcon name="clock" :size="24" class="text-[#00f0ff]" />
      <div class="font-display text-sm font-bold uppercase text-white">
        {{ filterQuery ? "No Matching History" : scope === "mine" ? "No Personal Requests Yet" : "No Recently Played Tracks Yet" }}
      </div>
      <p class="text-xs text-[#9ba3b8] max-w-sm">
        {{ filterQuery ? "Clear or refine your search filter." : "Tracks played in the room will appear here automatically with play counts and 1-tap re-queue." }}
      </p>
    </div>

    <!-- History List -->
    <div v-else class="bg-[#11141d] border border-white/15 rounded-xl divide-y divide-white/10 overflow-hidden">
      <div
        v-for="track in activeRecents"
        :key="track.id"
        class="p-2.5 sm:p-3 flex items-center gap-3 hover:bg-[#171b26] transition-colors"
      >
        <div class="w-10 h-10 rounded-lg overflow-hidden bg-[#090b10] shrink-0 border border-white/12">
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
          <div class="text-xs sm:text-sm font-bold text-white truncate" :title="track.title">
            {{ track.title }}
          </div>
          <div class="flex items-center gap-1.5 text-[11px] text-[#9ba3b8] truncate flex-wrap">
            <span class="truncate">{{ track.artist }}</span>
            <span v-if="track.duration" class="font-mono text-[#6c748a] tabular-nums">
              · {{ formatDuration(track.duration) }}
            </span>
            <span class="font-mono text-[#00f0ff] tabular-nums">
              · {{ formatRelativeTime(track.lastPlayedAt) }}
            </span>
            <span class="px-1.5 py-0.2 rounded bg-[#161a25] border border-white/12 text-[9px] font-mono text-[#9ba3b8] truncate max-w-[120px]">
              {{ track.lastRequestedBy }}
            </span>
            <span
              v-if="track.playCount > 1"
              class="px-1.5 py-0.2 rounded bg-[#ffb800]/15 border border-[#ffb800]/40 text-[#ffb800] font-mono text-[9px] font-bold tabular-nums"
            >
              {{ track.playCount }}x
            </span>
            <span
              v-if="track.mood && getMoodBadge(track.mood)"
              class="px-1.5 py-0.2 rounded border font-mono text-[9px] font-bold uppercase"
              :class="getMoodBadge(track.mood)?.badgeClass"
            >
              {{ getMoodBadge(track.mood)?.label }}
            </span>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors"
            :class="
              isFavorite(track.id)
                ? 'bg-[#ffb800] text-[#090b10] border-white'
                : 'bg-[#161a25] border-white/15 text-[#9ba3b8] hover:text-[#ffb800]'
            "
            :title="isFavorite(track.id) ? 'Remove from favorites' : 'Save to favorites'"
            @click="handleToggleFavorite(track)"
          >
            <UiIcon :name="isFavorite(track.id) ? 'star-filled' : 'star'" :size="13" />
          </button>

          <button
            v-if="!isListener"
            type="button"
            class="w-8 h-8 rounded-lg bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#00f0ff] flex items-center justify-center cursor-pointer"
            title="Add to Office Playlist"
            @click="(e) => emit('openPlaylistPicker', track, e)"
          >
            <UiIcon name="folder-plus" :size="13" />
          </button>

          <button
            type="button"
            class="min-h-[32px] px-3 rounded-lg border font-display text-xs font-bold uppercase flex items-center gap-1 cursor-pointer"
            :class="
              activeQueueIds.has(track.id) || requestedIds.has(track.id)
                ? 'bg-[#10b981] border-white text-[#090b10]'
                : 'bg-[#d4ff00] hover:bg-white border-white text-[#090b10]'
            "
            @click="emit('requestTrack', track)"
          >
            <UiIcon :name="activeQueueIds.has(track.id) || requestedIds.has(track.id) ? 'check' : 'plus'" :size="12" />
            <span>{{ activeQueueIds.has(track.id) || requestedIds.has(track.id) ? "Queued" : "Queue" }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
