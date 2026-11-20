<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { getChatHistory } from "../../shared/api.ts";
import type { ChatMessage, MemberRole } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";

const props = withDefaults(
  defineProps<{
    currentClientId?: string;
    myRole?: MemberRole;
    nickname?: string;
  }>(),
  {
    currentClientId: "",
    myRole: "member",
    nickname: "Anonymous",
  }
);

type FilterCategory = "all" | "chat" | "log";
const selectedCategory = ref<FilterCategory>("all");

const messages = ref<ChatMessage[]>([]);
const isLoading = ref(true);
const isLoadingOlder = ref(false);
const hasMore = ref(true);
const newUnreadBelow = ref(0);
const isInitialLoaded = ref(false);

const messageInput = ref("");
const isSending = ref(false);
const scrollContainer = ref<HTMLElement | null>(null);

let unsubscribeChat: (() => void) | null = null;
let resizeObserver: ResizeObserver | null = null;

const QUICK_CHIPS = [
  "🔥 HYPE!",
  "🎧 Such a vibe!",
  "💃 Keep grooving!",
  "👏 Solid track!",
  "❤️ Love this one!",
  "👑 Nice pick DJ!",
];

function formatTime(timestamp: number): string {
  if (!timestamp) return "";
  const d = new Date(timestamp);
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function getRoleBadge(role: MemberRole): { text: string; bg: string; textCol: string; icon: any } {
  switch (role) {
    case "host":
      return { text: "HOST", bg: "bg-[#ffb800]/20 border-[#ffb800]/60", textCol: "text-[#ffb800]", icon: "crown" };
    case "dj":
      return { text: "DJ", bg: "bg-[#00f0ff]/20 border-[#00f0ff]/60", textCol: "text-[#00f0ff]", icon: "headphones" };
    case "vip":
      return { text: "VIP", bg: "bg-[#d4ff00]/20 border-[#d4ff00]/60", textCol: "text-[#d4ff00]", icon: "star" };
    default:
      return { text: "MEMBER", bg: "bg-[#161a25] border-white/20", textCol: "text-[#9ba3b8]", icon: "user" };
  }
}

function getCategoryColor(category: string): { border: string; bg: string; text: string; icon: any } {
  switch (category) {
    case "song":
      return { border: "border-[#00f0ff]/45", bg: "bg-[#11141d]", text: "text-[#00f0ff]", icon: "music" };
    case "game":
      return { border: "border-[#d4ff00]/45", bg: "bg-[#11141d]", text: "text-[#d4ff00]", icon: "sparkles" };
    case "system":
      return { border: "border-[#ffb800]/45", bg: "bg-[#11141d]", text: "text-[#ffb800]", icon: "crown" };
    default:
      return { border: "border-white/15", bg: "bg-[#11141d]", text: "text-[#9ba3b8]", icon: "message-square" };
  }
}

function scrollToBottom(smooth = false) {
  if (!scrollContainer.value) return;
  if (smooth) {
    scrollContainer.value.scrollTo({
      top: scrollContainer.value.scrollHeight,
      behavior: "smooth",
    });
  } else {
    scrollContainer.value.scrollTop = scrollContainer.value.scrollHeight;
  }
  newUnreadBelow.value = 0;
}

function isUserNearBottom(): boolean {
  if (!scrollContainer.value) return true;
  const { scrollTop, scrollHeight, clientHeight } = scrollContainer.value;
  return scrollHeight - scrollTop - clientHeight < 80;
}

async function loadInitial() {
  isLoading.value = true;
  isInitialLoaded.value = false;
  try {
    const res = await getChatHistory({
      limit: 30,
      category: selectedCategory.value,
    });
    messages.value = res.messages;
    hasMore.value = res.hasMore;
    await nextTick();
    scrollToBottom(false);

    requestAnimationFrame(() => {
      scrollToBottom(false);
      setTimeout(() => {
        scrollToBottom(false);
        isInitialLoaded.value = true;
      }, 60);
    });
  } catch (err) {
    console.error("Gagal memuat riwayat chat:", err);
    isInitialLoaded.value = true;
  } finally {
    isLoading.value = false;
  }
}

async function loadOlderMessages() {
  if (isLoadingOlder.value || !hasMore.value || messages.value.length === 0) return;
  const container = scrollContainer.value;
  if (!container) return;

  isLoadingOlder.value = true;
  const earliestId = messages.value[0].id;
  const oldScrollHeight = container.scrollHeight;
  const oldScrollTop = container.scrollTop;

  try {
    const res = await getChatHistory({
      before: earliestId,
      limit: 30,
      category: selectedCategory.value,
    });

    if (res.messages.length > 0) {
      messages.value = [...res.messages, ...messages.value];
      hasMore.value = res.hasMore;

      // Preserve exact scroll position to prevent visual jump
      await nextTick();
      const newScrollHeight = container.scrollHeight;
      container.scrollTop = newScrollHeight - oldScrollHeight + oldScrollTop;
    } else {
      hasMore.value = false;
    }
  } catch (err) {
    console.error("Gagal memuat riwayat chat sebelumnya:", err);
  } finally {
    isLoadingOlder.value = false;
  }
}

function handleScroll() {
  const container = scrollContainer.value;
  if (!container) return;
  if (!isInitialLoaded.value || isLoadingOlder.value || !hasMore.value) return;

  // Infinite scroll trigger when user scrolls near top
  if (container.scrollTop <= 40) {
    loadOlderMessages();
  }

  // Reset unread indicator if user scrolled near bottom
  if (isUserNearBottom()) {
    newUnreadBelow.value = 0;
  }
}

function setCategory(cat: FilterCategory) {
  if (selectedCategory.value === cat) return;
  selectedCategory.value = cat;
  loadInitial();
}

function handleIncomingMessage(msg: ChatMessage) {
  // Check if incoming message matches active filter
  const matches =
    selectedCategory.value === "all" ||
    (selectedCategory.value === "chat" && msg.category === "chat") ||
    (selectedCategory.value === "log" && (msg.category === "song" || msg.category === "game" || msg.category === "system"));

  if (!matches) return;

  const wasAtBottom = isUserNearBottom();
  messages.value.push(msg);

  if (wasAtBottom) {
    nextTick(() => scrollToBottom(true));
  } else if (msg.category === "chat") {
    newUnreadBelow.value++;
  }
}

function sendMessage(text?: string) {
  const content = (text !== undefined ? text : messageInput.value).trim();
  if (!content || isSending.value) return;

  jukeboxClient.sendChat(content);
  messageInput.value = "";
  isSending.value = true;
  setTimeout(() => {
    isSending.value = false;
  }, 400);
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
}

onMounted(() => {
  loadInitial();
  unsubscribeChat = jukeboxClient.onChat((msg) => {
    handleIncomingMessage(msg);
  });
  jukeboxClient.resetUnreadChatCount();

  if (scrollContainer.value && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      if (isInitialLoaded.value && isUserNearBottom()) {
        scrollToBottom(false);
      }
    });
    resizeObserver.observe(scrollContainer.value);
  }
});

