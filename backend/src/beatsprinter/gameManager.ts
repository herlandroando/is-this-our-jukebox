import type {
  BeatSprinterGateResultSubmission,
  BeatSprinterPlayer,
  BeatSprinterPodiumEntry,
  BeatSprinterRaceTrack,
  BeatSprinterState,
} from "./types.ts";
import { buildRaceTrack } from "./trackBuilder.ts";
import { getLyrics } from "../lyrics/index.ts";
import { getVerifiedLyricBombPresets } from "../lyricbomb/songCatalog.ts";
import { queueStore } from "../queue/store.ts";
import { jukeboxDb, isTestingTrack } from "../db.ts";
import { resolveStreamUrl } from "../stream/resolver.ts";
import { memoryBufferManager } from "../stream/memoryBuffer.ts";

export type BeatSprinterEventListener = (
  state: BeatSprinterState,
  eventType: string,
  payload?: any
) => void;

const DEFAULT_TOTAL_RACES = 3;
const PICKER_TIMEOUT_SEC = 40;
const AUDIO_BUFFER_TIMEOUT_MS = 20000; // max 20 seconds buffer wait
const TICK_INTERVAL_MS = 250;

class BeatSprinterGameManager {
  private state: BeatSprinterState = this.getInitialState();
  private listeners: Set<BeatSprinterEventListener> = new Set();
  private pickerTimerInterval: ReturnType<typeof setInterval> | null = null;
  private countdownTimerInterval: ReturnType<typeof setInterval> | null = null;
  private raceTickInterval: ReturnType<typeof setInterval> | null = null;
  private audioBarrierTimeout: ReturnType<typeof setTimeout> | null = null;
  private raceFinishTimeout: ReturnType<typeof setTimeout> | null = null;
  private readyAudioClients: Set<string> = new Set();
  private hostNickname = "Host DJ";
  private playedSongIds: Set<string> = new Set();
  private playerAnsweredGates = new Map<string, Set<number>>();

  private getInitialState(): BeatSprinterState {
    return {
      status: "idle",
      hostClientId: null,
      isHostPlaying: true,
      currentRace: 1,
      totalRaces: DEFAULT_TOTAL_RACES,
      pickerPlayerId: null,
      pickerTimeLeft: null,
      currentTrack: null,
      players: {},
      playerOrder: [],
      raceStartTime: null,
      raceDurationSec: 75,
      countdownLeft: null,
      winnerPlayerId: null,
      podium: undefined,
      lastGateHit: null,
    };
  }

  public getState(): BeatSprinterState {
    return this.state;
  }

