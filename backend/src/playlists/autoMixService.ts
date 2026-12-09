import { jukeboxDb } from "../db.ts";
import { getRelatedTracks, resolveCatalogQuery, searchTracks } from "../search/index.ts";
import type {
  AutoMixGenerateMode,
  AutoMixSeedConfig,
  OfficePlaylistAccent,
  OfficePlaylistDetail,
  OfficePlaylistTrack,
  SearchResult,
  TrackMood,
} from "../types.ts";

interface StarterSeedItem {
  id: string;
  title: string;
  artist: string;
  duration: number;
  mood: TrackMood;
}

// Verified playable YouTube track IDs from the project catalog for cold-start rooms
const VERIFIED_STARTER_SEEDS: StarterSeedItem[] = [
  { id: "QqJ-Vp8mvbk", title: "Monokrom", artist: "Tulus", duration: 214, mood: "romance" },
  { id: "a2GiXfdn4jE", title: "Hati-Hati di Jalan", artist: "Tulus", duration: 242, mood: "lofi" },
  { id: "cRpsG3E-Hsc", title: "Evaluasi", artist: "Hindia", duration: 195, mood: "lofi" },
  { id: "1v9vE6yA2gE", title: "Secukupnya", artist: "Hindia", duration: 205, mood: "lofi" },
  { id: "k1BfsO0mxWQ", title: "Dan...", artist: "Sheila On 7", duration: 286, mood: "romance" },
  { id: "Qu4QWfa-yX4", title: "Sebuah Kisah Klasik", artist: "Sheila On 7", duration: 237, mood: "romance" },
  { id: "Y90xQ-bxkWU", title: "Sephia", artist: "Sheila On 7", duration: 295, mood: "galau" },
  { id: "T79fB4dkLXM", title: "Pupus", artist: "Dewa 19", duration: 305, mood: "galau" },
  { id: "TNKhZzwZRLU", title: "Kasih Tak Sampai", artist: "Padi", duration: 264, mood: "galau" },
  { id: "NE41kVB0swQ", title: "Ruang Rindu", artist: "Letto", duration: 212, mood: "galau" },
  { id: "dK2vV_wUdcQ", title: "Sial", artist: "Mahalini", duration: 243, mood: "galau" },
  { id: "yKNxeF4KMsY", title: "Yellow", artist: "Coldplay", duration: 267, mood: "lofi" },
  { id: "b3oOzsWjdvU", title: "Ada Apa Denganmu", artist: "Peterpan", duration: 282, mood: "lofi" },
  { id: "YKK5_OQiEa4", title: "Kangen", artist: "Dewa 19", duration: 310, mood: "lofi" },
  { id: "dvgZkm1xWPE", title: "Viva La Vida", artist: "Coldplay", duration: 242, mood: "hype" },
  { id: "cmpRLQZkTb8", title: "Don't Look Back In Anger", artist: "Oasis", duration: 288, mood: "romance" },
  { id: "LjhCEhWiKXk", title: "Just The Way You Are", artist: "Bruno Mars", duration: 220, mood: "romance" },
  { id: "eVTXPUF4Oz4", title: "In The End", artist: "Linkin Park", duration: 216, mood: "hype" },
  { id: "RRKJiM9Njr8", title: "Welcome To The Black Parade", artist: "My Chemical Romance", duration: 311, mood: "hype" },
  { id: "ZRtdQ81jPUQ", title: "Idol (アイドル)", artist: "YOASOBI", duration: 213, mood: "hype" },
  { id: "by4SYYWlhEs", title: "Yoru ni Kakeru (夜に駆ける)", artist: "YOASOBI", duration: 261, mood: "hype" },
  { id: "CwkzK-F0Y00", title: "Gurenge (紅蓮華)", artist: "LiSA", duration: 238, mood: "hype" },
];

function seedToTrack(seed: StarterSeedItem, index: number): OfficePlaylistTrack {
  return {
    id: seed.id,
    provider: "yt",
    title: seed.title,
    artist: seed.artist,
    thumbnail: `https://i.ytimg.com/vi/${seed.id}/hqdefault.jpg`,
    duration: seed.duration,
    addedByName: "Office Auto-Mix",
    position: index,
    addedAt: Date.now(),
  };
}

