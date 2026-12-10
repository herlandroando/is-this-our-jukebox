<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from "vue";
import { jukeboxClient } from "../../shared/ws.ts";
import { getChatHistory, resolveGifUrl } from "../../shared/api.ts";
import { reactionAudio } from "../../shared/useReactionSound.ts";
import { compressImageFile } from "../../shared/mediaCompress.ts";
import {
  CHAT_REACTION_EMOJIS,
  type ChatEphemeralImageMetadata,
  type ChatGifMetadata,
  type ChatMessage,
  type ChatMessageReactionSummary,
  type MemberRole,
  type StatsTimeframe,
} from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";
import GifPickerPanel from "./GifPickerPanel.vue";
import VoiceNoteRecorder from "./VoiceNoteRecorder.vue";
import VoiceNotePlayer from "./VoiceNotePlayer.vue";
import LiveStageMicBar from "./LiveStageMicBar.vue";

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

const emit = defineEmits<{
  (e: "openWrapped", timeframe?: StatsTimeframe): void;
}>();

type FilterCategory = "all" | "chat" | "log";

interface PendingImageAttachment {
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

interface PendingVoiceAttachment {
  dataUrl: string;
  durationSec: number;
  peaks: number[];
  sizeBytes: number;
}

const selectedCategory = ref<FilterCategory>("all");

const messages = ref<ChatMessage[]>([]);
const isLoading = ref(true);
const isLoadingOlder = ref(false);
const hasMore = ref(true);
const newUnreadBelow = ref(0);
const isInitialLoaded = ref(false);

const messageInput = ref("");
const messageInputEl = ref<HTMLInputElement | null>(null);
const isSending = ref(false);
const scrollContainer = ref<HTMLElement | null>(null);

// Quote / Reply state
const replyingTo = ref<ChatMessage | null>(null);
const highlightedMessageId = ref<number | null>(null);
const quoteJumpNotice = ref("");
let highlightTimer: ReturnType<typeof setTimeout> | null = null;
let jumpNoticeTimer: ReturnType<typeof setTimeout> | null = null;

// GIF Picker, Ephemeral Image, & Voice Note state
const isGifPickerOpen = ref(false);
const pendingGif = ref<ChatGifMetadata | null>(null);
const pendingImage = ref<PendingImageAttachment | null>(null);
const pendingVoiceNote = ref<PendingVoiceAttachment | null>(null);
const isCompressingImage = ref(false);
const isRecordingVoice = ref(false);
const isDraggingImage = ref(false);
const mediaError = ref("");
const lightboxImageSrc = ref<string | null>(null);
const imageFileInput = ref<HTMLInputElement | null>(null);
const isResolvingLink = ref(false);
const failedGifMessageIds = ref<Set<number>>(new Set());
let mediaErrorTimer: ReturnType<typeof setTimeout> | null = null;
let nowTickTimer: ReturnType<typeof setInterval> | null = null;

const nowTick = ref(Date.now());
const expiredMediaMsgIds = ref<Set<number>>(new Set());
const openReactionPickerMsgId = ref<number | null>(null);

let unsubscribeChat: (() => void) | null = null;
let unsubscribeMediaPurged: (() => void) | null = null;
let unsubscribeReactions: (() => void) | null = null;
let resizeObserver: ResizeObserver | null = null;

const QUICK_CHIPS = [
  "🔥 HYPE!",
  "🎧 Such a vibe!",
  "💃 Keep grooving!",
  "👏 Solid track!",
  "❤️ Love this one!",
  "👑 Nice pick DJ!",
];

const retentionHours = computed(() => jukeboxClient.chatMediaStatus.value?.retentionHours ?? 24);

const retentionLabel = computed(() => {
  const h = retentionHours.value;
  if (h <= 0) return "Live Photo (Not Saved)";
  if (h >= 24 && h % 24 === 0) return `Photo · Auto-deletes in ${h / 24}d`;
  return `Photo · Auto-deletes in ${h}h`;
});

const photoButtonTitle = computed(() => {
  const h = retentionHours.value;
  if (h <= 0) return "Send live photo (not saved on server)";
  const dur = h >= 24 && h % 24 === 0 ? `${h / 24}d` : `${h}h`;
  return `Send compressed photo (auto-deletes in ${dur})`;
});

function getPhotoSrc(img?: ChatEphemeralImageMetadata | null): string {
  if (!img) return "";
  return img.mediaUrl || img.dataUrl || "";
}

function isPhotoActive(item: ChatMessage): boolean {
  const img = item.metadata?.ephemeralImage;
  if (!img || img.expired || expiredMediaMsgIds.value.has(item.id)) return false;
  if (typeof img.expiresAt === "number" && img.expiresAt <= nowTick.value) return false;
  return Boolean(getPhotoSrc(img));
}

function formatMediaTtl(expiresAt?: number): string {
  if (typeof expiresAt !== "number") return "LIVE · NOT SAVED";
  const diffMs = expiresAt - nowTick.value;
  if (diffMs <= 0) return "Expired";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "<1m left";
  if (mins < 60) return `${mins}m left`;
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 48) return `${hours}h left`;
  return `${Math.round(hours / 24)}d left`;
}

function markMediaExpired(messageId: number) {
  const next = new Set(expiredMediaMsgIds.value);
  next.add(messageId);
  expiredMediaMsgIds.value = next;
}

function toggleReactionPicker(messageId: number) {
  openReactionPickerMsgId.value = openReactionPickerMsgId.value === messageId ? null : messageId;
}

