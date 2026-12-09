import type { AudioProvider, CatalogPlaylistInfo, SearchResult } from "../types.ts";
import { getYtDlpPrefix } from "../stream/resolver.ts";
import { getYTMusic } from "./index.ts";

export type ParsedCatalogInput =
  | { kind: "text"; query: string }
  | { kind: "youtube_video"; videoId: string; url: string }
  | {
      kind: "youtube_watch_with_list";
      videoId: string;
      playlistId: string;
      videoUrl: string;
      playlistUrl: string;
    }
  | { kind: "youtube_playlist"; playlistId: string; url: string }
  | { kind: "soundcloud_track"; url: string }
  | { kind: "soundcloud_playlist"; url: string };

export interface ResolvedPlaylistData {
  playlist: CatalogPlaylistInfo;
  tracks: SearchResult[];
}

interface CachedPlaylistEntry {
  timestamp: number;
  data: ResolvedPlaylistData;
}

const PLAYLIST_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_PLAYLIST_CACHE_SIZE = 50;
const playlistCache = new Map<string, CachedPlaylistEntry>();

export function clearCatalogPlaylistCache() {
  playlistCache.clear();
}

function isValidYouTubeVideoId(id: string | null | undefined): id is string {
  return Boolean(id && /^[a-zA-Z0-9_-]{11}$/.test(id));
}

function isValidYouTubePlaylistId(id: string | null | undefined): id is string {
  return Boolean(id && /^[a-zA-Z0-9_-]{10,}$/.test(id));
}

/**
 * Classifies a Catalog search box input as plain text, a single track URL,
 * a watch URL with an attached playlist, or a playlist/set URL.
 */
export function parseCatalogInput(rawInput: string): ParsedCatalogInput {
  const trimmed = (rawInput || "").trim();
  if (!trimmed) return { kind: "text", query: "" };

  // Raw playlist ID pasted directly (strict prefixes so normal words aren't hijacked)
  if (/^(?:PL[a-zA-Z0-9_-]{14,}|RDCLAK5uy_[a-zA-Z0-9_-]{20,}|OLAK5uy_[a-zA-Z0-9_-]{20,})$/.test(trimmed)) {
    return {
      kind: "youtube_playlist",
      playlistId: trimmed,
      url: `https://www.youtube.com/playlist?list=${trimmed}`,
    };
  }

  // Raw 11-char YouTube video ID? Keep text unless it's an actual URL,
  // because 11-letter words/titles could match. Only parse URLs below.
  if (!/^https?:\/\//i.test(trimmed)) {
    return { kind: "text", query: trimmed };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return { kind: "text", query: trimmed };
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  const pathname = parsedUrl.pathname.replace(/\/+$/, "");

  // YouTube / YouTube Music / youtu.be
  if (host === "youtu.be") {
    const seg = pathname.split("/").filter(Boolean)[0] || "";
    const listParam = parsedUrl.searchParams.get("list");
    if (isValidYouTubeVideoId(seg)) {
      if (isValidYouTubePlaylistId(listParam)) {
        return {
          kind: "youtube_watch_with_list",
          videoId: seg,
          playlistId: listParam,
          videoUrl: `https://www.youtube.com/watch?v=${seg}`,
          playlistUrl: `https://www.youtube.com/playlist?list=${listParam}`,
        };
      }
      return {
        kind: "youtube_video",
        videoId: seg,
        url: `https://www.youtube.com/watch?v=${seg}`,
      };
    }
  }

  if (host === "youtube.com" || host === "music.youtube.com") {
    const listParam = parsedUrl.searchParams.get("list");
    const vParam = parsedUrl.searchParams.get("v");

    if (pathname === "/playlist" && isValidYouTubePlaylistId(listParam)) {
      return {
        kind: "youtube_playlist",
        playlistId: listParam,
        url: `https://www.youtube.com/playlist?list=${listParam}`,
      };
    }

    if (pathname === "/watch" && isValidYouTubeVideoId(vParam)) {
      if (isValidYouTubePlaylistId(listParam)) {
        return {
          kind: "youtube_watch_with_list",
          videoId: vParam,
          playlistId: listParam,
          videoUrl: `https://www.youtube.com/watch?v=${vParam}`,
          playlistUrl: `https://www.youtube.com/playlist?list=${listParam}`,
        };
      }
      return {
        kind: "youtube_video",
        videoId: vParam,
        url: `https://www.youtube.com/watch?v=${vParam}`,
      };
    }

    const pathMatch = pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]{11})$/);
    if (pathMatch && isValidYouTubeVideoId(pathMatch[1])) {
      return {
        kind: "youtube_video",
        videoId: pathMatch[1],
        url: `https://www.youtube.com/watch?v=${pathMatch[1]}`,
      };
    }

    if (isValidYouTubePlaylistId(listParam)) {
      return {
        kind: "youtube_playlist",
        playlistId: listParam,
        url: `https://www.youtube.com/playlist?list=${listParam}`,
      };
    }
  }

  // SoundCloud
  if (host === "soundcloud.com" || host === "on.soundcloud.com") {
    const segments = pathname.split("/").filter(Boolean);
    if (segments.length >= 3 && segments[1] === "sets") {
      return { kind: "soundcloud_playlist", url: trimmed };
    }
    if (
      host === "on.soundcloud.com" ||
      (segments.length >= 2 && !["discover", "search", "charts", "stream", "you", "upload"].includes(segments[0]))
    ) {
      return { kind: "soundcloud_track", url: trimmed };
    }
  }

  return { kind: "text", query: trimmed };
}

