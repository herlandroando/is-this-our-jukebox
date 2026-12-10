import { Hono } from "hono";
import { cors } from "hono/cors";
import { EventEmitter } from "node:events";

// Increase default EventEmitter max listeners limit for pooled TLS/HTTP keep-alive sockets during audio chunk streaming
EventEmitter.defaultMaxListeners = 100;
import { getAdminToken, getServerBootId, verifyAdminToken } from "./adminToken.ts";
import { APP_VERSION, BUILD_ID, CHANGELOG_ENTRIES } from "./embedded.ts";
import { getLanIPv4 } from "./lan.ts";
import { openBrowser } from "./openBrowser.ts";
import { searchTracks, getRelatedTracks, resolveCatalogQuery } from "./search/index.ts";
import { resolveStreamUrl, invalidateStreamCache, clearAllStreamCache } from "./stream/resolver.ts";
import { memoryBufferManager } from "./stream/memoryBuffer.ts";
import { getStaticMap } from "./static.ts";
import { wsHub, type WsUserData } from "./ws/server.ts";
import { queueStore } from "./queue/store.ts";
import { getLyrics } from "./lyrics/index.ts";
import { jukeboxDb } from "./db.ts";
import { autoMixService } from "./playlists/autoMixService.ts";
import { searchGifs, resolveGifUrl } from "./gifs/index.ts";
import { statsService, sanitizeScope, sanitizeTimeframe } from "./stats/statsService.ts";
import { chatMediaStore } from "./chat/mediaStore.ts";
import { generateBeatmap } from "./rhythm/beatDetector.ts";
import { triviaGameManager } from "./trivia/gameManager.ts";
import { previewPlaylist } from "./trivia/playlistService.ts";
import { lyricBombGameManager } from "./lyricbomb/gameManager.ts";
import { getVerifiedLyricBombPresets } from "./lyricbomb/songCatalog.ts";
import { prepareLyricBombSong } from "./lyricbomb/songValidator.ts";
import type { AudioProvider, SearchFilterProvider } from "./types.ts";
import type { RhythmScoreSubmission } from "./rhythm/types.ts";
import {
  getYouTubeCookieStatus,
  startYouTubeLogin,
  cancelYouTubeLogin,
  deleteYouTubeCookies,
  isLoginInProgress,
  subscribeYouTubeStatus,
} from "./auth/youtubeLogin.ts";

const app = new Hono();

app.use("*", cors());

// Subscribe to YouTube cookie status changes and broadcast to all connected clients
subscribeYouTubeStatus((status) => {
  wsHub.broadcast({
    type: "youtubeAuthStatus",
    status,
  });
});

// YouTube Authentication & Cookie Management
app.get("/api/auth/youtube/status", (c) => {
  return c.json(getYouTubeCookieStatus());
});

app.post("/api/auth/youtube/start-login", async (c) => {
  try {
    const res = await startYouTubeLogin();
    return c.json(res);
  } catch (err: any) {
    return c.json({ success: false, message: err?.message || "Failed to start YouTube login" }, 500);
  }
});

app.post("/api/auth/youtube/cancel-login", (c) => {
  cancelYouTubeLogin();
  return c.json({ success: true });
});

app.delete("/api/auth/youtube/cookies", (c) => {
  const ok = deleteYouTubeCookies();
  clearAllStreamCache();
  return c.json({ success: ok });
});

app.get("/api/trivia/categories", (c) => {
  return c.json(triviaGameManager.getCategories());
});

app.get("/api/trivia/presets", (c) => {
  return c.json(triviaGameManager.getPresets());
});

app.post("/api/trivia/presets", async (c) => {
  try {
    const body = (await c.req.json()) as any;
    if (!body || !body.name) {
      return c.json({ error: "Category name is required" }, 400);
    }
    const id = body.id || `preset-${Date.now()}`;
    triviaGameManager.savePreset({
      ...body,
      id,
    });
    return c.json({ success: true, id });
  } catch (err: any) {
    return c.json({ error: err?.message || "Failed to save preset" }, 500);
  }
});

