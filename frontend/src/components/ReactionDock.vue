<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../shared/ws.ts";
import { reactionSoundEngine } from "../shared/useReactionSound.ts";
import { useJukeChanMood } from "../shared/useJukeChanMood.ts";
import JukeChan from "./mascot/JukeChan.vue";
import UiIcon from "./UiIcon.vue";

const props = withDefaults(
  defineProps<{
    compact?: boolean;
  }>(),
  {
    compact: false,
  }
);

const emit = defineEmits<{
  (e: "openChat"): void;
}>();

const { onComboSurge } = useJukeChanMood();

const PRESET_EMOJIS = ["🔥", "❤️", "💃", "🎸", "💀", "🎉"];

const QUICK_CHIPS = [
  "CRANK IT UP! 🔥",
  "Pure nostalgia 🥹",
  "Turn it up! 🔊",
  "Absolute vibe 💃",
  "Deep in my feelings 😭",
  "Total banger ⚡",
];

const emojiCombos = ref<Record<string, number>>({});
const lastTappedEmoji = ref("");
const isShoutoutOpen = ref(false);
const customShoutout = ref("");
const isSubmitting = ref(false);

let unsubscribeReaction: (() => void) | null = null;
let unsubscribeComboReset: (() => void) | null = null;

function onReactionTap(emoji: string) {
  const current = emojiCombos.value[emoji] || 0;
  const nextEstimatedCombo = Math.min(current + 1, 100);
  emojiCombos.value[emoji] = nextEstimatedCombo;
  lastTappedEmoji.value = emoji;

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

function sendShoutoutMessage(text: string) {
  const clean = text.trim();
  if (!clean || isSubmitting.value) return;

  isSubmitting.value = true;
  jukeboxClient.sendShoutout(clean);

  // Haptic feedback
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(15);
    } catch {}
  }

  customShoutout.value = "";
  isShoutoutOpen.value = false;
  setTimeout(() => {
    isSubmitting.value = false;
  }, 600);
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendShoutoutMessage(customShoutout.value);
  }
}

onBeforeUnmount(() => {
  if (unsubscribeReaction) unsubscribeReaction();
  if (unsubscribeComboReset) unsubscribeComboReset();
});
</script>

<template>
  <div class="reaction-dock-container relative select-none">
    <!-- Main Dock Bar -->
    <div
      class="reaction-dock bg-[#11141d] px-2 sm:px-3 py-1.5 rounded-xl flex items-center gap-1 sm:gap-1.5 border border-white/18 shadow-[3px_3px_0px_#000]"
    >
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
          class="reaction-btn relative w-8 h-8 rounded-lg flex items-center justify-center text-lg hover:bg-white/10 active:scale-80 transition-all cursor-pointer"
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

      <!-- Divider -->
      <div class="h-5 w-px bg-white/12 mx-0.5 shrink-0"></div>

      <!-- Shoutout Chat Trigger Button -->
      <button
        type="button"
        class="px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 font-display text-xs font-bold uppercase active:scale-95 transition-all cursor-pointer shrink-0 relative"
        :class="[
          jukeboxClient.unreadChatCount.value > 0
            ? 'bg-[#ff3366] text-white border-white animate-pulse'
            : 'bg-[#161a25] text-[#f4f6fb] border-white/15 hover:border-[#00f0ff]'
        ]"
        title="Open Room Chat & Activity Log"
        @click="emit('openChat')"
      >
        <UiIcon name="message-square" :size="13" :class="jukeboxClient.unreadChatCount.value > 0 ? 'text-white' : 'text-[#00f0ff]'" />
        <span class="hidden sm:inline">Chat</span>
        <span
          v-if="jukeboxClient.unreadChatCount.value > 0"
          class="px-1.5 py-0.2 rounded-full bg-white text-[#ff3366] font-mono text-[9px] font-bold"
        >
          {{ jukeboxClient.unreadChatCount.value > 99 ? '99+' : jukeboxClient.unreadChatCount.value }}
        </span>
      </button>

      <!-- Reaction Sound FX Mute Toggle -->
      <button
        type="button"
        class="w-7 h-7 rounded-lg bg-[#161a25] border border-white/15 flex items-center justify-center text-[#9ba3b8] hover:text-white active:scale-90 transition-all cursor-pointer shrink-0"
        :title="
          reactionSoundEngine.isSoundEnabled.value
            ? 'Reaction sound FX is ON (click to mute)'
            : 'Reaction sound FX is OFF (click to unmute)'
        "
        @click="reactionSoundEngine.toggleSound()"
      >
        <UiIcon
          :name="reactionSoundEngine.isSoundEnabled.value ? 'volume-2' : 'volume-x'"
          :size="13"
          :class="{ 'text-[#d4ff00]': reactionSoundEngine.isSoundEnabled.value }"
        />
      </button>
    </div>

    <!-- Shoutout Popover / Sheet -->
    <transition name="popover">
      <div
        v-if="isShoutoutOpen"
        class="shoutout-popover absolute bottom-full mb-2.5 right-0 z-50 w-[300px] sm:w-[360px] p-3.5 rounded-xl bg-[#11141d] border-2 border-[#d4ff00] shadow-[6px_6px_0px_#000] flex flex-col gap-3"
      >
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5 font-display text-xs font-bold tracking-wide text-white uppercase">
            <UiIcon name="sparkles" :size="13" class="text-[#d4ff00]" />
            <span>Room Shoutout</span>
          </div>
          <button
            type="button"
            class="text-[#9ba3b8] hover:text-white text-xs p-1 cursor-pointer"
            @click="isShoutoutOpen = false"
          >
            <UiIcon name="x" :size="13" />
          </button>
        </div>

        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="chip in QUICK_CHIPS"
            :key="chip"
            type="button"
            class="px-2.5 py-1 rounded-md bg-[#161a25] hover:border-[#d4ff00] border border-white/15 text-[11px] font-semibold text-[#9ba3b8] hover:text-white transition-all active:scale-95 cursor-pointer"
            @click="sendShoutoutMessage(chip)"
          >
            {{ chip }}
          </button>
        </div>

        <div class="flex items-center gap-2 pt-1 border-t border-white/10">
          <input
            v-model="customShoutout"
            type="text"
            maxlength="60"
            placeholder="Write a quick shoutout... (max 60)"
            class="flex-1 bg-[#090b10] border border-white/20 rounded-lg px-3 py-1.5 text-xs text-white placeholder-[#6c748a] focus:outline-none focus:border-[#d4ff00] transition-colors"
            @keydown="handleKeydown"
          />
          <button
            type="button"
            class="btn-primary px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
            :disabled="!customShoutout.trim() || isSubmitting"
            @click="sendShoutoutMessage(customShoutout)"
          >
            <span>Send</span>
            <UiIcon name="send" :size="11" />
          </button>
        </div>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.reaction-btn {
  touch-action: manipulation;
}

.reaction-btn:active {
  transform: scale(0.86);
}

.popover-enter-active {
  transition: all 200ms cubic-bezier(0.23, 1, 0.32, 1);
}

.popover-leave-active {
  transition: all 150ms ease-out;
}

.popover-enter-from {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}

.popover-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.97);
}
</style>
