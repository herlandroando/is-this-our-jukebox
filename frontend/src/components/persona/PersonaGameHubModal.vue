<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import type { TriviaGameState } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";
import PersonaGameCatalogView from "./PersonaGameCatalogView.vue";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";

const props = defineProps<{
  isOpen: boolean;
  isDjOrHost: boolean;
  triviaState?: TriviaGameState | null;
  showOsuMode?: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "openTrivia"): void;
  (e: "openRhythm"): void;
  (e: "openLeaderboard"): void;
  (e: "openLyricBomb"): void;
  (e: "openBeatSprinter"): void;
}>();

const modalShellRef = ref<HTMLElement | null>(null);
useFocusTrap(modalShellRef, () => props.isOpen);

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && props.isOpen) {
    emit("close");
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown);
});
</script>

<template>
  <Teleport to="body">
    <transition name="zz-modal">
      <div
        v-if="isOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 select-none overflow-y-auto"
      >
        <div
          class="fixed inset-0 bg-[#090b10]/85 backdrop-blur-md transition-opacity"
          @click="emit('close')"
        >
          <div class="absolute inset-0 opacity-20 zz-halftone"></div>
        </div>

        <div
          ref="modalShellRef"
          role="dialog"
          aria-modal="true"
          aria-label="Arcade Minigame Center"
          class="relative z-10 w-full max-w-3xl bg-[#11141d] border-2 border-white/25 rounded-2xl p-4 sm:p-6 flex flex-col gap-4 shadow-[8px_8px_0px_#000000] my-auto"
        >
          <div class="flex items-start sm:items-center justify-between gap-3 border-b border-white/12 pb-3">
            <div class="flex items-center gap-3 min-w-0 flex-1">
              <div class="w-10 h-10 rounded-xl bg-[#d4ff00] text-[#090b10] border border-white flex items-center justify-center shrink-0">
                <UiIcon name="gamepad" :size="20" />
              </div>
              <div class="flex flex-col min-w-0">
                <div class="flex flex-wrap items-baseline gap-2">
                  <h2 class="font-display text-lg sm:text-xl font-bold uppercase text-white tracking-wide leading-tight">
                    ARCADE // GAME CENTER
                  </h2>
                  <span class="text-[#00f0ff] text-[11px] font-mono tracking-wider">
                    MINIGAME HUB
                  </span>
                </div>
                <p class="text-[11px] sm:text-xs text-[#9ba3b8] line-clamp-1 mt-0.5">
                  Pick a minigame to jump in live with the rest of the room!
                </p>
              </div>
            </div>

            <button
              type="button"
              class="shrink-0 h-8 sm:h-9 px-3 bg-[#161a25] hover:bg-[#ff3366] text-white border border-white/25 rounded-lg font-display font-bold text-xs uppercase flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
              title="Close & Return (Esc)"
              aria-label="Close & Return (Esc)"
              @click="emit('close')"
            >
              <span class="kbd-badge text-[9px]">ESC</span>
              <UiIcon name="x" :size="14" />
            </button>
          </div>

          <PersonaGameCatalogView
            class="overflow-y-auto max-h-[72vh] pr-1"
            :isDjOrHost="isDjOrHost"
            :triviaState="triviaState"
            :showOsuMode="showOsuMode"
            @openTrivia="emit('openTrivia'); emit('close')"
            @openRhythm="emit('openRhythm'); emit('close')"
            @openLeaderboard="emit('openLeaderboard'); emit('close')"
            @openLyricBomb="emit('openLyricBomb'); emit('close')"
            @openBeatSprinter="emit('openBeatSprinter'); emit('close')"
          />
        </div>
      </div>
    </transition>
  </Teleport>
</template>

<style scoped>
.zz-modal-enter-active,
.zz-modal-leave-active {
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.zz-modal-enter-from,
.zz-modal-leave-to {
  opacity: 0;
  transform: scale(0.96) translateY(10px);
}
</style>
