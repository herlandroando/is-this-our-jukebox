import { describe, expect, it } from "bun:test";
import { jukeboxDb } from "../db.ts";
import { statsService } from "./statsService.ts";
import type { QueueTrack } from "../types.ts";

function makeTrack(overrides: Partial<QueueTrack> = {}): QueueTrack {
  return {
    id: overrides.id || "vid_dewa_kangen",
    queueId: overrides.queueId || `q_${Math.random().toString(36).slice(2, 8)}`,
    provider: overrides.provider || "yt",
    title: overrides.title || "Kangen",
    artist: overrides.artist || "Dewa 19",
    thumbnail: overrides.thumbnail || "https://i.ytimg.com/vi/kangen123/hqdefault.jpg",
    duration: overrides.duration ?? 240,
    requestedBy: overrides.requestedBy || "Budi",
    requestedByClientId: overrides.requestedByClientId || "usr_budi",
    requestedAt: overrides.requestedAt ?? Date.now(),
    votes: overrides.votes ?? 1,
    voters: overrides.voters || [],
    votedIps: overrides.votedIps || [],
    status: "played",
    mood: overrides.mood,
  };
}

describe("Office Charts, Wrapped & Unified Arcade Hall of Fame", () => {
  it("handles empty 'mine' scope wrapped gracefully without crashing", () => {
    const emptyWrapped = statsService.getOfficeWrapped({
      timeframe: "today",
      scope: "mine",
      clientId: "usr_never_played_001",
    });

    expect(emptyWrapped.hasEnoughData).toBe(false);
    expect(emptyWrapped.slides.intro.totalPlays).toBe(0);
    expect(emptyWrapped.slides.anthem.track).toBeNull();
    expect(emptyWrapped.slides.poster.topTracks).toEqual([]);
  });

  it("records enriched track plays, computes DJ Score accurately, and excludes Auto-DJ & Anonymous", () => {
    const now = Date.now();
    // 1. Budi plays two tracks (with latest nickname update "Budi Santoso")
    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_dewa_kangen",
        title: "Kangen",
        artist: "Dewa 19",
        requestedBy: "Budi",
        requestedByClientId: "usr_budi_stats",
        votes: 4, // 1 initial + 3 extra = +15 pts
        mood: "galau",
      }),
      {
        clientId: "usr_budi_stats",
        reactionsCount: 6, // +6 pts
        wasVibeSkipped: false,
        wasAutoDj: false,
        playedAt: now - 30_000,
      }
    );

    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_so7_dan",
        title: "Dan...",
        artist: "Sheila On 7",
        requestedBy: "Budi Santoso",
        requestedByClientId: "usr_budi_stats",
        votes: 2, // 1 initial + 1 extra = +5 pts
        mood: "galau",
      }),
      {
        clientId: "usr_budi_stats",
        reactionsCount: 4, // +4 pts
        wasVibeSkipped: true, // -15 pts
        wasAutoDj: false,
        playedAt: now - 10_000, // latest play -> latest nickname "Budi Santoso"
      }
    );
    // Budi expected DJ Score: 2*10 (20) + 4*5 (20) + 10 (10) - 1*15 (15) = 35

    // 2. Siti plays 2 hype tracks without skips
    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_yoasobi_idol",
        title: "Idol",
        artist: "YOASOBI",
        requestedBy: "Siti",
        requestedByClientId: "usr_siti_stats",
        votes: 3, // 2 extra = +10 pts
        mood: "hype",
      }),
      {
        clientId: "usr_siti_stats",
        reactionsCount: 12,
        wasVibeSkipped: false,
        wasAutoDj: false,
        playedAt: now - 20_000,
      }
    );
    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_yoasobi_idol",
        title: "Idol",
        artist: "YOASOBI",
        requestedBy: "Siti",
        requestedByClientId: "usr_siti_stats",
        votes: 1,
        mood: "hype",
      }),
      {
        clientId: "usr_siti_stats",
        reactionsCount: 3,
        wasVibeSkipped: false,
        wasAutoDj: false,
        playedAt: now - 5_000,
      }
    );
    // Siti expected DJ Score: 2*10 (20) + 2*5 (10) + 15 (15) = 45

    // 3. Auto-DJ and Anonymous tracks (should NOT appear in DJ Rankings)
    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_autodj_lofi",
        title: "Midnight Study Loop",
        artist: "Lofi Girl",
        requestedBy: "Auto-DJ 🎧",
        requestedByClientId: "auto-dj",
        votes: 1,
        mood: "lofi",
      }),
      {
        clientId: "auto-dj",
        reactionsCount: 0,
        wasAutoDj: true,
        playedAt: now - 2_000,
      }
    );
    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_anon_track",
        title: "Mystery Groove",
        artist: "Unknown",
        requestedBy: "Anonymous",
        requestedByClientId: "usr_anon_stats",
        votes: 1,
      }),
      {
        clientId: "usr_anon_stats",
        playedAt: now - 1_000,
      }
    );

    const summary = statsService.getOfficeStats({
      timeframe: "today",
      scope: "room",
      clientId: "usr_budi_stats",
    });

    const budi = summary.djRankings.find((d) => d.clientId === "usr_budi_stats");
    const siti = summary.djRankings.find((d) => d.clientId === "usr_siti_stats");
    const autoDjEntry = summary.djRankings.find((d) => d.clientId === "auto-dj");
    const anonEntry = summary.djRankings.find((d) => d.nickname === "Anonymous");

    expect(budi).toBeDefined();
    expect(budi!.nickname).toBe("Budi Santoso");
    expect(budi!.djScore).toBe(35);
    expect(budi!.tracksPlayed).toBe(2);
    expect(budi!.vibeSkips).toBe(1);

    expect(siti).toBeDefined();
    expect(siti!.djScore).toBe(45);
    expect(siti!.rank).toBeLessThan(budi!.rank);

    expect(autoDjEntry).toBeUndefined();
    expect(anonEntry).toBeUndefined();

    // Personal scope check for Budi
    const budiMine = statsService.getOfficeStats({
      timeframe: "today",
      scope: "mine",
      clientId: "usr_budi_stats",
    });
    expect(budiMine.totals.plays).toBe(2);
    expect(budiMine.personalRank?.djRank).toBe(budi!.rank);
    expect(budiMine.personalRank?.topMood).toBe("galau");
  });

  it("slices timeframes accurately (today vs week vs month vs all)", () => {
    const now = Date.now();
    const tenDaysAgo = now - 10 * 86_400_000;
    const fortyDaysAgo = now - 40 * 86_400_000;

    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_tf_old_week",
        title: "Ten Days Ago Song",
        artist: "Archive Band",
        requestedBy: "Rina",
        requestedByClientId: "usr_rina_tf",
      }),
      { clientId: "usr_rina_tf", playedAt: tenDaysAgo }
    );

    jukeboxDb.recordTrackPlayed(
      makeTrack({
        id: "vid_tf_old_all",
        title: "Forty Days Ago Song",
        artist: "Vintage Band",
        requestedBy: "Rina",
        requestedByClientId: "usr_rina_tf",
      }),
      { clientId: "usr_rina_tf", playedAt: fortyDaysAgo }
    );

    const todayMine = statsService.getOfficeStats({
      timeframe: "today",
      scope: "mine",
      clientId: "usr_rina_tf",
    });
    const weekMine = statsService.getOfficeStats({
      timeframe: "week",
      scope: "mine",
      clientId: "usr_rina_tf",
    });
    const monthMine = statsService.getOfficeStats({
      timeframe: "month",
      scope: "mine",
      clientId: "usr_rina_tf",
    });
    const allMine = statsService.getOfficeStats({
      timeframe: "all",
      scope: "mine",
      clientId: "usr_rina_tf",
    });

    expect(todayMine.totals.plays).toBe(0);
    expect(weekMine.totals.plays).toBe(0);
    expect(monthMine.totals.plays).toBe(1);
    expect(allMine.totals.plays).toBe(2);
  });

  it("records multiplayer trophy points (3/2/1) and 0 trophies for solo arcade runs", () => {
    const now = Date.now();
    // 1. Multiplayer Trivia match (3 players)
    const m1 = jukeboxDb.recordArcadeMatch({
      gameType: "trivia",
      playedAt: now - 5_000,
      players: [
        { clientId: "usr_arc_a", nickname: "Andi", placement: 1, score: 2400, isWinner: true },
        { clientId: "usr_arc_b", nickname: "Citra", placement: 2, score: 1800 },
        { clientId: "usr_arc_c", nickname: "Dimas", placement: 3, score: 1200 },
      ],
    });
    expect(m1).toBeTruthy();

    // 2. Multiplayer Beat Sprinter match (2 players)
    const m2 = jukeboxDb.recordArcadeMatch({
      gameType: "beatsprinter",
      playedAt: now - 2_000,
      players: [
        { clientId: "usr_arc_b", nickname: "Citra", placement: 1, score: 15, isWinner: true },
        { clientId: "usr_arc_a", nickname: "Andi", placement: 2, score: 10 },
      ],
    });
    expect(m2).toBeTruthy();

    // 3. Solo Lyric Bomb run (should award 0 trophy points, still track match & best score)
    const m3 = jukeboxDb.recordArcadeMatch({
      gameType: "lyricbomb",
      playedAt: now - 1_000,
      players: [
        { clientId: "usr_arc_solo", nickname: "Eko", placement: 1, score: 9900, isWinner: false },
      ],
    });
    expect(m3).toBeTruthy();

    const arcade = statsService.getArcadeLeaderboard({
      timeframe: "today",
      game: "all",
      limit: 20,
    });

    const andi = arcade.rankings.find((r) => r.clientId === "usr_arc_a");
    const citra = arcade.rankings.find((r) => r.clientId === "usr_arc_b");
    const dimas = arcade.rankings.find((r) => r.clientId === "usr_arc_c");
    const eko = arcade.rankings.find((r) => r.clientId === "usr_arc_solo");

    expect(andi).toBeDefined();
    expect(andi!.trophyPoints).toBe(5); // 3 (1st) + 2 (2nd)
    expect(andi!.wins).toBe(1);
    expect(andi!.matchesPlayed).toBe(2);

    expect(citra).toBeDefined();
    expect(citra!.trophyPoints).toBe(5); // 2 (2nd) + 3 (1st)
    expect(citra!.wins).toBe(1);

    expect(dimas).toBeDefined();
    expect(dimas!.trophyPoints).toBe(1);
    expect(dimas!.wins).toBe(0);

    expect(eko).toBeDefined();
    expect(eko!.trophyPoints).toBe(0);
    expect(eko!.matchesPlayed).toBe(1);
    expect(eko!.bestScore).toBe(9900);
  });

  it("builds complete 6-slide Office Wrapped payload with superlatives", () => {
    const wrapped = statsService.getOfficeWrapped({
      timeframe: "today",
      scope: "room",
      clientId: "usr_siti_stats",
    });

    expect(wrapped.hasEnoughData).toBe(true);
    expect(wrapped.slides.intro.totalPlays).toBeGreaterThanOrEqual(4);
    expect(wrapped.slides.anthem.track).not.toBeNull();
    expect(wrapped.slides.djSpotlight.topDj).not.toBeNull();
    expect(wrapped.slides.djSpotlight.superlatives.length).toBeGreaterThan(0);
    expect(wrapped.slides.arcadeSpotlight.champion).not.toBeNull();
    expect(wrapped.slides.poster.topTracks.length).toBeGreaterThan(0);
    expect(wrapped.slides.poster.headline).toContain("OFFICE WRAPPED");
  });
});