function toPlaylistTrack(item: SearchResult, index: number, addedByName = "Office Auto-Mix"): OfficePlaylistTrack {
  return {
    id: item.id,
    provider: item.provider,
    permalink: item.permalink,
    title: item.title,
    artist: item.artist,
    thumbnail: item.thumbnail || (item.provider === "yt" ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : ""),
    duration: item.duration || 0,
    addedByName,
    position: index,
    addedAt: Date.now(),
  };
}

function mergeWithSeeds(
  primary: SearchResult[],
  fallbackSeeds: StarterSeedItem[],
  minTarget: number = 6,
  maxTotal: number = 25
): { tracks: OfficePlaylistTrack[]; usedFallback: boolean } {
  const seen = new Set<string>();
  const tracks: OfficePlaylistTrack[] = [];

  for (const item of primary) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    tracks.push(toPlaylistTrack(item, tracks.length, "Room History"));
    if (tracks.length >= maxTotal) break;
  }

  let usedFallback = false;
  if (tracks.length < minTarget) {
    for (const seed of fallbackSeeds) {
      if (seen.has(seed.id)) continue;
      seen.add(seed.id);
      tracks.push(seedToTrack(seed, tracks.length));
      usedFallback = true;
      if (tracks.length >= Math.max(minTarget, 6)) break;
    }
  }

  return { tracks, usedFallback };
}

function buildAutoMix(params: {
  id: string;
  name: string;
  description: string;
  icon: string;
  accentColor: OfficePlaylistAccent;
  tracks: OfficePlaylistTrack[];
  usedFallback: boolean;
  hasLiveRoomData: boolean;
  autoSeed: AutoMixSeedConfig;
}): OfficePlaylistDetail {
  const now = Date.now();
  const badge = !params.hasLiveRoomData
    ? "Starter Mix"
    : params.usedFallback
    ? "Room + Starter Mix"
    : "Live Room Stats";

  return {
    id: params.id,
    name: params.name,
    description: params.description,
    icon: params.icon,
    accentColor: params.accentColor,
    isCollaborative: false,
    sourceType: "auto_mix",
    trackCount: params.tracks.length,
    coverThumbnails: params.tracks
      .map((t) => t.thumbnail)
      .filter((t): t is string => Boolean(t))
      .slice(0, 4),
    createdByName: "Juke-chan Auto-Mix",
    createdAt: now,
    updatedAt: now,
    isAutoGenerated: true,
    isStarterFallback: !params.hasLiveRoomData || params.usedFallback,
    badge,
    tracks: params.tracks,
    autoSeed: params.autoSeed,
  };
}

const MOOD_MIX_CONFIGS: Array<{
  mood: TrackMood;
  id: string;
  name: string;
  description: string;
  icon: string;
  accentColor: OfficePlaylistAccent;
}> = [
  {
    mood: "lofi",
    id: "auto:mood:lofi",
    name: "Lo-Fi & Focus Mode",
    description: "Chill, mellow, and easy-listening office focus tracks.",
    icon: "headphones",
    accentColor: "cyan",
  },
  {
    mood: "hype",
    id: "auto:mood:hype",
    name: "High-Voltage Hype",
    description: "Upbeat rock, anime openings, and high-energy desk anthems.",
    icon: "flame",
    accentColor: "lime",
  },
  {
    mood: "romance",
    id: "auto:mood:romance",
    name: "City Pop & Groove",
    description: "Feel-good pop, sweet hooks, and smooth afternoon grooves.",
    icon: "sparkles",
    accentColor: "amber",
  },
  {
    mood: "galau",
    id: "auto:mood:galau",
    name: "Late-Shift Feels",
    description: "Acoustic ballads and emotional sing-along classics.",
    icon: "heart",
    accentColor: "coral",
  },
];

