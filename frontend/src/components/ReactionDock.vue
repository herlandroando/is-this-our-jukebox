<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../shared/ws.ts";
import { reactionSoundEngine } from "../shared/useReactionSound.ts";
import { useJukeChanMood } from "../shared/useJukeChanMood.ts";
import JukeChan from "./mascot/JukeChan.vue";
import UiIcon from "./UiIcon.vue";

withDefaults(
  defineProps<{
    compact?: boolean;
  }>(),
  {
    compact: false,
  }
);

const { onComboSurge } = useJukeChanMood();

const PRESET_EMOJIS = ["🔥", "❤️", "💃", "🎸", "💀", "🎉"];

const emojiCombos = ref<Record<string, number>>({});

let unsubscribeReaction: (() => void) | null = null;
let unsubscribeComboReset: (() => void) | null = null;

function onReactionTap(emoji: string) {
  const current = emojiCombos.value[emoji] || 0;
  const nextEstimatedCombo = Math.min(current + 1, 100);
  emojiCombos.value[emoji] = nextEstimatedCombo;

  reactionSoundEngine.playSound(emoji, nextEstimatedCombo);
  onComboSurge(nextEstimatedCombo, emoji);

  // Send to server (shared per-emoji room combo is managed on server)
  jukeboxClient.sendReaction(emoji, nextEstimatedCombo);
}

onMounted(() => {
  unsubscribeReaction = jukeboxClient.onReaction((item) => {
    emojiCombos.value[item.emoji] = item.combo;
    onComboSurge(item.combo, item.emoji);
  });

  unsubscribeComboReset = jukeboxClient.onComboReset((_lastCombo, emoji) => {
    if (emoji) {
      delete emojiCombos.value[emoji];
    } else {
      emojiCombos.value = {};
    }
  });
});

onBeforeUnmount(() => {
  if (unsubscribeReaction) unsubscribeReaction();
  if (unsubscribeComboReset) unsubscribeComboReset();
});
</script>

<template>
  <div class="reaction-dock-container relative select-none">
    <!-- Main Dock Bar -->
    <div
      class="reaction-dock bg-[#11141d] px-2 sm:px-3 py-1.5 rounded-xl flex items-center justify-between gap-1.5 border border-white/18 shadow-[3px_3px_0px_#000]"
    >
      <div class="flex items-center gap-1 sm:gap-1.5 min-w-0">
        <!-- Mini Juke-chan Companion Avatar -->
        <div class="mr-0.5 sm:mr-1 shrink-0 flex items-center">
          <JukeChan size="sm" :showSpeech="false" :interactive="true" />
        </div>

        <!-- Preset Emoji Buttons -->
        <div class="flex items-center gap-0.5 sm:gap-1">
          <button
            v-for="emoji in PRESET_EMOJIS"
            :key="emoji"
            type="button"
            class="reaction-btn relative w-8 h-8 rounded-lg flex items-center justify-center text-lg hover:bg-white/10 transition-all cursor-pointer"
            :class="{
              'bg-[#d4ff00]/20 border border-[#d4ff00]/50 scale-105':
                (emojiCombos[emoji] || 0) > 1,
            }"
            :title="`React ${emoji}`"
            :aria-label="`React with ${emoji}`"
            @click="onReactionTap(emoji)"
          >
            <span class="select-none transform transition-transform duration-75">{{ emoji }}</span>

            <span
              v-if="(emojiCombos[emoji] || 0) > 1"
              class="combo-pill absolute -top-2 -right-1 text-[9px] font-mono font-bold px-1 rounded bg-[#d4ff00] text-[#090b10] shadow pointer-events-none"
            >
              x{{ emojiCombos[emoji] }}
            </span>
          </button>
        </div>
      </div>

      <!-- Reaction Sound FX Mute Toggle -->
      <button
        type="button"
        class="w-7 h-7 rounded-lg bg-[#161a25] border border-white/15 flex items-center justify-center text-[#9ba3b8] hover:text-white active:scale-90 transition-all cursor-pointer shrink-0"
        :title="
          reactionSoundEngine.isSoundEnabled.value
            ? 'Reaction sound FX is ON (click to mute)'
            : 'Reaction sound FX is OFF (click to unmute)'
        "
        :aria-label="reactionSoundEngine.isSoundEnabled.value ? 'Mute reaction sound FX' : 'Unmute reaction sound FX'"
        @click="reactionSoundEngine.toggleSound()"
      >
        <UiIcon
          :name="reactionSoundEngine.isSoundEnabled.value ? 'volume-2' : 'volume-x'"
          :size="13"
          :class="{ 'text-[#d4ff00]': reactionSoundEngine.isSoundEnabled.value }"
        />
      </button>
    </div>
  </div>
</template>

<style scoped>
.reaction-btn {
  touch-action: manipulation;
}

.reaction-btn:active {
  transform: scale(0.86);
}
</style>
