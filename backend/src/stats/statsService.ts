import { jukeboxDb } from "../db.ts";
import type {
  ArcadeGameSummary,
  ArcadeGameType,
  ArcadeHallEntry,
  ArcadeRecentMatch,
  AudioProvider,
  ChartArtistEntry,
  ChartTrackEntry,
  DjRankingEntry,
  HourlyActivityPoint,
  MoodBreakdownEntry,
  OfficeStatsSummary,
  OfficeSuperlative,
  StatsScope,
  StatsTimeframe,
  TrackMood,
  WrappedStoryPayload,
} from "../types.ts";

const EXCLUDED_REQUESTER_NAMES = new Set([
  "",
  "auto-dj",
  "auto-dj 🎧",
  "room history",
  "anonymous",
]);

const VALID_MOODS: TrackMood[] = ["hype", "lofi", "romance", "galau"];

function normalizeMood(raw?: string | null): TrackMood | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase() as TrackMood;
  return VALID_MOODS.includes(lower) ? lower : undefined;
}

function emptyGameSummary(): ArcadeGameSummary {
  return {
    wins: 0,
    podiums: 0,
    matches: 0,
    trophyPoints: 0,
    bestScore: 0,
  };
}

function createEmptyGameBreakdown(): Record<ArcadeGameType, ArcadeGameSummary> {
  return {
    trivia: emptyGameSummary(),
    lyricbomb: emptyGameSummary(),
    beatsprinter: emptyGameSummary(),
    rhythm: emptyGameSummary(),
  };
}

export function getTimeframeWindow(
  timeframe: StatsTimeframe = "week",
  now: Date = new Date()
): { timeframe: StatsTimeframe; sinceMs: number; periodLabel: string } {
  const nowMs = now.getTime();
  switch (timeframe) {
    case "today": {
      const midnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        0,
        0,
        0,
        0
      ).getTime();
      return { timeframe: "today", sinceMs: midnight, periodLabel: "Today" };
    }
    case "week":
      return {
        timeframe: "week",
        sinceMs: nowMs - 7 * 86_400_000,
        periodLabel: "Last 7 Days",
      };
    case "month":
      return {
        timeframe: "month",
        sinceMs: nowMs - 30 * 86_400_000,
        periodLabel: "Last 30 Days",
      };
    case "all":
    default:
      return { timeframe: "all", sinceMs: 0, periodLabel: "All-Time" };
  }
}

export function sanitizeTimeframe(raw?: string | null): StatsTimeframe {
  if (raw === "today" || raw === "week" || raw === "month" || raw === "all") {
    return raw;
  }
  return "week";
}

export function sanitizeScope(raw?: string | null): StatsScope {
  return raw === "mine" ? "mine" : "room";
}

type TrackPlayRow = ReturnType<typeof jukeboxDb.getTrackPlayRows>[number];

function isHumanRequesterRow(row: TrackPlayRow): boolean {
  if (row.was_auto_dj === 1) return false;
  const cid = (row.client_id || "").trim().toLowerCase();
  if (cid === "auto-dj") return false;
  const name = (row.requested_by || "").trim().toLowerCase();
  if (EXCLUDED_REQUESTER_NAMES.has(name)) return false;
  return true;
}