export class AutoMixService {
  public getAutoGeneratedMixes(): OfficePlaylistDetail[] {
    const mixes: OfficePlaylistDetail[] = [];

    // 1. Office Heavy Rotation (Most Played)
    const topTracks = jukeboxDb.getTopTracks(25);
    const heavyMerged = mergeWithSeeds(
      topTracks,
      VERIFIED_STARTER_SEEDS.slice(0, 10),
      6,
      25
    );
    mixes.push(
      buildAutoMix({
        id: "auto:top",
        name: "Office Heavy Rotation",
        description: "The room's most-played tracks ranked by play count.",
        icon: "crown",
        accentColor: "amber",
        tracks: heavyMerged.tracks,
        usedFallback: heavyMerged.usedFallback,
        hasLiveRoomData: topTracks.length > 0,
        autoSeed: { mode: "from_recents", query: "top_rotation" },
      })
    );

    // 2. Freshly Played Mix (Recent Unique Discoveries)
    const recentTracks = jukeboxDb.getRecentTracks({ limit: 25 });
    const recentMerged = mergeWithSeeds(
      recentTracks,
      [...VERIFIED_STARTER_SEEDS].reverse().slice(0, 8),
      6,
      25
    );
    mixes.push(
      buildAutoMix({
        id: "auto:recent-gems",
        name: "Freshly Played Mix",
        description: "Recent tracks requested across the workspace.",
        icon: "clock",
        accentColor: "cyan",
        tracks: recentMerged.tracks,
        usedFallback: recentMerged.usedFallback,
        hasLiveRoomData: recentTracks.length > 0,
        autoSeed: { mode: "from_recents" },
      })
    );

    // 3. Office Loved (Community Favorites)
    const roomFavs = jukeboxDb.getRoomFavorites(25);
    const favMerged = mergeWithSeeds(
      roomFavs,
      VERIFIED_STARTER_SEEDS.filter((s) => s.mood === "romance" || s.mood === "lofi"),
      6,
      25
    );
    mixes.push(
      buildAutoMix({
        id: "auto:favorites",
        name: "Office Loved",
        description: "Tracks starred most frequently by coworkers in the room.",
        icon: "star-filled",
        accentColor: "amber",
        tracks: favMerged.tracks,
        usedFallback: favMerged.usedFallback,
        hasLiveRoomData: roomFavs.length > 0,
        autoSeed: { mode: "from_favorites" },
      })
    );

    // 4. Mood Mixes (Hype, Lo-Fi, Romance, Galau)
    for (const cfg of MOOD_MIX_CONFIGS) {
      const moodTracks = jukeboxDb.getTracksByMood(cfg.mood, 25);
      const moodSeeds = VERIFIED_STARTER_SEEDS.filter((s) => s.mood === cfg.mood);
      const merged = mergeWithSeeds(moodTracks, moodSeeds, 5, 25);

      mixes.push(
        buildAutoMix({
          id: cfg.id,
          name: cfg.name,
          description: cfg.description,
          icon: cfg.icon,
          accentColor: cfg.accentColor,
          tracks: merged.tracks,
          usedFallback: merged.usedFallback,
          hasLiveRoomData: moodTracks.length > 0,
          autoSeed: { mode: "mood", mood: cfg.mood },
        })
      );
    }

    return mixes;
  }

  public resolveAnyPlaylist(playlistId: string): OfficePlaylistDetail | null {
    if (!playlistId) return null;
    if (playlistId.startsWith("auto:")) {
      return this.getAutoGeneratedMixes().find((m) => m.id === playlistId) || null;
    }
    return jukeboxDb.getOfficePlaylistById(playlistId);
  }

