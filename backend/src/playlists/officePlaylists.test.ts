import { describe, expect, it } from "bun:test";
import { jukeboxDb } from "../db.ts";
import { autoMixService } from "./autoMixService.ts";
import { QueueStore } from "../queue/store.ts";
import type { QueueTrack, SearchResult } from "../types.ts";

describe("Office Playlists, Favorites Sync, Enriched Recents & Auto-DJ Station", () => {
  const sampleTrackA: SearchResult = {
    id: "QqJ-Vp8mvbk",
    provider: "yt",
    title: "Monokrom",
    artist: "Tulus",
    thumbnail: "https://i.ytimg.com/vi/QqJ-Vp8mvbk/hqdefault.jpg",
    duration: 214,
  };

  const sampleTrackB: SearchResult = {
    id: "k1BfsO0mxWQ",
    provider: "yt",
    title: "Dan...",
    artist: "Sheila On 7",
    thumbnail: "https://i.ytimg.com/vi/k1BfsO0mxWQ/hqdefault.jpg",
    duration: 286,
  };

  const sampleTrackC: SearchResult = {
    id: "ZRtdQ81jPUQ",
    provider: "yt",
    title: "Idol",
    artist: "YOASOBI",
    thumbnail: "https://i.ytimg.com/vi/ZRtdQ81jPUQ/hqdefault.jpg",
    duration: 213,
  };

  it("creates, updates, reorders, adds/removes tracks, and deletes Office Playlists", () => {
    const created = jukeboxDb.createOfficePlaylist({
      name: "Friday Afternoon Mix",
      description: "Upbeat tracks for Friday",
      accentColor: "cyan",
      isCollaborative: true,
      createdByClientId: "c_dj_1",
      createdByName: "Host DJ",
      tracks: [sampleTrackA, sampleTrackB],
    });

    expect(created.id).toStartWith("pl_");
    expect(created.name).toBe("Friday Afternoon Mix");
    expect(created.trackCount).toBe(2);
    expect(created.isCollaborative).toBe(true);
    expect(created.coverThumbnails.length).toBe(2);

    // Duplicate track add is skipped, new track is appended
    const addRes = jukeboxDb.addTracksToOfficePlaylist(
      created.id,
      [sampleTrackA, sampleTrackC],
      { clientId: "c_member_1", nickname: "Ando" }
    );
    expect(addRes.addedCount).toBe(1);
    expect(addRes.skippedDuplicates).toBe(1);
    expect(addRes.playlist?.trackCount).toBe(3);

    // Reorder track C to index 0
    const reordered = jukeboxDb.reorderOfficePlaylistTrack(created.id, sampleTrackC.id, 0);
    expect(reordered?.tracks[0].id).toBe(sampleTrackC.id);

    // Update metadata
    const updated = jukeboxDb.updateOfficePlaylist(created.id, {
      name: "Friday Energy",
      isCollaborative: false,
    });
    expect(updated?.name).toBe("Friday Energy");
    expect(updated?.isCollaborative).toBe(false);

    // Remove track
    const removed = jukeboxDb.removeTrackFromOfficePlaylist(created.id, sampleTrackB.id);
    expect(removed).toBe(true);
    expect(jukeboxDb.getOfficePlaylistById(created.id)?.trackCount).toBe(2);

    // Delete playlist
    const deleted = jukeboxDb.deleteOfficePlaylist(created.id);
    expect(deleted).toBe(true);
    expect(jukeboxDb.getOfficePlaylistById(created.id)).toBeNull();
  });

  it("syncs client favorites and aggregates Room Favorites star counts", () => {
    jukeboxDb.syncClientFavorites("c_user_a", [sampleTrackA, sampleTrackB]);
    jukeboxDb.setClientFavorite("c_user_b", sampleTrackA, true);

    const userAFavs = jukeboxDb.getClientFavorites("c_user_a");
    expect(userAFavs.some((f) => f.id === sampleTrackA.id)).toBe(true);
    expect(userAFavs.some((f) => f.id === sampleTrackB.id)).toBe(true);

    const roomFavs = jukeboxDb.getRoomFavorites(20);
    const trackARoom = roomFavs.find((f) => f.id === sampleTrackA.id);
    expect(trackARoom).toBeDefined();
    expect(trackARoom?.starCount).toBeGreaterThanOrEqual(2);

    // Toggle off
    jukeboxDb.setClientFavorite("c_user_b", sampleTrackA, false);
    const afterToggle = jukeboxDb.getClientFavorites("c_user_b");
    expect(afterToggle.some((f) => f.id === sampleTrackA.id)).toBe(false);
  });

  it("returns enriched recent tracks with playCount, lastRequestedBy, mood, and favoriteCount", () => {
    const qt: QueueTrack = {
      ...sampleTrackC,
      queueId: "q_recent_1",
      requestedBy: "Mina",
      requestedByClientId: "c_mina",
      requestedAt: Date.now(),
      votes: 1,
      voters: [{ clientId: "c_mina", nickname: "Mina", role: "member", weight: 1 }],
      votedIps: ["c_mina"],
      status: "played",
    };

    jukeboxDb.saveTrackMetadata({
      id: sampleTrackC.id,
      provider: "yt",
      title: sampleTrackC.title,
      artist: sampleTrackC.artist,
      genre: "J-Pop",
      mood: "hype",
      tags: ["j-pop", "anime"],
      source: "musicbrainz",
      updatedAt: Date.now(),
    });
    jukeboxDb.recordTrackPlayed(qt, "c_mina");

    const recents = jukeboxDb.getRecentTracks({ clientId: "c_mina", query: "YOASOBI", limit: 10 });
    expect(recents.length).toBeGreaterThanOrEqual(1);
    const found = recents.find((r) => r.id === sampleTrackC.id);
    expect(found).toBeDefined();
    expect(found?.lastRequestedBy).toBe("Mina");
    expect(found?.mood).toBe("hype");
    expect(found?.playCount).toBeGreaterThanOrEqual(1);
  });

  it("generates live Auto-Generated Office Mixes with cold-start safety and resolves them", () => {
    const mixes = autoMixService.getAutoGeneratedMixes();
    expect(mixes.length).toBe(7);
    for (const mix of mixes) {
      expect(mix.isAutoGenerated).toBe(true);
      expect(mix.tracks.length).toBeGreaterThanOrEqual(5);
      expect(autoMixService.resolveAnyPlaylist(mix.id)?.id).toBe(mix.id);
    }
  });

  it("supports pinning and clearing an Office Playlist as Auto-DJ Station in QueueStore", async () => {
    const pl = jukeboxDb.createOfficePlaylist({
      name: "Auto-DJ Test Station",
      isCollaborative: true,
      tracks: [sampleTrackA, sampleTrackB],
    });

    const store = new QueueStore();
    const ok = await store.setAutoDjSource(pl.id);
    expect(ok).toBe(true);
    expect(store.getState().autoDjPlaylistId).toBe(pl.id);
    expect(store.getState().autoDjPlaylistName).toBe("Auto-DJ Test Station");

    // Clear back to Smart Room Radio
    const cleared = await store.setAutoDjSource(null);
    expect(cleared).toBe(true);
    expect(store.getState().autoDjPlaylistId).toBeNull();

    jukeboxDb.deleteOfficePlaylist(pl.id);
  });
});