app.delete("/api/trivia/presets/:id", (c) => {
  const id = c.req.param("id");
  const ok = triviaGameManager.deletePreset(id);
  return c.json({ success: ok });
});

app.post("/api/trivia/presets/:id/sync", async (c) => {
  const id = c.req.param("id");
  const result = await triviaGameManager.syncPreset(id);
  return c.json(result);
});

app.post("/api/trivia/preview-playlist", async (c) => {
  try {
    const body = (await c.req.json()) as any;
    const url = body?.url;
    if (!url) return c.json({ valid: false, count: 0, sampleTracks: [] });
    const res = await previewPlaylist(url);
    return c.json(res);
  } catch (err) {
    return c.json({ valid: false, count: 0, sampleTracks: [] });
  }
});

// --- Lyric Bomb Game API ---
app.get("/api/lyricbomb/office-playlist", (c) => {
  return c.json(lyricBombGameManager.getOfficePlaylist());
});

app.get("/api/lyricbomb/presets", (c) => {
  const officeSongs = lyricBombGameManager.getOfficePlaylist();
  if (officeSongs.length > 0) {
    return c.json(officeSongs);
  }
  return c.json(getVerifiedLyricBombPresets());
});

app.get("/api/lyricbomb/search", async (c) => {
  const q = c.req.query("q") || "";
  if (!q.trim() || c.req.raw.signal?.aborted) {
    return c.json([]);
  }
  const rawResults = await searchTracks(q, "yt_music", c.req.raw.signal);
  return c.json(rawResults.slice(0, 10));
});

app.post("/api/lyricbomb/validate", async (c) => {
  try {
    const body = (await c.req.json()) as any;
    if (!body || !body.videoId || !body.title) {
      return c.json({ valid: false, reason: "Incomplete track data" }, 400);
    }
    const result = await prepareLyricBombSong({
      videoId: body.videoId,
      title: body.title,
      artist: body.artist || "Unknown Artist",
      duration: body.duration || 180,
      albumArt: body.albumArt,
    });
    return c.json(result);
  } catch (err: any) {
    return c.json({ valid: false, reason: err?.message || "Failed to validate song" }, 500);
  }
});

// API endpoints
app.get("/api/version", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({
    version: APP_VERSION,
    buildId: BUILD_ID,
    bootId: getServerBootId(),
    latestRelease: CHANGELOG_ENTRIES[0] ?? null,
  });
});

app.get("/api/changelog", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({
    currentVersion: APP_VERSION,
    buildId: BUILD_ID,
    releases: CHANGELOG_ENTRIES,
  });
});

app.get("/api/whoami", (c) => {
  const lanIp = getLanIPv4();
  const port = process.env.JUKEBOX_PORT || "3000";
  const publicUrl = queueStore.getPublicUrl();
  const tunnelMode = queueStore.getTunnelMode();
  const allowRemoteAudio = queueStore.getAllowRemoteAudio();
  return c.json({
    lanIp,
    port,
    publicUrl,
    tunnelMode,
    allowRemoteAudio,
  });
});

/**
 * Register or update dynamic public tunnel URL (e.g. from quick tunnel runner or reverse proxy)
 */
app.post("/api/tunnel/register", async (c) => {
  const token = c.req.header("Authorization")?.replace("Bearer ", "") || c.req.query("token");
  const cfIp = c.req.header("cf-connecting-ip");
  const forwardedFor = c.req.header("x-forwarded-for");
  const isRemote = Boolean(cfIp || forwardedFor);

  // If request originates remotely, require admin token verification
  if (isRemote && (!token || !verifyAdminToken(token))) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const body = (await c.req.json().catch(() => ({}))) as { url?: string; mode?: string };
  if (typeof body.url === "string" && body.url.trim()) {
    const cleanUrl = body.url.trim().replace(/\/+$/, "");
    const mode = body.mode || (cleanUrl.includes("trycloudflare.com") ? "quick" : "named");
    queueStore.setPublicUrl(cleanUrl, mode);
    console.log(`[tunnel] Registered dynamic public tunnel URL: ${cleanUrl} (${mode})`);
    return c.json({ success: true, publicUrl: cleanUrl, tunnelMode: mode });
  }

  return c.json({ error: "Invalid URL provided" }, 400);
});

