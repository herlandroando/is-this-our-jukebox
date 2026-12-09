<script setup lang="ts">
import { ref } from "vue";
import type { MemberRole } from "../../../shared/types.ts";
import UiIcon from "../../UiIcon.vue";
import { jukeboxClient } from "../../../shared/ws.ts";
import { useAppUpdater } from "../../../shared/useAppUpdater.ts";

const { appVersion, hasUnreadChangelog, openChangelog } = useAppUpdater();

const props = defineProps<{
  status: string;
  myRole: MemberRole;
  nickname: string;
  activeListeners: number;
  headphoneCount: number;
  activeTab: "none" | "queue" | "catalog" | "stage" | "lyrics" | "games" | "chat";
  queueCount: number;
  karaokeEnabled: boolean;
}>();

const emit = defineEmits<{
  (e: "openPasscodeModal"): void;
  (e: "updateNickname", nickname: string): void;
  (e: "selectTab", tab: "none" | "queue" | "catalog" | "stage" | "lyrics" | "games" | "chat"): void;
  (e: "toggleStageFocus"): void;
  (e: "openGameHub"): void;
  (e: "openRhythmModal"): void;
  (e: "openLeaderboardModal"): void;
  (e: "openTriviaModal"): void;
  (e: "openMembers"): void;
}>();

const isEditingNickname = ref(false);
const nicknameInput = ref("");

function startEditNickname() {
  nicknameInput.value = props.nickname;
  isEditingNickname.value = true;
}

function saveNickname() {
  const trimmed = nicknameInput.value.trim();
  emit("updateNickname", trimmed || "Anonymous");
  isEditingNickname.value = false;
}
</script>

