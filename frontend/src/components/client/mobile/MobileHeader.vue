<script setup lang="ts">
import { ref } from "vue";
import type { MemberRole } from "../../../shared/types.ts";
import UiIcon from "../../UiIcon.vue";
import { useAppUpdater } from "../../../shared/useAppUpdater.ts";

const { appVersion, hasUnreadChangelog, openChangelog } = useAppUpdater();

const props = defineProps<{
  status: string;
  myRole: MemberRole;
  nickname: string;
  activeListeners: number;
  headphoneCount: number;
  activeTab?: string;
  hasLiveArcade?: boolean;
}>();

const emit = defineEmits<{
  (e: "openPasscodeModal"): void;
  (e: "updateNickname", nickname: string): void;
  (e: "openArcade"): void;
  (e: "openChartsModal"): void;
  (e: "openMembers"): void;
}>();

const isNicknameModalOpen = ref(false);
const nicknameInput = ref("");

function openEditNickname() {
  nicknameInput.value = props.nickname;
  isNicknameModalOpen.value = true;
}

function saveNickname() {
  const trimmed = nicknameInput.value.trim();
  emit("updateNickname", trimmed || "Anonymous");
  isNicknameModalOpen.value = false;
}
</script>

<template>
  <header class="shrink-0 px-2.5 py-2 bg-[#11141d] border-2 border-white/18 rounded-xl flex items-center justify-between gap-2 shadow-[4px_4px_0px_#000000] relative z-30 select-none overflow-hidden">
    <!-- Left: Brand Icon + Live Status -->
    <div class="flex items-center gap-2 flex-1 min-w-0 overflow-hidden">
      <div class="w-7 h-7 rounded-md border border-white flex items-center justify-center bg-[#d4ff00] shrink-0 shadow-[2px_2px_0px_#000] overflow-hidden">
        <img src="/logo.png" alt="Logo" class="w-full h-full object-cover p-0.5" />
      </div>

      <div class="flex flex-col min-w-0 justify-center">
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="font-display text-xs font-bold tracking-wide text-white uppercase truncate">
            JUKEBOX
          </span>
          <button
            type="button"
            class="relative px-1.5 py-0.2 rounded bg-[#161a25] border border-[#d4ff00]/45 text-[#d4ff00] font-mono font-extrabold text-[9px] shrink-0 cursor-pointer"
            title="View Changelog & What's New"
            @click="openChangelog"
          >
            <span>v{{ appVersion }}</span>
            <span
              v-if="hasUnreadChangelog"
              class="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-[#00f0ff]"
            ></span>
          </button>
          <span
            class="w-1.5 h-1.5 rounded-full shrink-0"
            :class="status === 'connected' ? 'bg-[#10b981] shadow-[0_0_6px_#10b981] animate-pulse' : 'bg-[#ffb800]'"
          ></span>
        </div>

        <div class="flex items-center gap-1 text-[9px] font-mono font-semibold text-[#9ba3b8] min-w-0">
          <span class="text-[#10b981] shrink-0">{{ status === 'connected' ? 'LIVE' : 'SYNC' }}</span>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#161a25] border border-white/20 hover:border-[#00f0ff] text-white font-bold shrink-0 cursor-pointer active:scale-95"
            title="View online members"
            @click="emit('openMembers')"
          >
            <UiIcon name="users" :size="9" class="text-[#10b981]" />
            <span class="tabular-nums">{{ activeListeners }}</span>
            <span
              v-if="headphoneCount > 0"
              class="inline-flex items-center gap-0.5 px-1 rounded bg-[#00f0ff] text-[#090b10] font-black uppercase"
              :title="`${headphoneCount} using Self Speaker`"
            >
              <UiIcon name="headphones" :size="8" />
              <span>{{ headphoneCount }}</span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- Right: Charts + Arcade + Role + Nickname -->
    <div class="flex items-center gap-1.5 shrink-0">
      <!-- Charts & Wrapped Quick Trigger -->
      <button
        type="button"
        class="h-8 px-2 rounded-lg border border-white/20 bg-[#161a25] hover:border-[#ffb800] text-[#f4f6fb] font-display font-bold text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer active:scale-95"
        title="Office Charts, Wrapped & Hall of Fame"
        aria-label="Open Office Charts & Wrapped"
        @click="emit('openChartsModal')"
      >
        <UiIcon name="trophy" :size="12" class="text-[#ffb800]" />
        <span class="hidden sm:inline">CHARTS</span>
      </button>

      <!-- Arcade Quick Trigger -->
      <button
        type="button"
        class="relative h-8 px-2 rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer active:scale-95 transition-colors"
        :class="
          activeTab === 'games'
            ? 'bg-[#ff3366] text-white border-white'
            : 'border-white/20 bg-[#161a25] text-[#f4f6fb] hover:border-[#d4ff00]'
        "
        title="Open Arcade Games"
        aria-label="Open Arcade Games"
        @click="emit('openArcade')"
      >
        <UiIcon name="gamepad" :size="13" :class="activeTab === 'games' ? 'text-white' : 'text-[#d4ff00]'" />
        <span class="hidden min-[440px]:inline">ARCADE</span>
        <span
          v-if="hasLiveArcade && activeTab !== 'games'"
          class="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-pulse"
        ></span>
      </button>

      <!-- Role Badge Button -->
      <button
        type="button"
        class="h-8 px-1.5 sm:px-2 rounded-lg border font-display font-bold text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer active:scale-95"
        :class="[
          myRole === 'host'
            ? 'bg-[#ffb800] text-[#090b10] border-white'
            : myRole === 'dj'
            ? 'bg-[#00f0ff] text-[#090b10] border-white'
            : 'bg-[#161a25] text-white border-white/25',
        ]"
        :title="`Role: ${myRole.toUpperCase()} (Tap for DJ/Host passcode)`"
        @click="emit('openPasscodeModal')"
      >
        <UiIcon v-if="myRole === 'host'" name="crown" :size="11" />
        <UiIcon v-else-if="myRole === 'dj'" name="mic" :size="11" />
        <UiIcon v-else name="user" :size="11" />
        <span class="hidden min-[400px]:inline">{{ myRole }}</span>
        <span class="min-[400px]:hidden">{{ myRole === 'member' ? 'MBR' : myRole }}</span>
      </button>

      <!-- Nickname Pill Button -->
      <button
        type="button"
        class="h-8 px-2 bg-[#090b10] border border-white/25 text-white font-semibold text-[10px] rounded-lg flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
        title="Change nickname"
        @click="openEditNickname"
      >
        <span class="max-w-[54px] min-[420px]:max-w-[74px] truncate">{{ nickname }}</span>
      </button>
    </div>

    <!-- Mobile Nickname Dialog -->
    <div
      v-if="isNicknameModalOpen"
      class="fixed inset-0 z-50 bg-[#090b10]/85 backdrop-blur-sm flex items-center justify-center p-4"
      @click.self="isNicknameModalOpen = false"
    >
      <div class="w-full max-w-xs p-5 bg-[#11141d] border-2 border-[#d4ff00] rounded-xl flex flex-col gap-3 shadow-[6px_6px_0px_#000]">
        <div class="flex items-center justify-between border-b border-white/15 pb-2">
          <h3 class="font-display text-sm font-bold uppercase text-white tracking-wide flex items-center gap-1.5">
            <UiIcon name="user" :size="14" class="text-[#d4ff00]" />
            <span>SET NICKNAME</span>
          </h3>
          <button
            type="button"
            class="w-7 h-7 rounded bg-[#161a25] hover:bg-[#ff3366] text-white border border-white/20 flex items-center justify-center active:scale-90"
            aria-label="Close nickname dialog"
            @click="isNicknameModalOpen = false"
          >
            <UiIcon name="x" :size="13" />
          </button>
        </div>

        <p class="text-[11px] text-[#9ba3b8]">
          Shown whenever you request tracks or vote in the queue.
        </p>

        <div class="bg-[#090b10] border border-white/25 focus-within:border-[#d4ff00] rounded-lg px-3 py-2">
          <input
            v-model="nicknameInput"
            type="text"
            placeholder="Enter your name..."
            maxlength="20"
            autofocus
            class="w-full bg-transparent border-none outline-none text-xs text-white font-semibold"
            @keyup.enter="saveNickname"
          />
        </div>

        <div class="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            class="btn-secondary text-xs px-3 py-1.5"
            @click="isNicknameModalOpen = false"
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn-primary text-xs px-4 py-1.5"
            @click="saveNickname"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  </header>
</template>