app.get("/api/lyrics", async (c) => {
  const title = c.req.query("title") || "";
  const artist = c.req.query("artist") || "";
  const videoId = c.req.query("videoId") || c.req.query("v") || "";
  const duration = parseFloat(c.req.query("duration") || "0");
  if (!title.trim() && !videoId.trim()) {
    return c.json({ synced: false, instrumental: false, lines: [] });
  }
  const lyrics = await getLyrics(title, artist, { duration, videoId });
  return c.json(lyrics);
});

app.get("/api/tracks/top", (c) => {
  const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") || 30)));
  const topTracks = jukeboxDb.getTopTracks(limit);
  return c.json(topTracks);
});

// --- Chat & Activity Log History API ---
app.get("/api/chat/history", (c) => {
  const beforeId = c.req.query("before") ? Number(c.req.query("before")) : undefined;
  const limit = c.req.query("limit") ? Number(c.req.query("limit")) : 30;
  const category = c.req.query("category") || "all";

  const history = jukeboxDb.getChatHistory({ beforeId, limit, category });
  return c.json(history);
});

// --- Local-First Room GIF Library & Optional Search API ---
app.get("/api/gifs/search", async (c) => {
  const q = c.req.query("q") || "";
  const sourceParam = (c.req.query("source") || "all") as "all" | "room" | "external";
  const source = sourceParam === "room" || sourceParam === "external" ? sourceParam : "all";
  const limit = c.req.query("limit") ? Number(c.req.query("limit")) : 12;
  const offset = c.req.query("offset") ? Math.max(0, Number(c.req.query("offset")) || 0) : 0;

  const result = await searchGifs({ query: q, source, limit, offset });
  return c.json(result);
});

app.post("/api/gifs/resolve", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as { url?: string; title?: string };
    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
    if (!rawUrl) {
      return c.json({ ok: false, error: "URL is required" }, 400);
    }

    const gif = await resolveGifUrl(rawUrl, typeof body?.title === "string" ? body.title : undefined);
    if (!gif) {
      return c.json(
        {
          ok: false,
          error: "Unsupported or invalid GIF link. Try a direct .gif/.webp URL, Giphy link, or Tenor link.",
        },
        400
      );
    }
    return c.json({ ok: true, gif });
  } catch {
    return c.json({ ok: false, error: "Failed to resolve GIF link" }, 400);
  }
});

app.delete("/api/gifs/room/:id", (c) => {
  const token = c.req.header("Authorization")?.replace("Bearer ", "") || c.req.query("token");
  if (!token || !verifyAdminToken(token)) {
    return c.json({ error: "Host authorization required" }, 401);
  }
  const id = Number(c.req.param("id"));
  const deleted = jukeboxDb.deleteRoomGif(id);
  return c.json({ success: deleted });
});

app.get("/api/tracks/recent", (c) => {
  const scope = c.req.query("scope") || "room";
  const clientId = c.req.query("clientId") || undefined;
  const query = c.req.query("q") || undefined;
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 40)));
  const effectiveClientId = scope === "mine" ? clientId || "__none__" : clientId;
  const recentTracks = jukeboxDb.getRecentTracks({
    clientId: effectiveClientId,
    query,
    limit,
  });
  return c.json(recentTracks);
});

app.get("/api/favorites", (c) => {
  const clientId = c.req.query("clientId") || "";
  return c.json({
    personal: clientId ? jukeboxDb.getClientFavorites(clientId, 100) : [],
    room: jukeboxDb.getRoomFavorites(50),
  });
});

