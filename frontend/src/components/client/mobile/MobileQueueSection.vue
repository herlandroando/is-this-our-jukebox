<script setup lang="ts">
import { computed } from "vue";
import type { MemberRole, QueueTrack, SearchResult } from "../../../shared/types.ts";
import { useFavorites } from "../../../shared/useFavorites.ts";
import { useOfficeLibrary } from "../../../shared/useOfficeLibrary.ts";
import { jukeboxClient } from "../../../shared/ws.ts";
import type { CatalogLibrarySection } from "../../CatalogView.vue";
import QueueCard from "../../QueueCard.vue";
import UiIcon from "../../UiIcon.vue";

const props = defineProps<{
  queue: QueueTrack[];
  nickname?: string;
  activeListeners: number;
  headphoneCount: number;
  myRole: MemberRole;
  currentClientId: string;
}>();

const emit = defineEmits<{
  (e: "openCatalog", query?: string): void;
  (e: "openCatalogSection", section: CatalogLibrarySection): void;
  (e: "upvote", queueId: string): void;
  (e: "removeVote", queueId: string): void;
  (e: "removeTrack", queueId: string): void;
}>();

const { favorites } = useFavorites();
const { customPlaylists, autoMixes } = useOfficeLibrary();
const isListener = computed(() => props.myRole === "listener");

const quickResumeTracks = computed<SearchResult[]>(() => {
  const history = jukeboxClient.state.value?.history || [];
  const merged: SearchResult[] = [];
  const seen = new Set<string>();
  const nowId = jukeboxClient.state.value?.nowPlaying?.id;
  if (nowId) seen.add(nowId);

  for (const item of [...favorites.value, ...history]) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push({
      id: item.id,
      provider: item.provider,
      permalink: item.permalink,
      title: item.title,
      artist: item.artist,
      thumbnail: item.thumbnail || "",
      duration: item.duration || 0,
    });
    if (merged.length >= 2) break;
  }
  return merged;
});

const featuredPlaylist = computed(() => customPlaylists.value[0] || autoMixes.value[0] || null);

function quickQueueTrack(track: SearchResult) {
  if (isListener.value) return;
  jukeboxClient.send({
    type: "requestTrack",
    track,
    nickname: props.nickname || "Coworker",
  });
  jukeboxClient.addToast(`Queued "${track.title}"`, "success");
}
</script>