  public async generateMix(params: {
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
    const targetCount = Math.min(25, Math.max(6, Number(params.targetCount) || 15));
    const collected: SearchResult[] = [];
    const seen = new Set<string>();

    const pushUnique = (items: SearchResult[]) => {
      for (const item of items) {
        if (!item?.id || !item?.title || seen.has(item.id)) continue;
        if (item.duration && (item.duration > 900 || (item.duration > 0 && item.duration < 30))) {
          continue;
        }
        seen.add(item.id);
        collected.push({
          id: item.id,
          provider: item.provider || "yt",
          permalink: item.permalink,
          title: item.title,
          artist: item.artist || "Unknown Artist",
          thumbnail: item.thumbnail || (item.provider === "yt" ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : ""),
          duration: item.duration || 0,
        });
        if (collected.length >= targetCount) break;
      }
    };

    const mode = params.mode;
    const rawQuery = (params.query || "").trim();

    let name = "Generated Office Mix";
    let description = "Auto-generated playlist tailored for the room.";
    let icon = "sparkles";
    let accentColor: OfficePlaylistAccent = "cyan";

    if (mode === "yt_url" && rawQuery) {
      const resolved = await resolveCatalogQuery(rawQuery, "yt_music");
      pushUnique(resolved.tracks);
      name = resolved.playlist?.title || "Imported Mix";
      description = resolved.playlist?.author
        ? `Imported from ${resolved.playlist.author}`
        : "Generated from external playlist link.";
      icon = "list-music";
      accentColor = "lime";
    } else if ((mode === "seed_track" || mode === "seed_artist") && (rawQuery || params.seedTrackId)) {
      let seedId = params.seedTrackId;
      let seedArtist = params.seedArtist;
      let seedTitle = params.seedTitle || rawQuery;

      if (!seedId && rawQuery) {
        const searchHits = await searchTracks(rawQuery, "yt_music");
        if (searchHits.length > 0) {
          seedId = searchHits[0].id;
          seedArtist = searchHits[0].artist;
          seedTitle = searchHits[0].title;
          if (mode === "seed_track") {
            pushUnique([searchHits[0]]);
          } else {
            pushUnique(searchHits.slice(0, 4));
          }
        }
      }

      if (seedId || seedArtist) {
        const related = await getRelatedTracks(seedId, seedArtist);
        pushUnique(related);
      }

      if (collected.length < targetCount && rawQuery) {
        const extra = await searchTracks(rawQuery, "yt_music");
        pushUnique(extra);
      }

      name = mode === "seed_artist" ? `${seedArtist || rawQuery} Radio` : `${seedTitle || rawQuery} Mix`;
      description = `Auto-generated radio inspired by ${seedArtist || rawQuery}.`;
      icon = "radio";
      accentColor = "lime";
    } else if (mode === "mood") {
      const mood: TrackMood = params.mood || "lofi";
      const cfg = MOOD_MIX_CONFIGS.find((c) => c.mood === mood) || MOOD_MIX_CONFIGS[0];
      name = `${cfg.name} Radio`;
      description = cfg.description;
      icon = cfg.icon;
      accentColor = cfg.accentColor;

      const dbTracks = jukeboxDb.getTracksByMood(mood, 12);
      pushUnique(dbTracks);

      const moodSeeds = VERIFIED_STARTER_SEEDS.filter((s) => s.mood === mood);
      const anchor = dbTracks[0] || moodSeeds[0];
      if (anchor && collected.length < targetCount) {
        const related = await getRelatedTracks(anchor.id, anchor.artist);
        pushUnique(related);
      }

      if (collected.length < targetCount) {
        const moodQueryMap: Record<TrackMood, string> = {
          lofi: "lofi chill beats focus",
          hype: "upbeat electronic rock hits",
          romance: "city pop groove hits",
          galau: "acoustic indie ballad",
        };
        const searched = await searchTracks(moodQueryMap[mood], "yt_music");
        pushUnique(searched);
      }

      if (collected.length < 6) {
        pushUnique(moodSeeds.map((s, i) => seedToTrack(s, i)));
      }
    } else if (mode === "from_favorites") {
      const personal = params.clientId ? jukeboxDb.getClientFavorites(params.clientId, 10) : [];
      const room = jukeboxDb.getRoomFavorites(10);
      const seeds = [...personal, ...room];
      pushUnique(seeds.slice(0, 6));

      for (const seed of seeds.slice(0, 2)) {
        if (collected.length >= targetCount) break;
        const related = await getRelatedTracks(seed.id, seed.artist);
        pushUnique(related);
      }

      if (collected.length < 6) {
        pushUnique(VERIFIED_STARTER_SEEDS.slice(0, 8).map((s, i) => seedToTrack(s, i)));
      }

      name = "Favorites Radio Mix";
      description = "Auto-generated from starred favorites plus similar tracks.";
      icon = "star-filled";
      accentColor = "amber";
    } else if (mode === "from_recents") {
      const recents = jukeboxDb.getRecentTracks({ clientId: params.clientId, limit: 10 });
      const fallbackRecents = recents.length > 0 ? recents : jukeboxDb.getRecentTracks({ limit: 10 });
      pushUnique(fallbackRecents.slice(0, 6));

      for (const seed of fallbackRecents.slice(0, 2)) {
        if (collected.length >= targetCount) break;
        const related = await getRelatedTracks(seed.id, seed.artist);
        pushUnique(related);
      }

      if (collected.length < 6) {
        pushUnique(VERIFIED_STARTER_SEEDS.slice(0, 8).map((s, i) => seedToTrack(s, i)));
      }

      name = "Recent Echoes Mix";
      description = "Inspired by what the office has been playing lately.";
      icon = "clock";
      accentColor = "cyan";
    }

    return {
      name,
      description,
      icon,
      accentColor,
      autoSeed: {
        mode,
        mood: params.mood,
        query: rawQuery || undefined,
        seedTrackId: params.seedTrackId,
        seedTitle: params.seedTitle,
        seedArtist: params.seedArtist,
      },
      tracks: collected.slice(0, targetCount),
    };
  }
}

export const autoMixService = new AutoMixService();