app.get("/api/playlists", (c) => {
  return c.json({
    customPlaylists: jukeboxDb.listOfficePlaylists(),
    autoMixes: autoMixService.getAutoGeneratedMixes(),
  });
});

app.post("/api/playlists/generate", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as any;
    const mode = body?.mode || "mood";
    const result = await autoMixService.generateMix({
      mode,
      query: body?.query,
      mood: body?.mood,
      seedTrackId: body?.seedTrackId,
      seedTitle: body?.seedTitle,
      seedArtist: body?.seedArtist,
      clientId: body?.clientId,
      targetCount: body?.targetCount,
    });
    return c.json(result);
  } catch (err: any) {
    console.error("[playlists] generate error:", err);
    return c.json({ error: err?.message || "Failed to generate mix" }, 500);
  }
});

app.get("/api/tracks/related", async (c) => {
  const videoId = c.req.query("videoId") || undefined;
  const artist = c.req.query("artist") || undefined;
  const tracks = await getRelatedTracks(videoId, artist);
  return c.json(tracks);
});

app.get("/api/search", async (c) => {
  const q = c.req.query("q") || "";
  const provider = (c.req.query("p") || "yt_music") as SearchFilterProvider;
  if (!q.trim() || c.req.raw.signal.aborted) {
    return c.json([]);
  }
  const results = await searchTracks(q, provider, c.req.raw.signal);
  return c.json(results);
});

app.get("/api/catalog/resolve", async (c) => {
  const q = c.req.query("q") || "";
  const provider = (c.req.query("p") || "yt_music") as SearchFilterProvider;
  if (!q.trim() || c.req.raw.signal.aborted) {
    return c.json({ mode: "search", tracks: [] });
  }
  const resolved = await resolveCatalogQuery(q, provider, c.req.raw.signal);
  return c.json(resolved);
});

// --- Rhythm Game & Leaderboard API ---

/**
 * Get or generate beatmap for a track
 */
app.get("/api/rhythm/beatmap/:trackId", async (c) => {
  const trackId = c.req.param("trackId");
  const difficulty = (c.req.query("difficulty") || "normal") as "easy" | "normal" | "hard";
  const durationParam = parseFloat(c.req.query("duration") || "0");

  if (!trackId) {
    return c.json({ error: "Missing trackId" }, 400);
  }

  // 1. Check SQLite cache first
  const cached = jukeboxDb.getBeatmap(trackId, difficulty);
  if (cached) {
    return c.json(cached);
  }

  // 2. Determine duration from query or currently playing track or default 180s
  let duration = durationParam;
  if (!duration || duration <= 0) {
    const currentTrack = queueStore.getState().nowPlaying;
    if (currentTrack && currentTrack.id === trackId && currentTrack.duration > 0) {
      duration = currentTrack.duration;
    } else {
      duration = 180;
    }
  }

  // 3. Generate deterministic beatmap
  const beatmap = generateBeatmap(trackId, duration, difficulty);

  // 4. Save to cache
  jukeboxDb.saveBeatmap(trackId, difficulty, beatmap.bpm, JSON.stringify(beatmap));

  return c.json(beatmap);
});

/**
 * Get leaderboard for a specific track
 */
app.get("/api/rhythm/leaderboard/:trackId", (c) => {
  const trackId = c.req.param("trackId");
  const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") || 10)));
  const scores = jukeboxDb.getTrackLeaderboard(trackId, limit);
  return c.json(scores);
});

/**
 * Get all ranked songs with their #1 crowns & stats
 */
app.get("/api/rhythm/leaderboard/songs", (c) => {
  const q = c.req.query("q") || "";
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 50)));
  const songs = jukeboxDb.getAllRankedSongs(q, limit);
  return c.json(songs);
});

/**
 * Get global office user rankings (Hall of Fame)
 */
