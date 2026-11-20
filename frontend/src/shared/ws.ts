import { ref, shallowRef } from "vue";
import type {
  ClientMessage,
  MemberRole,
  ReactionBroadcastItem,
  ServerMessage,
  ServerState,
  ShoutoutBroadcastItem,
  ToastItem,
  ChatMessage,
} from "./types.ts";

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "offline";

export class JukeboxClient {
  private ws: WebSocket | null = null;
  private token: string = "";
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;

  public status = ref<ConnectionStatus>("connecting");
  public isAdmin = ref(false);
  public myRole = ref<MemberRole>("member");
  public clientId = ref("");
  public state = shallowRef<ServerState | null>(null);
  public toasts = ref<ToastItem[]>([]);
  public currentTime = ref(0);
  public duration = ref(0);

  // Trivia Song Guess Game State
  public triviaState = ref<import("./types.ts").TriviaGameState | null>(null);
  public isTriviaLobbyInvitationOpen = ref(false);
  public triviaInvitationData = ref<{ hostNickname: string; categoryId: string } | null>(null);
  public triviaPresets = ref<import("./types.ts").TriviaPresetItem[]>([]);
  public youtubeAuthStatus = ref<import("./types.ts").YouTubeCookieStatus | null>(null);

  // Lyric Bomb Game State
  public lyricBombState = ref<import("./types.ts").LyricBombState | null>(null);
  public isLyricBombInvitationOpen = ref(false);

  // Beat Sprinter Game State
  public beatSprinterState = ref<import("./types.ts").BeatSprinterState | null>(null);
  public isBeatSprinterInvitationOpen = ref(false);

  // Chat State
  public unreadChatCount = ref(0);

