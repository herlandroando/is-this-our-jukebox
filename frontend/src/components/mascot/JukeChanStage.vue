<script setup lang="ts">
import { computed, useSlots, watch } from "vue";
import type { QueueTrack } from "../../shared/types.ts";
import JukeChan from "./JukeChan.vue";
import UiIcon from "../UiIcon.vue";
import { useJukeChanMood } from "../../shared/useJukeChanMood.ts";
import { setPlaybackSync } from "../../shared/jukechan/beatDriver.ts";
import {
  jukeChanRenderMode,
  toggleJukeChanRenderMode,
} from "../../shared/jukechan/renderMode.ts";

const props = withDefaults(
  defineProps<{
    track?: QueueTrack | null;
    isPlaying?: boolean;
    compact?: boolean;
    fullScreen?: boolean;
    interactive?: boolean;
    showVisualizerFloor?: boolean;
    sideLayout?: boolean;
  }>(),
  {
    track: null,
    isPlaying: false,
    compact: false,
    fullScreen: false,
    interactive: true,
    showVisualizerFloor: true,
    sideLayout: false,
  }
);

const emit = defineEmits<{
  (e: "tap"): void;
}>();

const slots = useSlots();
const hasCommandsSlot = computed(() => !!slots.commands);

const {
  currentMood,
  dialogueText,
  dialogueLyric,
  isSpeaking,
  onSpeechBubbleTap,
} = useJukeChanMood();

watch(
  () => props.isPlaying,
  (playing) => {
    setPlaybackSync(!!playing);
  },
  { immediate: true }
);

function handleBubbleTap() {
  if (!props.interactive) return;
  onSpeechBubbleTap();
  emit("tap");
}
</script>