app.get("/api/rhythm/leaderboard/global", (c) => {
  const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") || 20)));
  const rankings = jukeboxDb.getGlobalUserRankings(limit);
  return c.json(rankings);
});

/**
 * Office Charts, DJ Rankings & Unified Arcade Summary
 */
app.get("/api/stats/summary", (c) => {
  const timeframe = sanitizeTimeframe(c.req.query("timeframe"));
  const scope = sanitizeScope(c.req.query("scope"));
  const clientId = c.req.query("clientId")?.trim() || undefined;
  const includeRhythm = c.req.query("includeRhythm") === "true";

  return c.json(
    statsService.getOfficeStats({
      timeframe,
      scope,
      clientId,
      includeRhythm,
    }),
    200,
    { "Cache-Control": "no-store" }
  );
});

/**
 * Office Wrapped 6-Slide Story Payload
 */
app.get("/api/stats/wrapped", (c) => {
  const timeframe = sanitizeTimeframe(c.req.query("timeframe"));
  const scope = sanitizeScope(c.req.query("scope"));
  const clientId = c.req.query("clientId")?.trim() || undefined;
  const includeRhythm = c.req.query("includeRhythm") === "true";

  return c.json(
    statsService.getOfficeWrapped({
      timeframe,
      scope,
      clientId,
      includeRhythm,
    }),
    200,
    { "Cache-Control": "no-store" }
  );
});

/**
 * Unified Arcade Hall of Fame Leaderboard
 */
app.get("/api/arcade/leaderboard", (c) => {
  const timeframe = sanitizeTimeframe(c.req.query("timeframe"));
  const gameRaw = c.req.query("game") || "all";
  const game =
    gameRaw === "trivia" ||
    gameRaw === "lyricbomb" ||
    gameRaw === "beatsprinter" ||
    gameRaw === "rhythm"
      ? gameRaw
      : "all";
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 25)));
  const includeRhythm = c.req.query("includeRhythm") === "true";

  return c.json(
    statsService.getArcadeLeaderboard({
      timeframe,
      game,
      limit,
      includeRhythm,
    }),
    200,
    { "Cache-Control": "no-store" }
  );
});

/**
 * Submit rhythm score
 */
app.post("/api/rhythm/score", async (c) => {
  try {
    const body = (await c.req.json()) as RhythmScoreSubmission;

    if (!body || !body.trackId || typeof body.score !== "number" || body.score < 0) {
      return c.json({ error: "Invalid score data" }, 400);
    }

    const totalNotesHit =
      (body.hits300 || 0) +
      (body.hits200 || 0) +
      (body.hits100 || 0) +
      (body.hits50 || 0) +
      (body.misses || 0);

    // Sanity / anti-cheat check: each note can give at most 320 points with combo multipliers
    if (totalNotesHit <= 0 && body.score > 0) {
      return c.json({ error: "Score validation failed" }, 400);
    }
    const maxTheoretical = totalNotesHit * 350 * 5;
    if (body.score > maxTheoretical + 5000) {
      return c.json({ error: "Score exceeds maximum possible boundary" }, 400);
    }

    // Check if this is a new #1 record for this track
    const existingTop = jukeboxDb.getTrackLeaderboard(body.trackId, 1);
    const isNewRecord = existingTop.length === 0 || body.score > existingTop[0].score;

    // Save score
    const saved = jukeboxDb.saveRhythmScore({
      trackId: body.trackId,
      trackTitle: body.trackTitle || "Unknown Track",
      trackArtist: body.trackArtist || "Unknown Artist",
      trackThumbnail: body.trackThumbnail,
      clientId: body.clientId || "unknown",
      nickname: (body.nickname || "Anonymous").trim().slice(0, 30),
      score: Math.floor(body.score),
      accuracy: Math.max(0, Math.min(100, Math.round(body.accuracy * 100) / 100)),
      maxCombo: Math.floor(body.maxCombo || 0),
      grade: body.grade || "D",
      hits300: Math.floor(body.hits300 || 0),
      hits200: Math.floor(body.hits200 || 0),
      hits100: Math.floor(body.hits100 || 0),
      hits50: Math.floor(body.hits50 || 0),
      misses: Math.floor(body.misses || 0),
      difficulty: body.difficulty || "normal",
    });

    // Broadcast highscore event to all connected clients & host display
    wsHub.broadcast({
      type: "rhythmScoreBroadcast",
      score: saved,
      isNewRecord,
    });

    wsHub.logActivity({
      category: "game",
      type: "rhythm_score",
      text: `🎸 ${saved.nickname} scored ${saved.score.toLocaleString()} (${saved.grade}, ${saved.accuracy.toFixed(1)}%) on "${saved.trackTitle}"!${isNewRecord ? " 👑 New Record!" : ""}`,
      metadata: {
        score: saved.score,
        grade: saved.grade,
        accuracy: saved.accuracy,
        trackTitle: saved.trackTitle,
        trackArtist: saved.trackArtist,
        isNewRecord,
      },
      sender: {
        clientId: saved.clientId,
        nickname: saved.nickname,
      },
    });

    if (isNewRecord && body.score > 1000) {
      queueStore.toast(
        `👑 ${saved.nickname} set a new #${saved.grade} record (${saved.score.toLocaleString()}) on ${saved.trackTitle}!`,
        "success"
      );
    }

    return c.json({ success: true, entry: saved, isNewRecord });
  } catch (err: any) {
    console.error("[rhythm] Error submitting score:", err);
    return c.json({ error: "Failed to submit score" }, 500);
  }
});

