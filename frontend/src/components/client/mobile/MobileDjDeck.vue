<script setup lang="ts">
import { ref } from "vue";
import type { VibeCheckState } from "../../../shared/types.ts";
import UiIcon from "../../UiIcon.vue";

const props = defineProps<{
  isPlaying: boolean;
  karaokeEnabled: boolean;
  karaokeLevel: number;
  volume: number;
  canDirectSkip?: boolean;
  vibeCheck?: VibeCheckState | null;
  hasVibeCheckVoted?: boolean;
}>();

const emit = defineEmits<{
  (e: "togglePlay"): void;
  (e: "skip"): void;
  (e: "toggleKaraoke"): void;
  (e: "setKaraokeLevel", level: number): void;
  (e: "updateVolume", val: number): void;
}>();

const isExpanded = ref(false);
</script>

<template>
  <div class="mobile-dj-deck bg-[#11141d] border-2 border-white/18 rounded-xl p-2.5 flex flex-col gap-2 shadow-[4px_4px_0px_#000000] relative z-20 select-none">
    <!-- DJ Badge Tag -->
    <div class="flex items-center justify-between">
      <div class="flex items-center gap-1.5">
        <span class="w-2 h-2 rounded-full bg-[#d4ff00] animate-pulse"></span>
        <span class="text-[10px] font-mono font-bold uppercase tracking-wider text-[#d4ff00]">
          CO-DJ // CURATOR 3x
        </span>
      </div>
      <span class="text-[10px] font-mono text-[#00f0ff] font-bold">
        {{ karaokeEnabled ? `CUT: ${karaokeLevel}%` : 'LIVE DECK' }}
      </span>
    </div>

    <!-- Primary 1-Tap Transport Row -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 shrink-0">
        <button
          class="h-9 min-w-9 px-3 rounded-lg border font-display font-bold text-xs uppercase flex items-center justify-center transition-all cursor-pointer active:scale-95"
          :class="isPlaying ? 'bg-[#ff3366] text-white border-white' : 'bg-[#d4ff00] text-[#090b10] border-white'"
          :title="isPlaying ? 'Pause Room Music' : 'Play Room Music'"
          @click="emit('togglePlay')"
        >
          <UiIcon v-if="isPlaying" name="pause" :size="13" />
          <UiIcon v-else name="play" :size="13" />
        </button>

        <button
          class="h-9 px-2.5 rounded-lg border font-display font-bold text-[11px] uppercase tracking-wider flex items-center gap-1 cursor-pointer active:scale-95 transition-colors"
          :class="
            canDirectSkip
              ? 'bg-[#161a25] hover:border-white text-white border-white/25'
              : hasVibeCheckVoted
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] hover:border-[#00f0ff] text-[#00f0ff] border-[#00f0ff]/40'
          "
          :title="canDirectSkip ? 'Skip your track / Auto-DJ' : 'Vote Vibe Check to change track'"
          @click="emit('skip')"
        >
          <template v-if="canDirectSkip">
            <span>Next</span>
            <UiIcon name="skip-forward" :size="12" />
          </template>
          <template v-else>
            <UiIcon name="zap" :size="11" />
            <span>Vibe Skip {{ vibeCheck?.voteCount ?? 0 }}/{{ vibeCheck?.requiredVotes ?? 2 }}</span>
          </template>
        </button>
      </div>

      <button
        class="h-9 px-2.5 rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 transition-colors"
        :class="karaokeEnabled ? 'bg-[#ff3366] text-white border-white' : 'bg-[#161a25] text-[#9ba3b8] border-white/20 hover:text-white'"
        title="Toggle Vocal Cut / Karaoke Mode"
        @click="emit('toggleKaraoke')"
      >
        <UiIcon name="mic" :size="11" />
        <span>Vocal Cut</span>
      </button>

      <button
        v-if="karaokeEnabled"
        class="h-9 px-2.5 bg-[#090b10] hover:border-[#ff3366] text-[#ff3366] border border-[#ff3366]/40 rounded-lg font-mono font-bold text-[10px] flex items-center gap-1 active:scale-95 transition-all cursor-pointer shrink-0"
        :title="isExpanded ? 'Hide Vocal Cut Slider' : 'Adjust Vocal Cut Level'"
        @click="isExpanded = !isExpanded"
      >
        <UiIcon name="sliders" :size="11" />
        <span>{{ isExpanded ? 'HIDE' : 'CUT' }}</span>
        <UiIcon :name="isExpanded ? 'chevron-up' : 'chevron-down'" :size="10" />
      </button>
    </div>

    <!-- Expandable Vocal Cut Drawer -->
    <transition name="drawer">
      <div v-if="isExpanded && karaokeEnabled" class="pt-2 border-t border-white/10 flex flex-col gap-2">
        <div class="flex items-center gap-2.5 bg-[#090b10] border border-[#ff3366]/50 rounded-lg px-3 py-1.5">
          <span class="text-[10px] text-[#ff3366] font-mono font-bold uppercase shrink-0">Cut</span>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            :value="karaokeLevel"
            class="flex-1 accent-[#ff3366] cursor-pointer h-2"
            @input="(e) => emit('setKaraokeLevel', Number((e.target as HTMLInputElement).value))"
          />
          <span class="text-[11px] font-mono tabular-nums text-[#ff3366] w-9 text-right font-bold">{{ karaokeLevel }}%</span>
        </div>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.drawer-enter-active,
.drawer-leave-active {
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>