function pickBestThumbnail(thumbs: any, fallbackVideoId?: string): string {
  if (typeof thumbs === "string" && thumbs.trim()) return thumbs.trim();
  if (Array.isArray(thumbs) && thumbs.length > 0) {
    let best = thumbs[0];
    for (const t of thumbs) {
      if ((t?.width ?? 0) * (t?.height ?? 0) > (best?.width ?? 0) * (best?.height ?? 0)) {
        best = t;
      }
    }
    if (best?.url) return best.url;
  }
  if (fallbackVideoId && isValidYouTubeVideoId(fallbackVideoId)) {
    return `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg`;
  }
  return "";
}

function cleanArtistName(raw: string): string {
  return raw.replace(/\s*-\s*Topic$/i, "").trim();
}

export function normalizeYtDlpEntry(entry: any, provider: AudioProvider): SearchResult | null {
  if (!entry || typeof entry !== "object") return null;

  const rawTitle = typeof entry.title === "string" ? entry.title.trim() : "";
  if (
    !rawTitle ||
    rawTitle === "[Deleted video]" ||
    rawTitle === "[Private video]" ||
    rawTitle === "[Unavailable video]"
  ) {
    return null;
  }

  const rawId = typeof entry.id === "string" || typeof entry.id === "number" ? String(entry.id).trim() : "";
  if (!rawId) return null;

  const id = provider === "sc" ? (rawId.startsWith("sc:") ? rawId : `sc:${rawId}`) : rawId;
  const permalink =
    provider === "sc"
      ? entry.webpage_url || entry.url || undefined
      : undefined;

  let artist =
    (typeof entry.artist === "string" && entry.artist) ||
    (typeof entry.uploader === "string" && entry.uploader) ||
    (typeof entry.channel === "string" && entry.channel) ||
    (typeof entry.creator === "string" && entry.creator) ||
    "";
  artist = cleanArtistName(artist);

  if ((!artist || artist === "NA") && rawTitle.includes(" - ")) {
    const parts = rawTitle.split(" - ");
    if (parts.length >= 2 && parts[0].trim().length > 1) {
      artist = parts[0].trim();
    }
  }

  const duration =
    typeof entry.duration === "number" && Number.isFinite(entry.duration) && entry.duration > 0
      ? Math.round(entry.duration)
      : 0;

  const thumbnail =
    pickBestThumbnail(entry.thumbnail || entry.thumbnails, provider === "yt" ? rawId : undefined) ||
    "";

  return {
    id,
    provider,
    ...(permalink ? { permalink } : {}),
    title: rawTitle,
    artist: artist || "Unknown Artist",
    thumbnail,
    duration,
  };
}