/**
 * Direct Audio Streaming Proxy:
 * Streams audio directly into HTML5 <audio> tags with Range header support,
 * completely bypassing YouTube iframe embed restrictions!
 */
app.get("/api/stream", (c) => {
  const id = c.req.query("id");
  const p = c.req.query("p") || c.req.query("provider") || "yt";
  const permalink = c.req.query("permalink");
  if (!id) return c.text("Missing id parameter", 400);
  let target = `/api/stream/${encodeURIComponent(id)}?p=${encodeURIComponent(p)}`;
  if (permalink) target += `&permalink=${encodeURIComponent(permalink)}`;
  return c.redirect(target, 302);
});

app.get("/api/stream/:id", async (c) => {
  if (c.req.raw.signal.aborted) {
    return new Response(null, { status: 499 });
  }

  // Check if request is remote and if remote audio streaming is allowed
  const cfIp = c.req.header("cf-connecting-ip");
  const forwardedFor = c.req.header("x-forwarded-for");
  const isRemote = Boolean(cfIp || forwardedFor);
  if (isRemote && !queueStore.getAllowRemoteAudio()) {
    return c.text("Remote headphone streaming is currently paused by Host to conserve bandwidth.", 403);
  }

  const id = c.req.param("id");
  const queryProvider = c.req.query("p") as AudioProvider | undefined;
  const permalink = c.req.query("permalink") || undefined;
  const provider: AudioProvider = id.startsWith("sc:") || queryProvider === "sc" ? "sc" : "yt";

  const streamUrl = await resolveStreamUrl(id, provider, permalink, c.req.raw.signal);
  if (c.req.raw.signal.aborted) {
    return new Response(null, { status: 499 });
  }
  if (!streamUrl) {
    return c.text("Audio stream could not be resolved", 404);
  }

  try {
    // Ingest into ephemeral in-memory buffer (pure RAM, ToS compliant, zero files on disk)
    const memBuf = await memoryBufferManager.getOrStartBuffer(id, provider, streamUrl);

    const rawRange = c.req.header("range");
    let start = 0;
    let end: number | undefined;

    if (rawRange && rawRange.startsWith("bytes=")) {
      const parts = rawRange.replace("bytes=", "").split("-");
      start = parseInt(parts[0], 10) || 0;
      if (parts[1] && parts[1].trim()) {
        end = parseInt(parts[1], 10);
      }
    }

    const DEFAULT_CHUNK = 1024 * 1024; // 1 MB chunk slice
    if (end === undefined || end - start + 1 > DEFAULT_CHUNK) {
      end = start + DEFAULT_CHUNK - 1;
    }

    // Wait until initial bytes are buffered in RAM
    const targetWait = Math.min(end + 1, start + 65536);
    await memBuf.waitForBytes(targetWait);

    if (memBuf.downloadedBytes === 0 && memBuf.error) {
      invalidateStreamCache(id);
      return c.text("Audio stream buffer error", 502);
    }

    const actualEnd = memBuf.totalSize ? Math.min(end, memBuf.totalSize - 1) : end;
    const slice = memBuf.readSlice(start, actualEnd);

    if (slice.byteLength === 0 && start >= (memBuf.totalSize || 0)) {
      return new Response(null, { status: 416 });
    }

    const responseHeaders = new Headers();
    responseHeaders.set("Content-Type", memBuf.contentType || "audio/mp4");
    responseHeaders.set("Accept-Ranges", "bytes");

    const total = memBuf.totalSize ? String(memBuf.totalSize) : "*";
    const sliceEnd = start + slice.byteLength - 1;
    responseHeaders.set("Content-Range", `bytes ${start}-${sliceEnd}/${total}`);
    responseHeaders.set("Content-Length", String(slice.byteLength));

    return new Response(slice as unknown as BodyInit, {
      status: 206,
      headers: responseHeaders,
    });
  } catch (err: any) {
    if (err?.name === "AbortError" || c.req.raw.signal.aborted) {
      return new Response(null, { status: 499 });
    }
    console.error(`[stream] Error serving memory stream for ${id}:`, err);
    return c.text("Stream proxy error", 502);
  }
});

