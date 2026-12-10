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
    if (merged.length >= 3) break;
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
  <div class="desktop-queue-section flex flex-col gap-3">
    <!-- Live Democratic Queue -->
    <section id="desktop-queue" class="flex flex-col gap-3">
      <div v-if="queue.length > 0" class="flex items-center justify-between px-1">
        <span class="text-[10px] font-mono text-[#9ba3b8] uppercase tracking-wider">
          Highest votes spin next • Fair Turn active
        </span>
        <span class="text-[10px] font-mono text-[#00f0ff] font-bold uppercase tracking-wider">
          ▲ Tap to Vote
        </span>
      </div>

      <!-- Empty State -->
      <div
        v-if="queue.length === 0"
        class="empty-queue-station bg-[#161a25] border-2 border-dashed border-white/20 p-7 rounded-xl flex flex-col items-center justify-center text-center gap-4 relative overflow-hidden"
      >
        <div class="w-14 h-14 rounded-xl bg-[#d4ff00] border-2 border-white flex items-center justify-center text-[#090b10] shadow-[3px_3px_0px_#000]">
          <UiIcon name="disc" :size="30" strokeWidth="1.6" class="empty-disc-icon" />
        </div>

        <div class="flex flex-col gap-1 max-w-sm">
          <h4 class="font-display text-base font-bold uppercase text-white tracking-wide">
            Queue Is Empty
          </h4>
          <p class="text-xs sm:text-sm text-[#9ba3b8] leading-relaxed">
            Juke-chan is ready to spin your favorites! Search a song or browse the catalog to start the queue.
          </p>
        </div>

        <div class="flex items-center gap-2.5 pt-1 flex-wrap justify-center">
          <button class="btn-primary text-xs px-4 py-2 cursor-pointer" @click="emit('openCatalog', '')">
            <UiIcon name="search" :size="13" :strokeWidth="2.2" />
            <span>Search Music</span>
          </button>
          <button class="btn-secondary text-xs px-4 py-2 cursor-pointer" @click="emit('openCatalogSection', 'playlists')">
            <UiIcon name="list-music" :size="13" />
            <span>Office Playlists</span>
          </button>
          <button class="btn-secondary text-xs px-4 py-2 cursor-pointer" @click="emit('openCatalogSection', 'recents')">
            <UiIcon name="clock" :size="13" />
            <span>Recents</span>
          </button>
        </div>

        <!-- Quick Resume Picks -->
        <div
          v-if="!isListener && (quickResumeTracks.length > 0 || featuredPlaylist)"
          class="w-full pt-3 mt-1 border-t border-white/10 flex flex-col gap-2 text-left"
        >
          <div class="flex items-center justify-between">
            <span class="font-display text-[11px] font-bold uppercase tracking-wider text-[#00f0ff]">
              Quick Resume
            </span>
            <button
              v-if="featuredPlaylist && featuredPlaylist.tracks.length > 0"
              type="button"
              class="px-2.5 py-1 rounded-md bg-[#00f0ff]/15 hover:bg-[#00f0ff] text-[#00f0ff] hover:text-[#090b10] border border-[#00f0ff]/40 font-display text-[11px] font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors"
              @click="jukeboxClient.requestPlaylist(featuredPlaylist.tracks, { playlistTitle: featuredPlaylist.name, shuffle: true, nickname: props.nickname })"
            >
              <UiIcon name="shuffle" :size="11" />
              <span>Spin {{ featuredPlaylist.name }}</span>
            </button>
          </div>

          <div v-if="quickResumeTracks.length > 0" class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              v-for="t in quickResumeTracks"
              :key="t.id"
              type="button"
              class="p-2 rounded-lg bg-[#090b10] hover:bg-[#11141d] border border-white/15 hover:border-[#d4ff00] flex items-center gap-2 text-left cursor-pointer transition-colors min-w-0"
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
      <transition-group v-else name="list" tag="div" class="flex flex-col gap-2.5">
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
