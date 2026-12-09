<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { OfficePlaylistDetail, SearchResult } from "../../shared/types.ts";
import { jukeboxClient } from "../../shared/ws.ts";
import { useOfficeLibrary } from "../../shared/useOfficeLibrary.ts";
import UiIcon from "../UiIcon.vue";

const props = defineProps<{
  track: SearchResult | null;
  anchorEl: HTMLElement | null;
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
}>();

const { customPlaylists } = useOfficeLibrary();
const newPlaylistName = ref("");
const isCreatingNew = ref(false);
const popoverRef = ref<HTMLElement | null>(null);
const posStyle = ref<Record<string, string>>({});

const myRole = computed(() => jukeboxClient.myRole.value);
const isDjOrHost = computed(
  () => myRole.value === "host" || myRole.value === "dj" || jukeboxClient.isAdmin.value
);
const isListener = computed(() => myRole.value === "listener");

const editablePlaylists = computed<OfficePlaylistDetail[]>(() => {
  if (isListener.value) return [];
  return customPlaylists.value.filter((pl) => isDjOrHost.value || pl.isCollaborative);
});

function hasTrack(pl: OfficePlaylistDetail, trackId?: string): boolean {
  if (!trackId) return false;
  return pl.tracks.some((t) => t.id === trackId);
}

function updatePosition() {
  if (!props.isOpen || !props.anchorEl) return;
  const rect = props.anchorEl.getBoundingClientRect();
  const width = 264;
  const estHeight = 290;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = rect.right - width;
  if (left < 12) left = Math.max(12, rect.left);
  if (left + width > vw - 12) left = vw - width - 12;

  let top = rect.bottom + 8;
  if (top + estHeight > vh - 12 && rect.top - estHeight - 8 > 12) {
    top = rect.top - estHeight - 8;
  }

  posStyle.value = {
    position: "fixed",
    top: `${Math.max(12, top)}px`,
    left: `${left}px`,
    width: `${width}px`,
    zIndex: "90",
  };
}

watch(
  () => [props.isOpen, props.anchorEl],
  () => {
    if (props.isOpen) {
      isCreatingNew.value = false;
      newPlaylistName.value = "";
      updatePosition();
    }
  },
  { immediate: true }
);

function handleAddToPlaylist(pl: OfficePlaylistDetail) {
  if (!props.track) return;
  if (hasTrack(pl, props.track.id)) {
    jukeboxClient.addToast(`Already in "${pl.name}"`, "info");
    emit("close");
    return;
  }
  jukeboxClient.addTracksToOfficePlaylist(pl.id, [props.track]);
  emit("close");
}

function handleQuickCreate() {
  if (!isDjOrHost.value || !props.track) return;
  const name = newPlaylistName.value.trim();
  if (!name) return;
  jukeboxClient.createOfficePlaylist({
    name,
    isCollaborative: true,
    accentColor: "lime",
    icon: "list-music",
    tracks: [props.track],
  });
  newPlaylistName.value = "";
  isCreatingNew.value = false;
  emit("close");
}

function onKeydown(e: KeyboardEvent) {
  if (props.isOpen && e.key === "Escape") {
    e.stopPropagation();
    emit("close");
  }
}