function reactToMessage(messageId: number, emoji: string) {
  openReactionPickerMsgId.value = null;
  jukeboxClient.toggleChatReaction(messageId, emoji);
}

function hasUserReacted(reaction: ChatMessageReactionSummary): boolean {
  return Boolean(props.currentClientId && reaction.clientIds.includes(props.currentClientId));
}

function formatReactorTooltip(reaction: ChatMessageReactionSummary): string {
  const names = reaction.nicknames || [];
  if (names.length === 0) return reaction.emoji;
  const shown = names.slice(0, 6).join(", ");
  return names.length > 6 ? `${shown} +${names.length - 6} more` : shown;
}

function handleDocumentClick() {
  if (openReactionPickerMsgId.value !== null) {
    openReactionPickerMsgId.value = null;
  }
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && openReactionPickerMsgId.value !== null) {
    openReactionPickerMsgId.value = null;
  }
}

const canModerateGifs = computed(() => {
  return props.myRole === "host" || props.myRole === "dj" || jukeboxClient.isAdmin.value;
});

const canSend = computed(() => {
  return (
    (Boolean(messageInput.value.trim()) ||
      Boolean(pendingGif.value) ||
      Boolean(pendingImage.value) ||
      Boolean(pendingVoiceNote.value)) &&
    !isSending.value &&
    !isCompressingImage.value
  );
});

const looksLikeGifLink = computed(() => {
  const val = messageInput.value.trim();
  if (!val || /\s/.test(val)) return false;
  return isProbableGifUrl(val);
});

function isProbableGifUrl(val: string): boolean {
  if (!/^https?:\/\//i.test(val)) return false;
  return (
    /\.(gif|webp)(?:$|[?#])/i.test(val) ||
    /^https?:\/\/(?:www\.)?(?:giphy\.com\/gifs\/|media\d*\.giphy\.com\/|i\.giphy\.com\/|tenor\.com\/view\/|media\d*\.tenor\.com\/|c\.tenor\.com\/)/i.test(
      val
    )
  );
}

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

function startQuote(item: ChatMessage) {
  replyingTo.value = item;
  nextTick(() => {
    messageInputEl.value?.focus();
  });
}

function cancelQuote() {
  replyingTo.value = null;
}

function scrollToQuotedMessage(targetId: number) {
  if (!scrollContainer.value || !targetId) return;
  const el = scrollContainer.value.querySelector<HTMLElement>(`#chat-msg-${targetId}`);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    highlightedMessageId.value = targetId;
    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      highlightedMessageId.value = null;
    }, 1800);
  } else {
    quoteJumpNotice.value = "Original message is earlier in history — scroll up to load more";
    if (jumpNoticeTimer) clearTimeout(jumpNoticeTimer);
    jumpNoticeTimer = setTimeout(() => {
      quoteJumpNotice.value = "";
    }, 2600);
  }
}

function showMediaError(msg: string) {
  mediaError.value = msg;
  if (mediaErrorTimer) clearTimeout(mediaErrorTimer);
  mediaErrorTimer = setTimeout(() => {
    mediaError.value = "";
  }, 4000);
}

function toggleGifPicker() {
  isGifPickerOpen.value = !isGifPickerOpen.value;
}

function handleGifSelected(gif: ChatGifMetadata) {
  pendingGif.value = gif;
  pendingImage.value = null;
  pendingVoiceNote.value = null;
  isGifPickerOpen.value = false;
  nextTick(() => {
    messageInputEl.value?.focus();
  });
}

async function resolveAndAttachLink(rawUrl: string) {
  const url = rawUrl.trim();
  if (!url || isResolvingLink.value) return;

  isResolvingLink.value = true;
  try {
    const res = await resolveGifUrl(url);
    if (!res.ok || !res.gif) {
      showMediaError(res.error || "Could not resolve GIF URL");
      return;
    }
    pendingGif.value = res.gif;
    pendingImage.value = null;
    pendingVoiceNote.value = null;
    if (messageInput.value.trim() === url) {
      messageInput.value = "";
    }
    nextTick(() => {
      messageInputEl.value?.focus();
    });
  } catch {
    showMediaError("Failed to validate GIF URL");
  } finally {
    isResolvingLink.value = false;
  }
}

function triggerImagePicker() {
  mediaError.value = "";
  imageFileInput.value?.click();
}

async function attachCompressedImage(file: File) {
  if (isCompressingImage.value) return;
  isCompressingImage.value = true;
  mediaError.value = "";
  try {
    const compressed = await compressImageFile(file);
    pendingImage.value = {
      dataUrl: compressed.dataUrl,
      width: compressed.width,
      height: compressed.height,
      sizeBytes: compressed.sizeBytes,
    };
    pendingGif.value = null;
    pendingVoiceNote.value = null;
    isGifPickerOpen.value = false;
    nextTick(() => {
      messageInputEl.value?.focus();
    });
  } catch (err: any) {
    showMediaError(err?.message || "Could not prepare image.");
  } finally {
    isCompressingImage.value = false;
  }
}

async function handleImageFileSelected(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  await attachCompressedImage(file);
}

function handleVoiceRecorded(payload: PendingVoiceAttachment) {
  mediaError.value = "";
  pendingVoiceNote.value = payload;
  pendingGif.value = null;
  pendingImage.value = null;
  isGifPickerOpen.value = false;
}