// Stored Chat Media (Compressed Photos & Voice Notes with HTTP Range support)
app.get("/api/chat/media/:id", async (c) => {
  const id = c.req.param("id");
  const resolved = chatMediaStore.resolveMediaFile(id);
  if (!resolved) {
    return c.text("Media expired or not found", 404);
  }

  const file = Bun.file(resolved.filePath);
  if (!(await file.exists())) {
    return c.text("Media expired or not found", 404);
  }

  const total = file.size;
  const remainingSec = Math.max(0, Math.floor((resolved.expiresAt - Date.now()) / 1000));
  const baseHeaders: Record<string, string> = {
    "Content-Type": resolved.mimeType,
    "Accept-Ranges": "bytes",
    "Content-Disposition": "inline",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": `private, max-age=${remainingSec}`,
  };

  const rangeHeader = c.req.header("range");
  if (rangeHeader && total > 0) {
    const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
    if (!match) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }
    const [, startStr, endStr] = match;
    let start = 0;
    let end = total - 1;
    if (startStr === "" && endStr !== "") {
      const suffix = Number(endStr);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      start = Math.max(0, total - suffix);
    } else if (startStr !== "") {
      start = Number(startStr);
      end = endStr !== "" ? Math.min(total - 1, Number(endStr)) : total - 1;
    } else {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }

    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  return new Response(file, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(total),
    },
  });
});