async function runYtDlpJson(args: string[], timeoutMs = 12000, signal?: AbortSignal): Promise<any | null> {
  if (signal?.aborted) return null;
  const prefix = await getYtDlpPrefix();
  if (!prefix) return null;

  let timedOut = false;
  const proc = Bun.spawn([...prefix, ...args], {
    stdout: "pipe",
    stderr: "ignore",
  });

  const killProc = () => {
    try {
      proc.kill();
    } catch {}
  };

  const timer = setTimeout(() => {
    timedOut = true;
    killProc();
  }, timeoutMs);

  const onAbort = () => killProc();
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const text = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    if (timedOut || signal?.aborted || exitCode !== 0 || !text.trim()) {
      return null;
    }
    return JSON.parse(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function resolveSingleTrackByUrl(
  parsed: Extract<ParsedCatalogInput, { kind: "youtube_video" | "youtube_watch_with_list" | "soundcloud_track" }>,
  signal?: AbortSignal
): Promise<SearchResult | null> {
  if (signal?.aborted) return null;

  if (parsed.kind === "youtube_video" || parsed.kind === "youtube_watch_with_list") {
    try {
      const yt = await getYTMusic();
      const song = await yt.getSong(parsed.videoId);
      if (song && song.videoId) {
        return {
          id: song.videoId,
          provider: "yt",
          title: song.name || "(untitled)",
          artist: cleanArtistName(song.artist?.name || "") || "Unknown Artist",
          thumbnail: pickBestThumbnail(song.thumbnails, song.videoId),
          duration: typeof song.duration === "number" ? song.duration : 0,
        };
      }
    } catch {
      // Fallback to yt-dlp for regular/non-music YouTube videos
    }

    const url = parsed.kind === "youtube_video" ? parsed.url : parsed.videoUrl;
    const json = await runYtDlpJson(
      ["--dump-single-json", "--no-playlist", "--no-warnings", url],
      10000,
      signal
    );
    return normalizeYtDlpEntry(json, "yt");
  }

  // SoundCloud single track
  const json = await runYtDlpJson(
    ["--dump-single-json", "--no-playlist", "--no-warnings", parsed.url],
    10000,
    signal
  );
  return normalizeYtDlpEntry(json, "sc");
}

function getCacheKey(urlOrId: string, maxTracks: number): string {
  return `${urlOrId.trim()}::${maxTracks}`;
}

export async function resolvePlaylistTracks(
  urlOrId: string,
  options: { maxTracks?: number; forceRefresh?: boolean; signal?: AbortSignal } = {}
): Promise<ResolvedPlaylistData | null> {
  const maxTracks = Math.max(1, Math.min(100, options.maxTracks ?? 50));
  const trimmed = (urlOrId || "").trim();
  if (!trimmed || options.signal?.aborted) return null;

  const parsed = parseCatalogInput(trimmed);
  let targetUrl = trimmed;
  let playlistId = trimmed;
  let source: AudioProvider = "yt";

  if (parsed.kind === "youtube_playlist") {
    playlistId = parsed.playlistId;
    targetUrl = parsed.url;
    source = "yt";
  } else if (parsed.kind === "youtube_watch_with_list") {
    playlistId = parsed.playlistId;
    targetUrl = parsed.playlistUrl;
    source = "yt";
  } else if (parsed.kind === "soundcloud_playlist") {
    playlistId = trimmed;
    targetUrl = parsed.url;
    source = "sc";
  } else if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) {
    playlistId = trimmed;
    targetUrl = `https://www.youtube.com/playlist?list=${trimmed}`;
    source = "yt";
  }

  const cacheKey = getCacheKey(playlistId, maxTracks);
  if (!options.forceRefresh) {
    const cached = playlistCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < PLAYLIST_CACHE_TTL_MS) {
      playlistCache.delete(cacheKey);
      playlistCache.set(cacheKey, cached);
      return cached.data;
    }
  }

  // Fast path via ytmusic-api ONLY for standard user playlists (PL...)
  if (source === "yt" && playlistId.startsWith("PL")) {
    try {
      const yt = await getYTMusic();
      const [meta, videos] = await Promise.all([
        yt.getPlaylist(playlistId).catch(() => null),
        Promise.race([
          yt.getPlaylistVideos(playlistId),
          new Promise<any[]>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
        ]),
      ]);

      if (Array.isArray(videos) && videos.length > 0) {
        const tracks: SearchResult[] = [];
        const seen = new Set<string>();
        for (const v of videos) {
          if (tracks.length >= maxTracks) break;
          if (!v?.videoId || seen.has(v.videoId)) continue;
          seen.add(v.videoId);
          const artist = cleanArtistName(
            (typeof v.artist === "object" ? v.artist?.name : v.artist) || ""
          );
          tracks.push({
            id: v.videoId,
            provider: "yt",
            title: v.name || "(untitled)",
            artist: artist || "Unknown Artist",
            thumbnail: pickBestThumbnail(v.thumbnails, v.videoId),
            duration: typeof v.duration === "number" ? v.duration : 0,
          });
        }

        if (tracks.length > 0) {
          const data: ResolvedPlaylistData = {
            playlist: {
              id: playlistId,
              title: meta?.name || "YouTube Playlist",
              author: meta?.artist?.name || undefined,
              trackCount: tracks.length,
              source: "yt",
            },
            tracks,
          };
          setPlaylistCache(cacheKey, data);
          return data;
        }
      }
    } catch {
      // Fall through to yt-dlp universal extractor
    }
  }

  if (options.signal?.aborted) return null;

  // Universal path: yt-dlp --flat-playlist handles YT official playlists (RDCLAK5uy_...),
  // Mixes (RD...), Albums (OLAK5uy_...), fallback PL..., and SoundCloud sets
  const json = await runYtDlpJson(
    [
      "--flat-playlist",
      "--dump-single-json",
      "--no-warnings",
      "--playlist-end",
      String(maxTracks),
      targetUrl,
    ],
    14000,
    options.signal
  );

  if (!json || !Array.isArray(json.entries) || json.entries.length === 0) {
    return null;
  }

  const tracks: SearchResult[] = [];
  const seen = new Set<string>();
  for (const entry of json.entries) {
    if (tracks.length >= maxTracks) break;
    const normalized = normalizeYtDlpEntry(entry, source);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    tracks.push(normalized);
  }

  if (tracks.length === 0) return null;

  const data: ResolvedPlaylistData = {
    playlist: {
      id: playlistId,
      title:
        (typeof json.title === "string" && json.title.trim()) ||
        (source === "sc" ? "SoundCloud Playlist" : "YouTube Playlist"),
      author:
        cleanArtistName(
          (typeof json.uploader === "string" && json.uploader) ||
            (typeof json.channel === "string" && json.channel) ||
            ""
        ) || undefined,
      trackCount: tracks.length,
      source,
    },
    tracks,
  };

  setPlaylistCache(cacheKey, data);
  return data;
}

function setPlaylistCache(key: string, data: ResolvedPlaylistData) {
  if (playlistCache.has(key)) {
    playlistCache.delete(key);
  } else if (playlistCache.size >= MAX_PLAYLIST_CACHE_SIZE) {
    const oldest = playlistCache.keys().next().value;
    if (oldest) playlistCache.delete(oldest);
  }
  playlistCache.set(key, { timestamp: Date.now(), data });
}