<template>
  <div
    class="jukechan-stage-root relative overflow-hidden select-none flex flex-col justify-between transition-all duration-300 bg-[#11141d] border-2 border-white/18 rounded-xl shadow-[5px_5px_0px_#000000]"
    :class="[
      compact
        ? 'p-3 sm:p-3.5 min-h-[210px]'
        : fullScreen
        ? 'w-full h-full min-h-[300px] p-3.5 sm:p-5'
        : 'p-3.5 sm:p-5 min-h-[230px] sm:min-h-[300px]',
    ]"
  >
    <!-- Tactical Broadcast Grid & Halftone Texture -->
    <div class="pointer-events-none absolute inset-0 opacity-60 zz-grid-bg"></div>
    <div class="pointer-events-none absolute inset-0 opacity-25 zz-halftone"></div>
    <div
      class="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full blur-3xl opacity-20 transition-colors duration-700"
      :style="{ backgroundColor: currentMood.primary || '#d4ff00' }"
    ></div>

    <!-- Top Broadcast Telemetry Bar -->
    <div class="pointer-events-none relative z-20 flex items-center justify-between gap-2 w-full shrink-0">
      <div class="flex items-center gap-1.5 bg-[#d4ff00] text-[#090b10] px-2.5 py-0.5 rounded border border-white shadow-[2px_2px_0px_#000]">
        <span class="w-2 h-2 rounded-full bg-[#ff3366] animate-pulse"></span>
        <span class="font-display text-[10px] sm:text-xs font-bold tracking-wider uppercase">
          CH.01 // JUKE-CHAN LIVE
        </span>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="pointer-events-auto cursor-pointer bg-[#161a25] hover:bg-[#1f2536] active:scale-95 text-[#f4f6fb] border border-white/25 hover:border-[#00f0ff] px-2 py-0.5 rounded font-display text-[10px] font-bold uppercase tracking-wider shadow-[2px_2px_0px_#000] transition-all flex items-center gap-1"
          :title="`Switch Juke-chan render mode: ${jukeChanRenderMode === 'live2d' ? 'Live2D' : 'Classic SVG'}`"
          @click.stop="toggleJukeChanRenderMode()"
        >
          <span
            class="w-1.5 h-1.5 rounded-full"
            :class="jukeChanRenderMode === 'live2d' ? 'bg-[#00f0ff]' : 'bg-[#d4ff00]'"
          ></span>
          <span>{{ jukeChanRenderMode === 'live2d' ? 'LIVE2D' : 'SVG' }}</span>
        </button>
        <span class="bg-[#00f0ff] text-[#090b10] px-2 py-0.5 rounded border border-[#090b10] font-display text-[10px] font-bold uppercase tracking-wider shadow-[2px_2px_0px_#000]">
          {{ currentMood.badge }}
        </span>
        <span
          v-if="track?.genre"
          class="hidden sm:inline-block bg-[#161a25] text-[#f4f6fb] border border-white/20 px-2 py-0.5 rounded text-[10px] font-mono uppercase"
        >
          {{ track.genre }}
        </span>
      </div>
    </div>

    <!-- Optional Commands Slot Layout (if provided) -->
    <div
      v-if="hasCommandsSlot && !sideLayout"
      class="relative z-20 flex-1 flex flex-row items-center gap-4 sm:gap-5 w-full min-h-0 mt-2"
    >
      <div class="shrink-0 flex flex-col gap-2 w-[230px] sm:w-[260px] z-30">
        <slot name="commands" />
      </div>

      <div class="flex-1 flex flex-col items-center justify-between h-full min-w-0 relative z-20">
        <div class="w-full flex flex-col items-center justify-center min-h-[68px] relative z-30 px-2">
          <transition name="zz-bubble-pop">
            <div
              v-if="isSpeaking"
              class="relative w-full max-w-[440px] cursor-pointer active:scale-[0.98] transition-transform duration-150"
              @click.stop="handleBubbleTap"
            >
              <div class="inline-flex items-center gap-1.5 bg-[#d4ff00] text-[#090b10] px-2 py-0.5 rounded-t-md border border-b-0 border-white/30 font-display text-[10px] font-bold uppercase tracking-wider ml-3">
                <UiIcon name="mic" :size="11" />
                <span>DJ JUKE-CHAN</span>
              </div>
              <div class="relative bg-[#090b10]/95 border-2 border-[#d4ff00] rounded-xl p-3 shadow-[4px_4px_0px_#000]">
                <p class="text-xs sm:text-sm font-semibold text-white leading-snug">
                  {{ dialogueText }}
                </p>
                <p
                  v-if="dialogueLyric"
                  class="text-[11px] text-[#00f0ff] font-medium mt-1 truncate font-mono"
                >
                  ♫ {{ dialogueLyric }}
                </p>
              </div>
            </div>
          </transition>
        </div>

        <div
          class="flex-1 min-h-0 flex items-center justify-center my-1"
          :title="`Juke-chan (${currentMood.badge}) — Tap head, cheeks, headphones, or ahoge!`"
        >
          <JukeChan
            size="lg"
            :showSpeech="false"
            :interactive="interactive"
            @tap="emit('tap')"
          />
        </div>

        <div class="w-full flex flex-col items-center gap-1.5 shrink-0">
          <div class="w-3/4 max-w-[340px] h-2 rounded-full bg-[#090b10] border border-white/25 overflow-hidden relative">
            <div class="absolute inset-0 bg-gradient-to-r from-[#d4ff00] via-[#00f0ff] to-[#ff3366] opacity-80 animate-pulse"></div>
          </div>
          <div class="px-2.5 py-0.5 rounded bg-[#090b10]/90 border border-white/15 text-[9px] font-mono text-[#9ba3b8] flex items-center gap-1.5">
            <span class="text-[#d4ff00] font-bold">● BROADCAST BOOTH</span>
            <span>TAP JUKE-CHAN TO INTERACT</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Default Centered Mascot Stage (Used in Persistent Left Broadcast Deck & Mobile Stage) -->
    <div v-else class="relative z-20 flex-1 flex flex-col justify-between w-full min-h-0 mt-2 gap-1.5">
      <!-- Dialogue Callout -->
      <div class="relative z-30 w-full flex flex-col items-center min-h-[60px] px-1 shrink-0">
        <transition name="zz-bubble-pop">
          <div
            v-if="isSpeaking"
            class="relative w-full max-w-[440px] cursor-pointer active:scale-[0.98] transition-transform duration-150"
            @click.stop="handleBubbleTap"
          >
            <div class="inline-flex items-center gap-1.5 bg-[#d4ff00] text-[#090b10] px-2 py-0.5 rounded-t-md border-x border-t border-white font-display text-[10px] font-bold uppercase tracking-wider ml-3">
              <UiIcon name="mic" :size="10" />
              <span>DJ JUKE-CHAN</span>
            </div>

            <div class="relative bg-[#090b10]/95 border-2 border-[#d4ff00] rounded-xl px-3.5 py-2.5 shadow-[4px_4px_0px_#000]">
              <p class="text-xs sm:text-[13px] font-semibold text-white leading-snug">
                {{ dialogueText }}
              </p>
              <p
                v-if="dialogueLyric"
                class="text-[10px] sm:text-[11px] text-[#00f0ff] font-medium mt-1 truncate font-mono"
              >
                ♫ {{ dialogueLyric }}
              </p>
            </div>
          </div>
        </transition>
      </div>

      <!-- Center Stage Mascot -->
      <div
        class="relative z-20 flex-1 min-h-0 flex items-center justify-center overflow-visible"
        :title="`Juke-chan (${currentMood.badge}) — Tap head, cheeks, headphones, or ahoge!`"
      >
        <JukeChan
          :size="compact ? 'md' : 'lg'"
          :showSpeech="false"
          :interactive="interactive"
          @tap="emit('tap')"
        />
      </div>

      <!-- Stage Equalizer Platform -->
      <div class="relative z-20 w-full flex flex-col items-center gap-1.5 shrink-0">
        <div class="w-4/5 max-w-[340px] h-2.5 rounded-full bg-[#090b10] border border-white/25 overflow-hidden relative shadow-[2px_2px_0px_#000]">
          <div class="absolute inset-0 bg-gradient-to-r from-[#00f0ff] via-[#d4ff00] to-[#ff3366] opacity-80 animate-pulse"></div>
        </div>
        <div class="px-2.5 py-0.5 rounded bg-[#090b10]/90 border border-white/15 text-[9px] font-mono text-[#9ba3b8] flex items-center gap-2">
          <span class="text-[#d4ff00] font-bold">● ON STAGE</span>
          <span>TAP JUKE-CHAN FOR VOICE</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.zz-bubble-pop-enter-active {
  transition: all 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}
.zz-bubble-pop-leave-active {
  transition: all 0.16s ease-in;
}
.zz-bubble-pop-enter-from,
.zz-bubble-pop-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}
</style>
