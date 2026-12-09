import { computed, ref } from "vue";
import { getFavorites, getOfficePlaylists, getRecentTracks } from "./api.ts";
import type {
  OfficePlaylistAccent,
  OfficePlaylistDetail,
  RecentTrackResult,
  TrackMood,
} from "./types.ts";
import { jukeboxClient } from "./ws.ts";

const roomRecents = ref<RecentTrackResult[]>([]);
const myRecents = ref<RecentTrackResult[]>([]);
const isLoadingRecents = ref(false);
const isLoadingPlaylists = ref(false);

export function formatTrackDuration(sec: number): string {
  if (!sec || isNaN(sec)) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatRelativeTime(timestamp: number): string {
  if (!timestamp || timestamp <= 0) return "Recently";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function getMoodBadge(mood?: TrackMood): {
  label: string;
  badgeClass: string;
} | null {
  switch (mood) {
    case "hype":
      return {
        label: "HYPE",
        badgeClass: "bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/40",
      };
    case "lofi":
      return {
        label: "LO-FI",
        badgeClass: "bg-[#00f0ff]/15 text-[#00f0ff] border-[#00f0ff]/40",
      };
    case "romance":
      return {
        label: "GROOVE",
        badgeClass: "bg-[#ffb800]/15 text-[#ffb800] border-[#ffb800]/40",
      };
    case "galau":
      return {
        label: "FEELS",
        badgeClass: "bg-[#ff3366]/15 text-[#ff8aa6] border-[#ff3366]/40",
      };
    default:
      return null;
  }
}

export function getPlaylistAccentStyle(accent: OfficePlaylistAccent): {
  chip: string;
  border: string;
  iconBox: string;
  hex: string;
} {
  switch (accent) {
    case "cyan":
      return {
        chip: "bg-[#00f0ff] text-[#090b10]",
        border: "border-[#00f0ff]/45 hover:border-[#00f0ff]",
        iconBox: "bg-[#00f0ff]/15 text-[#00f0ff] border-[#00f0ff]/40",
        hex: "#00f0ff",
      };
    case "amber":
      return {
        chip: "bg-[#ffb800] text-[#090b10]",
        border: "border-[#ffb800]/45 hover:border-[#ffb800]",
        iconBox: "bg-[#ffb800]/15 text-[#ffb800] border-[#ffb800]/40",
        hex: "#ffb800",
      };
    case "coral":
      return {
        chip: "bg-[#ff3366] text-white",
        border: "border-[#ff3366]/45 hover:border-[#ff3366]",
        iconBox: "bg-[#ff3366]/15 text-[#ff8aa6] border-[#ff3366]/40",
        hex: "#ff3366",
      };
    case "lime":
    default:
      return {
        chip: "bg-[#d4ff00] text-[#090b10]",
        border: "border-[#d4ff00]/45 hover:border-[#d4ff00]",
        iconBox: "bg-[#d4ff00]/15 text-[#d4ff00] border-[#d4ff00]/40",
        hex: "#d4ff00",
      };
  }
}

export function useOfficeLibrary() {
  const customPlaylists = computed<OfficePlaylistDetail[]>(() => jukeboxClient.customPlaylists.value);
  const autoMixes = computed<OfficePlaylistDetail[]>(() => jukeboxClient.autoMixes.value);
  const allPlaylists = computed<OfficePlaylistDetail[]>(() => [
    ...customPlaylists.value,
    ...autoMixes.value,
  ]);
  const autoDjPlaylistId = computed<string | null>(
    () => jukeboxClient.state.value?.autoDjPlaylistId ?? null
  );
  const autoDjPlaylistName = computed<string | null>(
    () => jukeboxClient.state.value?.autoDjPlaylistName ?? null
  );

  async function refreshPlaylists() {
    isLoadingPlaylists.value = true;
    try {
      const res = await getOfficePlaylists();
      if (res.customPlaylists) jukeboxClient.customPlaylists.value = res.customPlaylists;
      if (res.autoMixes) jukeboxClient.autoMixes.value = res.autoMixes;
    } catch (err) {
      console.warn("[library] refreshPlaylists error:", err);
    } finally {
      isLoadingPlaylists.value = false;
    }
  }

  async function refreshRoomFavorites() {
    try {
      const res = await getFavorites(jukeboxClient.clientId.value || undefined);
      if (res.room) jukeboxClient.roomFavorites.value = res.room;
    } catch (err) {
      console.warn("[library] refreshRoomFavorites error:", err);
    }
  }

  async function refreshRecents(options?: {
    scope?: "room" | "mine";
    query?: string;
    limit?: number;
  }) {
    const scope = options?.scope || "room";
    isLoadingRecents.value = true;
    try {
      const list = await getRecentTracks({
        scope,
        clientId: scope === "mine" ? jukeboxClient.clientId.value : undefined,
        query: options?.query,
        limit: options?.limit ?? 40,
      });
      if (scope === "mine") {
        myRecents.value = list;
      } else {
        roomRecents.value = list;
      }
    } catch (err) {
      console.warn("[library] refreshRecents error:", err);
    } finally {
      isLoadingRecents.value = false;
    }
  }

  return {
    customPlaylists,
    autoMixes,
    allPlaylists,
    autoDjPlaylistId,
    autoDjPlaylistName,
    roomRecents,
    myRecents,
    isLoadingRecents,
    isLoadingPlaylists,
    refreshPlaylists,
    refreshRoomFavorites,
    refreshRecents,
    formatDuration: formatTrackDuration,
    formatRelativeTime,
    getMoodBadge,
    getPlaylistAccentStyle,
  };
}