<template>
  <header class="shrink-0 px-4 sm:px-5 py-2.5 bg-[#11141d] border-2 border-white/18 rounded-xl flex items-center justify-between gap-4 shadow-[4px_4px_0px_#000000] relative z-30 select-none">
    <!-- Left: Brand Emblem & Live Telemetry -->
    <div class="flex items-center gap-3 min-w-0">
      <div class="w-9 h-9 rounded-lg border-2 border-white flex items-center justify-center bg-[#d4ff00] shrink-0 shadow-[2px_2px_0px_#000] overflow-hidden">
        <img src="/logo.png" alt="Logo" class="w-full h-full object-cover p-0.5" />
      </div>

      <div class="flex flex-col min-w-0">
        <h1 class="font-display text-sm sm:text-base font-bold tracking-wide text-white leading-tight uppercase flex items-center gap-1.5">
          <span>ISTHISOURJUKEBOX</span>
          <button
            type="button"
            class="relative px-1.5 py-0.5 rounded bg-[#d4ff00] hover:bg-white text-[#090b10] font-mono font-extrabold text-[10px] cursor-pointer transition-colors"
            title="View Changelog & What's New"
            @click="openChangelog"
          >
            <span>v{{ appVersion }}</span>
            <span
              v-if="hasUnreadChangelog"
              class="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#00f0ff] border border-[#090b10]"
            ></span>
          </button>
        </h1>
        <div class="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-mono font-semibold text-[#9ba3b8]">
          <span
            class="w-2 h-2 rounded-full transition-all duration-300 shrink-0"
            :class="status === 'connected' ? 'bg-[#10b981] shadow-[0_0_8px_#10b981] animate-pulse' : 'bg-[#ffb800]'"
          ></span>
          <span class="text-white">{{ status === 'connected' ? 'ON AIR' : 'RECONNECTING' }}</span>
          <span class="text-white/25">•</span>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#161a25] hover:bg-[#1e2433] border border-white/20 hover:border-[#00f0ff] text-white transition-all cursor-pointer active:scale-95 tabular-nums"
            title="View who is online in the room"
            @click="emit('openMembers')"
          >
            <UiIcon name="users" :size="11" class="text-[#10b981]" />
            <span>{{ activeListeners }} ONLINE</span>
            <span
              v-if="headphoneCount > 0"
              class="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-[#00f0ff] text-[#090b10] font-black text-[9px] uppercase tracking-wider"
              :title="`${headphoneCount} using Self Speaker / Headphones`"
            >
              <UiIcon name="headphones" :size="9" />
              <span>{{ headphoneCount }} SELF SPEAKER</span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- Right Actions: Stage Focus, Arcade, Chat, Role, Nickname -->
    <div class="flex items-center gap-2 shrink-0">
      <!-- Stage Focus Toggle -->
      <button
        type="button"
        class="h-8 px-2.5 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000] transition-all"
        :class="
          activeTab === 'none' || activeTab === 'stage'
            ? 'bg-[#d4ff00] text-[#090b10] border-white'
            : 'bg-[#161a25] text-[#f4f6fb] border-white/20 hover:border-[#d4ff00]'
        "
        title="Toggle Stage Focus Mode (0)"
        @click="emit('toggleStageFocus')"
      >
        <UiIcon name="tv" :size="13" />
        <span class="hidden md:inline">{{ activeTab === 'none' || activeTab === 'stage' ? 'CONSOLE' : 'STAGE FOCUS' }}</span>
      </button>

      <!-- Arcade Hub Quick Trigger -->
      <button
        type="button"
        class="h-8 px-2.5 rounded-lg border border-white/20 hover:border-[#d4ff00] bg-[#161a25] text-white hover:text-[#d4ff00] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000] transition-all"
        title="Open Arcade Minigames"
        @click="emit('openGameHub')"
      >
        <UiIcon name="gamepad" :size="14" />
        <span class="hidden lg:inline">ARCADE</span>
      </button>

      <!-- Chat Button with Unread Counter -->
      <button
        type="button"
        class="h-8 px-3 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000] relative transition-all"
        :class="[
          activeTab === 'chat'
            ? 'bg-[#00f0ff] text-[#090b10] border-white'
            : jukeboxClient.unreadChatCount.value > 0
            ? 'bg-[#ff3366] text-white border-white animate-pulse'
            : 'bg-[#161a25] text-[#f4f6fb] border-white/20 hover:border-white/50',
        ]"
        title="Open Chat & Activity Stream (5)"
        @click="emit('selectTab', 'chat')"
      >
        <UiIcon name="message-square" :size="13" />
        <span class="hidden sm:inline">CHAT</span>
        <span
          v-if="jukeboxClient.unreadChatCount.value > 0"
          class="px-1.5 py-0.5 rounded-full bg-white text-[#ff3366] font-mono font-bold text-[10px] leading-none"
        >
          {{ jukeboxClient.unreadChatCount.value > 99 ? '99+' : jukeboxClient.unreadChatCount.value }}
        </span>
      </button>

      <!-- Role Badge -->
      <button
        type="button"
        class="h-8 px-2.5 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
        :class="[
          myRole === 'host'
            ? 'bg-[#ffb800] text-[#090b10] border-white'
            : myRole === 'dj'
            ? 'bg-[#00f0ff] text-[#090b10] border-white'
            : 'bg-[#161a25] text-white border-white/25 hover:border-white/60',
        ]"
        :title="`Current role: ${myRole.toUpperCase()} (Click to enter DJ/Host passcode)`"
        @click="emit('openPasscodeModal')"
      >
        <UiIcon v-if="myRole === 'host'" name="crown" :size="12" />
        <UiIcon v-else-if="myRole === 'dj'" name="mic" :size="12" />
        <UiIcon v-else name="user" :size="12" />
        <span>{{ myRole }}</span>
      </button>

      <!-- Nickname Editor -->
      <div class="nickname-wrapper">
        <button
          v-if="!isEditingNickname"
          type="button"
          class="h-8 px-3 rounded-lg bg-[#090b10] border border-white/25 hover:border-[#d4ff00] text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-[2px_2px_0px_#000]"
          title="Click to change your nickname"
          @click="startEditNickname"
        >
          <span class="max-w-[120px] truncate">{{ nickname }}</span>
        </button>

        <div
          v-else
          class="h-8 px-2 rounded-lg bg-[#090b10] border-2 border-[#d4ff00] flex items-center gap-1 shadow-[2px_2px_0px_#000]"
        >
          <input
            v-model="nicknameInput"
            type="text"
            placeholder="Your name"
            maxlength="20"
            autofocus
            class="bg-transparent border-none outline-none text-xs text-white px-1 w-[100px] font-semibold"
            @keyup.enter="saveNickname"
            @keyup.escape="isEditingNickname = false"
          />
          <button
            type="button"
            class="w-5 h-5 rounded bg-[#d4ff00] text-[#090b10] flex items-center justify-center font-bold text-xs cursor-pointer active:scale-90"
            title="Save"
            @click="saveNickname"
          >
            <UiIcon name="check" :size="12" :strokeWidth="2.6" />
          </button>
        </div>
      </div>
    </div>
  </header>
</template>