function handleDragOver(e: DragEvent) {
  if (e.dataTransfer?.types?.includes("Files")) {
    isDraggingImage.value = true;
  }
}

function handleDragLeave(e: DragEvent) {
  const related = e.relatedTarget as Node | null;
  if (!related || !(e.currentTarget as HTMLElement)?.contains(related)) {
    isDraggingImage.value = false;
  }
}

async function handleDrop(e: DragEvent) {
  isDraggingImage.value = false;
  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;
  const imgFile = Array.from(files).find((f) => f.type.startsWith("image/"));
  if (!imgFile) {
    showMediaError("Only image files can be dropped into chat.");
    return;
  }
  await attachCompressedImage(imgFile);
}

async function handleComposerPaste(e: ClipboardEvent) {
  const items = e.clipboardData?.items;
  if (items) {
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          await attachCompressedImage(file);
          return;
        }
      }
    }
  }

  const pasted = e.clipboardData?.getData("text")?.trim() || "";
  if (!pasted || /\s/.test(pasted)) return;
  if (!isProbableGifUrl(pasted) || messageInput.value.trim()) return;

  e.preventDefault();
  const res = await resolveGifUrl(pasted);
  if (res.ok && res.gif) {
    pendingGif.value = res.gif;
    pendingImage.value = null;
    pendingVoiceNote.value = null;
  } else {
    messageInput.value = pasted;
  }
}

function markGifFailed(messageId: number) {
  const next = new Set(failedGifMessageIds.value);
  next.add(messageId);
  failedGifMessageIds.value = next;
}

function toggleChatSound() {
  reactionAudio.prime();
  reactionAudio.toggleChatSound();
}

function sendMessage(presetText?: string) {
  reactionAudio.prime();
  const content = (presetText !== undefined ? presetText : messageInput.value).trim();
  const gif = presetText !== undefined ? undefined : pendingGif.value || undefined;
  const image =
    presetText !== undefined || !pendingImage.value
      ? undefined
      : {
          dataUrl: pendingImage.value.dataUrl,
          width: pendingImage.value.width,
          height: pendingImage.value.height,
        };
  const voiceNote =
    presetText !== undefined || !pendingVoiceNote.value
      ? undefined
      : {
          dataUrl: pendingVoiceNote.value.dataUrl,
          durationSec: pendingVoiceNote.value.durationSec,
          peaks: pendingVoiceNote.value.peaks,
        };
  const replyToId = replyingTo.value?.id;

  if ((!content && !gif && !image && !voiceNote) || isSending.value) return;

  if (gif || image || voiceNote || replyToId) {
    jukeboxClient.sendChat({
      text: content,
      gif,
      image,
      voiceNote,
      replyToId,
    });
  } else {
    jukeboxClient.sendChat(content);
  }

  if (presetText === undefined) {
    messageInput.value = "";
    pendingGif.value = null;
    pendingImage.value = null;
    pendingVoiceNote.value = null;
    isGifPickerOpen.value = false;
  }
  replyingTo.value = null;
  isSending.value = true;
  setTimeout(() => {
    isSending.value = false;
  }, 400);
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  } else if (e.key === "Escape") {
    if (lightboxImageSrc.value) {
      lightboxImageSrc.value = null;
    } else if (isGifPickerOpen.value) {
      isGifPickerOpen.value = false;
    } else if (replyingTo.value) {
      cancelQuote();
    }
  }
}

onMounted(() => {
  loadInitial();
  unsubscribeChat = jukeboxClient.onChat((msg) => {
    handleIncomingMessage(msg);
  });
  unsubscribeMediaPurged = jukeboxClient.onChatMediaPurged((payload) => {
    const targetMsgIds = new Set(payload.messageIds || []);
    const targetMediaIds = new Set(payload.mediaIds || []);
    let changed = false;

    messages.value = messages.value.map((m) => {
      const img = m.metadata?.ephemeralImage;
      const voice = m.metadata?.ephemeralVoice;
      const matchesImg =
        img &&
        (payload.all ||
          targetMsgIds.has(m.id) ||
          (img.mediaId && targetMediaIds.has(img.mediaId)));
      const matchesVoice =
        voice &&
        (payload.all ||
          targetMsgIds.has(m.id) ||
          (voice.mediaId && targetMediaIds.has(voice.mediaId)));

      if (!matchesImg && !matchesVoice) return m;
      changed = true;
      const nextMeta = { ...m.metadata };
      if (matchesImg && img) {
        if (lightboxImageSrc.value && lightboxImageSrc.value === (img.mediaUrl || img.dataUrl)) {
          lightboxImageSrc.value = null;
        }
        nextMeta.ephemeralImage = { ...img, expired: true, mediaUrl: undefined, dataUrl: undefined };
      }
      if (matchesVoice && voice) {
        nextMeta.ephemeralVoice = { ...voice, expired: true, mediaUrl: undefined, dataUrl: undefined };
      }
      return { ...m, metadata: nextMeta };
    });

    if (changed && payload.all) {
      lightboxImageSrc.value = null;
    }
  });
  unsubscribeReactions = jukeboxClient.onChatReactionsUpdated(({ messageId, reactions }) => {
    const idx = messages.value.findIndex((m) => m.id === messageId);
    if (idx !== -1) {
      messages.value[idx] = { ...messages.value[idx], reactions };
    }
  });

  nowTickTimer = setInterval(() => {
    nowTick.value = Date.now();
  }, 60_000);

  document.addEventListener("click", handleDocumentClick);
  window.addEventListener("keydown", handleGlobalKeydown);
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
  if (unsubscribeMediaPurged) {
    unsubscribeMediaPurged();
  }
  if (unsubscribeReactions) {
    unsubscribeReactions();
  }
  if (nowTickTimer) {
    clearInterval(nowTickTimer);
    nowTickTimer = null;
  }
  document.removeEventListener("click", handleDocumentClick);
  window.removeEventListener("keydown", handleGlobalKeydown);
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (highlightTimer) clearTimeout(highlightTimer);
  if (jumpNoticeTimer) clearTimeout(jumpNoticeTimer);
  if (mediaErrorTimer) clearTimeout(mediaErrorTimer);
});
</script>

