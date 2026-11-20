<script setup lang="ts">
import { ref } from "vue";
import UiIcon from "../../UiIcon.vue";

const props = defineProps<{
  isPlaying: boolean;
  karaokeEnabled: boolean;
  karaokeLevel: number;
  volume: number;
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
          DJ_CONTROLS // LIVE_TRANSPORT
        </span>
      </div>
      <span class="text-[10px] font-mono text-[#00f0ff] font-bold">
        VOL: {{ volume }}%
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
          class="h-9 px-2.5 bg-[#161a25] hover:border-white text-white border border-white/25 rounded-lg font-display font-bold text-[11px] uppercase tracking-wider flex items-center gap-1 cursor-pointer active:scale-95 transition-colors"
          title="Skip to next track"
          @click="emit('skip')"
        >
          <span>Next</span>
          <UiIcon name="skip-forward" :size="12" />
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
        class="h-9 px-2.5 bg-[#090b10] hover:border-[#00f0ff] text-[#00f0ff] border border-white/20 rounded-lg font-mono font-bold text-[10px] flex items-center gap-1 active:scale-95 transition-all cursor-pointer shrink-0"
        :title="isExpanded ? 'Hide Volume & Sliders' : 'Open Volume & Sliders'"
        @click="isExpanded = !isExpanded"
      >
        <UiIcon name="sliders" :size="11" />
        <span>{{ isExpanded ? 'HIDE' : 'VOL' }}</span>
        <UiIcon :name="isExpanded ? 'chevron-up' : 'chevron-down'" :size="10" />
      </button>
    </div>

    <!-- Expandable Sliders Drawer -->
    <transition name="drawer">
      <div v-if="isExpanded" class="pt-2 border-t border-white/10 flex flex-col gap-2">
        <div class="flex items-center gap-2.5 bg-[#090b10] border border-white/15 rounded-lg px-3 py-1.5">
          <UiIcon name="volume-2" :size="13" class="text-[#9ba3b8] shrink-0" />
          <input
            type="range"
            min="0"
            max="100"
            :value="volume"
            class="flex-1 accent-[#00f0ff] cursor-pointer h-2"
            @input="(e) => emit('updateVolume', Number((e.target as HTMLInputElement).value))"
          />
          <span class="text-[11px] font-mono tabular-nums text-white w-9 text-right font-bold">{{ volume }}%</span>
        </div>

        <div
          v-if="karaokeEnabled"
          class="flex items-center gap-2.5 bg-[#090b10] border border-[#ff3366]/50 rounded-lg px-3 py-1.5"
        >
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
