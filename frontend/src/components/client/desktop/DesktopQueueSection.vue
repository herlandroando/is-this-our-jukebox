<script setup lang="ts">
import type { MemberRole, QueueTrack } from "../../../shared/types.ts";
import QueueCard from "../../QueueCard.vue";
import UiIcon from "../../UiIcon.vue";

const props = defineProps<{
  queue: QueueTrack[];
  activeListeners: number;
  headphoneCount: number;
  myRole: MemberRole;
  currentClientId: string;
}>();

const emit = defineEmits<{
  (e: "openCatalog", query?: string): void;
  (e: "upvote", queueId: string): void;
  (e: "removeVote", queueId: string): void;
  (e: "removeTrack", queueId: string): void;
  (e: "openMembers"): void;
}>();
</script>

<template>
  <div class="desktop-queue-section flex flex-col gap-4">
    <!-- Search CTA Bar -->
    <button
      class="w-full h-11 px-3.5 rounded-xl bg-[#090b10] hover:bg-[#161a25] border-2 border-white/15 hover:border-[#d4ff00] flex items-center justify-between text-sm text-[#9ba3b8] transition-all cursor-pointer active:scale-[0.99] group"
      title="Search songs, artists, or browse music catalog"
      @click="emit('openCatalog', '')"
    >
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="w-7 h-7 rounded-lg bg-[#d4ff00] text-[#090b10] flex items-center justify-center shrink-0">
          <UiIcon name="search" :size="14" :strokeWidth="2.4" />
        </div>
        <span class="font-medium truncate text-[#9ba3b8] group-hover:text-white transition-colors">
          Search songs, artists, or paste a YouTube link...
        </span>
      </div>

      <span class="px-2.5 py-1 rounded-md text-[11px] font-display font-bold uppercase tracking-wider text-[#090b10] bg-[#00f0ff] flex items-center gap-1 shrink-0">
        <UiIcon name="sparkles" :size="12" />
        <span>Catalog</span>
      </span>
    </button>

    <!-- Live Democratic Queue -->
    <section id="desktop-queue" class="flex flex-col gap-3">
      <div class="flex items-center justify-between px-1">
        <div class="flex items-center gap-2">
          <div class="w-7 h-7 rounded-lg bg-[#d4ff00]/15 border border-[#d4ff00]/40 flex items-center justify-center text-[#d4ff00]">
            <UiIcon name="list-music" :size="15" />
          </div>
          <div class="flex items-center gap-2">
            <h3 class="font-display text-sm sm:text-base font-bold uppercase tracking-wide text-white flex items-center gap-2">
              <span>Queue Playlist</span>
              <span class="text-xs font-mono font-bold tabular-nums px-2 py-0.5 rounded bg-[#161a25] text-[#d4ff00] border border-[#d4ff00]/35">
                {{ queue.length }}
              </span>
            </h3>
            <span class="text-[9px] font-mono text-[#6c748a] uppercase tracking-widest hidden sm:inline">VOTED ORDER</span>
          </div>
        </div>

        <button
          type="button"
          class="px-2.5 py-1 rounded-lg bg-[#161a25] hover:bg-[#1e2433] border border-white/20 hover:border-[#00f0ff] flex items-center gap-1.5 text-xs font-medium text-white transition-all cursor-pointer active:scale-95"
          title="View who is online in the room"
          @click="emit('openMembers')"
        >
          <UiIcon name="users" :size="12" class="text-[#10b981]" />
          <span class="tabular-nums font-mono font-bold">{{ activeListeners }} online</span>
          <span
            v-if="headphoneCount > 0"
            class="px-1.5 py-0.2 rounded bg-[#00f0ff] text-[#090b10] font-mono text-[10px] font-black uppercase flex items-center gap-1 ml-0.5"
            :title="`${headphoneCount} listening via Self Speaker / Headphones`"
          >
            <UiIcon name="headphones" :size="10" />
            <span>{{ headphoneCount }} SELF SPEAKER</span>
          </span>
        </button>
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

        <div class="flex items-center gap-2.5 pt-1">
          <button class="btn-primary text-xs px-4 py-2 cursor-pointer" @click="emit('openCatalog', '')">
            <UiIcon name="search" :size="13" :strokeWidth="2.2" />
            <span>Search Music</span>
          </button>
          <button class="btn-secondary text-xs px-4 py-2 cursor-pointer" @click="emit('openCatalog', '')">
            <UiIcon name="sparkles" :size="13" />
            <span>Explore Catalog</span>
          </button>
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