  private timeListeners = new Set<(currentTime: number, duration: number) => void>();
  private seekListeners = new Set<(time: number) => void>();
  private reactionListeners = new Set<(reaction: ReactionBroadcastItem) => void>();
  private shoutoutListeners = new Set<(shoutout: ShoutoutBroadcastItem) => void>();
  private chatListeners = new Set<(msg: ChatMessage) => void>();
  private comboResetListeners = new Set<(lastCombo: number, emoji?: string) => void>();
  private triviaTimerStartListeners = new Set<
    (payload: {
      roundIndex: number;
      startTime: number;
      endTime: number;
      durationSec: number;
      listenDurationSec?: number;
      listenStartTime?: number;
    }) => void
  >();
  private triviaClosedListeners = new Set<() => void>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // Generate or restore persistent client ID
    let storedId = localStorage.getItem("jukebox_client_id");
    if (!storedId || !storedId.startsWith("c_")) {
      storedId = "c_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      try {
        localStorage.setItem("jukebox_client_id", storedId);
      } catch {}
    }
    this.clientId.value = storedId;
  }

  public setToken(token: string) {
    const tokenChanged = this.token !== token;
    this.token = token;
    if (token && (tokenChanged || !this.isAdmin.value)) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send({
          type: "hello",
          token,
          clientId: this.clientId.value,
          nickname: localStorage.getItem("jukebox_nickname") || undefined,
        });
      }
    }
  }

  public connect(token?: string) {
    if (token) {
      this.setToken(token);
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.status.value = this.reconnectAttempts === 0 ? "connecting" : "reconnecting";

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = new URL(`${protocol}//${window.location.host}/ws`);
    url.searchParams.set("clientId", this.clientId.value);
    const storedNickname = localStorage.getItem("jukebox_nickname");
    if (storedNickname) {
      url.searchParams.set("nickname", storedNickname);
    }
    if (this.token) {
      url.searchParams.set("token", this.token);
    }

    try {
      this.ws = new WebSocket(url.toString());
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      this.status.value = "connected";
      this.reconnectAttempts = 0;

      // Start keepalive ping every 20 seconds to prevent mobile OS / proxy timeout
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.send({ type: "ping" });
        }
      }, 20000);

      this.send({
        type: "hello",
        token: this.token,
        clientId: this.clientId.value,
        nickname: localStorage.getItem("jukebox_nickname") || undefined,
      });
      // Jika game tebak lagu sedang aktif, langsung kirim join untuk reconnect / sync
      if (this.triviaState.value && this.triviaState.value.status !== "idle") {
        this.joinTriviaLobby();
      }
      // Jika game lyric bomb sedang aktif dan klien adalah peserta, kirim join untuk sync
      if (
        this.lyricBombState.value &&
        this.lyricBombState.value.status !== "idle" &&
        this.lyricBombState.value.players[this.clientId.value]
      ) {
        this.joinLyricBomb();
      }
      // Jika game beat sprinter sedang aktif dan klien adalah peserta, kirim join untuk sync
      if (
        this.beatSprinterState.value &&
        this.beatSprinterState.value.status !== "idle" &&
        this.beatSprinterState.value.players[this.clientId.value]
      ) {
        this.joinBeatSprinter();
      }
    };

    this.ws.onmessage = (event) => {
      try {
        const msg: ServerMessage = JSON.parse(event.data);
        this.handleMessage(msg);
      } catch (err) {
        console.warn("[ws] message parse error:", err);
      }
    };

    this.ws.onclose = () => {
      this.status.value = "offline";
      this.ws = null;
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.scheduleReconnect();
    };

    this.ws.onerror = () => {
      // close event will trigger reconnect
    };
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectAttempts++;
    const delay = Math.min(5000, 1000 * Math.pow(1.5, this.reconnectAttempts));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private handleMessage(msg: ServerMessage) {
    switch (msg.type) {
      case "welcome":
        this.isAdmin.value = msg.isAdmin;
        if (msg.role) this.myRole.value = msg.role;
        if (msg.clientId) {
          this.clientId.value = msg.clientId;
          try {
            localStorage.setItem("jukebox_client_id", msg.clientId);
          } catch {}
        }
        break;

      case "pong":
        break;

      case "roleGranted":
        this.myRole.value = msg.role;
        this.addToast(msg.message, "success");
        break;

      case "stateSync":
        this.state.value = msg.state;
        if (msg.state.currentTime !== undefined) {
          this.currentTime.value = msg.state.currentTime;
        }
        if (msg.state.duration !== undefined) {
          this.duration.value = msg.state.duration;
        }
        // Keep myRole in sync with state.members if updated
        if (msg.state.members) {
          const self = msg.state.members.find((m) => m.clientId === this.clientId.value);
          if (self && self.role !== this.myRole.value) {
            this.myRole.value = self.role;
          }
        }
        break;

      case "timeUpdate":
        this.currentTime.value = msg.currentTime;
        if (msg.duration > 0) {
          this.duration.value = msg.duration;
        }
        if (this.state.value) {
          this.state.value.currentTime = msg.currentTime;
          if (msg.duration > 0) {
            this.state.value.duration = msg.duration;
          }
        }
        for (const cb of this.timeListeners) {
          cb(msg.currentTime, msg.duration);
        }
        break;

      case "seek":
        this.currentTime.value = msg.time;
        if (this.state.value) {
          this.state.value.currentTime = msg.time;
        }
        for (const cb of this.seekListeners) {
          cb(msg.time);
        }
        break;

      case "toast":
        this.addToast(msg.message, msg.toastType);
        break;

      case "reactionBroadcast":
        for (const cb of this.reactionListeners) {
          cb(msg);
        }
        break;

      case "shoutoutBroadcast":
        for (const cb of this.shoutoutListeners) {
          cb(msg);
        }
        break;

      case "chat:new":
        for (const cb of this.chatListeners) {
          cb(msg.message);
        }
        break;

      case "comboReset":
        for (const cb of this.comboResetListeners) {
          cb(msg.lastCombo, msg.emoji);
        }
        break;

      case "trivia:stateSync":
        this.triviaState.value = msg.state;
        if (msg.state.status === "idle") {
          this.isTriviaLobbyInvitationOpen.value = false;
          this.triviaInvitationData.value = null;
          for (const cb of this.triviaClosedListeners) {
            cb();
          }
        } else if (
          this.clientId.value &&
          msg.state.players[this.clientId.value] &&
          msg.state.players[this.clientId.value].isOnline === false
        ) {
          this.joinTriviaLobby();
        }
        break;

      case "trivia:timerStart":
        if (this.triviaState.value?.currentRound && this.triviaState.value.currentRound.roundIndex === msg.roundIndex) {
          this.triviaState.value = {
            ...this.triviaState.value,
            currentRound: {
              ...this.triviaState.value.currentRound,
              isAudioReady: true,
              startTime: msg.startTime,
              endTime: msg.endTime,
              durationSec: msg.durationSec,
              listenDurationSec: msg.listenDurationSec,
              listenStartTime: msg.listenStartTime,
            },
          };
        }
        for (const cb of this.triviaTimerStartListeners) {
          cb(msg);
        }
        break;

      case "trivia:lobbyCreated":
        this.triviaInvitationData.value = {
          hostNickname: msg.hostNickname,
          categoryId: msg.categoryId,
        };
        // Buka undangan jika user bukan host pembuat lobby
        if (this.clientId.value && this.triviaState.value?.hostClientId !== this.clientId.value) {
          this.isTriviaLobbyInvitationOpen.value = true;
        }
        break;

      case "trivia:closed":
        this.triviaState.value = null;
        this.isTriviaLobbyInvitationOpen.value = false;
        this.triviaInvitationData.value = null;
        for (const cb of this.triviaClosedListeners) {
          cb();
        }
        break;

      case "trivia:presetsUpdated":
        this.triviaPresets.value = msg.presets;
        break;

      case "lyricbomb:stateSync":
        this.lyricBombState.value = msg.state;
        if (msg.state.status === "idle") {
          this.isLyricBombInvitationOpen.value = false;
        } else if (
          this.clientId.value &&
          msg.state.players[this.clientId.value] &&
          msg.state.players[this.clientId.value].isOnline === false
        ) {
          this.joinLyricBomb();
        }
        break;

      case "lyricbomb:lobbyCreated":
        if (this.clientId.value && msg.hostId !== this.clientId.value) {
          this.isLyricBombInvitationOpen.value = true;
        }
        break;

      case "lyricbomb:closed":
        this.lyricBombState.value = null;
        this.isLyricBombInvitationOpen.value = false;
        break;

      case "beatsprinter:stateSync":
        this.beatSprinterState.value = msg.state;
        if (msg.state.status === "idle") {
          this.isBeatSprinterInvitationOpen.value = false;
        } else if (
          this.clientId.value &&
          msg.state.players[this.clientId.value] &&
          msg.state.players[this.clientId.value].isOnline === false
        ) {
          this.joinBeatSprinter();
        }
        break;

      case "beatsprinter:lobbyCreated":
        if (this.clientId.value && msg.hostId !== this.clientId.value) {
          this.isBeatSprinterInvitationOpen.value = true;
        }
        break;

      case "beatsprinter:closed":
        this.beatSprinterState.value = null;
        this.isBeatSprinterInvitationOpen.value = false;
        break;

      case "youtubeAuthStatus":
        this.youtubeAuthStatus.value = msg.status;
        break;
    }
  }

  // --- Trivia Actions ---

  public async fetchTriviaPresets(): Promise<import("./types.ts").TriviaPresetItem[]> {
    try {
      const res = await fetch("/api/trivia/presets");
      if (res.ok) {
        const data = await res.json();
        this.triviaPresets.value = data;
        return data;
      }
    } catch (e) {
      console.warn("fetchTriviaPresets error:", e);
    }
    return this.triviaPresets.value;
  }

  public async previewPlaylist(url: string) {
    try {
      const res = await fetch("/api/trivia/preview-playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn("previewPlaylist error:", e);
    }
    return { valid: false, count: 0, sampleTracks: [] };
  }

  public createTriviaLobby(settings: import("./types.ts").TriviaGameSettings) {
    this.send({ type: "trivia:create", settings, token: this.token || undefined });
  }

  public joinTriviaLobby() {
    this.isTriviaLobbyInvitationOpen.value = false;
    this.send({ type: "trivia:join" });
  }

  public leaveTriviaLobby() {
    this.send({ type: "trivia:leave" });
  }

  public setTriviaReady(isReady: boolean) {
    this.send({ type: "trivia:ready", isReady });
  }

  public setTriviaAudioMode(mode: "host" | "self") {
    this.send({ type: "trivia:setAudioMode", mode });
  }

  public setTriviaHostPlaying(isPlaying: boolean) {
    this.send({ type: "trivia:setHostPlaying", isPlaying, token: this.token || undefined });
  }

  public forceStartTrivia() {
    this.send({ type: "trivia:forceStart", token: this.token || undefined });
  }

  public signalTriviaAudioReady(roundIndex: number) {
    this.send({ type: "trivia:audioReady", roundIndex });
  }

  public submitTriviaAnswer(roundIndex: number, optionId: string) {
    this.send({ type: "trivia:answer", roundIndex, optionId });
  }

  public reportTriviaAudioIssue() {
    this.send({ type: "trivia:reportAudioIssue" });
  }

  public skipTriviaQuestion() {
    this.send({ type: "trivia:skipQuestion", token: this.token || undefined });
  }

  public closeTriviaGame() {
    this.send({ type: "trivia:close", token: this.token || undefined });
  }

  public onTriviaTimerStart(
    cb: (payload: {
      roundIndex: number;
      startTime: number;
      endTime: number;
      durationSec: number;
      listenDurationSec?: number;
      listenStartTime?: number;
    }) => void
  ): () => void {
    this.triviaTimerStartListeners.add(cb);
    return () => this.triviaTimerStartListeners.delete(cb);
  }

  public onTriviaClosed(cb: () => void): () => void {
    this.triviaClosedListeners.add(cb);
    return () => this.triviaClosedListeners.delete(cb);
  }

  public onReaction(cb: (reaction: ReactionBroadcastItem) => void): () => void {
    this.reactionListeners.add(cb);
    return () => this.reactionListeners.delete(cb);
  }

  public onComboReset(cb: (lastCombo: number, emoji?: string) => void): () => void {
    this.comboResetListeners.add(cb);
    return () => this.comboResetListeners.delete(cb);
  }

  public onShoutout(cb: (shoutout: ShoutoutBroadcastItem) => void): () => void {
    this.shoutoutListeners.add(cb);
    return () => this.shoutoutListeners.delete(cb);
  }

  public sendReaction(emoji: string, combo = 1) {
    this.send({ type: "reaction", emoji, combo });
  }

  public sendShoutout(text: string) {
    this.send({ type: "shoutout", text });
  }

  public onChat(cb: (msg: ChatMessage) => void): () => void {
    this.chatListeners.add(cb);
    return () => this.chatListeners.delete(cb);
  }

  public sendChat(text: string) {
    this.send({ type: "chat:send", text });
  }

  public resetUnreadChatCount() {
    this.unreadChatCount.value = 0;
  }

  public onTimeUpdate(cb: (currentTime: number, duration: number) => void): () => void {
    this.timeListeners.add(cb);
    return () => this.timeListeners.delete(cb);
  }

  public onSeek(cb: (time: number) => void): () => void {
    this.seekListeners.add(cb);
    return () => this.seekListeners.delete(cb);
  }

  public seek(time: number) {
    this.send({ type: "seek", time, token: this.token || undefined });
  }

  public setNickname(nickname: string) {
    localStorage.setItem("jukebox_nickname", nickname);
    this.send({ type: "setNickname", nickname });
  }

  public setListening(isListening: boolean) {
    this.send({ type: "setListening", isListening });
  }

  public claimRole(passcode: string) {
    this.send({ type: "claimRole", passcode });
  }

  public setMemberRole(targetClientId: string, role: MemberRole) {
    this.send({ type: "setRole", targetClientId, role, token: this.token });
  }

  public setDjPasscode(passcode: string) {
    this.send({ type: "setDjPasscode", passcode, token: this.token });
  }

  public addToast(message: string, type: ToastItem["type"] = "info") {
    const id = Math.random().toString(36).slice(2, 9);
    this.toasts.value.push({ id, message, type, timestamp: Date.now() });
    setTimeout(() => {
      this.toasts.value = this.toasts.value.filter((t) => t.id !== id);
    }, 4500);
  }

  // Lyric Bomb Action Helpers
  public createLyricBomb() {
    this.send({ type: "lyricbomb:create", token: this.token || undefined });
  }

  public joinLyricBomb() {
    this.send({ type: "lyricbomb:join" });
  }

  public leaveLyricBomb() {
    this.send({ type: "lyricbomb:leave" });
  }

  public setLyricBombReady(isReady: boolean) {
    this.send({ type: "lyricbomb:ready", isReady });
  }

  public setLyricBombHostPlaying(isPlaying: boolean) {
    this.send({ type: "lyricbomb:setHostPlaying", isPlaying, token: this.token || undefined });
  }

  public setLyricBombStartingDuration(durationSec: number) {
    this.send({ type: "lyricbomb:setStartingDuration", durationSec, token: this.token || undefined });
  }

  public setLyricBombAudioMode(mode: "host" | "self") {
    this.send({ type: "lyricbomb:setAudioMode", mode });
  }

  public signalLyricBombAudioReady(segmentIndex: number) {
    this.send({ type: "lyricbomb:audioReady", segmentIndex });
  }

  public startLyricBomb() {
    this.send({ type: "lyricbomb:start", token: this.token || undefined });
  }

  public selectLyricBombSong(song: { videoId: string; title: string; artist: string; duration: number; albumArt?: string }) {
    this.send({ type: "lyricbomb:selectSong", song });
  }

  public pickRandomLyricBombSong() {
    this.send({ type: "lyricbomb:randomSong" });
  }

  public tapLyricBombWord(chipId: string) {
    this.send({ type: "lyricbomb:wordTap", chipId });
  }

  public useLyricBombHint() {
    this.send({ type: "lyricbomb:useHint" });
  }

  public resetLyricBombWords() {
    this.send({ type: "lyricbomb:resetWords" });
  }

  public reportLyricBombAudioIssue() {
    this.send({ type: "lyricbomb:reportAudioIssue" });
  }

  public skipLyricBombSong() {
    this.send({ type: "lyricbomb:skipSong", token: this.token || undefined });
  }

  public rematchLyricBomb() {
    this.send({ type: "lyricbomb:rematch", token: this.token || undefined });
  }

  public closeLyricBomb() {
    this.send({ type: "lyricbomb:close", token: this.token || undefined });
  }

  // --- Beat Sprinter Actions ---

  public createBeatSprinter() {
    this.send({ type: "beatsprinter:create", token: this.token || undefined });
  }

  public joinBeatSprinter() {
    this.send({ type: "beatsprinter:join" });
  }

  public leaveBeatSprinter() {
    this.send({ type: "beatsprinter:leave" });
  }

  public setBeatSprinterReady(isReady: boolean) {
    this.send({ type: "beatsprinter:ready", isReady });
  }

  public setBeatSprinterHostPlaying(isPlaying: boolean) {
    this.send({ type: "beatsprinter:setHostPlaying", isPlaying, token: this.token || undefined });
  }

  public setBeatSprinterTotalRaces(totalRaces: number) {
    this.send({ type: "beatsprinter:setTotalRaces", totalRaces, token: this.token || undefined });
  }

  public setBeatSprinterAudioMode(mode: "host" | "self") {
    this.send({ type: "beatsprinter:setAudioMode", mode });
  }

  public startBeatSprinter() {
    this.send({ type: "beatsprinter:start", token: this.token || undefined });
  }

  public selectBeatSprinterSong(song: {
    videoId: string;
    title: string;
    artist: string;
    duration: number;
    thumbnail?: string;
  }) {
    this.send({ type: "beatsprinter:selectSong", song });
  }

  public randomBeatSprinterSong() {
    this.send({ type: "beatsprinter:randomSong" });
  }

  public reportBeatSprinterAudioReady() {
    this.send({ type: "beatsprinter:audioReady" });
  }

  public submitBeatSprinterGateResult(submission: import("./types.ts").BeatSprinterGateResultSubmission) {
    this.send({ type: "beatsprinter:gateResult", submission });
  }

  public reportBeatSprinterAudioIssue() {
    this.send({ type: "beatsprinter:reportAudioIssue" });
  }

  public skipBeatSprinterSong() {
    this.send({ type: "beatsprinter:skipSong", token: this.token || undefined });
  }

  public nextBeatSprinterRace() {
    this.send({ type: "beatsprinter:nextRace", token: this.token || undefined });
  }

  public rematchBeatSprinter() {
    this.send({ type: "beatsprinter:rematch", token: this.token || undefined });
  }

  public closeBeatSprinter() {
    this.send({ type: "beatsprinter:close", token: this.token || undefined });
  }

  public send(msg: ClientMessage) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }
}

export const jukeboxClient = new JukeboxClient();
