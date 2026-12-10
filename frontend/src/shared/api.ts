import type {
  ArcadeGameType,
  ArcadeHallEntry,
  ArcadeRecentMatch,
  AudioProvider,
  AutoMixGenerateMode,
  AutoMixSeedConfig,
  CatalogResolveResponse,
  ChangelogEntry,
  ChatGifMetadata,
  ChatMessage,
  FavoriteTrack,
  GifSearchResponse,
  LyricsData,
  OfficePlaylistAccent,
  OfficePlaylistDetail,
  OfficeStatsSummary,
  RecentTrackResult,
  RoomFavoriteTrack,
  SearchFilterProvider,
  SearchResult,
  StatsScope,
  StatsTimeframe,
  TopTrackResult,
  TrackMood,
  WrappedStoryPayload,
} from "./types.ts";

export interface WhoamiResponse {
  lanIp: string;
  port: string;
  publicUrl?: string | null;
  tunnelMode?: string;
  allowRemoteAudio?: boolean;
}

export async function whoami(): Promise<WhoamiResponse> {
  const res = await fetch("/api/whoami");
  if (!res.ok) throw new Error(`whoami failed: ${res.statusText}`);
  return await res.json();
}

export interface ServerVersionInfo {
  version: string;
  buildId: string;
  bootId: string;
  latestRelease?: ChangelogEntry | null;
}

export async function getServerVersion(): Promise<ServerVersionInfo> {
  const res = await fetch("/api/version", { cache: "no-store" });
  if (!res.ok) throw new Error(`getServerVersion failed: ${res.statusText}`);
  return await res.json();
}

export async function getChangelog(): Promise<{
  currentVersion: string;
  buildId: string;
  releases: ChangelogEntry[];
}> {
  const res = await fetch("/api/changelog", { cache: "no-store" });
  if (!res.ok) throw new Error(`getChangelog failed: ${res.statusText}`);
  return await res.json();
}

export async function getTopTracks(limit: number = 30): Promise<TopTrackResult[]> {
  const res = await fetch(`/api/tracks/top?limit=${limit}`);
  if (!res.ok) throw new Error(`getTopTracks failed: ${res.statusText}`);
  return await res.json();
}

export async function getRecentTracks(
  clientIdOrOptions?:
    | string
    | { clientId?: string; scope?: "room" | "mine"; query?: string; limit?: number },
  limitArg: number = 40
): Promise<RecentTrackResult[]> {
  const opts =
    typeof clientIdOrOptions === "object" && clientIdOrOptions !== null
      ? clientIdOrOptions
      : { clientId: clientIdOrOptions, limit: limitArg };

  const params = new URLSearchParams();
  if (opts.scope) params.set("scope", opts.scope);
  if (opts.clientId) params.set("clientId", opts.clientId);
  if (opts.query?.trim()) params.set("q", opts.query.trim());
  params.set("limit", String(opts.limit ?? limitArg));

  const res = await fetch(`/api/tracks/recent?${params.toString()}`);
  if (!res.ok) throw new Error(`getRecentTracks failed: ${res.statusText}`);
  return await res.json();
}

export async function getFavorites(
  clientId?: string
): Promise<{ personal: FavoriteTrack[]; room: RoomFavoriteTrack[] }> {
  const qs = clientId ? `?clientId=${encodeURIComponent(clientId)}` : "";
  const res = await fetch(`/api/favorites${qs}`);
  if (!res.ok) return { personal: [], room: [] };
  return await res.json();
}

export async function getOfficePlaylists(): Promise<{
  customPlaylists: OfficePlaylistDetail[];
  autoMixes: OfficePlaylistDetail[];
}> {
  const res = await fetch("/api/playlists");
  if (!res.ok) return { customPlaylists: [], autoMixes: [] };
  return await res.json();
}

export async function generateAutoMix(payload: {
  mode: AutoMixGenerateMode;
  query?: string;
  mood?: TrackMood;
  seedTrackId?: string;
  seedTitle?: string;
  seedArtist?: string;
  clientId?: string;
  targetCount?: number;
}): Promise<{
  name: string;
  description: string;
  icon: string;
  accentColor: OfficePlaylistAccent;
  autoSeed: AutoMixSeedConfig;
  tracks: SearchResult[];
}> {
  const res = await fetch("/api/playlists/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Failed to generate mix" }));
    throw new Error(err.error || "Failed to generate mix");
  }
  return await res.json();
}