<template>
  <div
    class="chat-log-view flex flex-col h-full min-h-0 select-none bg-[#090b10] relative"
    @dragover.prevent="handleDragOver"
    @dragleave="handleDragLeave"
    @drop.prevent="handleDrop"
  >
    <!-- Top Filter Ribbon Tabs + Sound Notif Toggle -->
    <div class="filter-header shrink-0 flex items-center justify-between gap-2 px-3 py-2.5 border-b border-white/12 bg-[#11141d]">
      <div class="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          class="channel-tab px-2.5 sm:px-3 py-1 rounded-md font-display text-[11px] sm:text-xs font-bold tracking-wider uppercase transition-all duration-150 cursor-pointer border"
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
          class="channel-tab px-2.5 sm:px-3 py-1 rounded-md font-display text-[11px] sm:text-xs font-bold tracking-wider uppercase transition-all duration-150 cursor-pointer border"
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
          class="channel-tab px-2.5 sm:px-3 py-1 rounded-md font-display text-[11px] sm:text-xs font-bold tracking-wider uppercase transition-all duration-150 cursor-pointer border"
          :class="[
            selectedCategory === 'log'
              ? 'bg-[#ff3366] text-white border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:border-white/40 hover:text-white',
          ]"
          @click="setCategory('log')"
        >
          <span>ACTIVITY</span>
        </button>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          class="px-2 py-1 rounded-md border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
          :class="[
            reactionAudio.isChatSoundEnabled.value
              ? 'bg-[#161a25] text-[#00f0ff] border-[#00f0ff]/45 hover:border-[#00f0ff]'
              : 'bg-[#161a25] text-[#6c748a] border-white/15 hover:text-[#9ba3b8]',
          ]"
          :title="reactionAudio.isChatSoundEnabled.value ? 'Mute Chat Notification Sound' : 'Unmute Chat Notification Sound'"
          @click="toggleChatSound"
        >
          <UiIcon :name="reactionAudio.isChatSoundEnabled.value ? 'bell' : 'bell-off'" :size="12" />
          <span class="hidden sm:inline">{{ reactionAudio.isChatSoundEnabled.value ? "NOTIF ON" : "MUTED" }}</span>
        </button>

        <div class="hidden md:flex items-center gap-1.5 text-[10px] font-mono text-[#9ba3b8]">
          <span class="w-2 h-2 rounded-full bg-[#10b981] animate-pulse"></span>
          <span>LIVE</span>
        </div>
      </div>
    </div>

    <!-- Live Stage Mic Bar (WebRTC P2P) -->
    <LiveStageMicBar :myRole="myRole" :currentClientId="currentClientId" />

    <!-- Drag-and-drop overlay -->
    <div
      v-if="isDraggingImage"
      class="absolute inset-0 z-40 bg-[#090b10]/85 border-2 border-dashed border-[#00f0ff] flex flex-col items-center justify-center gap-2 pointer-events-none"
    >
      <UiIcon name="camera" :size="36" class="text-[#00f0ff]" />
      <span class="font-display font-bold text-sm uppercase tracking-wider text-white">Drop photo to send live (not saved)</span>
    </div>

    <!-- Quote jump notice toast -->
    <transition name="fade">
      <div
        v-if="quoteJumpNotice"
        class="mx-3 mt-2 px-3 py-1.5 rounded-lg bg-[#11141d] border border-[#00f0ff]/60 text-[11px] font-mono text-[#00f0ff] text-center shadow-[2px_2px_0px_#000] shrink-0"
      >
        {{ quoteJumpNotice }}
      </div>
    </transition>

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
        <span class="text-xs text-[#6c748a]">Be the first to send a chat message, GIF, or request a track!</span>
      </div>

      <!-- Message Items Stream -->
      <template v-for="item in messages" :key="item.id">
        <!-- A. User Chat Message -->
        <div
          v-if="item.category === 'chat'"
          :id="`chat-msg-${item.id}`"
          class="chat-bubble-row group flex flex-col gap-1 w-full rounded-xl transition-all duration-300"
          :class="[
            item.clientId === currentClientId ? 'items-end' : 'items-start',
            highlightedMessageId === item.id ? 'ring-2 ring-[#00f0ff] bg-[#00f0ff]/10 p-1.5 -m-1.5' : '',
          ]"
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

            <button
              type="button"
              class="px-1.5 py-0.5 rounded bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#d4ff00] hover:border-[#d4ff00]/60 flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
              title="React with emoji"
              @click.stop="toggleReactionPicker(item.id)"
            >
              <UiIcon name="smile-plus" :size="10" />
            </button>

            <button
              type="button"
              class="px-1.5 py-0.5 rounded bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#00f0ff] hover:border-[#00f0ff]/60 flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
              title="Quote / Reply to this message"
              @click="startQuote(item)"
            >
              <UiIcon name="reply" :size="10" />
              <span class="text-[9px] font-bold uppercase">Quote</span>
            </button>
          </div>

          <!-- Floating Quick Emoji Picker -->
          <div
            v-if="openReactionPickerMsgId === item.id"
            class="flex items-center gap-1 px-2 py-1 rounded-full bg-[#161a25] border border-white/25 shadow-[3px_3px_0px_#000] z-20"
            @click.stop
          >
            <button
              v-for="emoji in CHAT_REACTION_EMOJIS"
              :key="emoji"
              type="button"
              class="w-7 h-7 rounded-full flex items-center justify-center text-sm hover:bg-white/15 active:scale-90 transition-transform cursor-pointer"
              :title="`React with ${emoji}`"
              @click="reactToMessage(item.id, emoji)"
            >
              {{ emoji }}
            </button>
          </div>

          <div
            class="chat-bubble max-w-[85%] sm:max-w-[75%] px-3.5 py-2 text-xs sm:text-sm font-medium break-words border shadow-[2px_2px_0px_#000] flex flex-col gap-2"
            :class="[
              item.clientId === currentClientId
                ? 'bg-[#d4ff00] text-[#090b10] border-white rounded-l-xl rounded-tr-xl font-semibold'
                : 'bg-[#11141d] text-[#f4f6fb] border-white/20 rounded-r-xl rounded-tl-xl',
            ]"
          >
            <!-- Quoted Snippet -->
            <button
              v-if="item.metadata?.replyTo"
              type="button"
              class="text-left rounded-md px-2.5 py-1.5 border-l-4 transition-opacity hover:opacity-90 cursor-pointer flex flex-col gap-0.5"
              :class="[
                item.clientId === currentClientId
                  ? 'bg-black/15 border-[#090b10] text-[#090b10]'
                  : 'bg-[#090b10]/90 border-[#00f0ff] text-[#cbd5e1]',
              ]"
              title="Jump to quoted message"
              @click="scrollToQuotedMessage(item.metadata.replyTo.id)"
            >
              <div class="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider">
                <UiIcon name="reply" :size="10" />
                <span class="truncate">{{ item.metadata.replyTo.nickname }}</span>
                <span v-if="item.metadata.replyTo.hasGif" class="px-1 rounded bg-black/25 text-[9px]">GIF</span>
                <span v-else-if="item.metadata.replyTo.hasImage" class="px-1 rounded bg-black/25 text-[9px]">PHOTO</span>
                <span v-else-if="item.metadata.replyTo.hasVoice" class="px-1 rounded bg-black/25 text-[9px]">VOICE</span>
              </div>
              <span class="text-[11px] line-clamp-2 opacity-90 font-normal">
                {{ item.metadata.replyTo.text }}
              </span>
            </button>

            <!-- GIF Attachment -->
            <div v-if="item.metadata?.gif?.url" class="flex flex-col gap-1">
              <a
                v-if="failedGifMessageIds.has(item.id)"
                :href="item.metadata.gif.url"
                target="_blank"
                rel="noopener noreferrer"
                class="text-xs underline font-mono flex items-center gap-1"
              >
                <UiIcon name="image" :size="12" />
                <span>Open GIF link</span>
              </a>
              <img
                v-else
                :src="item.metadata.gif.url"
                :alt="item.metadata.gif.title || 'Shared GIF'"
                loading="lazy"
                class="max-h-52 sm:max-h-60 w-auto max-w-full rounded-lg border border-black/25 object-contain bg-black/30 select-none"
                @error="markGifFailed(item.id)"
              />
            </div>

            <!-- Compressed / Ephemeral Photo Attachment -->
            <div v-if="item.metadata?.ephemeralImage" class="flex flex-col gap-1">
              <div
                v-if="isPhotoActive(item)"
                class="relative group/photo cursor-zoom-in"
                @click="lightboxImageSrc = getPhotoSrc(item.metadata.ephemeralImage)"
              >
                <img
                  :src="getPhotoSrc(item.metadata.ephemeralImage)"
                  alt="Shared photo"
                  loading="lazy"
                  class="max-h-60 w-auto max-w-full rounded-lg border border-black/25 object-contain bg-black/30 select-none"
                  @error="markMediaExpired(item.id)"
                />
                <span
                  class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 border border-white/20 text-[9px] font-mono font-bold uppercase tracking-wider"
                  :class="item.metadata.ephemeralImage.expiresAt ? 'text-[#00f0ff]' : 'text-[#d4ff00]'"
                >
                  {{ formatMediaTtl(item.metadata.ephemeralImage.expiresAt) }}
                </span>
              </div>
              <div
                v-else
                class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono"
                :class="
                  item.clientId === currentClientId
                    ? 'bg-black/15 border-[#090b10]/25 text-[#090b10]/80'
                    : 'bg-[#090b10] border-white/15 text-[#9ba3b8]'
                "
              >
                <UiIcon name="camera" :size="12" />
                <span>Photo · expired</span>
              </div>
            </div>

            <!-- Compressed / Ephemeral Voice Note -->
            <VoiceNotePlayer
              v-if="item.metadata?.ephemeralVoice"
              :voice="item.metadata.ephemeralVoice"
              :isOwn="item.clientId === currentClientId"
              :nowMs="nowTick"
            />

            <!-- Message Text -->
            <span v-if="item.text" class="whitespace-pre-wrap leading-snug">{{ item.text }}</span>
          </div>

          <!-- Per-Message Emoji Reaction Pills -->
          <div
            v-if="item.reactions && item.reactions.length > 0"
            class="flex flex-wrap items-center gap-1 mt-0.5 max-w-[85%] sm:max-w-[75%]"
            :class="item.clientId === currentClientId ? 'justify-end' : 'justify-start'"
          >
            <button
              v-for="r in item.reactions"
              :key="r.emoji"
              type="button"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-mono font-bold transition-all active:scale-95 cursor-pointer"
              :class="
                hasUserReacted(r)
                  ? 'bg-[#d4ff00]/20 border-[#d4ff00] text-[#d4ff00]'
                  : 'bg-[#11141d] border-white/20 text-[#cbd5e1] hover:border-white/45'
              "
              :title="formatReactorTooltip(r)"
              @click="reactToMessage(item.id, r.emoji)"
            >
              <span>{{ r.emoji }}</span>
              <span class="tabular-nums text-[10px]">{{ r.count }}</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center justify-center w-6 h-6 rounded-full border border-white/15 bg-[#11141d] text-[#9ba3b8] hover:text-[#d4ff00] hover:border-[#d4ff00]/60 cursor-pointer"
              title="Add reaction"
              @click.stop="toggleReactionPicker(item.id)"
            >
              <UiIcon name="plus" :size="10" />
            </button>
          </div>
        </div>

        <!-- B. Activity Log Card -->
        <div
          v-else
          :id="`chat-msg-${item.id}`"
          class="activity-log-card group border rounded-lg p-2.5 flex items-start gap-2.5 shadow-[2px_2px_0px_#000] transition-all duration-300"
          :class="[
            getCategoryColor(item.category).border,
            getCategoryColor(item.category).bg,
            highlightedMessageId === item.id ? 'ring-2 ring-[#00f0ff] bg-[#00f0ff]/10' : '',
          ]"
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
                {{ item.type.toUpperCase().replace("_", " ") }}
              </span>

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="px-1.5 py-0.5 rounded bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#d4ff00] hover:border-[#d4ff00]/60 flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                  title="React with emoji"
                  @click.stop="toggleReactionPicker(item.id)"
                >
                  <UiIcon name="smile-plus" :size="10" />
                </button>
                <button
                  type="button"
                  class="px-1.5 py-0.5 rounded bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-[#00f0ff] hover:border-[#00f0ff]/60 flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                  title="Quote this activity"
                  @click="startQuote(item)"
                >
                  <UiIcon name="reply" :size="10" />
                  <span class="text-[9px] font-mono font-bold uppercase">Quote</span>
                </button>
                <span class="text-[10px] font-mono text-[#6c748a] tabular-nums">{{ formatTime(item.createdAt) }}</span>
              </div>
            </div>

            <!-- Floating Quick Emoji Picker (Activity Card) -->
            <div
              v-if="openReactionPickerMsgId === item.id"
              class="self-end flex items-center gap-1 px-2 py-1 rounded-full bg-[#161a25] border border-white/25 shadow-[3px_3px_0px_#000] z-20 my-0.5"
              @click.stop
            >
              <button
                v-for="emoji in CHAT_REACTION_EMOJIS"
                :key="emoji"
                type="button"
                class="w-7 h-7 rounded-full flex items-center justify-center text-sm hover:bg-white/15 active:scale-90 transition-transform cursor-pointer"
                :title="`React with ${emoji}`"
                @click="reactToMessage(item.id, emoji)"
              >
                {{ emoji }}
              </button>
            </div>

            <p class="text-xs sm:text-sm font-semibold text-white leading-snug">
              {{ item.text }}
            </p>

            <!-- Wrapped Broadcast Recap Card -->
            <div
              v-if="item.type === 'wrapped_recap'"
              class="mt-1 p-3 rounded-lg bg-[#090b10] border-2 border-[#d4ff00]/65 flex flex-col gap-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="px-2 py-0.5 rounded bg-[#d4ff00] text-[#090b10] font-mono font-bold text-[10px] uppercase">
                  ✨ {{ item.metadata?.periodLabel || 'OFFICE WRAPPED' }}
                </span>
                <span class="text-[11px] font-mono text-[#00f0ff] tabular-nums">
                  {{ item.metadata?.totalPlays || 0 }} plays • {{ item.metadata?.totalMinutes || 0 }}m
                </span>
              </div>

              <div v-if="item.metadata?.topTrack" class="flex items-center gap-2 text-xs">
                <img
                  v-if="item.metadata.topTrack.thumbnail"
                  :src="item.metadata.topTrack.thumbnail"
                  alt="Top Anthem"
                  class="w-9 h-9 rounded object-cover border border-white/15 shrink-0"
                />
                <div class="min-w-0 flex-1">
                  <p class="font-bold text-white truncate">🔥 #1 {{ item.metadata.topTrack.title }}</p>
                  <p class="text-[11px] text-[#9ba3b8] truncate">{{ item.metadata.topTrack.artist }}</p>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
                <div class="flex flex-wrap gap-2 text-[10px] font-mono text-[#9ba3b8]">
                  <span v-if="item.metadata?.topDj">👑 {{ item.metadata.topDj.nickname }}</span>
                  <span v-if="item.metadata?.arcadeChamp">🏆 {{ item.metadata.arcadeChamp.nickname }}</span>
                </div>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-md bg-[#ffb800] hover:bg-white text-[#090b10] font-display font-bold text-[11px] uppercase tracking-wider cursor-pointer transition-colors"
                  @click="emit('openWrapped', item.metadata?.timeframe)"
                >
                  OPEN WRAPPED →
                </button>
              </div>
            </div>

            <div
              v-else-if="item.metadata?.thumbnail || item.metadata?.score"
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

            <!-- Activity Card Emoji Reaction Pills -->
            <div v-if="item.reactions && item.reactions.length > 0" class="flex flex-wrap items-center gap-1 mt-1.5">
              <button
                v-for="r in item.reactions"
                :key="r.emoji"
                type="button"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-mono font-bold transition-all active:scale-95 cursor-pointer"
                :class="
                  hasUserReacted(r)
                    ? 'bg-[#d4ff00]/20 border-[#d4ff00] text-[#d4ff00]'
                    : 'bg-[#090b10] border-white/20 text-[#cbd5e1] hover:border-white/45'
                "
                :title="formatReactorTooltip(r)"
                @click="reactToMessage(item.id, r.emoji)"
              >
                <span>{{ r.emoji }}</span>
                <span class="tabular-nums text-[10px]">{{ r.count }}</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center justify-center w-6 h-6 rounded-full border border-white/15 bg-[#090b10] text-[#9ba3b8] hover:text-[#d4ff00] hover:border-[#d4ff00]/60 cursor-pointer"
                title="Add reaction"
                @click.stop="toggleReactionPicker(item.id)"
              >
                <UiIcon name="plus" :size="10" />
              </button>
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
          <span>{{ newUnreadBelow }} New {{ newUnreadBelow === 1 ? "Message" : "Messages" }} ↓</span>
        </button>
      </transition>
    </div>

    <!-- Spacious Floating GIF Picker Overlay -->
    <GifPickerPanel
      :open="isGifPickerOpen"
      :canModerateGifs="canModerateGifs"
      @select="handleGifSelected"
      @close="isGifPickerOpen = false"
    />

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

    <!-- Active Quote, Media Error & Pending Attachment Preview above Composer -->
    <div
      v-if="replyingTo || pendingGif || pendingImage || pendingVoiceNote || looksLikeGifLink || mediaError || isCompressingImage"
      class="shrink-0 px-3 py-2 bg-[#11141d] border-t border-white/12 flex flex-col gap-1.5"
    >
      <div
        v-if="mediaError"
        class="px-2.5 py-1.5 rounded-lg bg-[#ff3366]/15 border border-[#ff3366]/60 text-[11px] font-mono text-[#ff3366]"
      >
        {{ mediaError }}
      </div>

      <div
        v-if="isCompressingImage"
        class="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#00f0ff]/45 text-[11px] font-mono text-[#00f0ff]"
      >
        Compressing photo client-side...
      </div>

      <!-- Quote Banner -->
      <div
        v-if="replyingTo"
        class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#090b10] border-l-4 border-[#00f0ff] border border-white/15"
      >
        <div class="min-w-0 flex flex-col">
          <span class="text-[10px] font-mono font-bold text-[#00f0ff] uppercase tracking-wider flex items-center gap-1">
            <UiIcon name="reply" :size="10" />
            <span>Replying to {{ replyingTo.nickname }}</span>
          </span>
          <span class="text-xs text-[#cbd5e1] truncate">
            {{
              replyingTo.text ||
              (replyingTo.metadata?.gif
                ? "[GIF]"
                : replyingTo.metadata?.ephemeralImage
                  ? "[Photo]"
                  : replyingTo.metadata?.ephemeralVoice
                    ? "[Voice note]"
                    : "")
            }}
          </span>
        </div>
        <button
          type="button"
          class="p-1 rounded text-[#9ba3b8] hover:text-white cursor-pointer shrink-0"
          title="Cancel quote"
          @click="cancelQuote"
        >
          <UiIcon name="x" :size="13" />
        </button>
      </div>

      <!-- Pending GIF Preview -->
      <div
        v-if="pendingGif"
        class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#d4ff00]/60"
      >
        <div class="flex items-center gap-2 min-w-0">
          <img
            :src="pendingGif.previewUrl || pendingGif.url"
            alt="GIF Preview"
            class="w-10 h-10 rounded object-cover border border-white/15 shrink-0 bg-black/40"
          />
          <div class="min-w-0 flex flex-col">
            <span class="text-[10px] font-mono font-bold text-[#d4ff00] uppercase">GIF Attached</span>
            <span class="text-xs text-[#9ba3b8] truncate">{{ pendingGif.title || pendingGif.url }}</span>
          </div>
        </div>
        <button
          type="button"
          class="p-1 rounded text-[#9ba3b8] hover:text-white cursor-pointer shrink-0"
          title="Remove GIF"
          @click="pendingGif = null"
        >
          <UiIcon name="x" :size="13" />
        </button>
      </div>

      <!-- Pending Ephemeral Photo Preview -->
      <div
        v-else-if="pendingImage"
        class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#00f0ff]/60"
      >
        <div class="flex items-center gap-2 min-w-0">
          <img
            :src="pendingImage.dataUrl"
            alt="Photo Preview"
            class="w-10 h-10 rounded object-cover border border-white/15 shrink-0 bg-black/40"
          />
          <div class="min-w-0 flex flex-col">
            <span class="text-[10px] font-mono font-bold text-[#00f0ff] uppercase">{{ retentionLabel }}</span>
            <span class="text-xs text-[#9ba3b8] truncate">
              {{ pendingImage.width }}×{{ pendingImage.height }} · {{ Math.max(1, Math.round(pendingImage.sizeBytes / 1024)) }} KB
            </span>
          </div>
        </div>
        <button
          type="button"
          class="p-1 rounded text-[#9ba3b8] hover:text-white cursor-pointer shrink-0"
          title="Remove Photo"
          @click="pendingImage = null"
        >
          <UiIcon name="x" :size="13" />
        </button>
      </div>

      <!-- Pending Ephemeral Voice Note Preview -->
      <div
        v-else-if="pendingVoiceNote"
        class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#ff3366]/60"
      >
        <VoiceNotePlayer
          :voice="{
            durationSec: pendingVoiceNote.durationSec,
            peaks: pendingVoiceNote.peaks,
            dataUrl: pendingVoiceNote.dataUrl,
            sizeBytes: pendingVoiceNote.sizeBytes,
          }"
        />
        <button
          type="button"
          class="p-1 rounded text-[#9ba3b8] hover:text-white cursor-pointer shrink-0"
          title="Remove Voice Note"
          @click="pendingVoiceNote = null"
        >
          <UiIcon name="x" :size="13" />
        </button>
      </div>

      <!-- Smart URL detect helper when typed manually -->
      <div
        v-else-if="looksLikeGifLink"
        class="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-[#090b10] border border-[#00f0ff]/45 text-xs"
      >
        <span class="text-[#9ba3b8] truncate">Detected GIF link in message</span>
        <button
          type="button"
          class="px-2 py-0.5 rounded bg-[#00f0ff] text-[#090b10] font-bold text-[11px] uppercase cursor-pointer shrink-0"
          :disabled="isResolvingLink"
          @click="resolveAndAttachLink(messageInput.trim())"
        >
          {{ isResolvingLink ? "..." : "Attach as GIF" }}
        </button>
      </div>
    </div>

    <!-- Bottom Input Controls Bar -->
    <div class="input-bar shrink-0 p-2.5 sm:p-3 bg-[#11141d] border-t border-white/15 flex items-center gap-1.5 sm:gap-2">
      <input
        ref="imageFileInput"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        class="hidden"
        @change="handleImageFileSelected"
      />

      <template v-if="!isRecordingVoice">
        <button
          type="button"
          class="px-2 py-2 rounded-lg border font-display font-bold text-xs uppercase tracking-wider flex items-center gap-1 cursor-pointer transition-all active:scale-95 shrink-0"
          :class="
            isGifPickerOpen || pendingGif
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/20 hover:border-[#00f0ff] hover:text-white'
          "
          title="Room GIFs & Paste GIF Link"
          @click="toggleGifPicker"
        >
          <UiIcon name="image" :size="14" />
          <span class="hidden sm:inline">GIF</span>
        </button>

        <button
          type="button"
          class="p-2 rounded-lg border flex items-center justify-center cursor-pointer transition-all active:scale-95 shrink-0 disabled:opacity-45"
          :class="
            pendingImage
              ? 'bg-[#00f0ff] text-[#090b10] border-white'
              : 'bg-[#161a25] text-[#9ba3b8] border-white/20 hover:border-[#00f0ff] hover:text-white'
          "
          :disabled="isCompressingImage"
          :title="photoButtonTitle"
          @click="triggerImagePicker"
        >
          <UiIcon name="camera" :size="15" />
        </button>
      </template>

      <VoiceNoteRecorder
        @recorded="handleVoiceRecorded"
        @recordingChange="isRecordingVoice = $event"
        @error="showMediaError"
      />

      <template v-if="!isRecordingVoice">
        <input
          ref="messageInputEl"
          v-model="messageInput"
          type="text"
          maxlength="200"
          :placeholder="
            pendingGif || pendingImage || pendingVoiceNote
              ? 'Add a caption (optional)...'
              : 'Message, paste photo, or GIF link...'
          "
          class="flex-1 min-w-0 bg-[#090b10] border-2 border-white/20 rounded-lg px-3 py-2 text-xs sm:text-sm text-white placeholder-[#6c748a] focus:outline-none focus:border-[#d4ff00] transition-colors"
          @keydown="handleKeydown"
          @paste="handleComposerPaste"
        />

        <button
          type="button"
          class="px-3 sm:px-4 py-2 bg-[#d4ff00] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider rounded-lg border border-white shadow-[2px_2px_0px_#000] flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all shrink-0"
          :disabled="!canSend"
          @click="sendMessage()"
        >
          <span class="hidden sm:inline">Send</span>
          <UiIcon name="send" :size="13" />
        </button>
      </template>
    </div>

    <!-- Ephemeral Photo Lightbox Modal -->
    <transition name="fade">
      <div
        v-if="lightboxImageSrc"
        class="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 cursor-zoom-out"
        @click="lightboxImageSrc = null"
      >
        <button
          type="button"
          class="absolute top-4 right-4 p-2 rounded-lg bg-[#11141d] border border-white/25 text-white hover:border-[#00f0ff] cursor-pointer"
          title="Close preview"
          @click.stop="lightboxImageSrc = null"
        >
          <UiIcon name="x" :size="18" />
        </button>
        <img
          :src="lightboxImageSrc"
          alt="Full preview"
          class="max-w-full max-h-[90vh] object-contain rounded-lg border border-white/20 shadow-2xl"
          @click.stop
        />
      </div>
    </transition>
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
