<script setup lang="ts">
import { ref, watch, nextTick, onBeforeUnmount } from "vue";
import { searchGifs, resolveGifUrl, deleteRoomGif } from "../../shared/api.ts";
import { jukeboxClient } from "../../shared/ws.ts";
import type { ChatGifMetadata, GifSearchItem } from "../../shared/types.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  open: boolean;
  canModerateGifs: boolean;
}>();

const emit = defineEmits<{
  (e: "select", gif: ChatGifMetadata): void;
  (e: "close"): void;
}>();

type GifTab = "room" | "link" | "external";
const PAGE_SIZE = 12;

const activeTab = ref<GifTab>("room");
const roomGifs = ref<GifSearchItem[]>([]);
const roomTotal = ref(0);
const roomHasMore = ref(false);
const externalGifs = ref<GifSearchItem[]>([]);
const externalHasMore = ref(false);
const externalEnabled = ref(false);
const externalProvider = ref<"klipy" | "giphy" | null>(null);
const externalRateLimited = ref(false);

const isLoading = ref(false);
const isLoadingMore = ref(false);
const roomFilter = ref("");
const externalQuery = ref("");

const linkUrlInput = ref("");
const linkTitleInput = ref("");
const isResolvingLink = ref(false);
const linkResolveError = ref("");

// Static-first + viewport-gated loading
const hoveredGifId = ref<string | null>(null);
const visibleIds = ref<Set<string>>(new Set());
const scrollRootRef = ref<HTMLElement | null>(null);
const tileElements = new Map<string, HTMLElement>();
let observer: IntersectionObserver | null = null;
let filterDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function ensureObserver() {
  if (typeof IntersectionObserver === "undefined" || !scrollRootRef.value) return;
  if (observer) observer.disconnect();

  observer = new IntersectionObserver(
    (entries) => {
      let changed = false;
      const next = new Set(visibleIds.value);
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.gifId;
        if (!id) continue;
        if (entry.isIntersecting) {
          if (!next.has(id)) {
            next.add(id);
            changed = true;
          }
        } else {
          if (next.has(id)) {
            next.delete(id);
            changed = true;
          }
        }
      }
      if (changed) {
        visibleIds.value = next;
      }
    },
    {
      root: scrollRootRef.value,
      rootMargin: "100px 0px",
      threshold: 0.01,
    }
  );

  for (const el of tileElements.values()) {
    observer.observe(el);
  }
}

function setTileRef(id: string, el: unknown) {
  const htmlEl = el as HTMLElement | null;
  if (htmlEl) {
    htmlEl.dataset.gifId = id;
    tileElements.set(id, htmlEl);
    observer?.observe(htmlEl);
  } else {
    const prev = tileElements.get(id);
    if (prev) observer?.unobserve(prev);
    tileElements.delete(id);
  }
}

function getTileSrc(gif: GifSearchItem): string {
  if (gif.stillUrl) {
    return hoveredGifId.value === gif.id ? gif.previewUrl : gif.stillUrl;
  }
  return gif.previewUrl;
}

async function loadRoomGifs(append = false) {
  if (append) {
    if (isLoadingMore.value || !roomHasMore.value) return;
    isLoadingMore.value = true;
  } else {
    isLoading.value = true;
  }

  try {
    const offset = append ? roomGifs.value.length : 0;
    const res = await searchGifs({
      q: roomFilter.value.trim(),
      source: "room",
      limit: PAGE_SIZE,
      offset,
    });
    roomGifs.value = append ? [...roomGifs.value, ...res.roomItems] : res.roomItems;
    roomTotal.value = res.roomTotal ?? roomGifs.value.length;
    roomHasMore.value = Boolean(res.roomHasMore);
    externalEnabled.value = res.externalEnabled;
    externalProvider.value = res.externalProvider;
  } catch (err) {
    console.error("Failed to load room GIFs:", err);
  } finally {
    isLoading.value = false;
    isLoadingMore.value = false;
  }
  await nextTick();
  ensureObserver();
}

async function runExternalSearch(append = false) {
  if (!externalEnabled.value) return;
  if (append) {
    if (isLoadingMore.value || !externalHasMore.value) return;
    isLoadingMore.value = true;
  } else {
    isLoading.value = true;
  }
  externalRateLimited.value = false;

  try {
    const offset = append ? externalGifs.value.length : 0;
    const res = await searchGifs({
      q: externalQuery.value.trim(),
      source: "external",
      limit: PAGE_SIZE,
      offset,
    });
    externalGifs.value = append ? [...externalGifs.value, ...res.externalItems] : res.externalItems;
    externalHasMore.value = Boolean(res.externalHasMore);
    externalRateLimited.value = Boolean(res.externalRateLimited);
  } catch (err) {
    console.error("Failed external GIF search:", err);
  } finally {
    isLoading.value = false;
    isLoadingMore.value = false;
  }
  await nextTick();
  ensureObserver();
}