function formatHourShort(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${String(h).padStart(2, "0")}:00`;
}

function computeDjRankings(roomRows: TrackPlayRow[]): {
  rankings: DjRankingEntry[];
  earlyBird: { key: string; nickname: string; clientId?: string; count: number } | null;
  lateShift: { key: string; nickname: string; clientId?: string; count: number } | null;
  moodLeaders: Map<TrackMood, { key: string; nickname: string; clientId?: string; count: number }>;
} {
  interface DjAcc {
    clientKey: string;
    clientId?: string;
    nickname: string;
    tracksPlayed: number;
    totalUpvotes: number;
    totalReactions: number;
    vibeSkips: number;
    moodCounts: Map<TrackMood, number>;
    trackCounts: Map<string, { title: string; count: number }>;
    earlyCount: number;
    lateCount: number;
  }

  const djMap = new Map<string, DjAcc>();

  // roomRows are ordered by played_at DESC, so the first seen nickname is the latest display name
  for (const row of roomRows) {
    if (!isHumanRequesterRow(row)) continue;

    const cid = row.client_id?.trim() || undefined;
    const rawName = (row.requested_by || "").trim();
    const clientKey = cid ? `cid:${cid}` : `name:${rawName.toLowerCase()}`;
    const displayName = rawName || "Office DJ";

    let acc = djMap.get(clientKey);
    if (!acc) {
      acc = {
        clientKey,
        clientId: cid,
        nickname: displayName,
        tracksPlayed: 0,
        totalUpvotes: 0,
        totalReactions: 0,
        vibeSkips: 0,
        moodCounts: new Map(),
        trackCounts: new Map(),
        earlyCount: 0,
        lateCount: 0,
      };
      djMap.set(clientKey, acc);
    }

    acc.tracksPlayed += 1;
    acc.totalUpvotes += Math.max(1, Number(row.votes_count || 1));
    acc.totalReactions += Math.max(0, Number(row.reactions_count || 0));
    if (row.was_vibe_skipped === 1) {
      acc.vibeSkips += 1;
    }

    const mood = normalizeMood(row.mood) || normalizeMood(row.cached_mood);
    if (mood) {
      acc.moodCounts.set(mood, (acc.moodCounts.get(mood) || 0) + 1);
    }

    const existingTrack = acc.trackCounts.get(row.id);
    if (existingTrack) {
      existingTrack.count += 1;
    } else {
      acc.trackCounts.set(row.id, { title: row.title, count: 1 });
    }

    const hour = new Date(row.played_at).getHours();
    if (hour < 10) acc.earlyCount += 1;
    if (hour >= 17) acc.lateCount += 1;
  }

  const rankings: DjRankingEntry[] = [];
  let earlyBird: { key: string; nickname: string; clientId?: string; count: number } | null = null;
  let lateShift: { key: string; nickname: string; clientId?: string; count: number } | null = null;
  const moodLeaders = new Map<
    TrackMood,
    { key: string; nickname: string; clientId?: string; count: number }
  >();

  for (const acc of djMap.values()) {
    const extraUpvotes = Math.max(0, acc.totalUpvotes - acc.tracksPlayed);
    const djScore = Math.max(
      0,
      acc.tracksPlayed * 10 + extraUpvotes * 5 + acc.totalReactions * 1 - acc.vibeSkips * 15
    );

    let topMood: TrackMood | undefined;
    let topMoodCount = 0;
    for (const [m, cnt] of acc.moodCounts.entries()) {
      if (cnt > topMoodCount) {
        topMood = m;
        topMoodCount = cnt;
      }
      const curLeader = moodLeaders.get(m);
      if (!curLeader || cnt > curLeader.count) {
        moodLeaders.set(m, {
          key: acc.clientKey,
          nickname: acc.nickname,
          clientId: acc.clientId,
          count: cnt,
        });
      }
    }

    let topTrackTitle: string | undefined;
    let topTrackCount = 0;
    for (const t of acc.trackCounts.values()) {
      if (t.count > topTrackCount) {
        topTrackCount = t.count;
        topTrackTitle = t.title;
      }
    }

    if (acc.earlyCount >= 2 && (!earlyBird || acc.earlyCount > earlyBird.count)) {
      earlyBird = {
        key: acc.clientKey,
        nickname: acc.nickname,
        clientId: acc.clientId,
        count: acc.earlyCount,
      };
    }
    if (acc.lateCount >= 2 && (!lateShift || acc.lateCount > lateShift.count)) {
      lateShift = {
        key: acc.clientKey,
        nickname: acc.nickname,
        clientId: acc.clientId,
        count: acc.lateCount,
      };
    }

    rankings.push({
      rank: 0,
      clientKey: acc.clientKey,
      clientId: acc.clientId,
      nickname: acc.nickname,
      djScore,
      tracksPlayed: acc.tracksPlayed,
      totalUpvotes: acc.totalUpvotes,
      totalReactions: acc.totalReactions,
      vibeSkips: acc.vibeSkips,
      topMood,
      topTrackTitle,
      badges: [],
    });
  }

  rankings.sort(
    (a, b) =>
      b.djScore - a.djScore ||
      b.tracksPlayed - a.tracksPlayed ||
      b.totalUpvotes - a.totalUpvotes ||
      a.nickname.localeCompare(b.nickname)
  );

  rankings.forEach((entry, idx) => {
    entry.rank = idx + 1;
  });

  return { rankings, earlyBird, lateShift, moodLeaders };
}

function computeArcadeAggregation(
  sinceMs: number,
  gameFilter: "all" | ArcadeGameType = "all",
  includeRhythm: boolean = false
): {
  rankings: ArcadeHallEntry[];
  recentMatches: ArcadeRecentMatch[];
  totalMatches: number;
  topGame: ArcadeGameType | null;
} {
  if (gameFilter === "rhythm") {
    const rhythmRows = jukeboxDb.getRhythmScoresSince(sinceMs, 250);
    const byPlayer = new Map<
      string,
      {
        clientId: string;
        nickname: string;
        bestScore: number;
        matches: number;
      }
    >();

    for (const r of rhythmRows) {
      const cid = (r.client_id || "").trim() || `rhythm:${r.nickname.toLowerCase()}`;
      const existing = byPlayer.get(cid);
      if (!existing) {
        byPlayer.set(cid, {
          clientId: cid,
          nickname: r.nickname,
          bestScore: r.score,
          matches: 1,
        });
      } else {
        existing.matches += 1;
        if (r.score > existing.bestScore) {
          existing.bestScore = r.score;
        }
      }
    }

    const rankings: ArcadeHallEntry[] = Array.from(byPlayer.values())
      .sort((a, b) => b.bestScore - a.bestScore || b.matches - a.matches)
      .map((p, idx) => {
        const breakdown = createEmptyGameBreakdown();
        breakdown.rhythm = {
          wins: 0,
          podiums: 0,
          matches: p.matches,
          trophyPoints: 0,
          bestScore: p.bestScore,
        };
        return {
          rank: idx + 1,
          clientId: p.clientId,
          nickname: p.nickname,
          trophyPoints: 0,
          wins: 0,
          podiums: 0,
          matchesPlayed: p.matches,
          bestScore: p.bestScore,
          gameBreakdown: breakdown,
        };
      });

    const recentMatches: ArcadeRecentMatch[] = rhythmRows.slice(0, 12).map((r) => ({
      matchId: `rhythm_${r.id}`,
      gameType: "rhythm",
      playerCount: 1,
      winnerName: r.nickname,
      winnerScore: r.score,
      playedAt: r.created_at,
      podium: [
        {
          rank: 1,
          clientId: r.client_id,
          nickname: r.nickname,
          score: r.score,
        },
      ],
    }));

    return {
      rankings,
      recentMatches,
      totalMatches: rhythmRows.length,
      topGame: rhythmRows.length > 0 ? "rhythm" : null,
    };
  }

  const rows = jukeboxDb.getArcadeMatchRows(
    sinceMs,
    gameFilter === "all" ? undefined : gameFilter
  );

  interface PlayerAcc {
    clientId: string;
    nickname: string;
    trophyPoints: number;
    wins: number;
    podiums: number;
    matchesPlayed: number;
    bestScore: number;
    gameBreakdown: Record<ArcadeGameType, ArcadeGameSummary>;
  }

  const playerMap = new Map<string, PlayerAcc>();
  const matchMap = new Map<
    string,
    {
      matchId: string;
      gameType: ArcadeGameType;
      playerCount: number;
      playedAt: number;
      entries: Array<{ rank: number; clientId: string; nickname: string; score: number }>;
    }
  >();
  const gameMatchCounts = new Map<ArcadeGameType, Set<string>>();

  // rows are ordered by played_at DESC, placement ASC
  for (const r of rows) {
    const gameType = (r.game_type as ArcadeGameType) || "trivia";
    if (!gameMatchCounts.has(gameType)) {
      gameMatchCounts.set(gameType, new Set());
    }
    gameMatchCounts.get(gameType)!.add(r.match_id);

    let pAcc = playerMap.get(r.client_id);
    if (!pAcc) {
      pAcc = {
        clientId: r.client_id,
        nickname: r.nickname,
        trophyPoints: 0,
        wins: 0,
        podiums: 0,
        matchesPlayed: 0,
        bestScore: 0,
        gameBreakdown: createEmptyGameBreakdown(),
      };
      playerMap.set(r.client_id, pAcc);
    }

    const isPodium = r.player_count >= 2 && r.placement <= 3;
    pAcc.trophyPoints += Number(r.trophy_points || 0);
    pAcc.wins += r.is_winner === 1 ? 1 : 0;
    pAcc.podiums += isPodium ? 1 : 0;
    pAcc.matchesPlayed += 1;
    if (r.score > pAcc.bestScore) {
      pAcc.bestScore = r.score;
    }

    const gSum = pAcc.gameBreakdown[gameType];
    if (gSum) {
      gSum.wins += r.is_winner === 1 ? 1 : 0;
      gSum.podiums += isPodium ? 1 : 0;
      gSum.matches += 1;
      gSum.trophyPoints += Number(r.trophy_points || 0);
      if (r.score > gSum.bestScore) {
        gSum.bestScore = r.score;
      }
    }

    let mRec = matchMap.get(r.match_id);
    if (!mRec) {
      mRec = {
        matchId: r.match_id,
        gameType,
        playerCount: r.player_count,
        playedAt: r.played_at,
        entries: [],
      };
      matchMap.set(r.match_id, mRec);
    }
    mRec.entries.push({
      rank: r.placement,
      clientId: r.client_id,
      nickname: r.nickname,
      score: r.score,
    });
  }

  if (includeRhythm && gameFilter === "all") {
    const rhythmRows = jukeboxDb.getRhythmScoresSince(sinceMs, 100);
    for (const r of rhythmRows) {
      const cid = (r.client_id || "").trim();
      if (!cid) continue;
      let pAcc = playerMap.get(cid);
      if (!pAcc) {
        pAcc = {
          clientId: cid,
          nickname: r.nickname,
          trophyPoints: 0,
          wins: 0,
          podiums: 0,
          matchesPlayed: 0,
          bestScore: 0,
          gameBreakdown: createEmptyGameBreakdown(),
        };
        playerMap.set(cid, pAcc);
      }
      pAcc.matchesPlayed += 1;
      if (r.score > pAcc.bestScore) pAcc.bestScore = r.score;
      pAcc.gameBreakdown.rhythm.matches += 1;
      if (r.score > pAcc.gameBreakdown.rhythm.bestScore) {
        pAcc.gameBreakdown.rhythm.bestScore = r.score;
      }
    }
  }

  const rankings: ArcadeHallEntry[] = Array.from(playerMap.values())
    .sort((a, b) => {
      if (gameFilter !== "all") {
        const ga = a.gameBreakdown[gameFilter];
        const gb = b.gameBreakdown[gameFilter];
        return (
          gb.trophyPoints - ga.trophyPoints ||
          gb.wins - ga.wins ||
          gb.bestScore - ga.bestScore ||
          gb.matches - ga.matches ||
          a.nickname.localeCompare(b.nickname)
        );
      }
      return (
        b.trophyPoints - a.trophyPoints ||
        b.wins - a.wins ||
        b.bestScore - a.bestScore ||
        b.matchesPlayed - a.matchesPlayed ||
        a.nickname.localeCompare(b.nickname)
      );
    })
    .map((p, idx) => ({
      ...p,
      rank: idx + 1,
    }));

  const recentMatches: ArcadeRecentMatch[] = Array.from(matchMap.values())
    .sort((a, b) => b.playedAt - a.playedAt)
    .slice(0, 12)
    .map((m) => {
      const sortedEntries = [...m.entries].sort((a, b) => a.rank - b.rank);
      const top = sortedEntries[0];
      return {
        matchId: m.matchId,
        gameType: m.gameType,
        playerCount: m.playerCount,
        winnerName: top?.nickname || "Anonymous",
        winnerScore: top?.score || 0,
        playedAt: m.playedAt,
        podium: sortedEntries.slice(0, 3),
      };
    });

  let topGame: ArcadeGameType | null = null;
  let maxGameMatches = 0;
  for (const [g, set] of gameMatchCounts.entries()) {
    if (set.size > maxGameMatches) {
      maxGameMatches = set.size;
      topGame = g;
    }
  }

  return {
    rankings,
    recentMatches,
    totalMatches: matchMap.size,
    topGame,
  };
}

function buildSuperlatives(params: {
  djRankings: DjRankingEntry[];
  arcadeHall: ArcadeHallEntry[];
  dominantMood: TrackMood | null;
  earlyBird: { key: string; nickname: string; clientId?: string; count: number } | null;
  lateShift: { key: string; nickname: string; clientId?: string; count: number } | null;
  moodLeaders: Map<TrackMood, { key: string; nickname: string; clientId?: string; count: number }>;
}): OfficeSuperlative[] {
  const superlatives: OfficeSuperlative[] = [];
  const badgeTargets = new Map<string, string[]>();
  const addBadge = (clientKey: string, label: string) => {
    const arr = badgeTargets.get(clientKey) || [];
    if (!arr.includes(label)) arr.push(label);
    badgeTargets.set(clientKey, arr);
  };

  // 1. Aux Legend (#1 DJ Score)
  if (params.djRankings.length > 0 && params.djRankings[0].djScore > 0) {
    const top = params.djRankings[0];
    superlatives.push({
      id: "aux_legend",
      title: "Aux Legend",
      emoji: "👑",
      accent: "amber",
      recipientName: top.nickname,
      recipientClientId: top.clientId,
      statLabel: `${top.djScore.toLocaleString()} DJ PTS`,
      description: `Top office curator with ${top.tracksPlayed} track${top.tracksPlayed === 1 ? "" : "s"} played.`,
    });
    addBadge(top.clientKey, "Aux Legend");
  }

  // 2. Crowd Pleaser (highest extra upvotes + reactions per track, min 2 tracks)
  let bestPleaser: { dj: DjRankingEntry; ratio: number; engagement: number } | null = null;
  for (const dj of params.djRankings) {
    if (dj.tracksPlayed < 2) continue;
    const extraUpvotes = Math.max(0, dj.totalUpvotes - dj.tracksPlayed);
    const engagement = extraUpvotes + dj.totalReactions;
    if (engagement <= 0) continue;
    const ratio = engagement / dj.tracksPlayed;
    if (!bestPleaser || ratio > bestPleaser.ratio) {
      bestPleaser = { dj, ratio, engagement };
    }
  }
  if (bestPleaser) {
    superlatives.push({
      id: "crowd_pleaser",
      title: "Crowd Pleaser",
      emoji: "🔥",
      accent: "lime",
      recipientName: bestPleaser.dj.nickname,
      recipientClientId: bestPleaser.dj.clientId,
      statLabel: `${bestPleaser.ratio.toFixed(1)}x HYPE/TRACK`,
      description: `Pulled ${bestPleaser.engagement} extra upvotes & reactions across ${bestPleaser.dj.tracksPlayed} plays.`,
    });
    addBadge(bestPleaser.dj.clientKey, "Crowd Pleaser");
  }

  // 3. Mood Commander (dominant mood or highest mood count >= 2)
  const moodMeta: Record<TrackMood, { title: string; emoji: string; accent: "lime" | "cyan" | "amber" | "coral" }> = {
    hype: { title: "Hype Machine", emoji: "⚡", accent: "lime" },
    lofi: { title: "Lo-Fi Architect", emoji: "☕", accent: "cyan" },
    romance: { title: "City Pop Romantic", emoji: "🌸", accent: "amber" },
    galau: { title: "Galau Commander", emoji: "🌧️", accent: "coral" },
  };
  const preferredMood = params.dominantMood;
  let chosenMood: TrackMood | null = null;
  let chosenLeader: { key: string; nickname: string; clientId?: string; count: number } | null = null;
  if (preferredMood && (params.moodLeaders.get(preferredMood)?.count || 0) >= 2) {
    chosenMood = preferredMood;
    chosenLeader = params.moodLeaders.get(preferredMood)!;
  } else {
    for (const [m, leader] of params.moodLeaders.entries()) {
      if (leader.count >= 2 && (!chosenLeader || leader.count > chosenLeader.count)) {
        chosenMood = m;
        chosenLeader = leader;
      }
    }
  }
  if (chosenMood && chosenLeader) {
    const meta = moodMeta[chosenMood];
    superlatives.push({
      id: "mood_commander",
      title: meta.title,
      emoji: meta.emoji,
      accent: meta.accent,
      recipientName: chosenLeader.nickname,
      recipientClientId: chosenLeader.clientId,
      statLabel: `${chosenLeader.count} ${chosenMood.toUpperCase()} PICKS`,
      description: `Kept the room's ${chosenMood} energy locked in.`,
    });
    addBadge(chosenLeader.key, meta.title);
  }

  // 4. Early Bird / Late-Shift DJ
  if (params.earlyBird || params.lateShift) {
    const useEarly =
      params.earlyBird &&
      (!params.lateShift || params.earlyBird.count >= params.lateShift.count);
    if (useEarly && params.earlyBird) {
      superlatives.push({
        id: "shift_dj",
        title: "Early Bird DJ",
        emoji: "🌅",
        accent: "cyan",
        recipientName: params.earlyBird.nickname,
        recipientClientId: params.earlyBird.clientId,
        statLabel: `${params.earlyBird.count} AM PLAYS`,
        description: "Set the morning soundtrack before 10:00.",
      });
      addBadge(params.earlyBird.key, "Early Bird");
    } else if (params.lateShift) {
      superlatives.push({
        id: "shift_dj",
        title: "Late-Shift DJ",
        emoji: "🌙",
        accent: "cyan",
        recipientName: params.lateShift.nickname,
        recipientClientId: params.lateShift.clientId,
        statLabel: `${params.lateShift.count} PM PLAYS`,
        description: "Carried the late-afternoon & evening shift (17:00+).",
      });
      addBadge(params.lateShift.key, "Late-Shift");
    }
  }

  // 5. Arcade Monarch
  if (params.arcadeHall.length > 0 && params.arcadeHall[0].trophyPoints >= 1) {
    const champ = params.arcadeHall[0];
    superlatives.push({
      id: "arcade_monarch",
      title: "Arcade Monarch",
      emoji: "🏆",
      accent: "amber",
      recipientName: champ.nickname,
      recipientClientId: champ.clientId,
      statLabel: `${champ.trophyPoints} TROPHY PTS`,
      description: `${champ.wins} win${champ.wins === 1 ? "" : "s"} across ${champ.matchesPlayed} arcade match${champ.matchesPlayed === 1 ? "" : "es"}.`,
    });
  }

  // 6. Vibe Survivor (most vibe skips >= 2)
  let topSkipped: DjRankingEntry | null = null;
  for (const dj of params.djRankings) {
    if (dj.vibeSkips >= 2 && (!topSkipped || dj.vibeSkips > topSkipped.vibeSkips)) {
      topSkipped = dj;
    }
  }
  if (topSkipped) {
    superlatives.push({
      id: "vibe_survivor",
      title: "Plot Twist Selector",
      emoji: "🌀",
      accent: "coral",
      recipientName: topSkipped.nickname,
      recipientClientId: topSkipped.clientId,
      statLabel: `${topSkipped.vibeSkips} VIBE SKIPS`,
      description: "Dared to challenge the office room vibe with bold picks.",
    });
    addBadge(topSkipped.clientKey, "Bold Selector");
  }

  for (const dj of params.djRankings) {
    dj.badges = badgeTargets.get(dj.clientKey) || [];
  }

  return superlatives;
}

