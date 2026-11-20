<script setup lang="ts">
import { computed, watch } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { personaAudio } from "../../shared/personaAudio.ts";
import UiIcon from "../UiIcon.vue";

const triviaState = computed(() => jukeboxClient.triviaState.value);
const currentClientId = computed(() => jukeboxClient.clientId.value);

// Cek apakah pemain saat ini sudah bergabung ke lobby
const isInLobby = computed(() => {
  if (!triviaState.value || !currentClientId.value) return false;
  return Boolean(triviaState.value.players[currentClientId.value]);
});

// Tampilkan banner hanya jika status adalah "lobby", user belum gabung, dan banner belum ditutup manual
const shouldShowBanner = computed(() => {
  return (
    jukeboxClient.isTriviaLobbyInvitationOpen.value &&
    triviaState.value?.status === "lobby" &&
    !isInLobby.value
  );
});

// Suara saat Calling Card muncul di layar
watch(
  shouldShowBanner,
  (visible) => {
    if (visible) {
      personaAudio.playReady();
    }
  },
  { immediate: true }
);

const hostNickname = computed(() => {
  return triviaState.value?.hostNickname || jukeboxClient.triviaInvitationData.value?.hostNickname || "Host";
});

const categoryName = computed(() => {
  const catId = triviaState.value?.settings.categoryId || jukeboxClient.triviaInvitationData.value?.categoryId;
  switch (catId) {
    case "pop-indo": return "2000s Indo Pop";
    case "indie-indo": return "Modern Indo Hits & Indie";
    case "rock-indo": return "Indonesian Rock";
    case "western-hits": return "Western Classics";
    case "western-classics": return "Western Classics";
    case "hits-00s": return "2000s Throwback Hits";
    case "anime-jp": return "Anime OST & J-Pop";
    case "kpop": return "K-Pop Super Hits";
    case "office-history": return "Room Favorites";
    default: return "Top Hits";
  }
});

const emit = defineEmits<{
  (e: "join"): void;
}>();

function join() {
  personaAudio.playSelect();
  jukeboxClient.joinTriviaLobby();
  emit("join");
}

function dismiss() {
  personaAudio.playCursor();
  jukeboxClient.isTriviaLobbyInvitationOpen.value = false;
}
</script>

<template>
  <Transition
    enter-active-class="transform ease-out duration-300 transition"
    enter-from-class="-translate-y-12 scale-95 opacity-0"
    enter-to-class="translate-y-0 scale-100 opacity-100"
    leave-active-class="transition ease-in duration-200"
    leave-from-class="opacity-100 scale-100"
    leave-to-class="-translate-y-8 scale-95 opacity-0"
  >
    <div
      v-if="shouldShowBanner"
      class="fixed top-3 sm:top-5 left-1/2 -translate-x-1/2 z-50 w-[95%] max-w-lg select-none"
    >
      <div class="relative bg-[#11141d] border-2 border-[#d4ff00] rounded-xl p-3 sm:p-4 shadow-[6px_6px_0px_#000000] flex items-center justify-between gap-3 overflow-hidden">
        <div class="flex items-center gap-3 min-w-0 flex-1 relative z-10">
          <div class="w-10 h-10 bg-[#d4ff00] text-[#090b10] border border-white rounded-lg flex items-center justify-center shrink-0">
            <UiIcon name="music" :size="20" />
          </div>

          <div class="flex flex-col min-w-0 leading-tight">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-1.5 py-0.5 rounded bg-[#d4ff00] text-[#090b10] font-display text-[10px] font-bold uppercase tracking-wider">
                TRIVIA CHALLENGE
              </span>
              <span class="text-[#00f0ff] text-[11px] font-mono font-bold truncate">
                from {{ hostNickname }}
              </span>
            </div>
            <div class="mt-1 flex items-baseline gap-1.5 text-white text-xs sm:text-sm font-bold truncate">
              <span class="text-[#9ba3b8] font-mono text-[10px] uppercase">TARGET:</span>
              <span class="truncate uppercase tracking-wide">{{ categoryName }}</span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0 relative z-10">
          <button
            type="button"
            class="px-3.5 py-2 bg-[#d4ff00] hover:bg-white text-[#090b10] border border-white rounded-lg font-display font-bold text-xs uppercase tracking-wider transition-all cursor-pointer shadow-[2px_2px_0px_#000] active:scale-95"
            @click="join"
          >
            JOIN MATCH
          </button>

          <button
            type="button"
            class="w-8 h-8 bg-[#161a25] hover:bg-[#ff3366] text-white border border-white/25 rounded-lg flex items-center justify-center transition-all cursor-pointer active:scale-90"
            title="Dismiss invitation"
            @click="dismiss"
          >
            <UiIcon name="x" :size="14" />
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