function switchTab(tab: GifTab) {
  activeTab.value = tab;
  hoveredGifId.value = null;
  visibleIds.value = new Set();
  if (tab === "room") {
    void loadRoomGifs(false);
  } else if (tab === "external") {
    if (externalGifs.value.length === 0) {
      void runExternalSearch(false);
    } else {
      void nextTick().then(() => ensureObserver());
    }
  }
}

function selectItem(item: GifSearchItem) {
  emit("select", {
    url: item.url,
    previewUrl: item.previewUrl,
    title: item.title,
    provider: item.provider,
  });
}

async function resolveLink() {
  const url = linkUrlInput.value.trim();
  if (!url || isResolvingLink.value) return;
  isResolvingLink.value = true;
  linkResolveError.value = "";
  try {
    const res = await resolveGifUrl(url, linkTitleInput.value.trim() || undefined);
    if (!res.ok || !res.gif) {
      linkResolveError.value = res.error || "Could not resolve GIF URL";
      return;
    }
    linkUrlInput.value = "";
    linkTitleInput.value = "";
    emit("select", res.gif);
  } catch {
    linkResolveError.value = "Failed to validate GIF URL";
  } finally {
    isResolvingLink.value = false;
  }
}

async function handleDeleteRoomGif(item: GifSearchItem, e: Event) {
  e.stopPropagation();
  if (!item.roomId) return;
  const res = await deleteRoomGif(item.roomId, jukeboxClient.getToken());
  if (res.success) {
    roomGifs.value = roomGifs.value.filter((g) => g.roomId !== item.roomId);
    roomTotal.value = Math.max(0, roomTotal.value - 1);
  }
}

watch(
  scrollRootRef,
  (rootEl) => {
    if (rootEl) {
      ensureObserver();
    } else {
      observer?.disconnect();
      observer = null;
    }
  },
  { flush: "post" }
);

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      hoveredGifId.value = null;
      visibleIds.value = new Set();
      if (activeTab.value === "room") {
        await loadRoomGifs(false);
      } else if (activeTab.value === "external") {
        await nextTick();
        ensureObserver();
      }
    } else {
      observer?.disconnect();
      observer = null;
      hoveredGifId.value = null;
    }
  }
);

watch(roomFilter, () => {
  if (!props.open || activeTab.value !== "room") return;
  if (filterDebounceTimer) clearTimeout(filterDebounceTimer);
  filterDebounceTimer = setTimeout(() => {
    void loadRoomGifs(false);
  }, 240);
});

onBeforeUnmount(() => {
  if (filterDebounceTimer) clearTimeout(filterDebounceTimer);
  observer?.disconnect();
  observer = null;
});
</script>