class StatsService {
  public getOfficeStats(options: {
    timeframe?: StatsTimeframe;
    scope?: StatsScope;
    clientId?: string;
    includeRhythm?: boolean;
  }): OfficeStatsSummary {
    const timeframe = sanitizeTimeframe(options.timeframe);
    const scope = sanitizeScope(options.scope);
    const clientId = options.clientId?.trim() || undefined;
    const { sinceMs, periodLabel } = getTimeframeWindow(timeframe);

    const roomRows = jukeboxDb.getTrackPlayRows(sinceMs);
    const scopedRows =
      scope === "mine" && clientId
        ? roomRows.filter((r) => (r.client_id || "").trim() === clientId)
        : roomRows;

    // 1. Hourly activity & totals
    const hourlyActivity: HourlyActivityPoint[] = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      plays: 0,
      minutes: 0,
    }));

    let totalDurationSec = 0;
    let totalUpvotes = 0;
    let totalReactions = 0;
    let vibeSkips = 0;
    const moodCountMap = new Map<TrackMood, number>();

    interface TrackAcc {
      id: string;
      provider: AudioProvider;
      permalink?: string;
      title: string;
      artist: string;
      thumbnail: string;
      duration: number;
      playCount: number;
      lastPlayedAt: number;
      totalVotes: number;
      totalReactions: number;
      skipCount: number;
      starCount: number;
      mood?: TrackMood;
      genre?: string;
      requesterCounts: Map<string, number>;
    }

    interface ArtistAcc {
      artist: string;
      playCount: number;
      trackIds: Set<string>;
      totalDurationSec: number;
      topTrackThumbnail?: string;
      topTrackPlays: number;
      moodCounts: Map<TrackMood, number>;
    }

    const trackMap = new Map<string, TrackAcc>();
    const artistMap = new Map<string, ArtistAcc>();

    for (const row of scopedRows) {
      const dur = Math.max(0, Number(row.duration || 0));
      const votes = Math.max(1, Number(row.votes_count || 1));
      const reacts = Math.max(0, Number(row.reactions_count || 0));
      const skipped = row.was_vibe_skipped === 1 ? 1 : 0;
      const mood = normalizeMood(row.mood) || normalizeMood(row.cached_mood);

      totalDurationSec += dur;
      totalUpvotes += votes;
      totalReactions += reacts;
      vibeSkips += skipped;

      const hr = new Date(row.played_at).getHours();
      if (hourlyActivity[hr]) {
        hourlyActivity[hr].plays += 1;
        hourlyActivity[hr].minutes += Math.round(dur / 60);
      }

      if (mood) {
        moodCountMap.set(mood, (moodCountMap.get(mood) || 0) + 1);
      }

      // Track aggregation
      let tAcc = trackMap.get(row.id);
      if (!tAcc) {
        tAcc = {
          id: row.id,
          provider: (row.provider as AudioProvider) || "yt",
          permalink: row.permalink || undefined,
          title: row.title,
          artist: row.artist,
          thumbnail: row.thumbnail || "",
          duration: dur,
          playCount: 0,
          lastPlayedAt: row.played_at,
          totalVotes: 0,
          totalReactions: 0,
          skipCount: 0,
          starCount: Number(row.star_count || 0),
          mood,
          genre: row.cached_genre || undefined,
          requesterCounts: new Map(),
        };
        trackMap.set(row.id, tAcc);
      }
      tAcc.playCount += 1;
      if (row.played_at > tAcc.lastPlayedAt) tAcc.lastPlayedAt = row.played_at;
      if (!tAcc.thumbnail && row.thumbnail) tAcc.thumbnail = row.thumbnail;
      if (!tAcc.mood && mood) tAcc.mood = mood;
      tAcc.totalVotes += votes;
      tAcc.totalReactions += reacts;
      tAcc.skipCount += skipped;

      if (isHumanRequesterRow(row) && row.requested_by?.trim()) {
        const reqName = row.requested_by.trim();
        tAcc.requesterCounts.set(reqName, (tAcc.requesterCounts.get(reqName) || 0) + 1);
      }

      // Artist aggregation
      const artistLabel = (row.artist || "Unknown Artist").trim() || "Unknown Artist";
      const artistKey = artistLabel.toLowerCase();
      let aAcc = artistMap.get(artistKey);
      if (!aAcc) {
        aAcc = {
          artist: artistLabel,
          playCount: 0,
          trackIds: new Set(),
          totalDurationSec: 0,
          topTrackThumbnail: row.thumbnail || undefined,
          topTrackPlays: 0,
          moodCounts: new Map(),
        };
        artistMap.set(artistKey, aAcc);
      }
      aAcc.playCount += 1;
      aAcc.trackIds.add(row.id);
      aAcc.totalDurationSec += dur;
      if (!aAcc.topTrackThumbnail && row.thumbnail) {
        aAcc.topTrackThumbnail = row.thumbnail;
      }
      if (mood) {
        aAcc.moodCounts.set(mood, (aAcc.moodCounts.get(mood) || 0) + 1);
      }
    }

    // Peak hour
    let peakHour: { hour: number; plays: number } | null = null;
    for (const h of hourlyActivity) {
      if (h.plays > 0 && (!peakHour || h.plays > peakHour.plays)) {
        peakHour = { hour: h.hour, plays: h.plays };
      }
    }

    // Mood breakdown
    const totalMoodHits = Array.from(moodCountMap.values()).reduce((s, v) => s + v, 0);
    const moodBreakdown: MoodBreakdownEntry[] = VALID_MOODS.map((m) => {
      const count = moodCountMap.get(m) || 0;
      const percent = totalMoodHits > 0 ? Math.round((count / totalMoodHits) * 100) : 0;
      return { mood: m, count, percent };
    })
      .filter((entry) => entry.count > 0)
      .sort((a, b) => b.count - a.count);

    const dominantMood: TrackMood | null = moodBreakdown[0]?.mood || null;

    // Top tracks
    const topTracks: ChartTrackEntry[] = Array.from(trackMap.values())
      .map((t) => {
        let topRequester: string | undefined;
        let topReqCount = 0;
        for (const [name, cnt] of t.requesterCounts.entries()) {
          if (cnt > topReqCount) {
            topReqCount = cnt;
            topRequester = name;
          }
        }
        return {
          id: t.id,
          provider: t.provider,
          permalink: t.permalink,
          title: t.title,
          artist: t.artist,
          thumbnail: t.thumbnail,
          duration: t.duration,
          playCount: t.playCount,
          lastPlayedAt: t.lastPlayedAt,
          totalVotes: t.totalVotes,
          totalReactions: t.totalReactions,
          skipCount: t.skipCount,
          starCount: t.starCount,
          mood: t.mood,
          genre: t.genre,
          topRequester,
        };
      })
      .sort(
        (a, b) =>
          b.playCount - a.playCount ||
          b.totalVotes - a.totalVotes ||
          b.lastPlayedAt - a.lastPlayedAt
      )
      .slice(0, 25);

    // Top artists
    const topArtists: ChartArtistEntry[] = Array.from(artistMap.values())
      .map((a) => {
        let artistMood: TrackMood | undefined;
        let maxCnt = 0;
        for (const [m, cnt] of a.moodCounts.entries()) {
          if (cnt > maxCnt) {
            maxCnt = cnt;
            artistMood = m;
          }
        }
        return {
          artist: a.artist,
          playCount: a.playCount,
          uniqueTracks: a.trackIds.size,
          totalDurationSec: a.totalDurationSec,
          topTrackThumbnail: a.topTrackThumbnail,
          dominantMood: artistMood,
        };
      })
      .sort((a, b) => b.playCount - a.playCount || b.uniqueTracks - a.uniqueTracks)
      .slice(0, 15);

    // Room-wide DJ Rankings & Arcade Hall
    const djStats = computeDjRankings(roomRows);
    const arcadeAgg = computeArcadeAggregation(sinceMs, "all", Boolean(options.includeRhythm));

    const superlatives = buildSuperlatives({
      djRankings: djStats.rankings,
      arcadeHall: arcadeAgg.rankings,
      dominantMood,
      earlyBird: djStats.earlyBird,
      lateShift: djStats.lateShift,
      moodLeaders: djStats.moodLeaders,
    });

    // Personal rank & scoped arcade matches
    let personalRank: OfficeStatsSummary["personalRank"] | undefined;
    let scopedArcadeMatches = arcadeAgg.totalMatches;
    let scopedRecentMatches = arcadeAgg.recentMatches;

    if (clientId) {
      const myRows = roomRows.filter((r) => (r.client_id || "").trim() === clientId);
      const myArtists = new Map<string, number>();
      const myMoods = new Map<TrackMood, number>();
      for (const r of myRows) {
        const aName = (r.artist || "").trim();
        if (aName) myArtists.set(aName, (myArtists.get(aName) || 0) + 1);
        const m = normalizeMood(r.mood) || normalizeMood(r.cached_mood);
        if (m) myMoods.set(m, (myMoods.get(m) || 0) + 1);
      }

      let favArtist: string | null = null;
      let favArtistCnt = 0;
      for (const [name, cnt] of myArtists.entries()) {
        if (cnt > favArtistCnt) {
          favArtistCnt = cnt;
          favArtist = name;
        }
      }

      let myTopMood: TrackMood | null = null;
      let myTopMoodCnt = 0;
      for (const [m, cnt] of myMoods.entries()) {
        if (cnt > myTopMoodCnt) {
          myTopMoodCnt = cnt;
          myTopMood = m;
        }
      }

      const djIdx = djStats.rankings.findIndex((d) => d.clientId === clientId);
      const arcadeIdx = arcadeAgg.rankings.findIndex((a) => a.clientId === clientId);

      personalRank = {
        djRank: djIdx >= 0 ? djIdx + 1 : null,
        arcadeRank: arcadeIdx >= 0 ? arcadeIdx + 1 : null,
        favoriteArtist: favArtist,
        topMood: myTopMood,
      };

      if (scope === "mine") {
        const myArcadeRows = jukeboxDb.getArcadeMatchRows(sinceMs, undefined, clientId);
        const myMatchIds = new Set(myArcadeRows.map((r) => r.match_id));
        scopedArcadeMatches = myMatchIds.size;
        scopedRecentMatches = arcadeAgg.recentMatches.filter((m) =>
          myMatchIds.has(m.matchId)
        );
      }
    }

    return {
      timeframe,
      scope,
      periodLabel,
      generatedAt: Date.now(),
      totals: {
        plays: scopedRows.length,
        uniqueTracks: trackMap.size,
        uniqueArtists: artistMap.size,
        totalMinutes: Math.round(totalDurationSec / 60),
        totalUpvotes,
        totalReactions,
        vibeSkips,
        arcadeMatches: scopedArcadeMatches,
        activeDjs: djStats.rankings.length,
      },
      peakHour,
      dominantMood,
      moodBreakdown,
      hourlyActivity,
      topTracks,
      topArtists,
      djRankings: djStats.rankings,
      superlatives,
      arcadeHall: arcadeAgg.rankings,
      recentArcadeMatches: scopedRecentMatches,
      personalRank,
    };
  }

  public getArcadeLeaderboard(options: {
    timeframe?: StatsTimeframe;
    game?: "all" | ArcadeGameType;
    limit?: number;
    includeRhythm?: boolean;
  }): {
    timeframe: StatsTimeframe;
    periodLabel: string;
    game: "all" | ArcadeGameType;
    rankings: ArcadeHallEntry[];
    recentMatches: ArcadeRecentMatch[];
  } {
    const timeframe = sanitizeTimeframe(options.timeframe);
    const { sinceMs, periodLabel } = getTimeframeWindow(timeframe);
    const rawGame = options.game;
    const game: "all" | ArcadeGameType =
      rawGame === "trivia" ||
      rawGame === "lyricbomb" ||
      rawGame === "beatsprinter" ||
      rawGame === "rhythm"
        ? rawGame
        : "all";
    const limit = Math.max(1, Math.min(100, Number(options.limit || 25)));
    const agg = computeArcadeAggregation(sinceMs, game, Boolean(options.includeRhythm));

    return {
      timeframe,
      periodLabel,
      game,
      rankings: agg.rankings.slice(0, limit),
      recentMatches: agg.recentMatches,
    };
  }

  public getOfficeWrapped(options: {
    timeframe?: StatsTimeframe;
    scope?: StatsScope;
    clientId?: string;
    includeRhythm?: boolean;
  }): WrappedStoryPayload {
    const summary = this.getOfficeStats(options);
    const isPersonal = summary.scope === "mine" && Boolean(options.clientId);
    const hasEnoughData = summary.totals.plays >= 1 || summary.totals.arcadeMatches >= 1;
    const dominantMood: TrackMood = summary.dominantMood || "hype";

    const introLine =
      summary.totals.plays === 0
        ? "The booth is warmed up and waiting for your first requests! Queue a song to start writing history~ 🎧"
        : isPersonal
        ? `You queued ${summary.totals.plays} banger${summary.totals.plays === 1 ? "" : "s"} (${summary.totals.totalMinutes} mins) across ${summary.totals.uniqueArtists} artists ${summary.periodLabel.toLowerCase()}! Solid taste~ ✨`
        : `Ehehe~ The office speakers spun ${summary.totals.plays} tracks for ${summary.totals.totalMinutes} minutes ${summary.periodLabel.toLowerCase()}! That's serious studio energy! 📻⚡`;

    const topTrack = summary.topTracks[0] || null;
    const anthemLine = topTrack
      ? `No contest! "${topTrack.title}" by ${topTrack.artist} owned the room with ${topTrack.playCount} spin${topTrack.playCount === 1 ? "" : "s"}${topTrack.topRequester ? ` (powered by ${topTrack.topRequester})` : ""}! 🔥`
      : "No #1 Anthem yet — hit Catalog and crown the first office banger!";

    const moodLines: Record<TrackMood, string> = {
      hype: "High-voltage bass and pure hype energy ruled the desk speakers! Nobody slept on this shift~ ⚡🔥",
      lofi: "Cozy Midnight Lo-Fi carried the focus sprint. Peak productive office soundtrack right here~ ☕🌧️",
      romance: "Sweet City Pop & love songs kept the room glowing warm! Someone's definitely vibing~ 🌸💖",
      galau: "Aww, late-night Galau feels hit hard this period... Juke-chan's passing the tissues! 🌧️🥺",
    };

    const peakStr = summary.peakHour
      ? ` Peak broadcast hour hit at ${formatHourShort(summary.peakHour.hour)} (${summary.peakHour.plays} plays).`
      : "";
    const moodDnaLine =
      summary.moodBreakdown.length > 0
        ? `${moodLines[dominantMood]}${peakStr}`
        : `Juke-chan's mood radar is ready!${peakStr || " Play a few more songs to unlock your office Mood DNA~"}`;

    const topDj = summary.djRankings[0] || null;
    const personalDjRank = summary.personalRank?.djRank ?? null;
    const djLine = topDj
      ? isPersonal && personalDjRank
        ? `You're sitting at DJ Rank #${personalDjRank} in the room! Meanwhile ${topDj.nickname} leads the board with ${topDj.djScore.toLocaleString()} DJ pts~ 👑`
        : `All hail ${topDj.nickname}, our #1 Office DJ with ${topDj.djScore.toLocaleString()} DJ pts and ${topDj.tracksPlayed} curated tracks! 👑✨`
      : "The DJ throne is wide open! Request tracks and earn upvotes to claim the crown~";

    const arcadeAgg = computeArcadeAggregation(
      getTimeframeWindow(summary.timeframe).sinceMs,
      "all",
      Boolean(options.includeRhythm)
    );
    const champ = summary.arcadeHall[0] || null;
    const gameLabels: Record<ArcadeGameType, string> = {
      trivia: "Song Guess Trivia",
      lyricbomb: "Lyric Bomb",
      beatsprinter: "Beat Sprinter",
      rhythm: "Rhythm 4K",
    };
    const arcadeLine = champ
      ? `${champ.nickname} dominated the Office Arcade with ${champ.trophyPoints} Trophy Pts and ${champ.wins} win${champ.wins === 1 ? "" : "s"}!${arcadeAgg.topGame ? ` Room favorite: ${gameLabels[arcadeAgg.topGame]}!` : ""} 🏆`
      : "No multiplayer Arcade podiums recorded yet — fire up Song Guess, Lyric Bomb, or Beat Sprinter!";

    const headline = isPersonal
      ? `MY JUKEBOX WRAPPED // ${summary.periodLabel.toUpperCase()}`
      : `OFFICE WRAPPED // ${summary.periodLabel.toUpperCase()}`;

    return {
      timeframe: summary.timeframe,
      scope: summary.scope,
      periodLabel: summary.periodLabel,
      hasEnoughData,
      jukeChanMood: dominantMood,
      slides: {
        intro: {
          totalPlays: summary.totals.plays,
          totalMinutes: summary.totals.totalMinutes,
          uniqueTracks: summary.totals.uniqueTracks,
          uniqueArtists: summary.totals.uniqueArtists,
          jukeLine: introLine,
        },
        anthem: {
          track: topTrack,
          jukeLine: anthemLine,
        },
        moodDna: {
          dominantMood,
          breakdown: summary.moodBreakdown,
          peakHour: summary.peakHour,
          jukeLine: moodDnaLine,
        },
        djSpotlight: {
          topDj,
          superlatives: summary.superlatives,
          personalDjRank,
          jukeLine: djLine,
        },
        arcadeSpotlight: {
          champion: champ,
          totalMatches: summary.totals.arcadeMatches,
          topGame: arcadeAgg.topGame,
          jukeLine: arcadeLine,
        },
        poster: {
          headline,
          topTracks: summary.topTracks.slice(0, 5),
          topArtists: summary.topArtists.slice(0, 3),
          topDjName: topDj?.nickname || null,
          arcadeChampName: champ?.nickname || null,
          dominantMood,
          totalMinutes: summary.totals.totalMinutes,
          totalPlays: summary.totals.plays,
        },
      },
    };
  }
}

export const statsService = new StatsService();
