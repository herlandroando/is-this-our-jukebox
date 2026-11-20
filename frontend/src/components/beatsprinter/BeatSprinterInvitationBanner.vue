<script setup lang="ts">
import { computed, watch } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { personaAudio } from "../../shared/personaAudio.ts";
import UiIcon from "../UiIcon.vue";

const bsState = computed(() => jukeboxClient.beatSprinterState.value);
const currentClientId = computed(() => jukeboxClient.clientId.value);

const isInLobby = computed(() => {
  if (!bsState.value || !currentClientId.value) return false;
  return Boolean(bsState.value.players[currentClientId.value]);
});

const shouldShowBanner = computed(() => {
  return (
    jukeboxClient.isBeatSprinterInvitationOpen.value &&
    bsState.value?.status === "lobby" &&
    !isInLobby.value
  );
});

watch(
  shouldShowBanner,
  (visible) => {
    if (visible) {
      personaAudio.playReady();
    }
  },
  { immediate: true }
);

const emit = defineEmits<{
  (e: "join"): void;
}>();

function join() {
  personaAudio.playSelect();
  jukeboxClient.joinBeatSprinter();
  jukeboxClient.isBeatSprinterInvitationOpen.value = false;
  emit("join");
}

function dismiss() {
  jukeboxClient.isBeatSprinterInvitationOpen.value = false;
}
</script>

<template>
  <div
    v-if="shouldShowBanner"
    class="fixed bottom-20 left-4 right-4 sm:left-auto sm:right-6 sm:w-96 z-40 bg-[#11141d] border-2 border-[#00f0ff] p-4 rounded-xl shadow-[6px_6px_0px_#000] text-[#f4f6fb] flex flex-col gap-2.5"
  >
    <div class="flex items-start justify-between gap-2">
      <div class="flex items-center gap-2">
        <span class="w-2.5 h-2.5 rounded-full bg-[#00f0ff] animate-ping"></span>
        <span class="font-display text-xs font-bold tracking-wider text-white uppercase">
          LYRIC RACE // BEAT SPRINTER
        </span>
      </div>
      <button @click="dismiss" class="text-[#9ba3b8] hover:text-white cursor-pointer">
        <UiIcon name="x" :size="16" />
      </button>
    </div>

    <p class="text-xs text-[#9ba3b8]">
      A <span class="text-[#00f0ff] font-bold">Beat Sprinter (Grand Prix)</span> race just opened! Tap across 3 rhythmic word lanes against the room.
    </p>

    <div class="flex items-center gap-2 pt-1">
      <button
        @click="join"
        class="flex-1 py-2 px-3 bg-[#00f0ff] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider border border-white rounded-lg cursor-pointer transition-all active:scale-95"
      >
        JOIN RACE NOW
      </button>
      <button
        @click="dismiss"
        class="py-2 px-3 bg-[#161a25] hover:bg-[#1e2433] text-[#9ba3b8] font-display font-bold text-xs uppercase rounded-lg border border-white/15 cursor-pointer"
      >
        Later
      </button>
    </div>
  </div>
</template>

<style scoped>
</style>