<template>
  <transition name="gif-panel-pop">
    <div
      v-if="open"
      class="gif-picker-overlay absolute inset-x-2 sm:inset-x-3 bottom-[62px] z-30 h-[min(450px,74%)] rounded-xl border-2 border-[#00f0ff]/75 bg-[#11141d] shadow-[0_-10px_32px_rgba(0,0,0,0.88)] p-3 flex flex-col gap-2.5"
    >
      <!-- Top Tabs + Close -->
      <div class="shrink-0 flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            class="px-2.5 py-1 rounded text-[11px] font-display font-bold uppercase tracking-wider border cursor-pointer transition-all"
            :class="
              activeTab === 'room'
                ? 'bg-[#d4ff00] text-[#090b10] border-white'
                : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
            "
            @click="switchTab('room')"
          >
            Room GIFs ({{ roomTotal || roomGifs.length }})
          </button>

          <button
            type="button"
            class="px-2.5 py-1 rounded text-[11px] font-display font-bold uppercase tracking-wider border cursor-pointer transition-all"
            :class="
              activeTab === 'link'
                ? 'bg-[#00f0ff] text-[#090b10] border-white'
                : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
            "
            @click="switchTab('link')"
          >
            Paste Link
          </button>

          <button
            v-if="externalEnabled"
            type="button"
            class="px-2.5 py-1 rounded text-[11px] font-display font-bold uppercase tracking-wider border cursor-pointer transition-all"
            :class="
              activeTab === 'external'
                ? 'bg-[#ff3366] text-white border-white'
                : 'bg-[#161a25] text-[#9ba3b8] border-white/15 hover:text-white'
            "
            @click="switchTab('external')"
          >
            {{ externalProvider === "klipy" ? "Klipy" : "Giphy" }}
          </button>
        </div>

        <button
          type="button"
          class="p-1.5 rounded-md bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-white hover:border-white/40 cursor-pointer"
          title="Close GIF Picker"
          @click="emit('close')"
        >
          <UiIcon name="x" :size="14" />
        </button>
      </div>

      <!-- Tab 1: Room GIFs -->
      <div v-if="activeTab === 'room'" class="flex flex-col gap-2.5 min-h-0 flex-1">
        <div class="relative shrink-0">
          <UiIcon name="search" :size="13" class="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6c748a]" />
          <input
            v-model="roomFilter"
            type="text"
            placeholder="Search saved room GIFs by title, tag, or sender..."
            class="w-full bg-[#090b10] border border-white/20 rounded-md pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#6c748a] focus:outline-none focus:border-[#d4ff00]"
          />
        </div>

        <div v-if="isLoading" class="flex-1 flex items-center justify-center text-xs font-mono text-[#00f0ff]">
          Loading Room GIFs...
        </div>

        <div
          v-else-if="roomGifs.length === 0"
          class="flex-1 flex flex-col items-center justify-center text-center px-4 gap-2 text-xs text-[#9ba3b8]"
        >
          <span>No saved Room GIFs match yet.</span>
          <button
            type="button"
            class="px-3 py-1.5 rounded-md bg-[#00f0ff]/15 border border-[#00f0ff]/50 text-[#00f0ff] font-bold text-[11px] cursor-pointer hover:bg-[#00f0ff] hover:text-[#090b10] transition-colors"
            @click="switchTab('link')"
          >
            Paste a Tenor / Giphy / .gif Link →
          </button>
        </div>

        <div v-else ref="scrollRootRef" class="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-3">
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div
              v-for="gif in roomGifs"
              :key="gif.id"
              :ref="(el) => setTileRef(gif.id, el)"
              class="group relative aspect-[4/3] rounded-lg overflow-hidden border border-white/15 hover:border-[#d4ff00] bg-[#090b10] cursor-pointer transition-all flex items-center justify-center"
              :title="gif.title || 'Send GIF'"
              @mouseenter="hoveredGifId = gif.id"
              @mouseleave="if (hoveredGifId === gif.id) hoveredGifId = null;"
              @click="selectItem(gif)"
            >
              <img
                v-if="visibleIds.has(gif.id)"
                :src="getTileSrc(gif)"
                :alt="gif.title"
                loading="lazy"
                decoding="async"
                class="w-full h-full object-contain"
              />
              <div v-else class="w-full h-full bg-[#161a25]/60 animate-pulse" />

              <div
                class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-2 py-1 text-[10px] font-mono text-white truncate"
              >
                {{ gif.title || "GIF" }}
              </div>

              <button
                v-if="canModerateGifs && gif.roomId"
                type="button"
                class="absolute top-1.5 right-1.5 p-1 rounded bg-black/80 text-white/80 hover:text-[#ff3366] opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                title="Remove from Room GIFs"
                @click="handleDeleteRoomGif(gif, $event)"
              >
                <UiIcon name="trash-2" :size="11" />
              </button>
            </div>
          </div>

          <div v-if="roomHasMore" class="flex justify-center pb-1">
            <button
              type="button"
              class="px-4 py-1.5 rounded-md bg-[#161a25] hover:bg-[#d4ff00] text-[#d4ff00] hover:text-[#090b10] border border-[#d4ff00]/50 font-display font-bold text-[11px] uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50"
              :disabled="isLoadingMore"
              @click="loadRoomGifs(true)"
            >
              {{ isLoadingMore ? "Loading..." : "Load More GIFs" }}
            </button>
          </div>
        </div>
      </div>

      <!-- Tab 2: Smart Paste Link -->
      <div v-else-if="activeTab === 'link'" class="flex flex-col gap-3 flex-1 justify-center">
        <p class="text-xs text-[#9ba3b8] leading-relaxed">
          Paste any direct <code class="text-[#d4ff00]">.gif</code> / <code class="text-[#d4ff00]">.webp</code> URL,
          <code class="text-[#00f0ff]">giphy.com/gifs/...</code>, or <code class="text-[#00f0ff]">tenor.com/view/...</code> link. Shared GIFs are automatically saved to Room GIFs!
        </p>
        <div class="flex flex-col sm:flex-row gap-2">
          <input
            v-model="linkUrlInput"
            type="url"
            placeholder="https://tenor.com/view/... or https://.../funny.gif"
            class="flex-1 bg-[#090b10] border border-white/20 rounded-md px-3 py-2 text-xs text-white placeholder-[#6c748a] focus:outline-none focus:border-[#00f0ff]"
            @keydown.enter.prevent="resolveLink()"
          />
          <input
            v-model="linkTitleInput"
            type="text"
            maxlength="60"
            placeholder="Label (optional)"
            class="sm:w-40 bg-[#090b10] border border-white/20 rounded-md px-3 py-2 text-xs text-white placeholder-[#6c748a] focus:outline-none focus:border-[#00f0ff]"
            @keydown.enter.prevent="resolveLink()"
          />
          <button
            type="button"
            class="px-4 py-2 rounded-md bg-[#00f0ff] hover:bg-white text-[#090b10] font-display font-bold text-xs uppercase tracking-wider border border-white cursor-pointer disabled:opacity-40"
            :disabled="!linkUrlInput.trim() || isResolvingLink"
            @click="resolveLink()"
          >
            {{ isResolvingLink ? "Resolving..." : "Attach" }}
          </button>
        </div>
        <p v-if="linkResolveError" class="text-xs font-mono text-[#ff3366]">
          {{ linkResolveError }}
        </p>
      </div>

      <!-- Tab 3: Cached External Search (Static-first) -->
      <div v-else-if="activeTab === 'external'" class="flex flex-col gap-2.5 min-h-0 flex-1">
        <form class="flex items-center gap-2 shrink-0" @submit.prevent="runExternalSearch(false)">
          <input
            v-model="externalQuery"
            type="text"
            placeholder="Search GIFs and press Enter..."
            class="flex-1 bg-[#090b10] border border-white/20 rounded-md px-3 py-1.5 text-xs text-white placeholder-[#6c748a] focus:outline-none focus:border-[#ff3366]"
          />
          <button
            type="submit"
            class="px-3.5 py-1.5 rounded-md bg-[#ff3366] hover:bg-white hover:text-[#090b10] text-white font-display font-bold text-xs uppercase tracking-wider border border-white cursor-pointer"
          >
            Search
          </button>
        </form>

        <p v-if="externalRateLimited" class="text-[11px] font-mono text-[#ffb800] shrink-0">
          Hourly testing quota reached — use Room GIFs or Paste Link anytime!
        </p>

        <div v-if="isLoading" class="flex-1 flex items-center justify-center text-xs font-mono text-[#00f0ff]">
          Searching...
        </div>

        <div v-else ref="scrollRootRef" class="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-3">
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <button
              v-for="gif in externalGifs"
              :key="gif.id"
              :ref="(el) => setTileRef(gif.id, el)"
              type="button"
              class="group relative aspect-[4/3] rounded-lg overflow-hidden border border-white/15 hover:border-[#00f0ff] bg-[#090b10] cursor-pointer transition-all flex items-center justify-center"
              :title="gif.title"
              @mouseenter="hoveredGifId = gif.id"
              @mouseleave="if (hoveredGifId === gif.id) hoveredGifId = null;"
              @focus="hoveredGifId = gif.id"
              @blur="if (hoveredGifId === gif.id) hoveredGifId = null;"
              @click="selectItem(gif)"
            >
              <img
                v-if="visibleIds.has(gif.id)"
                :src="getTileSrc(gif)"
                :alt="gif.title"
                loading="lazy"
                decoding="async"
                class="w-full h-full object-contain"
              />
              <div v-else class="w-full h-full bg-[#161a25]/60 animate-pulse" />

              <span
                v-if="gif.stillUrl && hoveredGifId !== gif.id"
                class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 border border-white/20 text-[9px] font-mono font-bold text-[#00f0ff] uppercase"
              >
                GIF
              </span>
            </button>
          </div>

          <div v-if="externalHasMore" class="flex justify-center pb-1">
            <button
              type="button"
              class="px-4 py-1.5 rounded-md bg-[#161a25] hover:bg-[#ff3366] text-[#ff3366] hover:text-white border border-[#ff3366]/50 font-display font-bold text-[11px] uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50"
              :disabled="isLoadingMore"
              @click="runExternalSearch(true)"
            >
              {{ isLoadingMore ? "Loading..." : "Load More GIFs" }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped>
.gif-panel-pop-enter-active,
.gif-panel-pop-leave-active {
  transition: opacity 150ms ease, transform 150ms ease;
}

.gif-panel-pop-enter-from,
.gif-panel-pop-leave-to {
  opacity: 0;
  transform: translateY(10px);
}
</style>
