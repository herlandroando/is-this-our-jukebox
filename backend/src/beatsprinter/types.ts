export type BeatSprinterStatus =
  | "idle"
  | "lobby"
  | "picking_song"
  | "song_loading"
  | "countdown"
  | "racing"
  | "race_result"
  | "game_over";

export interface BeatSprinterSettings {
  totalRaces: number; // 1, 3, or 5
}

export interface BeatSprinterGate {
  gateIndex: number;
  lineIndex: number;
  triggerTimeSec: number; // relative to race start audio time
  windowStartSec: number; // when gate opens for tap
  windowEndSec: number;   // when gate closes / passes
  contextBefore: string;  // text before blank [ ____ ]
  contextAfter: string;   // text after blank [ ____ ]
  lanes: [string, string, string]; // 3 choices [Left, Center, Right]
  correctLane: 0 | 1 | 2;
  targetWord: string;
}

export interface BeatSprinterRaceTrack {
  song: {
    videoId: string;
    title: string;
    artist: string;
    thumbnail?: string;
    duration: number;
  };
  startTimeSec: number;
  endTimeSec: number;
  durationSec: number; // e.g. ~75s
  trackLengthMeters: number; // default 1000m
  gates: BeatSprinterGate[];
  lyricsLines: Array<{
    time: number;
    text: string;
    romaji?: string;
    translation?: string;
  }>;
}

export interface BeatSprinterPlayer {
  id: string; // client id
  nickname: string;
  avatarSeed?: string;
  isHost: boolean;
  isReady: boolean;
  isOnline: boolean;
  audioOutputMode: "host" | "self";
  isAudioReady: boolean;

  // In-race live state:
  distanceMeters: number; // 0 to trackLengthMeters
  lane: 0 | 1 | 2; // current lane
  speed: number; // speed multiplier (base 1.0)
  combo: number;
  maxCombo: number;
  nitroPercent: number; // 0 to 100
  isNitroActive: boolean;
  stumbleUntilSec: number; // local race time when stumble ends
  isSlipstreamActive: boolean;
  raceScore: number;
  perfectCount: number;
  greatCount: number;
  missCount: number;
  hasFinished: boolean;
  finishTimeSec?: number;
  raceRank?: number;

  // Grand Prix accumulation:
  cupScore: number;
  hasPickedSong: boolean;
  lastRaceRank?: number;
}

export interface BeatSprinterPodiumEntry {
  rank: number;
  id: string;
  nickname: string;
  cupScore: number;
  totalRaces: number;
  bestCombo: number;
  totalPerfects: number;
}

export interface BeatSprinterGateResultSubmission {
  gateIndex: number;
  chosenLane: 0 | 1 | 2;
  reactionMs: number; // client local-clock reaction time
  clientAudioTime: number;
}

export interface BeatSprinterState {
  status: BeatSprinterStatus;
  hostClientId: string | null;
  isHostPlaying: boolean;
  currentRace: number; // 1, 2, 3...
  totalRaces: number; // default 3
  pickerPlayerId: string | null;
  pickerTimeLeft: number | null;
  currentTrack: BeatSprinterRaceTrack | null;
  players: Record<string, BeatSprinterPlayer>;
  playerOrder: string[];
  raceStartTime: number | null; // server timestamp (ms) when racing begins
  raceDurationSec: number; // ~75s
  countdownLeft: number | null; // 3, 2, 1
  winnerPlayerId: string | null;
  podium?: BeatSprinterPodiumEntry[];
  lastGateHit?: {
    playerId: string;
    gateIndex: number;
    isCorrect: boolean;
    rating: "PERFECT" | "GREAT" | "GOOD" | "MISS";
    nitroTriggered?: boolean;
    timestamp: number;
  } | null;
  audioIssueReports?: Array<{ playerId: string; nickname: string; timestamp: number }>;
}