  public subscribe(listener: BeatSprinterEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(eventType: string, payload?: any): void {
    for (const listener of this.listeners) {
      try {
        listener(this.state, eventType, payload);
      } catch (err) {
        console.error("[BeatSprinter] Error in listener:", err);
      }
    }
  }

  private createDefaultPlayer(id: string, nickname: string, isHost: boolean): BeatSprinterPlayer {
    return {
      id,
      nickname: nickname || (isHost ? "Host DJ" : `Racer ${Object.keys(this.state.players).length + 1}`),
      isHost,
      isReady: isHost,
      isOnline: true,
      audioOutputMode: "host",
      isAudioReady: false,
      distanceMeters: 0,
      lane: 1, // center lane
      speed: 1.0,
      combo: 0,
      maxCombo: 0,
      nitroPercent: 0,
      isNitroActive: false,
      stumbleUntilSec: 0,
      isSlipstreamActive: false,
      raceScore: 0,
      perfectCount: 0,
      greatCount: 0,
      missCount: 0,
      hasFinished: false,
      cupScore: 0,
      hasPickedSong: false,
    };
  }

  // --- Lobby Management ---

  public createLobby(hostClientId: string, hostNickname = "Host DJ"): BeatSprinterState {
    this.clearAllTimers();
    this.state = this.getInitialState();
    this.state.status = "lobby";
    this.state.hostClientId = hostClientId;
    this.hostNickname = hostNickname;

    const hostPlayer = this.createDefaultPlayer(hostClientId, hostNickname, true);
    this.state.players[hostClientId] = hostPlayer;
    this.state.playerOrder = [hostClientId];

    this.emit("lobbyCreated", { hostId: hostClientId });
    return this.state;
  }

  public join(clientId: string, nickname = ""): boolean {
    if (this.state.status === "idle") return false;

    if (this.state.players[clientId]) {
      this.state.players[clientId].isOnline = true;
      if (nickname) this.state.players[clientId].nickname = nickname;
      this.emit("playerUpdated", { playerId: clientId });
      return true;
    }

    if (this.state.status !== "lobby") {
      // Spectator / late-joiner
      const player = this.createDefaultPlayer(clientId, nickname, false);
      player.isReady = false;
      this.state.players[clientId] = player;
      this.state.playerOrder.push(clientId);
      this.emit("playerJoined", { playerId: clientId });
      return true;
    }

    const player = this.createDefaultPlayer(clientId, nickname, false);
    this.state.players[clientId] = player;
    this.state.playerOrder.push(clientId);

    this.emit("playerJoined", { playerId: clientId });
    return true;
  }

  public leave(clientId: string): void {
    if (!this.state.players[clientId]) return;

    if (this.state.status === "lobby") {
      delete this.state.players[clientId];
      this.state.playerOrder = this.state.playerOrder.filter((id) => id !== clientId);

      if (clientId === this.state.hostClientId) {
        const nextHostId = this.state.playerOrder[0];
        if (nextHostId && this.state.players[nextHostId]) {
          this.state.hostClientId = nextHostId;
          this.state.players[nextHostId].isHost = true;
          this.emit("hostChanged", { newHostId: nextHostId });
        } else {
          this.close();
          return;
        }
      }
      this.emit("playerLeft", { playerId: clientId });
    } else {
      this.state.players[clientId].isOnline = false;
      this.emit("playerLeft", { playerId: clientId });
    }
  }

  public setReady(clientId: string, isReady: boolean): void {
    const player = this.state.players[clientId];
    if (!player || this.state.status !== "lobby") return;
    player.isReady = isReady;
    this.emit("playerReady", { playerId: clientId, isReady });
  }

  public setHostPlaying(isPlaying: boolean): void {
    this.state.isHostPlaying = isPlaying;
    if (this.state.hostClientId && this.state.players[this.state.hostClientId]) {
      this.state.players[this.state.hostClientId].isReady = isPlaying;
    }
    this.emit("settingsUpdated");
  }

  public setTotalRaces(totalRaces: number): void {
    if (totalRaces === 1 || totalRaces === 3 || totalRaces === 5) {
      this.state.totalRaces = totalRaces;
      this.emit("settingsUpdated");
    }
  }

  public setAudioMode(clientId: string, mode: "host" | "self"): void {
    const player = this.state.players[clientId];
    if (player) {
      player.audioOutputMode = mode;
      this.emit("playerUpdated", { playerId: clientId });
    }
  }

  // --- Rotating Picker Logic ---

  /**
   * Selects the next song picker:
   * Race 1: Random active racer.
   * Race 2+: The active racer who hasn't picked a song yet, prioritizing lowest rank in previous race (Loser Picks Next).
   */
  public selectNextPicker(): string | null {
    const activeIds = this.state.playerOrder.filter((id) => {
      const p = this.state.players[id];
      return p && p.isOnline && (p.id !== this.state.hostClientId || this.state.isHostPlaying);
    });

    if (activeIds.length === 0) return null;

    // Filter players who haven't picked yet
    let candidates = activeIds.filter((id) => !this.state.players[id].hasPickedSong);

    // If everyone has picked, reset picker status
    if (candidates.length === 0) {
      for (const id of activeIds) {
        if (this.state.players[id]) this.state.players[id].hasPickedSong = false;
      }
      candidates = activeIds;
    }

    if (this.state.currentRace === 1) {
      // Race 1: Random pick
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      return pick || candidates[0];
    }

    // Race 2+: Sort by last race rank descending (worst rank first = highest number)
    candidates.sort((a, b) => {
      const rankA = this.state.players[a].lastRaceRank ?? 99;
      const rankB = this.state.players[b].lastRaceRank ?? 99;
      return rankB - rankA;
    });

    return candidates[0] || activeIds[0];
  }

  // --- Starting Grand Prix & Races ---

  public startTournament(): boolean {
    if (this.state.status !== "lobby") return false;

    // Pause background jukebox playback so game audio is primary
    try {
      queueStore.pauseForTrivia();
    } catch {}

    this.state.currentRace = 1;
    for (const id of Object.keys(this.state.players)) {
      const p = this.state.players[id];
      p.cupScore = 0;
      p.hasPickedSong = false;
      p.lastRaceRank = undefined;
    }

    return this.startPickingSong();
  }

  public startPickingSong(preservePicker = false): boolean {
    const pickerId =
      preservePicker && this.state.pickerPlayerId
        ? this.state.pickerPlayerId
        : this.selectNextPicker();
    if (!pickerId) return false;

    this.state.status = "picking_song";
    this.state.pickerPlayerId = pickerId;
    this.state.pickerTimeLeft = null; // Untimed like Lyric Bomb
    this.state.currentTrack = null;
    this.state.audioIssueReports = [];
    this.playerAnsweredGates.clear();

    if (this.state.players[pickerId]) {
      this.state.players[pickerId].hasPickedSong = true;
    }

    if (this.pickerTimerInterval) {
      clearInterval(this.pickerTimerInterval);
      this.pickerTimerInterval = null;
    }

    this.emit("pickingSongStarted", { pickerPlayerId: pickerId });
    return true;
  }

  private async preWarmAudioStream(videoId: string): Promise<void> {
    if (!videoId || process.env.NODE_ENV === "test") return;
    try {
      const streamUrl = await resolveStreamUrl(videoId, "yt");
      if (streamUrl) {
        await memoryBufferManager.getOrStartBuffer(videoId, "yt", streamUrl);
      }
    } catch (err) {
      console.warn(`[BeatSprinter] Stream pre-warm warning for ${videoId}:`, err);
    }
  }

  public async selectSong(song: {
    videoId: string;
    title: string;
    artist: string;
    duration: number;
    thumbnail?: string;
  }): Promise<boolean> {
    if (this.state.status !== "picking_song") return false;

    if (this.pickerTimerInterval) {
      clearInterval(this.pickerTimerInterval);
      this.pickerTimerInterval = null;
    }

    this.state.status = "song_loading";
    this.state.pickerTimeLeft = null;
    this.readyAudioClients.clear();

    // Reset race player stats
    for (const id of Object.keys(this.state.players)) {
      const p = this.state.players[id];
      p.distanceMeters = 0;
      p.lane = 1;
      p.speed = 1.0;
      p.combo = 0;
      p.maxCombo = 0;
      p.nitroPercent = 0;
      p.isNitroActive = false;
      p.stumbleUntilSec = 0;
      p.isSlipstreamActive = false;
      p.raceScore = 0;
      p.perfectCount = 0;
      p.greatCount = 0;
      p.missCount = 0;
      p.hasFinished = false;
      p.finishTimeSec = undefined;
      // Host and players with audioOutputMode === "self" will buffer; others ready immediately
      p.isAudioReady = !p.isHost && p.audioOutputMode !== "self";
    }

    this.emit("songLoading", { song });

    const preWarmPromise = this.preWarmAudioStream(song.videoId);

    try {
      const lyricsData = await getLyrics(song.title, song.artist, {
        duration: song.duration,
        videoId: song.videoId,
      });
      const lines = lyricsData?.lines || [];

      // If lyrics are unavailable or too sparse, generate synthetic lines or fallback
      const validLines = lines.length >= 3 ? lines : this.generateFallbackLyrics(song);

      const raceTrack = buildRaceTrack(song, validLines, {
        targetDurationSec: 75,
        trackLengthMeters: 1000,
      });

      this.state.currentTrack = raceTrack;
      this.state.raceDurationSec = raceTrack.durationSec;
      this.playedSongIds.add(song.videoId);

      await Promise.race([
        preWarmPromise,
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);

      this.emit("trackReady", { track: raceTrack });
      this.checkAudioReadyAndStartBarrier();
      return true;
    } catch (err) {
      console.error("[BeatSprinter] Error loading song lyrics:", err);
      // Fallback track build
      const raceTrack = buildRaceTrack(song, this.generateFallbackLyrics(song), {
        targetDurationSec: 75,
        trackLengthMeters: 1000,
      });
      this.state.currentTrack = raceTrack;
      this.state.raceDurationSec = raceTrack.durationSec;

      await Promise.race([
        preWarmPromise,
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);

      this.emit("trackReady", { track: raceTrack });
      this.checkAudioReadyAndStartBarrier();
      return true;
    }
  }

  public async randomSong(): Promise<boolean> {
    const presets = getVerifiedLyricBombPresets();
    const available = presets.filter((p) => !this.playedSongIds.has(p.videoId));
    const pool = available.length > 0 ? available : presets;
    const picked = pool[Math.floor(Math.random() * pool.length)];

    if (!picked) {
      return this.selectSong({
        videoId: "k1BfsO0mxWQ",
        title: "Dan...",
        artist: "Sheila On 7",
        duration: 286,
      });
    }

    return this.selectSong({
      videoId: picked.videoId,
      title: picked.title,
      artist: picked.artist,
      duration: picked.duration,
    });
  }

  // --- Smart Audio Buffer Barrier ---

  public audioReady(clientId: string): void {
    if (this.state.status !== "song_loading") return;
    this.readyAudioClients.add(clientId);

    if (this.state.players[clientId]) {
      this.state.players[clientId].isAudioReady = true;
    }

    this.emit("audioReadyUpdate", { clientId });
    this.checkAudioReadyAndStartBarrier();
  }

  private checkAudioReadyAndStartBarrier(): void {
    if (this.state.status !== "song_loading" || !this.state.currentTrack) return;

    // Determine who needs audio buffering: Host + players with audioOutputMode === "self"
    const requiredClientIds = new Set<string>();
    if (process.env.NODE_ENV !== "test") {
      if (this.state.hostClientId && this.state.players[this.state.hostClientId]?.isOnline) {
        requiredClientIds.add(this.state.hostClientId);
      }
      for (const p of Object.values(this.state.players)) {
        if (p.isOnline && (p.isHost || p.audioOutputMode === "self")) {
          requiredClientIds.add(p.id);
        }
      }
    }

    const allReady =
      requiredClientIds.size === 0 ||
      Array.from(requiredClientIds).every((reqId) => this.readyAudioClients.has(reqId));

    if (allReady) {
      if (this.audioBarrierTimeout) {
        clearTimeout(this.audioBarrierTimeout);
        this.audioBarrierTimeout = null;
      }
      this.startCountdown();
      return;
    }

    // Set fallback barrier timeout (max 4.5s fallback so race never hangs)
    if (!this.audioBarrierTimeout) {
      this.audioBarrierTimeout = setTimeout(() => {
        this.audioBarrierTimeout = null;
        if (this.state.status === "song_loading") {
          console.log("[BeatSprinter] Buffer timeout reached -> forcing race countdown");
          this.startCountdown();
        }
      }, 4500);
    }
  }

  private startCountdown(): void {
    if (this.countdownTimerInterval) clearInterval(this.countdownTimerInterval);
    this.state.status = "countdown";
    this.state.countdownLeft = 3;
    this.emit("countdownTick", { count: 3 });

    this.countdownTimerInterval = setInterval(() => {
      if (this.state.status !== "countdown") {
        if (this.countdownTimerInterval) clearInterval(this.countdownTimerInterval);
        return;
      }

      if (this.state.countdownLeft !== null) {
        this.state.countdownLeft--;
        if (this.state.countdownLeft <= 0) {
          if (this.countdownTimerInterval) clearInterval(this.countdownTimerInterval);
          this.state.countdownLeft = null;
          this.startRacing();
        } else {
          this.emit("countdownTick", { count: this.state.countdownLeft });
        }
      }
    }, 1000);
  }

  private startRacing(): void {
    this.state.status = "racing";
    this.state.raceStartTime = Date.now();
    this.emit("raceStarted", {
      startTime: this.state.raceStartTime,
      durationSec: this.state.raceDurationSec,
    });

    // Start race tick loop
    if (this.raceTickInterval) clearInterval(this.raceTickInterval);
    this.raceTickInterval = setInterval(() => {
      this.onRaceTick();
    }, TICK_INTERVAL_MS);

    // Race finish hard deadline
    if (this.raceFinishTimeout) clearTimeout(this.raceFinishTimeout);
    this.raceFinishTimeout = setTimeout(() => {
      this.finishCurrentRace();
    }, (this.state.raceDurationSec + 2.5) * 1000);
  }

  // --- Real-Time Race Physics & Ticks ---

  private onRaceTick(): void {
    if (this.state.status !== "racing" || !this.state.raceStartTime || !this.state.currentTrack) {
      if (this.raceTickInterval) clearInterval(this.raceTickInterval);
      return;
    }

    const elapsedSec = (Date.now() - this.state.raceStartTime) / 1000;
    const trackLen = this.state.currentTrack.trackLengthMeters || 1000;
    const baseMetersPerTick = (trackLen / this.state.raceDurationSec) * (TICK_INTERVAL_MS / 1000) * 0.45;

    // Find current race leader distance
    let maxDistance = 0;
    for (const p of Object.values(this.state.players)) {
      if (p.distanceMeters > maxDistance) maxDistance = p.distanceMeters;
    }

    let allFinished = true;

    for (const id of Object.keys(this.state.players)) {
      const p = this.state.players[id];
      if (!p.isOnline) continue;

      if (p.hasFinished) continue;
      allFinished = false;

      // Check stumble state
      const isStumbling = elapsedSec < p.stumbleUntilSec;
      if (isStumbling) {
        p.speed = 0.5;
      } else if (p.isNitroActive) {
        p.speed = 1.65;
      } else {
        p.speed = Math.max(1.0, 1.0 + (p.combo >= 5 ? 0.2 : 0));
      }

      // Check Slipstream: >= 80m behind leader and streak >= 2
      if (maxDistance - p.distanceMeters >= 80 && p.combo >= 2 && !isStumbling) {
        p.isSlipstreamActive = true;
        p.speed *= 1.25; // catch-up boost!
      } else {
        p.isSlipstreamActive = false;
      }

      // Progress forward steadily
      p.distanceMeters = Math.min(trackLen, p.distanceMeters + baseMetersPerTick * p.speed);

      // Check finish line
      if (p.distanceMeters >= trackLen && !p.hasFinished) {
        p.hasFinished = true;
        p.finishTimeSec = Number(elapsedSec.toFixed(2));
      }
    }

    this.emit("raceProgress");

    if (allFinished || elapsedSec >= this.state.raceDurationSec) {
      this.finishCurrentRace();
    }
  }

  // --- Gate Hit Validation (Local-Clock Zero Ping) ---

  public handleGateResult(
    clientId: string,
    submission: BeatSprinterGateResultSubmission
  ): boolean {
    if (this.state.status !== "racing" || !this.state.currentTrack) return false;
    const player = this.state.players[clientId];
    if (!player) return false;

    const gate = this.state.currentTrack.gates[submission.gateIndex];
    if (!gate) return false;

    // Anti-spam validation: reject multiple hits on the same gate
    let answered = this.playerAnsweredGates.get(clientId);
    if (!answered) {
      answered = new Set<number>();
      this.playerAnsweredGates.set(clientId, answered);
    }
    if (answered.has(submission.gateIndex)) {
      return false;
    }
    answered.add(submission.gateIndex);

    const isCorrect = submission.chosenLane === gate.correctLane;
    player.lane = submission.chosenLane;

    let rating: "PERFECT" | "GREAT" | "GOOD" | "MISS" = "MISS";
    let nitroTriggered = false;

    if (isCorrect) {
      if (submission.reactionMs < 350) {
        rating = "PERFECT";
        player.perfectCount++;
        player.raceScore += 160;
        player.distanceMeters += 32;
        player.nitroPercent = Math.min(100, player.nitroPercent + 22);
      } else if (submission.reactionMs < 650) {
        rating = "GREAT";
        player.greatCount++;
        player.raceScore += 110;
        player.distanceMeters += 24;
        player.nitroPercent = Math.min(100, player.nitroPercent + 15);
      } else {
        rating = "GOOD";
        player.raceScore += 70;
        player.distanceMeters += 16;
        player.nitroPercent = Math.min(100, player.nitroPercent + 8);
      }

      // Extra boost if Slipstream catch-up is active!
      if (player.isSlipstreamActive) {
        player.distanceMeters += 12;
        player.raceScore += 30;
      }

      player.combo++;
      if (player.combo > player.maxCombo) player.maxCombo = player.combo;

      // Trigger Nitro Fever when bar hits 100%
      if (player.nitroPercent >= 100 && !player.isNitroActive) {
        player.isNitroActive = true;
        nitroTriggered = true;
        setTimeout(() => {
          player.isNitroActive = false;
          player.nitroPercent = 0;
        }, 5000);
      }
    } else {
      rating = "MISS";
      player.missCount++;
      player.combo = 0;
      player.nitroPercent = Math.max(0, player.nitroPercent - 25);
      player.isNitroActive = false;
      player.stumbleUntilSec = ((Date.now() - (this.state.raceStartTime || Date.now())) / 1000) + 1.2;
    }

    this.state.lastGateHit = {
      playerId: clientId,
      gateIndex: submission.gateIndex,
      isCorrect,
      rating,
      nitroTriggered,
      timestamp: Date.now(),
    };

    this.emit("gateResultProcessed", {
      playerId: clientId,
      rating,
      combo: player.combo,
      score: player.raceScore,
      distance: player.distanceMeters,
    });

    return true;
  }

  // --- Finish Race & Grand Prix Standings ---

  public finishCurrentRace(): void {
    if (this.state.status !== "racing") return;
    this.clearRaceTimers();
    this.state.status = "race_result";

    // Rank players in this race
    const racers = Object.values(this.state.players).filter((p) => p.isOnline);
    racers.sort((a, b) => {
      // First by finished status, then finish time, then distance, then raceScore
      if (a.hasFinished && !b.hasFinished) return -1;
      if (!a.hasFinished && b.hasFinished) return 1;
      if (a.hasFinished && b.hasFinished && a.finishTimeSec && b.finishTimeSec) {
        return a.finishTimeSec - b.finishTimeSec;
      }
      if (b.distanceMeters !== a.distanceMeters) {
        return b.distanceMeters - a.distanceMeters;
      }
      return b.raceScore - a.raceScore;
    });

    const CUP_POINTS = [15, 12, 10, 8, 6, 5, 4, 3, 2, 1];

    racers.forEach((p, idx) => {
      const rank = idx + 1;
      p.raceRank = rank;
      p.lastRaceRank = rank;
      const pts = CUP_POINTS[idx] || 1;
      p.cupScore += pts;
    });

    this.state.winnerPlayerId = racers[0]?.id || null;

    if (this.state.currentRace >= this.state.totalRaces) {
      // Tournament Finished! Build final podium
      this.buildFinalPodium();
      this.state.status = "game_over";
      this.emit("tournamentOver", { podium: this.state.podium });
    } else {
      this.emit("raceFinished", {
        raceNumber: this.state.currentRace,
        totalRaces: this.state.totalRaces,
      });
    }
  }

  public nextRace(): boolean {
    if (this.state.status !== "race_result") return false;
    if (this.state.currentRace >= this.state.totalRaces) {
      this.buildFinalPodium();
      this.state.status = "game_over";
      return true;
    }

    this.state.currentRace++;
    return this.startPickingSong();
  }

  private buildFinalPodium(): void {
    const racers = Object.values(this.state.players).filter((p) => p.isOnline);
    racers.sort((a, b) => b.cupScore - a.cupScore);

    this.state.podium = racers.map((p, idx) => ({
      rank: idx + 1,
      id: p.id,
      nickname: p.nickname,
      cupScore: p.cupScore,
      totalRaces: this.state.totalRaces,
      bestCombo: p.maxCombo,
      totalPerfects: p.perfectCount,
    }));
  }

  // --- Audio Issues & Skip Song ---

  public reportAudioIssue(
    playerId: string,
    nickname?: string
  ): { success: boolean; alreadyReported?: boolean; error?: string } {
    if (
      this.state.status !== "racing" &&
      this.state.status !== "song_loading" &&
      this.state.status !== "countdown"
    ) {
      return { success: false, error: "No active song playback to report." };
    }

    if (!this.state.audioIssueReports) {
      this.state.audioIssueReports = [];
    }

    const displayName =
      nickname?.trim() || this.state.players[playerId]?.nickname || "Player";

    const existing = this.state.audioIssueReports.find((r) => r.playerId === playerId);
    if (existing) {
      existing.timestamp = Date.now();
      this.emit("audioIssueReported", {
        playerId,
        nickname: displayName,
        count: this.state.audioIssueReports.length,
      });
      return { success: true, alreadyReported: true };
    }

    this.state.audioIssueReports.push({
      playerId,
      nickname: displayName,
      timestamp: Date.now(),
    });

    queueStore.toast(
      `🔇 ${displayName} reported no Beat Sprinter audio! Host can press Skip Track.`,
      "warning"
    );

    this.emit("audioIssueReported", {
      playerId,
      nickname: displayName,
      count: this.state.audioIssueReports.length,
    });
    return { success: true };
  }

  public skipCurrentSong(
    requesterId: string,
    isAdmin = false
  ): { success: boolean; error?: string } {
    const isAuthorized = isAdmin || requesterId === this.state.hostClientId;
    if (!isAuthorized) {
      return { success: false, error: "Only the Host can skip the track!" };
    }

    if (
      this.state.status !== "racing" &&
      this.state.status !== "song_loading" &&
      this.state.status !== "countdown"
    ) {
      return { success: false, error: "There is no active track playing right now." };
    }

    const skippedTitle = this.state.currentTrack?.song?.title || "Track";
    this.clearRaceTimers();
    this.state.currentTrack = null;
    this.state.audioIssueReports = [];
    this.playerAnsweredGates.clear();

    // Reset current race stats without losing cup points or race count
    for (const id of Object.keys(this.state.players)) {
      const p = this.state.players[id];
      p.distanceMeters = 0;
      p.lane = 1;
      p.speed = 1.0;
      p.combo = 0;
      p.maxCombo = 0;
      p.nitroPercent = 0;
      p.isNitroActive = false;
      p.stumbleUntilSec = 0;
      p.isSlipstreamActive = false;
      p.raceScore = 0;
      p.perfectCount = 0;
      p.greatCount = 0;
      p.missCount = 0;
      p.hasFinished = false;
      p.finishTimeSec = undefined;
    }

    // Return to picking song with the SAME picker
    this.startPickingSong(true);

    queueStore.toast(`⏭️ "${skippedTitle}" was skipped by Host. Please pick another song!`, "info");
    this.emit("songSkipped", { skippedTitle, pickerPlayerId: this.state.pickerPlayerId });
    return { success: true };
  }

  public rematch(): boolean {
    if (this.state.status !== "game_over") return false;
    this.state.currentRace = 1;
    this.state.status = "lobby";
    this.state.currentTrack = null;
    this.state.podium = undefined;
    this.state.winnerPlayerId = null;

    for (const p of Object.values(this.state.players)) {
      p.cupScore = 0;
      p.hasPickedSong = false;
      p.lastRaceRank = undefined;
      p.isReady = p.isHost;
    }

    this.emit("rematchStarted");
    return true;
  }

  public close(): void {
    this.clearAllTimers();
    this.state = this.getInitialState();
    try {
      queueStore.resumeAfterTrivia();
    } catch {}
    this.emit("closed");
  }

  private clearRaceTimers(): void {
    if (this.raceTickInterval) {
      clearInterval(this.raceTickInterval);
      this.raceTickInterval = null;
    }
    if (this.raceFinishTimeout) {
      clearTimeout(this.raceFinishTimeout);
      this.raceFinishTimeout = null;
    }
  }

  private clearAllTimers(): void {
    this.clearRaceTimers();
    if (this.pickerTimerInterval) {
      clearInterval(this.pickerTimerInterval);
      this.pickerTimerInterval = null;
    }
    if (this.countdownTimerInterval) {
      clearInterval(this.countdownTimerInterval);
      this.countdownTimerInterval = null;
    }
    if (this.audioBarrierTimeout) {
      clearTimeout(this.audioBarrierTimeout);
      this.audioBarrierTimeout = null;
    }
  }

  private generateFallbackLyrics(song: { title: string; artist: string; duration: number }): Array<{
    time: number;
    text: string;
  }> {
    return [
      { time: 10, text: `${song.title} performed by ${song.artist}` },
      { time: 16, text: "Chasing the beat down the highway tonight" },
      { time: 22, text: "Keep the rhythm pumping never slow down" },
      { time: 28, text: "Racing together through every turn ahead" },
      { time: 34, text: "Turn up the melody and feel the rush" },
      { time: 40, text: "Eyes on the finish line straight ahead" },
      { time: 46, text: "Hit the nitro boost and fly past the wind" },
      { time: 52, text: "Sing along together to our favorite track" },
      { time: 58, text: "Final stretch approaching give it your all" },
      { time: 64, text: "Crowd goes wild as we cross the finish line" },
    ];
  }
}

export const beatSprinterGameManager = new BeatSprinterGameManager();