export async function getRelatedTracks(
  videoId?: string,
  artist?: string,
  signal?: AbortSignal
): Promise<SearchResult[]> {
  const params = new URLSearchParams();
  if (videoId) params.set("videoId", videoId);
  if (artist) params.set("artist", artist);
  const res = await fetch(`/api/tracks/related?${params.toString()}`, { signal });
  if (!res.ok) return [];
  return await res.json();
}

export async function searchTracks(query: string, provider?: SearchFilterProvider | AudioProvider, signal?: AbortSignal): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: query });
  if (provider) params.set("p", provider);

  const res = await fetch(`/api/search?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`search failed: ${res.statusText}`);
  return await res.json();
}

export async function resolveCatalogQuery(
  query: string,
  provider?: SearchFilterProvider | AudioProvider,
  signal?: AbortSignal
): Promise<CatalogResolveResponse> {
  const params = new URLSearchParams({ q: query });
  if (provider) params.set("p", provider);

  const res = await fetch(`/api/catalog/resolve?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`catalog resolve failed: ${res.statusText}`);
  return await res.json();
}

export async function fetchLyrics(
  title: string,
  artist: string,
  options?: { duration?: number; videoId?: string },
  signal?: AbortSignal
): Promise<LyricsData> {
  const params = new URLSearchParams({ title, artist });
  if (options?.duration && options.duration > 0) {
    params.set("duration", Math.round(options.duration).toString());
  }
  if (options?.videoId) {
    params.set("videoId", options.videoId);
  }
  const res = await fetch(`/api/lyrics?${params.toString()}`, { signal });
  if (!res.ok) return { synced: false, instrumental: false, lines: [] };
  return await res.json();
}

export function getStreamUrl(id: string, provider: AudioProvider, permalink?: string): string {
  let url = `/api/stream/${encodeURIComponent(id)}?p=${encodeURIComponent(provider)}`;
  if (permalink) {
    url += `&permalink=${encodeURIComponent(permalink)}`;
  }
  return url;
}

// --- Rhythm Game API Helpers ---

export async function fetchBeatmap(
  trackId: string,
  difficulty: "easy" | "normal" | "hard" = "normal",
  duration?: number
): Promise<import("./types.ts").RhythmBeatmap> {
  const params = new URLSearchParams({ difficulty });
  if (duration && duration > 0) {
    params.set("duration", duration.toString());
  }
  const res = await fetch(`/api/rhythm/beatmap/${encodeURIComponent(trackId)}?${params.toString()}`);
  if (!res.ok) throw new Error(`Failed to load beatmap: ${res.statusText}`);
  return await res.json();
}

export async function fetchTrackLeaderboard(
  trackId: string,
  limit: number = 10
): Promise<import("./types.ts").RhythmScoreEntry[]> {
  const res = await fetch(`/api/rhythm/leaderboard/${encodeURIComponent(trackId)}?limit=${limit}`);
  if (!res.ok) return [];
  return await res.json();
}

export async function fetchAllRankedSongs(
  searchQuery: string = "",
  limit: number = 50
): Promise<import("./types.ts").RankedSongSummary[]> {
  const params = new URLSearchParams({ limit: limit.toString() });
  if (searchQuery.trim()) {
    params.set("q", searchQuery.trim());
  }
  const res = await fetch(`/api/rhythm/leaderboard/songs?${params.toString()}`);
  if (!res.ok) return [];
  return await res.json();
}

export async function fetchGlobalRankings(
  limit: number = 20
): Promise<import("./types.ts").GlobalUserRanking[]> {
  const res = await fetch(`/api/rhythm/leaderboard/global?limit=${limit}`);
  if (!res.ok) return [];
  return await res.json();
}

export async function submitRhythmScore(
  data: import("./types.ts").RhythmScoreSubmission
): Promise<{ success: boolean; entry: import("./types.ts").RhythmScoreEntry; isNewRecord: boolean }> {
  const res = await fetch("/api/rhythm/score", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Submission failed" }));
    throw new Error(err.error || "Failed to submit score");
  }
  return await res.json();
}

export async function getYouTubeAuthStatus(): Promise<import("./types.ts").YouTubeCookieStatus> {
  const res = await fetch("/api/auth/youtube/status");
  if (!res.ok) return { hasCookies: false, isLoggedIn: false, loginInProgress: false };
  return await res.json();
}

export async function startYouTubeLogin(): Promise<{ success: boolean; message: string }> {
  const res = await fetch("/api/auth/youtube/start-login", { method: "POST" });
  return await res.json();
}

