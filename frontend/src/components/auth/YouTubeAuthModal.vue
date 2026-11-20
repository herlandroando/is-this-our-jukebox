<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { useFocusTrap } from "../../shared/useFocusTrap.ts";
import {
  getYouTubeAuthStatus,
  startYouTubeLogin,
  cancelYouTubeLogin,
  deleteYouTubeCookies,
} from "../../shared/api.ts";
import type { YouTubeCookieStatus } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
}>();

const modalContainerRef = ref<HTMLElement | null>(null);
useFocusTrap(modalContainerRef, () => props.isOpen);

const status = ref<YouTubeCookieStatus>({
  hasCookies: false,
  isLoggedIn: false,
  loginInProgress: false,
});

const isActionLoading = ref(false);
const errorMsg = ref("");
let pollInterval: ReturnType<typeof setInterval> | null = null;

// Sinkronisasi status dari WebSocket real-time
const wsStatus = computed(() => jukeboxClient.youtubeAuthStatus.value);
watch(
  wsStatus,
  (newStatus) => {
    if (newStatus) {
      status.value = newStatus;
      isActionLoading.value = false;
    }
  },
  { immediate: true }
);

async function refreshStatus() {
  try {
    const res = await getYouTubeAuthStatus();
    status.value = res;
  } catch (err: any) {
    console.warn("[yt-auth] Error refreshing status:", err);
  }
}

async function handleStartLogin() {
  isActionLoading.value = true;
  errorMsg.value = "";
  try {
    const res = await startYouTubeLogin();
    if (!res.success) {
      errorMsg.value = res.message || "Couldn't launch the login browser.";
      isActionLoading.value = false;
    } else {
      status.value.loginInProgress = true;
      startPolling();
    }
  } catch (err: any) {
    errorMsg.value = err?.message || "Something went wrong while starting login.";
    isActionLoading.value = false;
  }
}

async function handleCancelLogin() {
  isActionLoading.value = true;
  try {
    await cancelYouTubeLogin();
    await refreshStatus();
  } catch (err: any) {
    console.warn("[yt-auth] Error cancelling login:", err);
  } finally {
    isActionLoading.value = false;
    stopPolling();
  }
}

async function handleDeleteCookies() {
  if (!confirm("Are you sure you want to clear your saved YouTube session cookies and login history?")) {
    return;
  }
  isActionLoading.value = true;
  try {
    await deleteYouTubeCookies();
    await refreshStatus();
  } catch (err: any) {
    console.warn("[yt-auth] Error deleting cookies:", err);
  } finally {
    isActionLoading.value = false;
  }
}

function startPolling() {
  stopPolling();
  pollInterval = setInterval(async () => {
    await refreshStatus();
    if (!status.value.loginInProgress) {
      stopPolling();
      isActionLoading.value = false;
    }
  }, 2000);
}

function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
}

watch(
  () => props.isOpen,
  (open) => {
    if (open) {
      errorMsg.value = "";
      refreshStatus();
      if (status.value.loginInProgress) {
        startPolling();
      }
    } else {
      stopPolling();
    }
  }
);

onMounted(() => {
  if (props.isOpen) {
    refreshStatus();
  }
});

onBeforeUnmount(() => {
  stopPolling();
});

