import { computed, ref } from "vue";
import type { FavoriteTrack, RoomFavoriteTrack, SearchResult } from "./types.ts";
import { jukeboxClient } from "./ws.ts";

const FAVORITES_KEY = "jukebox_favorites";
const RECENTS_KEY = "jukebox_user_recents";
const MAX_LOCAL_RECENTS = 40;

function loadStoredList(key: string): SearchResult[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveStoredList(key: string, list: SearchResult[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch (e) {
    console.warn(`[storage] Failed to save ${key}:`, e);
  }
}

// Global reactive singletons so all components share the exact same favorites state
const favorites = ref<SearchResult[]>(loadStoredList(FAVORITES_KEY));
const userRecents = ref<SearchResult[]>(loadStoredList(RECENTS_KEY));

// Wire WebSocket sync once at module scope
let listenersBound = false;
function ensureSyncListeners() {
  if (listenersBound) return;
  listenersBound = true;

  jukeboxClient.onWelcome(() => {
    jukeboxClient.syncFavorites(favorites.value);
  });

  jukeboxClient.onFavoritesSynced((personal?: FavoriteTrack[]) => {
    if (!Array.isArray(personal) || personal.length === 0) return;
    const existingIds = new Set(favorites.value.map((t) => t.id));
    let changed = false;
    const merged = [...favorites.value];
    for (const srv of personal) {
      if (!srv?.id || existingIds.has(srv.id)) continue;
      existingIds.add(srv.id);
      merged.push({
        id: srv.id,
        provider: srv.provider,
        permalink: srv.permalink,
        title: srv.title,
        artist: srv.artist,
        thumbnail: srv.thumbnail || "",
        duration: srv.duration || 0,
      });
      changed = true;
    }
    if (changed) {
      favorites.value = merged;
      saveStoredList(FAVORITES_KEY, merged);
    }
  });
}

ensureSyncListeners();

export function useFavorites() {
  const roomFavorites = computed<RoomFavoriteTrack[]>(() => jukeboxClient.roomFavorites.value);

  const roomStarMap = computed(() => {
    const map = new Map<string, number>();
    for (const item of roomFavorites.value) {
      map.set(item.id, item.starCount);
    }
    return map;
  });

  function isFavorite(trackId: string): boolean {
    return favorites.value.some((t) => t.id === trackId);
  }

  function getRoomStarCount(trackId: string): number {
    return roomStarMap.value.get(trackId) ?? 0;
  }

  function toggleFavorite(track: SearchResult): boolean {
    const idx = favorites.value.findIndex((t) => t.id === track.id);
    if (idx !== -1) {
      favorites.value.splice(idx, 1);
      saveStoredList(FAVORITES_KEY, favorites.value);
      jukeboxClient.toggleServerFavorite(track, false);
      return false;
    } else {
      // Clean clone without ephemeral fields
      const cleanTrack: SearchResult = {
        id: track.id,
        provider: track.provider,
        permalink: track.permalink,
        title: track.title,
        artist: track.artist,
        thumbnail: track.thumbnail || "",
        duration: track.duration || 0,
      };
      favorites.value.unshift(cleanTrack);
      saveStoredList(FAVORITES_KEY, favorites.value);
      jukeboxClient.toggleServerFavorite(cleanTrack, true);
      return true;
    }
  }

  function recordUserRecent(track: SearchResult) {
    const filtered = userRecents.value.filter((t) => t.id !== track.id);
    filtered.unshift({
      id: track.id,
      provider: track.provider,
      permalink: track.permalink,
      title: track.title,
      artist: track.artist,
      thumbnail: track.thumbnail || "",
      duration: track.duration || 0,
    });
    if (filtered.length > MAX_LOCAL_RECENTS) {
      filtered.length = MAX_LOCAL_RECENTS;
    }
    userRecents.value = filtered;
    saveStoredList(RECENTS_KEY, filtered);
  }

  return {
    favorites,
    userRecents,
    roomFavorites,
    isFavorite,
    getRoomStarCount,
    toggleFavorite,
    recordUserRecent,
  };
}