export async function cancelYouTubeLogin(): Promise<{ success: boolean }> {
  const res = await fetch("/api/auth/youtube/cancel-login", { method: "POST" });
  return await res.json();
}

export async function deleteYouTubeCookies(): Promise<{ success: boolean }> {
  const res = await fetch("/api/auth/youtube/cookies", { method: "DELETE" });
  return await res.json();
}

export async function getChatHistory(params: {
  before?: number;
  limit?: number;
  category?: string;
} = {}): Promise<{ messages: ChatMessage[]; hasMore: boolean }> {
  const searchParams = new URLSearchParams();
  if (params.before) searchParams.set("before", String(params.before));
  if (params.limit) searchParams.set("limit", String(params.limit));
  if (params.category && params.category !== "all") searchParams.set("category", params.category);

  const qs = searchParams.toString();
  const res = await fetch(`/api/chat/history${qs ? `?${qs}` : ""}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch chat history: ${res.statusText}`);
  }
  return await res.json();
}

export async function searchGifs(params: {
  q?: string;
  source?: "all" | "room" | "external";
  limit?: number;
  offset?: number;
} = {}): Promise<GifSearchResponse> {
  const searchParams = new URLSearchParams();
  if (params.q) searchParams.set("q", params.q);
  if (params.source) searchParams.set("source", params.source);
  if (params.limit) searchParams.set("limit", String(params.limit));
  if (typeof params.offset === "number" && params.offset > 0) {
    searchParams.set("offset", String(params.offset));
  }

  const qs = searchParams.toString();
  const res = await fetch(`/api/gifs/search${qs ? `?${qs}` : ""}`);
  if (!res.ok) {
    throw new Error(`Failed to search GIFs: ${res.statusText}`);
  }
  return await res.json();
}

export async function resolveGifUrl(
  url: string,
  title?: string
): Promise<{ ok: boolean; gif?: ChatGifMetadata; error?: string }> {
  const res = await fetch("/api/gifs/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, title }),
  });
  return await res.json();
}

export async function deleteRoomGif(id: number, token?: string): Promise<{ success: boolean }> {
  const qs = token ? `?token=${encodeURIComponent(token)}` : "";
  const res = await fetch(`/api/gifs/room/${id}${qs}`, {
    method: "DELETE",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) return { success: false };
  return await res.json();
}

export async function getOfficeStats(params: {
  timeframe?: StatsTimeframe;
  scope?: StatsScope;
  clientId?: string;
  includeRhythm?: boolean;
} = {}): Promise<OfficeStatsSummary> {
  const qs = new URLSearchParams();
  if (params.timeframe) qs.set("timeframe", params.timeframe);
  if (params.scope) qs.set("scope", params.scope);
  if (params.clientId) qs.set("clientId", params.clientId);
  if (params.includeRhythm) qs.set("includeRhythm", "true");
  const res = await fetch(`/api/stats/summary?${qs.toString()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`getOfficeStats failed: ${res.statusText}`);
  return await res.json();
}

export async function getOfficeWrapped(params: {
  timeframe?: StatsTimeframe;
  scope?: StatsScope;
  clientId?: string;
  includeRhythm?: boolean;
} = {}): Promise<WrappedStoryPayload> {
  const qs = new URLSearchParams();
  if (params.timeframe) qs.set("timeframe", params.timeframe);
  if (params.scope) qs.set("scope", params.scope);
  if (params.clientId) qs.set("clientId", params.clientId);
  if (params.includeRhythm) qs.set("includeRhythm", "true");
  const res = await fetch(`/api/stats/wrapped?${qs.toString()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`getOfficeWrapped failed: ${res.statusText}`);
  return await res.json();
}

export async function getArcadeLeaderboard(params: {
  timeframe?: StatsTimeframe;
  game?: "all" | ArcadeGameType;
  limit?: number;
  includeRhythm?: boolean;
} = {}): Promise<{
  timeframe: StatsTimeframe;
  periodLabel: string;
  game: "all" | ArcadeGameType;
  rankings: ArcadeHallEntry[];
  recentMatches: ArcadeRecentMatch[];
}> {
  const qs = new URLSearchParams();
  if (params.timeframe) qs.set("timeframe", params.timeframe);
  if (params.game) qs.set("game", params.game);
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.includeRhythm) qs.set("includeRhythm", "true");
  const res = await fetch(`/api/arcade/leaderboard?${qs.toString()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`getArcadeLeaderboard failed: ${res.statusText}`);
  return await res.json();
}