function onPointerDown(e: MouseEvent) {
  if (!props.isOpen) return;
  const target = e.target as Node;
  if (
    popoverRef.value &&
    !popoverRef.value.contains(target) &&
    props.anchorEl &&
    !props.anchorEl.contains(target)
  ) {
    emit("close");
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("mousedown", onPointerDown);
  window.addEventListener("resize", updatePosition);
  window.addEventListener("scroll", updatePosition, true);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true);
  window.removeEventListener("mousedown", onPointerDown);
  window.removeEventListener("resize", updatePosition);
  window.removeEventListener("scroll", updatePosition, true);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen && track"
      ref="popoverRef"
      :style="posStyle"
      role="dialog"
      aria-label="Add track to Office Playlist"
      class="bg-[#11141d] border-2 border-white/25 rounded-xl p-3 shadow-[6px_6px_0px_#000000] flex flex-col gap-2.5 text-[#f4f6fb]"
    >
      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
        <div class="min-w-0">
          <div class="font-display text-xs font-bold uppercase tracking-wider text-white truncate">
            Add to Office Playlist
          </div>
          <div class="text-[11px] text-[#9ba3b8] truncate">{{ track.title }}</div>
        </div>
        <button
          type="button"
          class="w-7 h-7 rounded-md bg-[#161a25] border border-white/15 text-[#9ba3b8] hover:text-white flex items-center justify-center cursor-pointer shrink-0"
          aria-label="Close playlist picker"
          @click="emit('close')"
        >
          <UiIcon name="x" :size="13" />
        </button>
      </div>

      <div v-if="editablePlaylists.length === 0" class="py-2 text-xs text-[#9ba3b8]">
        <template v-if="isDjOrHost">
          No Office Playlists yet. Create one below to save this track.
        </template>
        <template v-else-if="isListener">
          Listeners cannot edit playlists. Ask the Host to upgrade your role.
        </template>
        <template v-else>
          No collaborative Office Playlists available yet. Ask the Host or a Co-DJ to create one.
        </template>
      </div>

      <div v-else class="flex flex-col gap-1.5 max-h-48 overflow-y-auto pr-0.5">
        <button
          v-for="pl in editablePlaylists"
          :key="pl.id"
          type="button"
          class="w-full min-h-[40px] px-2.5 py-1.5 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
          :class="
            hasTrack(pl, track.id)
              ? 'bg-[#10b981]/12 border-[#10b981]/45 text-[#10b981]'
              : 'bg-[#161a25] border-white/12 hover:border-[#d4ff00] text-white'
          "
          @click="handleAddToPlaylist(pl)"
        >
          <div class="flex items-center gap-2 min-w-0">
            <UiIcon :name="(pl.icon as any) || 'list-music'" :size="14" class="shrink-0 text-[#d4ff00]" />
            <span class="text-xs font-semibold truncate">{{ pl.name }}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span
              v-if="pl.isCollaborative"
              class="px-1.5 py-0.5 rounded bg-[#00f0ff]/15 text-[#00f0ff] font-mono text-[9px] font-bold uppercase"
            >
              Collab
            </span>
            <UiIcon v-if="hasTrack(pl, track.id)" name="check" :size="13" />
            <UiIcon v-else name="plus" :size="13" class="text-[#9ba3b8]" />
          </div>
        </button>
      </div>

      <div v-if="isDjOrHost" class="pt-1.5 border-t border-white/10">
        <button
          v-if="!isCreatingNew"
          type="button"
          class="w-full min-h-[38px] px-2.5 rounded-lg bg-[#161a25] hover:bg-[#1e2433] border border-dashed border-[#d4ff00]/50 text-[#d4ff00] font-display text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
          @click="isCreatingNew = true"
        >
          <UiIcon name="folder-plus" :size="13" />
          <span>New Playlist With Track</span>
        </button>

        <form v-else class="flex items-center gap-1.5" @submit.prevent="handleQuickCreate">
          <input
            v-model="newPlaylistName"
            type="text"
            placeholder="Playlist name..."
            maxlength="60"
            autofocus
            class="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-[#090b10] border border-white/20 focus:border-[#d4ff00] outline-none text-xs text-white placeholder-[#6c748a]"
          />
          <button
            type="submit"
            :disabled="!newPlaylistName.trim()"
            class="h-9 px-3 rounded-lg bg-[#d4ff00] text-[#090b10] font-display text-xs font-bold uppercase disabled:opacity-45 cursor-pointer shrink-0"
          >
            Save
          </button>
        </form>
      </div>
    </div>
  </Teleport>
</template>