onBeforeUnmount(() => {
  if (unsubscribeChat) {
    unsubscribeChat();
  }
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
});
</script>

<template>
  <div class="chat-log-view flex flex-col h-full min-h-0 select-none bg-[#090b10]">
    <!-- Top Filter Ribbon Tabs -->
    <div class="filter-header shrink-0 flex items-center justify-between gap-2 px-3 py-2.5 border-b border-white/12 bg-[#11141d]">
      <div class="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          class="channel-tab px-3 py-1 rounded-md font-display text-xs font-bold tracking-wider uppercase transition-all duration-150 cursor-pointer border"
          :class="[
            selectedCategory === 'all'
              ? 'bg-[#d4ff00] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:border-white/40 hover:text-white',
          ]"
          @click="setCategory('all')"
        >
          <span>ALL</span>
        </button>

        <button
          type="button"
          class="channel-tab px-3 py-1 rounded-md font-display text-xs font-bold tracking-wider uppercase transition-all duration-150 cursor-pointer border"
          :class="[
            selectedCategory === 'chat'
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:border-white/40 hover:text-white',
          ]"
          @click="setCategory('chat')"
        >
          <span>CHAT</span>
        </button>

        <button
          type="button"
          class="channel-tab px-3 py-1 rounded-md font-display text-xs font-bold tracking-wider uppercase transition-all duration-150 cursor-pointer border"
          :class="[
            selectedCategory === 'log'
              ? 'bg-[#ff3366] text-white border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:border-white/40 hover:text-white',
          ]"
          @click="setCategory('log')"
        >
          <span>ACTIVITY LOG</span>
        </button>
      </div>

      <div class="hidden sm:flex items-center gap-2 text-[10px] font-mono text-[#9ba3b8]">
        <span class="w-2 h-2 rounded-full bg-[#10b981] animate-pulse"></span>
        <span>LIVE FEED</span>
      </div>
    </div>

    <!-- Message Feed with Reverse Infinite Scroll -->
    <div
      ref="scrollContainer"
      class="message-feed flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 flex flex-col gap-2.5 relative"
      @scroll.passive="handleScroll"
    >
      <div v-if="isLoadingOlder" class="flex justify-center py-2 shrink-0">
        <div class="flex items-center gap-2 px-3 py-1 rounded-md bg-[#11141d] border border-white/15 text-xs text-[#00f0ff] font-mono">
          <span class="animate-spin text-sm">⟳</span>
          <span>Loading earlier history...</span>
        </div>
      </div>

      <div
        v-if="!hasMore && !isLoading && messages.length > 0"
        class="text-center py-3 text-[#6c748a] font-mono text-[10px] flex items-center justify-center gap-3 shrink-0"
      >
        <span class="w-10 h-px bg-white/12"></span>
        <span class="uppercase tracking-widest text-[#9ba3b8] font-bold">START OF ROOM HISTORY</span>
        <span class="w-10 h-px bg-white/12"></span>
      </div>

      <div
        v-if="!isLoading && messages.length === 0"
        class="flex-1 flex flex-col items-center justify-center text-center p-6 text-[#9ba3b8] gap-2"
      >
        <UiIcon name="message-square" :size="32" class="text-[#6c748a] mb-1" />
        <span class="font-bold text-sm text-white">No activity here yet</span>
        <span class="text-xs text-[#6c748a]">Be the first to send a chat message or request a track!</span>
      </div>

      <!-- Message Items Stream -->
      <template v-for="item in messages" :key="item.id">
        <!-- A. User Chat Message -->
        <div
          v-if="item.category === 'chat'"
          class="chat-bubble-row flex flex-col gap-1 w-full"
          :class="[item.clientId === currentClientId ? 'items-end' : 'items-start']"
        >
          <div class="flex items-center gap-1.5 text-[10px] font-mono" :class="[item.clientId === currentClientId ? 'flex-row-reverse' : '']">
            <span
              class="px-1.5 py-0.5 rounded border font-bold uppercase tracking-wider text-[9px] flex items-center gap-1"
              :class="[getRoleBadge(item.role).bg, getRoleBadge(item.role).textCol]"
            >
              <UiIcon :name="getRoleBadge(item.role).icon" :size="9" />
              <span>{{ getRoleBadge(item.role).text }}</span>
            </span>

            <span class="font-bold text-white">{{ item.nickname }}</span>
            <span class="text-[#6c748a]">{{ formatTime(item.createdAt) }}</span>
          </div>

          <div
            class="chat-bubble max-w-[85%] sm:max-w-[75%] px-3.5 py-2 text-xs sm:text-sm font-medium break-words border shadow-[2px_2px_0px_#000]"
            :class="[
              item.clientId === currentClientId
                ? 'bg-[#d4ff00] text-[#090b10] border-white rounded-l-xl rounded-tr-xl font-semibold'
                : 'bg-[#11141d] text-[#f4f6fb] border-white/20 rounded-r-xl rounded-tl-xl',
            ]"
          >
            {{ item.text }}
          </div>
        </div>

        <!-- B. Activity Log Card -->
        <div
          v-else
          class="activity-log-card border rounded-lg p-2.5 flex items-start gap-2.5 shadow-[2px_2px_0px_#000] transition-all"
          :class="[getCategoryColor(item.category).border, getCategoryColor(item.category).bg]"
        >
          <div
            class="shrink-0 w-7 h-7 rounded-md border border-white/15 flex items-center justify-center bg-[#090b10]"
            :class="[getCategoryColor(item.category).text]"
          >
            <UiIcon :name="getCategoryColor(item.category).icon" :size="14" />
          </div>

          <div class="flex-1 min-w-0 flex flex-col gap-0.5">
            <div class="flex items-center justify-between gap-2">
              <span
                class="text-[9px] font-mono font-bold tracking-wider uppercase px-1.5 py-0.5 rounded border border-current"
                :class="[getCategoryColor(item.category).text]"
              >
                {{ item.type.toUpperCase().replace('_', ' ') }}
              </span>
              <span class="text-[10px] font-mono text-[#6c748a] tabular-nums">{{ formatTime(item.createdAt) }}</span>
            </div>

            <p class="text-xs sm:text-sm font-semibold text-white leading-snug">
              {{ item.text }}
            </p>

            <div
              v-if="item.metadata?.thumbnail || item.metadata?.score"
              class="mt-1 flex items-center gap-2 p-1.5 rounded-md bg-[#090b10] border border-white/10"
            >
              <img
                v-if="item.metadata?.thumbnail"
                :src="item.metadata.thumbnail"
                alt="Track Thumbnail"
                class="w-8 h-8 rounded object-cover border border-white/15 shrink-0"
              />
              <div v-if="item.metadata?.title" class="flex flex-col min-w-0 leading-tight">
                <span class="text-xs font-bold text-white truncate">{{ item.metadata.title }}</span>
                <span v-if="item.metadata?.artist" class="text-[10px] text-[#9ba3b8] truncate">{{ item.metadata.artist }}</span>
              </div>
              <div v-if="item.metadata?.score" class="ml-auto text-right font-mono font-bold text-[#00f0ff] text-xs">
                {{ item.metadata.score.toLocaleString() }} PTS
              </div>
            </div>
          </div>
        </div>
      </template>

      <transition name="fade">
        <button
          v-if="newUnreadBelow > 0"
          type="button"
          class="sticky bottom-2 ml-auto z-20 px-3.5 py-1.5 rounded-lg bg-[#00f0ff] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-[3px_3px_0px_#000] border border-white cursor-pointer active:scale-95 animate-bounce"
          @click="scrollToBottom(true)"
        >
          <UiIcon name="chevron-down" :size="14" />
          <span>{{ newUnreadBelow }} New {{ newUnreadBelow === 1 ? 'Message' : 'Messages' }} ↓</span>
        </button>
      </transition>
    </div>

    <!-- Quick Preset Chips Bar -->
    <div class="quick-chips-bar shrink-0 px-3 py-1.5 bg-[#11141d] border-t border-white/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
      <button
        v-for="chip in QUICK_CHIPS"
        :key="chip"
        type="button"
        class="shrink-0 px-2.5 py-1 rounded-md bg-[#161a25] hover:border-[#d4ff00] border border-white/15 text-[11px] font-semibold text-[#9ba3b8] hover:text-white transition-all active:scale-95 cursor-pointer"
        @click="sendMessage(chip)"
      >
        {{ chip }}
      </button>
    </div>

    <!-- Bottom Input Controls Bar -->
    <div class="input-bar shrink-0 p-2.5 sm:p-3 bg-[#11141d] border-t border-white/15 flex items-center gap-2">
      <input
        v-model="messageInput"
        type="text"
        maxlength="200"
        placeholder="Type a message or shoutout to the room... (Enter to send)"
        class="flex-1 bg-[#090b10] border-2 border-white/20 rounded-lg px-3 py-2 text-xs sm:text-sm text-white placeholder-[#6c748a] focus:outline-none focus:border-[#d4ff00] transition-colors"
        @keydown="handleKeydown"
      />

      <button
        type="button"
        class="px-4 py-2 bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider rounded-lg border border-white shadow-[2px_2px_0px_#000] flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
        :disabled="!messageInput.trim() || isSending"
        @click="sendMessage()"
      >
        <span>Send</span>
        <UiIcon name="send" :size="13" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.channel-tab {
  transform: none;
}

.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 150ms ease, transform 150ms ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(10px);
}
</style>