<template>
  <div class="mobile-queue-section flex flex-col gap-3">
    <!-- Compact Mobile Music Search CTA -->
    <button
      class="w-full h-11 px-3 rounded-xl bg-[#11141d] hover:bg-[#171b26] border-2 border-white/18 hover:border-[#d4ff00] flex items-center justify-between text-xs text-[#9ba3b8] transition-all cursor-pointer active:scale-[0.99] shadow-[3px_3px_0px_#000] group"
      title="Search songs, artists, or browse catalog"
      @click="emit('openCatalog', '')"
    >
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="w-7 h-7 rounded-lg bg-[#d4ff00] text-[#090b10] flex items-center justify-center shrink-0">
          <UiIcon name="search" :size="13" :strokeWidth="2.4" />
        </div>
        <span class="font-medium truncate text-[#9ba3b8] group-hover:text-white transition-colors">
          Search songs or artists...
        </span>
      </div>

      <span class="px-2 py-1 rounded-md text-[10px] font-display font-bold uppercase tracking-wider text-[#090b10] bg-[#00f0ff] flex items-center gap-1 shrink-0">
        <UiIcon name="sparkles" :size="11" />
        <span>Catalog</span>
      </span>
    </button>

    <!-- Live Democratic Queue -->
    <section id="mobile-queue" class="flex flex-col gap-2.5">
      <div class="flex items-center justify-between px-1">
        <div class="flex items-center gap-2">
          <div class="w-6 h-6 rounded-md bg-[#d4ff00]/15 border border-[#d4ff00]/40 flex items-center justify-center text-[#d4ff00]">
            <UiIcon name="list-music" :size="14" />
          </div>
          <h3 class="font-display text-xs sm:text-sm font-bold uppercase tracking-wide text-white flex items-center gap-1.5">
            <span>Queue Playlist</span>
            <span class="text-[10px] font-mono font-bold tabular-nums px-2 py-0.5 rounded bg-[#161a25] text-[#d4ff00] border border-[#d4ff00]/35">
              {{ queue.length }}
            </span>
          </h3>
        </div>

        <span class="text-[10px] font-mono text-[#00f0ff] font-bold bg-[#161a25] px-2 py-0.5 rounded border border-[#00f0ff]/30">
          ▲ TAP TO VOTE
        </span>
      </div>

      <!-- Empty State -->
      <div
        v-if="queue.length === 0"
        class="empty-queue-station bg-[#11141d] border-2 border-dashed border-white/20 p-5 rounded-xl flex flex-col items-center justify-center text-center gap-3 shadow-[4px_4px_0px_#000]"
      >
        <div class="w-12 h-12 rounded-xl bg-[#d4ff00] border-2 border-white flex items-center justify-center text-[#090b10] shadow-[2px_2px_0px_#000]">
          <UiIcon name="disc" :size="26" strokeWidth="1.6" class="empty-disc-icon" />
        </div>

        <div class="flex flex-col gap-0.5 max-w-xs">
          <h4 class="font-display text-sm font-bold uppercase text-white tracking-wide">Queue Is Empty</h4>
          <p class="text-[11px] text-[#9ba3b8] leading-normal">
            Search for a song or browse the catalog to kick off the playlist.
          </p>
        </div>

        <div class="flex items-center gap-2 pt-1 flex-wrap justify-center">
          <button class="btn-primary text-xs px-3.5 py-1.5 cursor-pointer" @click="emit('openCatalog', '')">
            <UiIcon name="search" :size="12" :strokeWidth="2.2" />
            <span>Search Music</span>
          </button>
          <button class="btn-secondary text-xs px-3.5 py-1.5 cursor-pointer" @click="emit('openCatalogSection', 'playlists')">
            <UiIcon name="list-music" :size="12" />
            <span>Playlists</span>
          </button>
          <button class="btn-secondary text-xs px-3.5 py-1.5 cursor-pointer" @click="emit('openCatalogSection', 'recents')">
            <UiIcon name="clock" :size="12" />
            <span>Recents</span>
          </button>
        </div>

        <div
          v-if="!isListener && (quickResumeTracks.length > 0 || featuredPlaylist)"
          class="w-full pt-3 mt-1 border-t border-white/10 flex flex-col gap-2 text-left"
        >
          <button
            v-if="featuredPlaylist && featuredPlaylist.tracks.length > 0"
            type="button"
            class="w-full min-h-[36px] px-3 rounded-lg bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] font-display text-xs font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer"
            @click="jukeboxClient.requestPlaylist(featuredPlaylist.tracks, { playlistTitle: featuredPlaylist.name, shuffle: true, nickname: props.nickname })"
          >
            <UiIcon name="shuffle" :size="12" />
            <span class="truncate">Spin {{ featuredPlaylist.name }}</span>
          </button>

          <div v-if="quickResumeTracks.length > 0" class="flex flex-col gap-1.5">
            <button
              v-for="t in quickResumeTracks"
              :key="t.id"
              type="button"
              class="w-full p-2 rounded-lg bg-[#090b10] border border-white/15 flex items-center gap-2 text-left cursor-pointer"
              @click="quickQueueTrack(t)"
            >
              <img v-if="t.thumbnail" :src="t.thumbnail" alt="" class="w-8 h-8 rounded object-cover shrink-0" />
              <div class="flex-1 min-w-0">
                <div class="text-xs font-bold text-white truncate">{{ t.title }}</div>
                <div class="text-[10px] text-[#9ba3b8] truncate">{{ t.artist }}</div>
              </div>
              <UiIcon name="plus" :size="13" class="text-[#d4ff00] shrink-0" />
            </button>
          </div>
        </div>
      </div>

      <!-- Populated Queue -->
      <transition-group v-else name="list" tag="div" class="flex flex-col gap-2">
        <QueueCard
          v-for="item in queue"
          :key="item.queueId"
          :track="item"
          :isAdmin="myRole === 'host'"
          :userRole="myRole"
          :currentClientId="currentClientId"
          @upvote="emit('upvote', item.queueId)"
          @removeVote="emit('removeVote', item.queueId)"
          @removeTrack="emit('removeTrack', item.queueId)"
        />
      </transition-group>
    </section>
  </div>
</template>

<style scoped>
.empty-disc-icon {
  animation: rotateDisc 22s linear infinite;
}

@keyframes rotateDisc {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