// Static assets serving with gzip support
app.get("*", async (c) => {
  const staticMap = await getStaticMap();
  const urlPath = new URL(c.req.url).pathname;
  const acceptEncoding = c.req.header("accept-encoding") || "";
  const supportsGzip = acceptEncoding.includes("gzip");

  const exactAsset = staticMap.assets.get(urlPath);
  if (exactAsset) {
    const headers: Record<string, string> = { "Content-Type": exactAsset.contentType };
    if (urlPath.startsWith("/assets/")) {
      headers["Cache-Control"] = "public, max-age=31536000, immutable";
    } else if (urlPath === "/" || urlPath === "/index.html" || exactAsset.contentType.includes("text/html")) {
      headers["Cache-Control"] = "no-cache";
    }

    if (supportsGzip && exactAsset.gzippedBody) {
      headers["Content-Encoding"] = "gzip";
      headers["Vary"] = "Accept-Encoding";
      return new Response(exactAsset.gzippedBody as unknown as BodyInit, { headers });
    }

    return new Response(exactAsset.body as unknown as BodyInit, {
      headers,
    });
  }

  // SPA fallback to index.html
  if (staticMap.indexHtml) {
    const headers: Record<string, string> = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    };
    if (supportsGzip && staticMap.indexHtmlGzip) {
      headers["Content-Encoding"] = "gzip";
      headers["Vary"] = "Accept-Encoding";
      return new Response(staticMap.indexHtmlGzip as unknown as BodyInit, { headers });
    }
    return new Response(staticMap.indexHtml as unknown as BodyInit, {
      headers,
    });
  }

  return c.text("Jukebox V2 running. Please build frontend dist.", 200);
});

// Start Server
const port = Number(process.env.JUKEBOX_PORT || 3000);
const lanIp = getLanIPv4();
const adminToken = getAdminToken();

const adminUrl = `http://${lanIp}:${port}/host?token=${adminToken}`;
const clientUrl = `http://${lanIp}:${port}/`;

const server = Bun.serve<WsUserData>({
  port,
  fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      const cfIp = req.headers.get("cf-connecting-ip");
      const forwardedFor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      const rawIp = server.requestIP(req)?.address;
      const clientIp = cfIp || forwardedFor || rawIp || "127.0.0.1";
      const token = url.searchParams.get("token");
      const isAdmin = token ? verifyAdminToken(token) : false;
      const requestedClientId = url.searchParams.get("clientId")?.trim();
      const rawSessionToken = url.searchParams.get("sessionToken")?.trim();
      const requestedNickname = url.searchParams.get("nickname")?.trim();

      const resolvedIdentity = wsHub.resolveWsUpgradeIdentity({
        requestedClientId,
        rawSessionToken,
        isAdmin,
        requestedNickname,
      });

      const upgraded = server.upgrade(req, {
        data: {
          id: resolvedIdentity.id,
          ip: clientIp,
          nickname: resolvedIdentity.nickname,
          role: resolvedIdentity.role,
          roleSource: resolvedIdentity.roleSource,
          sessionToken: resolvedIdentity.sessionToken,
          isAdmin: resolvedIdentity.isAdmin,
          connectedAt: Date.now(),
          lastActiveAt: resolvedIdentity.lastActiveAt,
        },
      });
      if (upgraded) return undefined;
    }
    return app.fetch(req);
  },
  websocket: {
    idleTimeout: 30,
    sendPings: true,
    open(ws) {
      wsHub.handleOpen(ws);
    },
    message(ws, msg) {
      wsHub.handleMessage(ws, msg);
    },
    close(ws) {
      wsHub.handleClose(ws);
    },
  },
});

console.log("\n=======================================================");
console.log(" 🎵  IsThisOurJukebox V2 — Standalone Office Jukebox");
console.log("=======================================================");
console.log(` 🎧 Host URL (DJ / Controls): ${adminUrl}`);
console.log(` 📱 Coworker URL (LAN QR):    ${clientUrl}`);
const activePublic = queueStore.getPublicUrl();
if (activePublic) {
  console.log(` 🌐 Public Host URL:         ${activePublic}/host?token=${adminToken}`);
  console.log(` 🌐 Public Coworker URL:     ${activePublic}/ (${queueStore.getTunnelMode()})`);
}
console.log("=======================================================\n");

// Start scheduled chat media cleanup & automatically launch browser to the Host Dashboard
if (process.env.NODE_ENV !== "test") {
  chatMediaStore.startScheduler((payload) => {
    wsHub.broadcastChatMediaPurged(payload);
  });
  void openBrowser(adminUrl);
}

export default server;
