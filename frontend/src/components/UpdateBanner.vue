<script setup lang="ts">
import { useAppUpdater } from "../shared/useAppUpdater.ts";
import UiIcon from "./UiIcon.vue";

const {
  updateAvailable,
  updateReason,
  countdownSec,
  isDeferred,
  deferReason,
  isLoopGuarded,
  serverVersion,
  triggerReloadNow,
} = useAppUpdater();
</script>

<template>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="opacity-0 -translate-y-3"
    enter-to-class="opacity-100 translate-y-0"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="opacity-100 translate-y-0"
    leave-to-class="opacity-0 -translate-y-3"
  >
    <div
      v-if="updateAvailable"
      role="status"
      aria-live="polite"
      class="fixed top-3 left-1/2 -translate-x-1/2 z-[95] w-[calc(100%-1.5rem)] max-w-xl bg-[#11141d]/95 border-2 border-[#d4ff00] rounded-xl px-3.5 py-2.5 shadow-[5px_5px_0px_#000000] backdrop-blur-md flex items-center justify-between gap-3 flex-wrap text-[#f4f6fb]"
    >
      <div class="flex items-center gap-2.5 min-w-0 flex-1">
        <div class="w-8 h-8 rounded-lg bg-[#d4ff00] text-[#090b10] border border-white flex items-center justify-center shrink-0">
          <UiIcon name="refresh-cw" :size="15" :class="{ 'animate-spin': countdownSec !== null }" />
        </div>

        <div class="min-w-0">
          <div class="font-display text-xs font-bold uppercase tracking-wide text-white truncate">
            {{ updateReason || `New Update v${serverVersion}` }}
          </div>
          <div class="text-[11px] font-mono text-[#00f0ff] truncate">
            <template v-if="isLoopGuarded">
              Reload paused to avoid loop — tap Reload Now if needed.
            </template>
            <template v-else-if="isDeferred">
              {{ deferReason }}
            </template>
            <template v-else-if="countdownSec !== null">
              Auto-reloading in {{ countdownSec }}s to load the latest office build...
            </template>
            <template v-else>
              Ready to load v{{ serverVersion }}.
            </template>
          </div>
        </div>
      </div>

      <button
        type="button"
        class="min-h-[34px] px-3 rounded-lg bg-[#d4ff00] hover:bg-white text-[#090b10] border border-white font-display text-xs font-bold uppercase tracking-wider shrink-0 cursor-pointer active:scale-95 transition-all"
        @click="triggerReloadNow"
      >
        Reload Now
      </button>
    </div>
  </Transition>
</template>
