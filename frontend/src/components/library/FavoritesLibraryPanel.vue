<script setup lang="ts">
import { computed, ref } from "vue";
import type { SearchResult } from "../../shared/types.ts";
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

const { favorites, roomFavorites, isFavorite, getRoomStarCount, toggleFavorite } = useFavorites();
const { formatDuration, getMoodBadge } = useOfficeLibrary();

const favScope = ref<"mine" | "office">("mine");
const filterQuery = ref("");
const isQueuingBatch = ref(false);

const activeList = computed(() => {
  const base = favScope.value === "mine" ? favorites.value : roomFavorites.value;
  const q = filterQuery.value.trim().toLowerCase();
  if (!q) return base;
  return base.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q)
  );
});

function handleToggleFavorite(track: SearchResult) {
  const added = toggleFavorite(track);
  jukeboxClient.addToast(added ? "Saved to Favorites" : "Removed from Favorites", added ? "success" : "info");
}

function queueFavorites(shuffle: boolean) {
  if (props.isListener || activeList.value.length === 0 || isQueuingBatch.value) return;
  isQueuingBatch.value = true;
  jukeboxClient.requestPlaylist(activeList.value, {
    playlistTitle: favScope.value === "mine" ? "My Favorites" : "Office Loved",
    shuffle,
    nickname: props.nickname,
  });
  setTimeout(() => {
    isQueuingBatch.value = false;
  }, 1000);
}

function saveAsOfficePlaylist() {
  if (!props.isDjOrHost || activeList.value.length === 0) return;
  const title = favScope.value === "mine" ? `${props.nickname}'s Favorites` : "Office Loved Hits";
  jukeboxClient.createOfficePlaylist({
    name: title,
    description: "Created directly from starred Favorites.",
    icon: "star-filled",
    accentColor: "amber",
    isCollaborative: true,
    sourceType: "manual",
    tracks: activeList.value,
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
  <div class="favorites-library-panel flex flex-col gap-3.5">
    <!-- Top Scope & Batch Actions -->
    <div class="flex items-center justify-between gap-2.5 flex-wrap">
      <div class="p-1 rounded-lg bg-[#090b10] border border-white/15 flex items-center gap-1">
        <button
          type="button"
          class="px-3 py-1.5 rounded-md font-display text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
          :class="favScope === 'mine' ? 'bg-[#ffb800] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
          @click="favScope = 'mine'"
        >
          My Favorites ({{ favorites.length }})
        </button>
        <button
          type="button"
          class="px-3 py-1.5 rounded-md font-display text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
          :class="favScope === 'office' ? 'bg-[#d4ff00] text-[#090b10]' : 'text-[#9ba3b8] hover:text-white'"
          @click="favScope = 'office'"
        >
          Office Loved ({{ roomFavorites.length }})
        </button>
      </div>

      <div v-if="activeList.length > 0" class="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          :disabled="isListener || isQueuingBatch"
          class="min-h-[34px] px-2.5 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] border border-white font-display text-[11px] font-bold uppercase flex items-center gap-1 cursor-pointer disabled:opacity-45"
          @click="queueFavorites(false)"
        >
          <UiIcon name="play" :size="11" />
          <span>Queue All</span>
        </button>
        <button
          type="button"
          :disabled="isListener || isQueuingBatch"
          class="min-h-[34px] px-2.5 rounded-lg bg-[#161a25] hover:bg-[#1e2433] text-white border border-white/15 font-display text-[11px] font-bold uppercase flex items-center gap-1 cursor-pointer disabled:opacity-45"
          @click="queueFavorites(true)"
        >
          <UiIcon name="shuffle" :size="11" />
          <span>Shuffle</span>
        </button>
        <button
          v-if="isDjOrHost"
          type="button"
          class="min-h-[34px] px-2.5 rounded-lg bg-[#090b10] hover:border-[#ffb800] text-[#ffb800] border border-white/15 font-display text-[11px] font-bold uppercase flex items-center gap-1 cursor-pointer"
          @click="saveAsOfficePlaylist"
        >
          <UiIcon name="folder-plus" :size="12" />
          <span>Save Playlist</span>
        </button>
      </div>
    </div>

    <!-- Filter Search -->
    <div
      v-if="(favScope === 'mine' ? favorites.length : roomFavorites.length) > 0"
      class="relative flex items-center bg-[#090b10] border border-white/15 focus-within:border-[#ffb800] rounded-lg px-3 py-2"
    >
      <UiIcon name="search" :size="14" class="text-[#9ba3b8] mr-2 shrink-0" />
      <input
        v-model="filterQuery"
        type="text"
        placeholder="Filter favorites by title or artist..."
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
      v-if="activeList.length === 0"
      class="bg-[#11141d] border-2 border-dashed border-white/15 p-6 rounded-xl text-center flex flex-col items-center gap-2"
    >
      <UiIcon name="star" :size="24" class="text-[#ffb800]" />
      <div class="font-display text-sm font-bold uppercase text-white">
        {{ filterQuery ? "No Matching Favorites" : favScope === "mine" ? "No Personal Favorites Yet" : "No Office Favorites Yet" }}
      </div>
      <p class="text-xs text-[#9ba3b8] max-w-sm">
        <template v-if="filterQuery">
          Try a different keyword or clear the filter.
        </template>
        <template v-else-if="favScope === 'mine'">
          Tap the star icon on any track in Now Playing, Queue, Search, or Recently Played to save it here.
        </template>
        <template v-else>
          Tracks starred by coworkers across the room appear here ranked by total stars.
        </template>
      </p>
    </div>

    <!-- Track Rows -->
    <div v-else class="bg-[#11141d] border border-white/15 rounded-xl divide-y divide-white/10 overflow-hidden">
      <div
        v-for="track in activeList"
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
          <div class="flex items-center gap-2 text-[11px] text-[#9ba3b8] truncate flex-wrap">
            <span class="truncate">{{ track.artist }}</span>
            <span v-if="track.duration" class="font-mono text-[#6c748a] tabular-nums">
              · {{ formatDuration(track.duration) }}
            </span>
            <span
              v-if="getRoomStarCount(track.id) > 0"
              class="px-1.5 py-0.2 rounded bg-[#ffb800]/15 border border-[#ffb800]/40 text-[#ffb800] font-mono text-[9px] font-bold"
            >
              {{ getRoomStarCount(track.id) }} {{ getRoomStarCount(track.id) === 1 ? "star" : "stars" }}
            </span>
            <span
              v-if="(track as any).mood && getMoodBadge((track as any).mood)"
              class="px-1.5 py-0.2 rounded border font-mono text-[9px] font-bold uppercase"
              :class="getMoodBadge((track as any).mood)?.badgeClass"
            >
              {{ getMoodBadge((track as any).mood)?.label }}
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