function formatFileSize(bytes?: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatDate(ms?: number): string {
  if (!ms) return "-";
  return new Date(ms).toLocaleString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in"
    @click.self="emit('close')"
  >
    <div
      ref="modalContainerRef"
      role="dialog"
      aria-modal="true"
      aria-labelledby="yt-auth-title"
      class="relative w-full max-w-lg rounded-2xl overflow-hidden border-2 border-white/25 shadow-[6px_6px_0px_#000] bg-[#11141d] p-6 sm:p-7 flex flex-col gap-5"
    >
      <!-- Header -->
      <div class="flex items-start justify-between gap-4">
        <div class="flex items-center gap-3">
          <div
            class="w-12 h-12 rounded-xl bg-[#ff3366]/20 border border-[#ff3366]/50 flex items-center justify-center text-[#ff3366] shrink-0"
          >
            <svg class="w-6 h-6 fill-current" viewBox="0 0 24 24">
              <path
                d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"
              />
            </svg>
          </div>
          <div>
            <h2 id="yt-auth-title" class="font-display text-lg font-bold uppercase text-white tracking-wide leading-snug">
              YouTube Session & Anti-Bot
            </h2>
            <p class="text-xs text-[#9ba3b8] font-medium">
              Bypass YouTube bot checks so official label tracks play smoothly
            </p>
          </div>
        </div>

        <button
          class="p-2 rounded-lg bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-white hover:border-white active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
          aria-label="Close YouTube session modal (Esc)"
          @click="emit('close')"
        >
          <span class="kbd-badge text-[9px]">Esc</span>
          <UiIcon name="x" :size="16" />
        </button>
      </div>

      <!-- Error Notification -->
      <div
        v-if="errorMsg"
        class="p-3.5 rounded-xl bg-[#ff3366]/15 border border-[#ff3366]/40 text-[#ff85a3] text-xs flex items-center gap-2.5"
      >
        <svg class="w-4 h-4 shrink-0 text-[#ff3366]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
        <span>{{ errorMsg }}</span>
      </div>

      <!-- Status Card -->
      <div class="p-4 rounded-xl bg-[#161a25] border border-white/15 flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-mono font-bold text-[#9ba3b8] uppercase tracking-wider">Session Status:</span>

          <span
            v-if="status.hasCookies && !status.loginInProgress"
            class="px-3 py-1 rounded-md text-xs font-display font-bold uppercase bg-[#d4ff00]/20 text-[#d4ff00] border border-[#d4ff00]/50 flex items-center gap-1.5"
          >
            <span class="w-2 h-2 rounded-full bg-[#d4ff00] animate-pulse"></span>
            <span>Connected & Active</span>
          </span>

          <span
            v-else-if="status.loginInProgress"
            class="px-3 py-1 rounded-md text-xs font-display font-bold uppercase bg-[#ffb800]/20 text-[#ffb800] border border-[#ffb800]/50 flex items-center gap-1.5"
          >
            <span class="w-2 h-2 rounded-full bg-[#ffb800] animate-ping"></span>
            <span>Waiting for Login...</span>
          </span>

          <span
            v-else
            class="px-3 py-1 rounded-md text-xs font-display font-bold uppercase bg-[#ff3366]/20 text-[#ff85a3] border border-[#ff3366]/45 flex items-center gap-1.5"
          >
            <span class="w-2 h-2 rounded-full bg-[#ff3366]"></span>
            <span>Not Connected</span>
          </span>
        </div>

        <div v-if="status.hasCookies" class="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-white/10">
          <div>
            <span class="text-[#6c748a] block">Cookie File Size:</span>
            <span class="font-bold text-white font-mono">{{ formatFileSize(status.fileSize) }}</span>
          </div>
          <div>
            <span class="text-[#6c748a] block">Last Updated:</span>
            <span class="font-bold text-white font-mono">{{ formatDate(status.lastModified) }}</span>
          </div>
        </div>

        <p class="text-xs text-[#9ba3b8] leading-relaxed">
          {{ status.statusMessage || "YouTube session cookies let the player stream tracks directly without bot blocks or rate limits." }}
        </p>
      </div>

      <!-- Login in Progress Flow Guide -->
      <div
        v-if="status.loginInProgress"
        class="p-4 rounded-xl bg-[#090b10] border border-[#00f0ff]/40 flex flex-col gap-3 text-xs text-[#f4f6fb] leading-relaxed"
      >
        <div class="flex items-center gap-2 font-display font-bold uppercase text-[#00f0ff] text-sm">
          <UiIcon name="external-link" :size="16" class="animate-bounce" />
          <span>Browser Window Opened</span>
        </div>
        <ol class="list-decimal list-inside space-y-1.5 text-[#9ba3b8]">
          <li>Switch to the browser window (Chrome / Edge) that just opened on your screen.</li>
          <li>Sign in to your Google / YouTube account as usual.</li>
          <li>Once you're signed in, we'll <strong class="text-white">automatically save the cookies and close the browser</strong>.</li>
        </ol>
        <div class="pt-2 flex justify-end">
          <button
            class="btn-secondary text-xs px-4 py-2"
            :disabled="isActionLoading"
            @click="handleCancelLogin"
          >
            Cancel Login Session
          </button>
        </div>
      </div>

      <!-- Action Buttons -->
      <div v-else class="flex flex-col gap-3">
        <button
          v-if="!status.hasCookies"
          class="w-full py-3 px-5 rounded-xl bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-sm uppercase tracking-wider border-2 border-white shadow-[3px_3px_0px_#000] active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer"
          :disabled="isActionLoading"
          @click="handleStartLogin"
        >
          <UiIcon v-if="!isActionLoading" name="external-link" :size="18" />
          <span v-if="isActionLoading" class="w-4 h-4 rounded-full border-2 border-[#090b10]/30 border-t-[#090b10] animate-spin"></span>
          <span>{{ isActionLoading ? 'Opening Browser...' : 'Open Browser & Sign In to YouTube' }}</span>
        </button>

        <div v-else class="flex items-center gap-3">
          <button
            class="flex-1 py-2.5 px-4 rounded-xl bg-[#161a25] hover:border-[#00f0ff] text-white font-display font-bold text-xs uppercase tracking-wider border border-white/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
            :disabled="isActionLoading"
            @click="handleStartLogin"
          >
            <UiIcon name="sliders" :size="14" />
            <span>Refresh / Switch Account</span>
          </button>

          <button
            class="py-2.5 px-4 rounded-xl bg-[#ff3366]/15 hover:bg-[#ff3366] text-[#ff85a3] hover:text-white font-display font-bold text-xs uppercase tracking-wider border border-[#ff3366]/45 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
            :disabled="isActionLoading"
            @click="handleDeleteCookies"
          >
            <UiIcon name="trash-2" :size="14" />
            <span>Clear Cookies</span>
          </button>
        </div>

        <p class="text-[11px] text-[#6c748a] text-center leading-normal">
          Cookies and session data stay stored locally on the host machine and can be cleared anytime.
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes fadeIn {
  from { opacity: 0; transform: scale(0.97); }
  to { opacity: 1; transform: scale(1); }
}
.animate-fade-in {
  animation: fadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}
</style>
