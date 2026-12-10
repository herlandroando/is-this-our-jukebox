import type { ServerWebSocket } from "bun";
import { randomBytes, randomUUID } from "node:crypto";
import type {
  ChatMediaStatus,
  ChatQuoteMetadata,
  ClientMessage,
  MemberRole,
  ServerMessage,
  ServerState,
  ChatMessage,
} from "../types.ts";
import { CHAT_REACTION_EMOJIS } from "../types.ts";
import { queueStore } from "../queue/store.ts";
import { getServerBootId, verifyAdminToken } from "../adminToken.ts";
import { APP_VERSION, BUILD_ID } from "../embedded.ts";
import { triviaGameManager } from "../trivia/gameManager.ts";
import { lyricBombGameManager } from "../lyricbomb/gameManager.ts";
import { beatSprinterGameManager } from "../beatsprinter/gameManager.ts";
import { jukeboxDb, ROLE_INACTIVITY_TTL_MS, type RoleSessionSource } from "../db.ts";
import { autoMixService } from "../playlists/autoMixService.ts";
import { resolveGifUrl } from "../gifs/index.ts";
import { validateEphemeralImage, validateEphemeralVoice } from "../chat/ephemeralMedia.ts";
import { chatMediaStore } from "../chat/mediaStore.ts";
import { voiceStageManager } from "../voice/stageManager.ts";
import { statsService, sanitizeTimeframe } from "../stats/statsService.ts";

export interface WsUserData {
  id: string;
  ip: string;
  nickname: string;
  role: MemberRole;
  roleSource?: RoleSessionSource;
  sessionToken: string;
  isAdmin: boolean;
  connectedAt: number;
  lastActiveAt: number;
}

const SESSION_TOKEN_REGEX = /^[a-zA-Z0-9_-]{16,128}$/;
const CLIENT_ID_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;
const DB_TOUCH_THROTTLE_MS = 30_000;

const USER_ACTIVITY_MESSAGE_TYPES = new Set<ClientMessage["type"]>([
  "setNickname",
  "setListening",
  "claimRole",
  "requestTrack",
  "requestPlaylist",
  "upvoteTrack",
  "removeVote",
  "play",
  "pause",
  "skip",
  "seek",
  "volume",
  "removeTrack",
  "setAutoDjSource",
  "favorites:toggle",
  "playlist:create",
  "playlist:update",
  "playlist:delete",
  "playlist:addTracks",
  "playlist:removeTrack",
  "playlist:reorderTrack",
  "toggleVibeCheck",
  "setKaraokeMode",
  "reaction",
  "shoutout",
  "chat:send",
  "voice:joinStage",
  "voice:leaveStage",
  "voice:setMuted",
  "voice:setRawMode",
  "voice:setListening",
  "voice:signal",
  "voice:kickSpeaker",
  "voice:setLocked",
  "trivia:create",
  "trivia:join",
  "trivia:ready",
  "trivia:answer",
  "trivia:reportAudioIssue",
  "lyricbomb:create",
  "lyricbomb:join",
  "lyricbomb:ready",
  "lyricbomb:selectSong",
  "lyricbomb:randomSong",
  "lyricbomb:wordTap",
  "lyricbomb:useHint",
  "lyricbomb:resetWords",
  "lyricbomb:reportAudioIssue",
  "beatsprinter:create",
  "beatsprinter:join",
  "beatsprinter:ready",
  "beatsprinter:selectSong",
  "beatsprinter:randomSong",
  "beatsprinter:gateResult",
  "beatsprinter:reportAudioIssue",
  "wrapped:share",
]);

function isHostAuthorized(ws: ServerWebSocket<WsUserData>, token?: string): boolean {
  if (ws.data.isAdmin || ws.data.role === "host") return true;
  if (token && verifyAdminToken(token)) return true;
  return false;
}

function canUseDjDeck(ws: ServerWebSocket<WsUserData>, token?: string): boolean {
  return isHostAuthorized(ws, token) || ws.data.role === "dj";
}

interface EmojiComboState {
  count: number;
  lastUpdatedAt: number;
  contributors: Set<string>;
  decayTimer?: ReturnType<typeof setTimeout> | null;
  isClimaxing?: boolean;
}

function getComboDecayWindow(combo: number): number {
  if (combo >= 80) return 3000;
  if (combo >= 50) return 2600;
  if (combo >= 20) return 2200;
  return 1800;
}

export class JukeboxWsHub {
  private sockets = new Set<ServerWebSocket<WsUserData>>();
  private clientSockets = new Map<string, ServerWebSocket<WsUserData>>();
  private lastShoutoutTimes = new Map<string, number>();
  private lastChatTimes = new Map<string, number>();
  private lastReactionTimes = new Map<string, number>();
  private lastDbTouchAt = new Map<string, number>();
  private emojiCombos = new Map<string, EmojiComboState>();
  private lastPlayedTrackId: string | null = null;
  private roleExpirySweepTimer: ReturnType<typeof setInterval> | null = null;

  public logActivity(payload: {
    category: "chat" | "song" | "game" | "system";
    type: string;
    text: string;
    metadata?: Record<string, any>;
    sender?: {
      clientId?: string;
      nickname?: string;
      role?: MemberRole;
    };
  }): ChatMessage {
    const msg = jukeboxDb.saveChatMessage({
      clientId: payload.sender?.clientId,
      nickname: payload.sender?.nickname || "Jukebox System 🤖",
      role: payload.sender?.role || "member",
      category: payload.category,
      type: payload.type,
      text: payload.text,
      metadata: payload.metadata,
    });

    this.broadcast({
      type: "chat:new",
      message: msg,
    });

    return msg;
  }

  public broadcastChatMediaPurged(payload: {
    all?: boolean;
    mediaIds: string[];
    messageIds: number[];
    status: ChatMediaStatus;
  }) {
    this.broadcast({
      type: "chat:mediaPurged",
      ...payload,
    });
  }

  constructor() {
    // Listen to queue store state changes and broadcast to all
    queueStore.subscribe((state) => {
      this.broadcast({
        type: "stateSync",
        state: {
          ...state,
          chatMedia: chatMediaStore.getStatus(),
        },
      });

      if (state.nowPlaying && state.nowPlaying.id !== this.lastPlayedTrackId) {
        this.lastPlayedTrackId = state.nowPlaying.id;
        this.broadcastPlaylists();
        this.logActivity({
          category: "song",
          type: "track_playing",
          text: `▶️ Now playing "${state.nowPlaying.title}" by ${state.nowPlaying.artist}`,
          metadata: {
            id: state.nowPlaying.id,
            title: state.nowPlaying.title,
            artist: state.nowPlaying.artist,
            thumbnail: state.nowPlaying.thumbnail,
            duration: state.nowPlaying.duration,
            requestedBy: state.nowPlaying.requestedBy,
          },
        });
      } else if (!state.nowPlaying) {
        this.lastPlayedTrackId = null;
      }
    });

    // Listen to toasts and broadcast
    queueStore.onToast((message, toastType) => {
      this.broadcast({
        type: "toast",
        message,
        toastType,
      });
    });

    // Listen to Trivia Game events and broadcast
    triviaGameManager.subscribe((state, eventType, payload) => {
      if (eventType === "presetsUpdated") {
        this.broadcast({
          type: "trivia:presetsUpdated",
          presets: payload.presets,
        });
        return;
      }
      if (eventType === "lobbyCreated") {
        this.broadcast({
          type: "trivia:lobbyCreated",
          hostNickname: state.hostNickname,
          categoryId: state.settings.categoryId,
        });
        this.logActivity({
          category: "game",
          type: "trivia_lobby",
          text: `🧩 ${state.hostNickname || "Host"} opened a Guess the Song match!`,
          metadata: { categoryId: state.settings.categoryId },
        });
      } else if (eventType === "roundStart") {
        this.broadcast({
          type: "trivia:roundStart",
          round: payload.round,
        });
      } else if (eventType === "timerStart") {
        this.broadcast({
          type: "trivia:timerStart",
          roundIndex: payload.roundIndex,
          startTime: payload.startTime,
          endTime: payload.endTime,
          durationSec: payload.durationSec,
          listenDurationSec: payload.listenDurationSec,
          listenStartTime: payload.listenStartTime,
        });
      } else if (eventType === "roundEnd") {
        this.broadcast({
          type: "trivia:roundEnd",
          result: payload.result,
        });
      } else if (eventType === "gameOver") {
        this.broadcast({
          type: "trivia:gameOver",
          podium: payload.podium,
        });
        const rankings = Array.isArray(payload?.allRankings) && payload.allRankings.length > 0
          ? payload.allRankings
          : Array.isArray(payload?.podium)
          ? payload.podium
          : [];
        if (rankings.length > 0) {
          jukeboxDb.recordArcadeMatch({
            gameType: "trivia",
            players: rankings.map((p: any, idx: number) => ({
              clientId: p.clientId,
              nickname: p.nickname,
              placement: typeof p.rank === "number" ? p.rank : idx + 1,
              score: Number(p.score || 0),
              isWinner: rankings.length >= 2 && idx === 0,
            })),
          });
        }
        if (payload?.podium && payload.podium.length > 0) {
          const winner = payload.podium[0];
          this.logActivity({
            category: "game",
            type: "trivia_win",
            text: `🏆 ${winner.nickname} won Guess the Song with ${winner.score.toLocaleString()} pts!`,
            metadata: { winner: winner.nickname, score: winner.score, podium: payload.podium },
          });
        }
      } else if (eventType === "gameClosed") {
        this.broadcast({
          type: "trivia:closed",
        });
      }

      this.broadcast({
        type: "trivia:stateSync",
        state,
      });
    });

    // Listen to Lyric Bomb Game events and broadcast
    lyricBombGameManager.subscribe((state, eventType, payload) => {
      if (eventType === "lobbyCreated") {
        this.broadcast({
          type: "lyricbomb:lobbyCreated",
          hostId: payload.hostId,
        });
        this.logActivity({
          category: "game",
          type: "lyricbomb_lobby",
          text: `💣 A Lyric Bomb match just opened! Get ready to defuse the lyrics!`,
          metadata: { hostId: payload.hostId },
        });
      } else if (eventType === "bombExploded" && payload) {
        this.logActivity({
          category: "game",
          type: "lyricbomb_explode",
          text: `💥 The bomb went off on ${payload.nickname || "Player"}! Lost 1 heart!`,
          metadata: payload,
        });
      } else if (eventType === "gameOver") {
        if (Array.isArray(payload?.podium) && payload.podium.length > 0) {
          const lbPodium = payload.podium as any[];
          jukeboxDb.recordArcadeMatch({
            gameType: "lyricbomb",
            players: lbPodium.map((p, idx) => ({
              clientId: p.id,
              nickname: p.nickname,
              placement: typeof p.rank === "number" ? p.rank : idx + 1,
              score: Number(p.score || 0),
              isWinner: payload?.winner
                ? p.id === payload.winner.id
                : lbPodium.length >= 2 && idx === 0,
              stats: {
                defusalCount: p.defusalCount || 0,
                maxStreak: p.maxStreak || 0,
              },
            })),
          });
        }
        if (payload?.winner) {
          this.logActivity({
            category: "game",
            type: "lyricbomb_win",
            text: `🏆 ${payload.winner.nickname} survived and won Lyric Bomb!`,
            metadata: { winner: payload.winner.nickname },
          });
        }
      } else if (eventType === "wordTapWrong" && payload) {
        this.broadcast({
          type: "lyricbomb:wordTapWrong",
          playerId: payload.playerId,
          chipId: payload.chipId,
          penaltySec: payload.penaltySec,
          timeLeft: payload.timeLeft,
        });
      } else if (eventType === "closed") {
        this.broadcast({
          type: "lyricbomb:closed",
        });
      }

      this.broadcast({
        type: "lyricbomb:stateSync",
        state,
      });
    });

    // Listen to Beat Sprinter Game events and broadcast
    beatSprinterGameManager.subscribe((state, eventType, payload) => {
      if (eventType === "lobbyCreated") {
        this.broadcast({
          type: "beatsprinter:lobbyCreated",
          hostId: payload.hostId,
        });
        this.logActivity({
          category: "game",
          type: "beatsprinter_lobby",
          text: `🏎️ A Beat Sprinter tournament just opened! Get ready to race!`,
          metadata: { hostId: payload.hostId },
        });
      } else if (eventType === "tournamentOver" && payload?.podium && payload.podium.length > 0) {
        const bsPodium = payload.podium as any[];
        jukeboxDb.recordArcadeMatch({
          gameType: "beatsprinter",
          players: bsPodium.map((p, idx) => ({
            clientId: p.id,
            nickname: p.nickname,
            placement: typeof p.rank === "number" ? p.rank : idx + 1,
            score: Number(p.cupScore || 0),
            isWinner: bsPodium.length >= 2 && idx === 0,
            stats: {
              bestCombo: p.bestCombo || 0,
              totalPerfects: p.totalPerfects || 0,
            },
          })),
        });
        const champ = bsPodium[0];
        this.logActivity({
          category: "game",
          type: "beatsprinter_win",
          text: `🏁 ${champ.nickname} won the Beat Sprinter Grand Prix!`,
          metadata: { winner: champ.nickname, points: champ.cupScore },
        });
      } else if (eventType === "closed") {
        this.broadcast({
          type: "beatsprinter:closed",
        });
      }

      this.broadcast({
        type: "beatsprinter:stateSync",
        state,
      });
    });

    // Sweep expired 3-hour inactivity role sessions every 60 seconds
    this.roleExpirySweepTimer = setInterval(() => {
      void this.sweepExpiredRoleSessions();
    }, 60_000);
    this.roleExpirySweepTimer.unref?.();
  }

  public resolveWsUpgradeIdentity(params: {
    requestedClientId?: string | null;
    rawSessionToken?: string | null;
    isAdmin: boolean;
    requestedNickname?: string | null;
    now?: number;
  }): {
    id: string;
    sessionToken: string;
    nickname: string;
    role: MemberRole;
    roleSource?: RoleSessionSource;
    isAdmin: boolean;
    lastActiveAt: number;
  } {
    const now = params.now ?? Date.now();
    const { isAdmin, requestedClientId, rawSessionToken, requestedNickname } = params;

    let sessionToken =
      rawSessionToken && SESSION_TOKEN_REGEX.test(rawSessionToken.trim())
        ? rawSessionToken.trim()
        : randomBytes(24).toString("base64url");

    let validClientId =
      requestedClientId && CLIENT_ID_REGEX.test(requestedClientId.trim())
        ? requestedClientId.trim()
        : isAdmin
          ? "host_dj"
          : `c_${randomUUID().slice(0, 12)}`;

    const initialNickname = requestedNickname?.trim()
      ? requestedNickname.trim().slice(0, 30)
      : isAdmin
        ? "Host DJ 🎧"
        : "Anonymous";

    if (isAdmin) {
      return {
        id: validClientId,
        sessionToken,
        nickname: initialNickname,
        role: "host",
        isAdmin: true,
        lastActiveAt: now,
      };
    }

    // Prevent non-admin clients from claiming the reserved host_dj id
    if (validClientId === "host_dj") {
      validClientId = `c_${randomUUID().slice(0, 12)}`;
      sessionToken = randomBytes(24).toString("base64url");
    }

    // Prevent hijacking or kicking an active socket with a mismatched sessionToken
    const existingWs = this.clientSockets.get(validClientId);
    if (existingWs && (existingWs.data.isAdmin || existingWs.data.sessionToken !== sessionToken)) {
      validClientId = `c_${randomUUID().slice(0, 12)}`;
      sessionToken = randomBytes(24).toString("base64url");
    }

    // Restore persisted role if sessionToken matches a non-expired SQLite role_session
    const lookup = jukeboxDb.getRoleSession(validClientId, sessionToken, now);
    if (lookup.tokenMismatch) {
      validClientId = `c_${randomUUID().slice(0, 12)}`;
      sessionToken = randomBytes(24).toString("base64url");
    } else if (lookup.valid && lookup.session) {
      if (lookup.session.source === "admin_token" && lookup.session.bootId !== getServerBootId()) {
        jukeboxDb.deleteRoleSession(validClientId);
      } else {
        return {
          id: validClientId,
          sessionToken,
          nickname: initialNickname,
          role: lookup.session.role,
          roleSource: lookup.session.source,
          isAdmin: lookup.session.role === "host",
          lastActiveAt: lookup.session.lastActiveAt,
        };
      }
    }

    return {
      id: validClientId,
      sessionToken,
      nickname: initialNickname,
      role: "member",
      isAdmin: false,
      lastActiveAt: now,
    };
  }

  private hasExpirableRole(ws: ServerWebSocket<WsUserData>): boolean {
    if (ws.data.role === "member") return false;
    // Main Host connecting with adminToken (/host?token=...) is permanent;
    // claimRole-based temporary host or dj/vip/listener are subject to 3h inactivity.
    if (ws.data.isAdmin && ws.data.roleSource !== "admin_token") return false;
    return true;
  }

  private touchActivity(ws: ServerWebSocket<WsUserData>, now: number = Date.now()): void {
    ws.data.lastActiveAt = now;
    if (!this.hasExpirableRole(ws)) return;

    const lastTouch = this.lastDbTouchAt.get(ws.data.id) || 0;
    if (now - lastTouch >= DB_TOUCH_THROTTLE_MS) {
      jukeboxDb.touchRoleSession(ws.data.id, now, ROLE_INACTIVITY_TTL_MS);
      this.lastDbTouchAt.set(ws.data.id, now);
    }
  }

  private downgradeSocketToMember(
    ws: ServerWebSocket<WsUserData>,
    reason: "inactivity" | "passcode_changed" | "host_reset",
    message: string
  ): boolean {
    const previousRole = ws.data.role;
    if (previousRole === "member" && !ws.data.isAdmin) return false;

    ws.data.role = "member";
    ws.data.roleSource = undefined;
    ws.data.isAdmin = false;
    this.lastDbTouchAt.delete(ws.data.id);

    queueStore.updateMemberRole(ws.data.id, "member");
    if (voiceStageManager.updateNicknameOrRole(ws.data.id, ws.data.nickname, "member")) {
      this.broadcast({ type: "voice:stateSync", state: voiceStageManager.getState() });
    }
    try {
      ws.send(
        JSON.stringify({
          type: "roleExpired",
          role: "member",
          previousRole,
          reason,
          message,
        } satisfies ServerMessage)
      );
    } catch {}
    return true;
  }

  public async sweepExpiredRoleSessions(now: number = Date.now()): Promise<number> {
    const expiredDbIds = jukeboxDb.pruneExpiredRoleSessions(now);
    const expiredSet = new Set(expiredDbIds);
    let downgradedCount = 0;

    for (const ws of this.sockets) {
      if (!this.hasExpirableRole(ws)) continue;
      const isIdleExpired = now - ws.data.lastActiveAt >= ROLE_INACTIVITY_TTL_MS;
      if (isIdleExpired || expiredSet.has(ws.data.id)) {
        jukeboxDb.deleteRoleSession(ws.data.id);
        const changed = this.downgradeSocketToMember(
          ws,
          "inactivity",
          "Sesi role kamu berakhir setelah 3 jam tidak aktif dan kembali menjadi Member."
        );
        if (changed) downgradedCount++;
      }
    }

    if (downgradedCount > 0) {
      const vcRes = await queueStore.reconcileVibeCheckAfterMemberChange();
      if (vcRes.skipped && vcRes.skippedTitle) {
        this.broadcastVibeCheckSkip(vcRes.skippedTitle);
      }
    }
    return downgradedCount + expiredDbIds.length;
  }

  public handleOpen(ws: ServerWebSocket<WsUserData>) {
    const clientId = ws.data.id;

    // 1. If an existing socket already exists for this client (e.g. reconnect or page refresh),
    // close the older socket cleanly and replace it
    const existingWs = this.clientSockets.get(clientId);
    if (existingWs && existingWs !== ws) {
      this.sockets.delete(existingWs);
      try {
        existingWs.close(4001, "Replaced by new connection");
      } catch {}
    }

    // 2. Register socket to active maps
    this.clientSockets.set(clientId, ws);
    this.sockets.add(ws);

    // 3. Send welcome message to newly connected client first
    const welcome: ServerMessage = {
      type: "welcome",
      isAdmin: ws.data.isAdmin,
      clientId: ws.data.id,
      role: ws.data.role,
      sessionToken: ws.data.sessionToken,
      version: APP_VERSION,
      buildId: BUILD_ID,
      ...(ws.data.isAdmin ? { djPasscode: queueStore.getDjPasscode() } : {}),
    };
    ws.send(JSON.stringify(welcome));
    this.sendVibeCheckAck(ws);

    try {
      ws.send(
        JSON.stringify({
          type: "playlists:updated",
          customPlaylists: jukeboxDb.listOfficePlaylists(),
          autoMixes: autoMixService.getAutoGeneratedMixes(),
        } satisfies ServerMessage)
      );
      ws.send(
        JSON.stringify({
          type: "favorites:roomUpdated",
          roomFavorites: jukeboxDb.getRoomFavorites(),
          personalFavorites: jukeboxDb.getClientFavorites(ws.data.id),
        } satisfies ServerMessage)
      );
    } catch {}

    // 4. Batch member addition & accurate unique client listener count into store
    queueStore.setMember(
      {
        clientId: ws.data.id,
        ip: ws.data.ip,
        nickname: ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous"),
        role: ws.data.role,
        connectedAt: ws.data.connectedAt || Date.now(),
        isHost: ws.data.isAdmin,
      },
      this.clientSockets.size
    );

    // 5. Send current Trivia Game state if a game is active
    const triviaState = triviaGameManager.getState();
    if (triviaState.status !== "idle") {
      ws.send(
        JSON.stringify({
          type: "trivia:stateSync",
          state: triviaState,
        })
      );
    }

    // 6. Send current Lyric Bomb Game state if active
    const lbState = lyricBombGameManager.getState();
    if (lbState.status !== "idle") {
      ws.send(
        JSON.stringify({
          type: "lyricbomb:stateSync",
          state: lbState,
        })
      );
    }

    // 7. Send current Beat Sprinter Game state if active
    const bsState = beatSprinterGameManager.getState();
    if (bsState.status !== "idle") {
      ws.send(
        JSON.stringify({
          type: "beatsprinter:stateSync",
          state: bsState,
        })
      );
    }

    // 8. Send current Live Stage Mic & Chat Media status
    try {
      ws.send(
        JSON.stringify({
          type: "voice:stateSync",
          state: voiceStageManager.getState(),
        } satisfies ServerMessage)
      );
      ws.send(
        JSON.stringify({
          type: "chat:mediaStatusUpdated",
          status: chatMediaStore.getStatus(),
        } satisfies ServerMessage)
      );
    } catch {}
  }

  public handleClose(ws: ServerWebSocket<WsUserData>) {
    const clientId = ws.data.id;
    this.sockets.delete(ws);

    // If this closing socket is still the active socket registered for this client,
    // perform full cleanup. If it was already superseded by a new connection, skip removal.
    if (this.clientSockets.get(clientId) === ws) {
      if (this.hasExpirableRole(ws)) {
        const lastFlushed = this.lastDbTouchAt.get(clientId) || 0;
        if (ws.data.lastActiveAt > lastFlushed) {
          jukeboxDb.touchRoleSession(clientId, ws.data.lastActiveAt, ROLE_INACTIVITY_TTL_MS);
        }
      }
      this.lastDbTouchAt.delete(clientId);
      this.clientSockets.delete(clientId);
      this.lastShoutoutTimes.delete(clientId);
      this.lastChatTimes.delete(clientId);
      this.lastReactionTimes.delete(clientId);
      triviaGameManager.leaveLobby(clientId, false);
      lyricBombGameManager.leaveLobby(clientId, false);
      beatSprinterGameManager.leave(clientId);
      const voiceRemoved = voiceStageManager.removeClient(clientId);
      if (voiceRemoved.wasListener) {
        for (const speakerId of voiceStageManager.getSpeakerIds(clientId)) {
          const speakerWs = this.clientSockets.get(speakerId);
          if (speakerWs) {
            try {
              speakerWs.send(
                JSON.stringify({
                  type: "voice:listenerLeft",
                  listenerId: clientId,
                } satisfies ServerMessage)
              );
            } catch {}
          }
        }
      }
      if (voiceRemoved.changed) {
        this.broadcast({
          type: "voice:stateSync",
          state: voiceStageManager.getState(),
        });
      }
      queueStore.removeMember(clientId, this.clientSockets.size);
      void queueStore.reconcileVibeCheckAfterMemberChange().then((res) => {
        if (res.skipped && res.skippedTitle) {
          this.broadcastVibeCheckSkip(res.skippedTitle);
        }
      });
    } else {
      queueStore.setActiveListeners(this.clientSockets.size);
    }
  }

  public async handleMessage(ws: ServerWebSocket<WsUserData>, message: string | Buffer) {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof message === "string" ? message : message.toString("utf8"));
    } catch {
      return;
    }

    if (USER_ACTIVITY_MESSAGE_TYPES.has(msg.type)) {
      this.touchActivity(ws);
    }

    const { id: clientId } = ws.data;

    switch (msg.type) {
      case "ping": {
        try {
          ws.send(JSON.stringify({ type: "pong" }));
        } catch {}
        break;
      }

      case "hello": {
        const now = Date.now();
        const candidateSessionToken =
          msg.sessionToken && SESSION_TOKEN_REGEX.test(msg.sessionToken.trim())
            ? msg.sessionToken.trim()
            : ws.data.sessionToken;

        const isTokenAdmin = Boolean(msg.token && verifyAdminToken(msg.token));
        if (isTokenAdmin) {
          ws.data.isAdmin = true;
          ws.data.role = "host";
          ws.data.roleSource = undefined;
          ws.data.nickname = ws.data.nickname || "Host DJ 🎧";
        }

        if (
          msg.clientId &&
          CLIENT_ID_REGEX.test(msg.clientId) &&
          msg.clientId !== ws.data.id
        ) {
          const targetId = msg.clientId;
          const activeHolder = this.clientSockets.get(targetId);
          const canSwitchActive =
            isTokenAdmin ||
            !activeHolder ||
            activeHolder === ws ||
            (!activeHolder.data.isAdmin && activeHolder.data.sessionToken === candidateSessionToken);

          const lookup = jukeboxDb.getRoleSession(targetId, candidateSessionToken, now);
          const canSwitchDb = isTokenAdmin || !lookup.tokenMismatch;

          if ((isTokenAdmin || targetId !== "host_dj") && canSwitchActive && canSwitchDb) {
            const oldId = ws.data.id;
            if (this.clientSockets.get(oldId) === ws) {
              this.clientSockets.delete(oldId);
            }
            queueStore.removeMember(oldId);
            ws.data.id = targetId;
            ws.data.sessionToken = candidateSessionToken;
            if (activeHolder && activeHolder !== ws) {
              this.sockets.delete(activeHolder);
              try {
                activeHolder.close(4001, "Replaced by new connection");
              } catch {}
            }
            this.clientSockets.set(targetId, ws);

            if (!isTokenAdmin && lookup.valid && lookup.session) {
              if (lookup.session.source === "admin_token" && lookup.session.bootId !== getServerBootId()) {
                jukeboxDb.deleteRoleSession(targetId);
              } else {
                ws.data.role = lookup.session.role;
                ws.data.roleSource = lookup.session.source;
                ws.data.isAdmin = lookup.session.role === "host";
                ws.data.lastActiveAt = lookup.session.lastActiveAt;
              }
            }
          }
        } else if (!isTokenAdmin && msg.sessionToken && SESSION_TOKEN_REGEX.test(msg.sessionToken.trim())) {
          // If client connected without query params and passed sessionToken in hello for its current clientId
          const lookup = jukeboxDb.getRoleSession(ws.data.id, candidateSessionToken, now);
          if (lookup.valid && lookup.session) {
            ws.data.sessionToken = candidateSessionToken;
            if (lookup.session.source === "admin_token" && lookup.session.bootId !== getServerBootId()) {
              jukeboxDb.deleteRoleSession(ws.data.id);
            } else {
              ws.data.role = lookup.session.role;
              ws.data.roleSource = lookup.session.source;
              ws.data.isAdmin = lookup.session.role === "host";
              ws.data.lastActiveAt = lookup.session.lastActiveAt;
            }
          }
        }

        if (msg.nickname) {
          ws.data.nickname = msg.nickname.trim().slice(0, 30);
        }

        queueStore.setMember(
          {
            clientId: ws.data.id,
            ip: ws.data.ip,
            nickname: ws.data.nickname,
            role: ws.data.role,
            connectedAt: ws.data.connectedAt,
            isHost: ws.data.isAdmin,
          },
          this.clientSockets.size
        );

        ws.send(
          JSON.stringify({
            type: "welcome",
            isAdmin: ws.data.isAdmin,
            clientId: ws.data.id,
            role: ws.data.role,
            sessionToken: ws.data.sessionToken,
            ...(ws.data.isAdmin ? { djPasscode: queueStore.getDjPasscode() } : {}),
          } satisfies ServerMessage)
        );
        this.sendVibeCheckAck(ws);
        break;
      }

      case "setNickname": {
        const cleanName = msg.nickname?.trim() || "Anonymous";
        ws.data.nickname = cleanName;
        queueStore.updateMemberNickname(clientId, cleanName);
        triviaGameManager.updatePlayerNickname(clientId, cleanName);
        lyricBombGameManager.updatePlayerNickname(clientId, cleanName);
        if (voiceStageManager.updateNicknameOrRole(clientId, cleanName, ws.data.role)) {
          this.broadcast({ type: "voice:stateSync", state: voiceStageManager.getState() });
        }
        break;
      }

      case "setListening": {
        queueStore.updateMemberListening(clientId, !!msg.isListening);
        break;
      }

      case "setRole": {
        const isAuth = isHostAuthorized(ws, msg.token);
        if (!isAuth) {
          ws.send(JSON.stringify({ type: "toast", message: "Only the Host can assign roles", toastType: "error" }));
          return;
        }

        const now = Date.now();
        const targetSock = this.clientSockets.get(msg.targetClientId);
        if (targetSock) {
          targetSock.data.role = msg.role;
          targetSock.data.roleSource = msg.role === "member" ? undefined : "manual";
          targetSock.data.lastActiveAt = now;
          if (msg.role === "member") {
            jukeboxDb.deleteRoleSession(msg.targetClientId);
            this.lastDbTouchAt.delete(msg.targetClientId);
          } else {
            jukeboxDb.upsertRoleSession({
              clientId: msg.targetClientId,
              sessionToken: targetSock.data.sessionToken,
              role: msg.role,
              source: "manual",
              now,
              ttlMs: ROLE_INACTIVITY_TTL_MS,
            });
            this.lastDbTouchAt.set(msg.targetClientId, now);
          }
          targetSock.send(
            JSON.stringify({
              type: "roleGranted",
              role: msg.role,
              message: `Status role kamu diperbarui menjadi ${msg.role.toUpperCase()}.`,
            })
          );
        } else if (msg.role === "member") {
          jukeboxDb.deleteRoleSession(msg.targetClientId);
        }

        queueStore.updateMemberRole(msg.targetClientId, msg.role);
        if (targetSock && voiceStageManager.updateNicknameOrRole(msg.targetClientId, targetSock.data.nickname, msg.role)) {
          this.broadcast({ type: "voice:stateSync", state: voiceStageManager.getState() });
        }
        const targetMember = queueStore.getMember(msg.targetClientId);
        ws.send(
          JSON.stringify({
            type: "toast",
            message: `Role ${targetMember?.nickname || "Member"} diperbarui menjadi ${msg.role.toUpperCase()} (senyap).`,
            toastType: "info",
          })
        );

        const vcRes = await queueStore.reconcileVibeCheckAfterMemberChange();
        if (vcRes.skipped && vcRes.skippedTitle) {
          this.broadcastVibeCheckSkip(vcRes.skippedTitle);
        }
        break;
      }

      case "claimRole": {
        const clientKey = `${ws.data.ip}_${clientId}`;
        const limit = queueStore.checkPasscodeRateLimit(clientKey);
        if (limit.locked) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: `Too many failed attempts. Please try again in ${limit.retryAfterSeconds}s.`,
              toastType: "error",
            })
          );
          break;
        }

        if (verifyAdminToken(msg.passcode)) {
          const now = Date.now();
          queueStore.recordPasscodeAttempt(clientKey, true);
          ws.data.isAdmin = true;
          ws.data.role = "host";
          ws.data.roleSource = "admin_token";
          ws.data.lastActiveAt = now;
          ws.data.nickname = ws.data.nickname || "Host DJ 🎧";
          jukeboxDb.upsertRoleSession({
            clientId,
            sessionToken: ws.data.sessionToken,
            role: "host",
            source: "admin_token",
            bootId: getServerBootId(),
            now,
            ttlMs: ROLE_INACTIVITY_TTL_MS,
          });
          this.lastDbTouchAt.set(clientId, now);
          queueStore.updateMemberRole(clientId, "host");
          if (voiceStageManager.updateNicknameOrRole(clientId, ws.data.nickname, "host")) {
            this.broadcast({ type: "voice:stateSync", state: voiceStageManager.getState() });
          }
          ws.send(
            JSON.stringify({
              type: "welcome",
              isAdmin: true,
              clientId,
              role: "host",
              sessionToken: ws.data.sessionToken,
              djPasscode: queueStore.getDjPasscode(),
            } satisfies ServerMessage)
          );
          ws.send(
            JSON.stringify({
              type: "roleGranted",
              role: "host",
              message: "👑 Host DJ Access Unlocked!",
            })
          );
          queueStore.toast(`👑 ${ws.data.nickname} unlocked Host Access!`, "success");
          this.logActivity({
            category: "system",
            type: "role_claimed",
            text: `👑 ${ws.data.nickname} membuka Hak Akses Host DJ!`,
            metadata: { role: "host" },
            sender: { clientId, nickname: ws.data.nickname, role: "host" },
          });
          break;
        }

        if (queueStore.verifyDjPasscode(msg.passcode)) {
          const now = Date.now();
          queueStore.recordPasscodeAttempt(clientKey, true);
          ws.data.role = "dj";
          ws.data.roleSource = "passcode";
          ws.data.lastActiveAt = now;
          jukeboxDb.upsertRoleSession({
            clientId,
            sessionToken: ws.data.sessionToken,
            role: "dj",
            source: "passcode",
            now,
            ttlMs: ROLE_INACTIVITY_TTL_MS,
          });
          this.lastDbTouchAt.set(clientId, now);
          queueStore.updateMemberRole(clientId, "dj");
          if (voiceStageManager.updateNicknameOrRole(clientId, ws.data.nickname, "dj")) {
            this.broadcast({ type: "voice:stateSync", state: voiceStageManager.getState() });
          }
          ws.send(
            JSON.stringify({
              type: "roleGranted",
              role: "dj",
              message: "🎉 DJ Access Unlocked! Remote transport controls enabled.",
            })
          );
          queueStore.toast(`🎧 ${ws.data.nickname} unlocked DJ Controls!`, "success");
          this.logActivity({
            category: "system",
            type: "role_claimed",
            text: `🎧 ${ws.data.nickname} membuka Kontrol DJ Room!`,
            metadata: { role: "dj" },
            sender: { clientId, nickname: ws.data.nickname, role: "dj" },
          });
        } else {
          queueStore.recordPasscodeAttempt(clientKey, false);
          const updatedLimit = queueStore.checkPasscodeRateLimit(clientKey);
          if (updatedLimit.locked) {
            ws.send(
              JSON.stringify({
                type: "toast",
                message: `Too many failed attempts. Locked out for ${updatedLimit.retryAfterSeconds}s.`,
                toastType: "error",
              })
            );
          } else {
            ws.send(
              JSON.stringify({
                type: "toast",
                message: "Invalid DJ passcode. Ask the host for the code!",
                toastType: "error",
              })
            );
          }
        }
        break;
      }

      case "setDjPasscode": {
        const isAuth = ws.data.isAdmin || (msg.token && verifyAdminToken(msg.token));
        if (isAuth && msg.passcode?.trim()) {
          const cleanPasscode = msg.passcode.trim();
          queueStore.setDjPasscode(cleanPasscode);

          // Revoke all passcode-claimed DJ sessions (persisted + active sockets),
          // while preserving manually assigned DJs by the Host.
          const revokedIds = new Set(jukeboxDb.revokeRoleSessionsBySource("passcode", "dj"));
          let downgradedCount = 0;
          for (const sock of this.sockets) {
            if (
              sock.data.role === "dj" &&
              (sock.data.roleSource === "passcode" || revokedIds.has(sock.data.id))
            ) {
              const changed = this.downgradeSocketToMember(
                sock,
                "passcode_changed",
                "DJ Passcode diubah oleh Host. Sesi Co-DJ kamu di-reset ke Member."
              );
              if (changed) downgradedCount++;
            }
          }

          // Sync updated passcode only to authenticated admin sockets
          for (const sock of this.sockets) {
            if (sock.data.isAdmin) {
              try {
                sock.send(
                  JSON.stringify({
                    type: "djPasscodeSync",
                    djPasscode: cleanPasscode,
                  } satisfies ServerMessage)
                );
              } catch {}
            }
          }

          if (downgradedCount > 0) {
            const vcRes = await queueStore.reconcileVibeCheckAfterMemberChange();
            if (vcRes.skipped && vcRes.skippedTitle) {
              this.broadcastVibeCheckSkip(vcRes.skippedTitle);
            }
          }
        }
        break;
      }

      case "resetAllRoles": {
        const isAuth = isHostAuthorized(ws, msg.token);
        if (!isAuth) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host can reset all roles",
              toastType: "error",
            })
          );
          break;
        }

        jukeboxDb.clearAllNonHostRoleSessions();
        let resetCount = 0;
        for (const sock of this.sockets) {
          if (sock.data.isAdmin || sock.data.role === "host") continue;
          if (sock.data.role !== "member") {
            const changed = this.downgradeSocketToMember(
              sock,
              "host_reset",
              "Host me-reset semua role ruangan menjadi Member."
            );
            if (changed) resetCount++;
          }
        }

        const vcRes = await queueStore.reconcileVibeCheckAfterMemberChange();
        if (vcRes.skipped && vcRes.skippedTitle) {
          this.broadcastVibeCheckSkip(vcRes.skippedTitle);
        }

        ws.send(
          JSON.stringify({
            type: "toast",
            message:
              resetCount > 0
                ? `Semua role non-Host (${resetCount} online) di-reset menjadi Member.`
                : "Semua sesi role non-Host telah dibersihkan.",
            toastType: "info",
          })
        );
        break;
      }

      case "requestTrack": {
        const res = await queueStore.addTrack(
          msg.track,
          clientId,
          msg.nickname || ws.data.nickname,
          ws.data.role
        );
        if (!res.success) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.message || "Request tidak dapat ditambahkan saat ini.",
              toastType: "warning",
            })
          );
          break;
        }
        const reqName = msg.nickname || ws.data.nickname || "Anonymous";
        const trackTitle = msg.track?.title || "Lagu";
        const trackArtist = msg.track?.artist || "";
        this.logActivity({
          category: "song",
          type: "track_requested",
          text: `🎵 ${reqName} me-request "${trackTitle}" ${trackArtist ? `oleh ${trackArtist}` : ""}`,
          metadata: {
            title: trackTitle,
            artist: trackArtist,
            thumbnail: msg.track?.thumbnail,
            id: msg.track?.id,
          },
          sender: {
            clientId,
            nickname: reqName,
            role: ws.data.role,
          },
        });
        break;
      }

      case "requestPlaylist": {
        const effectiveRole: MemberRole = isHostAuthorized(ws, msg.token) ? "host" : ws.data.role;
        const reqName = msg.nickname?.trim() || ws.data.nickname || (effectiveRole === "host" ? "Host DJ 🎧" : "Anonymous");
        const playlistTitle = (msg.playlistTitle || "").trim() || "Playlist";

        const res = await queueStore.addPlaylistTracks(
          Array.isArray(msg.tracks) ? msg.tracks : [],
          clientId,
          reqName,
          effectiveRole,
          {
            shuffle: !!msg.shuffle,
            playlistTitle,
          }
        );

        ws.send(
          JSON.stringify({
            type: "playlistQueued",
            addedCount: res.addedCount,
            skippedDuplicates: res.skippedDuplicates,
            skippedDuration: res.skippedDuration,
            skippedQuota: res.skippedQuota,
            skippedCooldown: res.skippedCooldown,
            cappedByBatchLimit: res.cappedByBatchLimit,
            playlistTitle,
          })
        );

        if (res.addedCount > 0) {
          queueStore.toast(
            `🎶 ${reqName} menambahkan ${res.addedCount} lagu dari "${playlistTitle}"`,
            "success"
          );
          this.logActivity({
            category: "song",
            type: "playlist_requested",
            text: `🎶 ${reqName} menambahkan ${res.addedCount} lagu dari playlist "${playlistTitle}" ke antrean!`,
            metadata: {
              playlistTitle,
              addedCount: res.addedCount,
            },
            sender: {
              clientId,
              nickname: reqName,
              role: effectiveRole,
            },
          });
        } else {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.message || "Tidak ada lagu baru yang bisa ditambahkan dari playlist ini.",
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "upvoteTrack": {
        const track = queueStore.getState().queue.find((t) => t.queueId === msg.queueId);
        queueStore.upvote(msg.queueId, clientId, ws.data.nickname, ws.data.role);
        if (track) {
          const voterName = ws.data.nickname || "Anonymous";
          this.logActivity({
            category: "song",
            type: "track_upvoted",
            text: `⚡ ${voterName} upvoted "${track.title}"`,
            metadata: {
              queueId: msg.queueId,
              title: track.title,
              artist: track.artist,
              thumbnail: track.thumbnail,
            },
            sender: {
              clientId,
              nickname: voterName,
              role: ws.data.role,
            },
          });
        }
        break;
      }

      case "removeVote": {
        queueStore.removeVote(msg.queueId, clientId);
        break;
      }

      case "timeUpdate": {
        if (ws.data.isAdmin) {
          queueStore.setTime(msg.currentTime, msg.duration);
          this.broadcast({
            type: "timeUpdate",
            currentTime: msg.currentTime,
            duration: msg.duration,
          });
        }
        break;
      }

      case "trackEnded": {
        if (ws.data.isAdmin) {
          await queueStore.nextTrack();
        }
        break;
      }

      case "trackError": {
        if (ws.data.isAdmin) {
          await queueStore.handleTrackError(msg.error);
        }
        break;
      }

      // Player Controls (Play/Pause/Karaoke for Host OR DJ; Volume/Seek/Full Skip for Host; Smart Skip/Remove for DJ)
      case "play": {
        if (canUseDjDeck(ws, msg.token)) {
          queueStore.play();
        }
        break;
      }

      case "pause": {
        if (canUseDjDeck(ws, msg.token)) {
          queueStore.pause();
        }
        break;
      }

      case "skip": {
        const isHost = isHostAuthorized(ws, msg.token);
        if (isHost || (ws.data.role === "dj" && queueStore.canClientDirectSkip(clientId, "dj"))) {
          const current = queueStore.getState().nowPlaying;
          const skipperName = ws.data.nickname || (isHost ? "Host DJ 🎧" : "DJ");
          if (current) {
            this.logActivity({
              category: "song",
              type: "track_skipped",
              text: `⏭️ ${skipperName} skipped "${current.title}"`,
              metadata: {
                title: current.title,
                artist: current.artist,
              },
              sender: {
                clientId,
                nickname: skipperName,
                role: ws.data.role,
              },
            });
          }
          await queueStore.nextTrack();
        } else if (ws.data.role === "dj") {
          const res = await queueStore.toggleVibeCheck(clientId, "dj", true);
          this.sendVibeCheckAck(ws);
          if (res.skipped && res.skippedTitle) {
            this.broadcastVibeCheckSkip(res.skippedTitle);
          } else {
            ws.send(
              JSON.stringify({
                type: "toast",
                message:
                  res.message ||
                  "Lagu ini request teman lain — suara kamu sudah masuk ke Vibe Check ruangan! ✨",
                toastType: "info",
              })
            );
          }
        }
        break;
      }

      case "seek": {
        if (isHostAuthorized(ws, msg.token)) {
          queueStore.seek(msg.time);
          this.broadcast({
            type: "seek",
            time: msg.time,
          });
        } else if (ws.data.role === "dj") {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Juke-chan: Volume & seek timeline khusus diatur oleh Host speaker biar ruangan tetap nyaman 🔊",
              toastType: "info",
            })
          );
        }
        break;
      }

      case "volume": {
        if (isHostAuthorized(ws, msg.token)) {
          queueStore.setVolume(msg.value);
        } else if (ws.data.role === "dj") {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Juke-chan: Volume & seek timeline khusus diatur oleh Host speaker biar ruangan tetap nyaman 🔊",
              toastType: "info",
            })
          );
        }
        break;
      }

      case "removeTrack": {
        if (
          isHostAuthorized(ws, msg.token) ||
          (ws.data.role === "dj" && queueStore.canClientRemoveTrack(msg.queueId, clientId, "dj"))
        ) {
          queueStore.removeTrack(msg.queueId);
        } else if (ws.data.role === "dj") {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Juke-chan: Kamu hanya bisa menghapus lagu request-mu sendiri dari antrean ya~ 🎵",
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "toggleVibeCheck": {
        const res = await queueStore.toggleVibeCheck(clientId, ws.data.role, false);
        this.sendVibeCheckAck(ws);
        if (!res.success && res.message) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.message,
              toastType: "warning",
            })
          );
        } else if (res.skipped && res.skippedTitle) {
          this.broadcastVibeCheckSkip(res.skippedTitle);
        }
        break;
      }

      case "updateGuardrails": {
        if (!isHostAuthorized(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Hanya Host yang dapat mengubah aturan Room Guardrails.",
              toastType: "error",
            })
          );
          break;
        }
        queueStore.updateGuardrails(msg.guardrails);
        ws.send(
          JSON.stringify({
            type: "toast",
            message: "Aturan Room Guardrails diperbarui!",
            toastType: "success",
          })
        );
        const vcRes = await queueStore.reconcileVibeCheckAfterMemberChange();
        if (vcRes.skipped && vcRes.skippedTitle) {
          this.broadcastVibeCheckSkip(vcRes.skippedTitle);
        }
        break;
      }

      case "toggleAutoDj": {
        if (ws.data.isAdmin || (msg.token && verifyAdminToken(msg.token))) {
          void queueStore.toggleAutoDj(msg.enabled);
        }
        break;
      }

      case "admin:forceReloadClients": {
        if (!isHostAuthorized(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host can push a client reload.",
              toastType: "warning",
            })
          );
          break;
        }
        const actor = ws.data.nickname || "Host DJ";
        const reason = (msg.reason || "").trim() || `Updated to v${APP_VERSION}`;
        this.broadcast({
          type: "app:forceReload",
          version: APP_VERSION,
          buildId: BUILD_ID,
          reason,
          triggeredBy: actor,
        });
        ws.send(
          JSON.stringify({
            type: "toast",
            message: `Reload signal broadcast to all connected browsers (v${APP_VERSION})`,
            toastType: "success",
          })
        );
        break;
      }

      case "setAutoDjSource": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or Co-DJs can change the Auto-DJ station.",
              toastType: "warning",
            })
          );
          break;
        }
        await queueStore.setAutoDjSource(msg.playlistId ?? null);
        break;
      }

      case "favorites:sync": {
        const personal = jukeboxDb.syncClientFavorites(
          clientId,
          Array.isArray(msg.tracks) ? msg.tracks : []
        );
        const roomFavorites = jukeboxDb.getRoomFavorites();
        try {
          ws.send(
            JSON.stringify({
              type: "favorites:roomUpdated",
              roomFavorites,
              personalFavorites: personal,
            } satisfies ServerMessage)
          );
        } catch {}
        this.broadcast({
          type: "favorites:roomUpdated",
          roomFavorites,
        });
        this.broadcastPlaylists();
        break;
      }

      case "favorites:toggle": {
        if (!msg.track?.id) break;
        jukeboxDb.setClientFavorite(clientId, msg.track, Boolean(msg.isFavorite));
        const personal = jukeboxDb.getClientFavorites(clientId);
        const roomFavorites = jukeboxDb.getRoomFavorites();
        try {
          ws.send(
            JSON.stringify({
              type: "favorites:roomUpdated",
              roomFavorites,
              personalFavorites: personal,
            } satisfies ServerMessage)
          );
        } catch {}
        this.broadcast({
          type: "favorites:roomUpdated",
          roomFavorites,
        });
        this.broadcastPlaylists();
        break;
      }

      case "playlist:create": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or Co-DJs can create Office Playlists.",
              toastType: "warning",
            })
          );
          break;
        }
        const creatorName = ws.data.nickname || (isHostAuthorized(ws, msg.token) ? "Host DJ 🎧" : "Co-DJ");
        const created = jukeboxDb.createOfficePlaylist({
          name: msg.name || "Office Mix",
          description: msg.description,
          icon: msg.icon,
          accentColor: msg.accentColor,
          isCollaborative: msg.isCollaborative,
          sourceType: msg.sourceType,
          autoSeed: msg.autoSeed,
          createdByClientId: clientId,
          createdByName: creatorName,
          tracks: Array.isArray(msg.tracks) ? msg.tracks : [],
        });

        this.broadcastPlaylists();
        ws.send(
          JSON.stringify({
            type: "toast",
            message: `Created Office Playlist "${created.name}" (${created.trackCount} tracks)`,
            toastType: "success",
          })
        );
        this.logActivity({
          category: "song",
          type: "playlist_created",
          text: `📀 ${creatorName} created Office Playlist "${created.name}"`,
          metadata: {
            playlistId: created.id,
            playlistName: created.name,
            trackCount: created.trackCount,
          },
          sender: {
            clientId,
            nickname: creatorName,
            role: ws.data.role,
          },
        });
        break;
      }

      case "playlist:update": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or Co-DJs can edit Office Playlist details.",
              toastType: "warning",
            })
          );
          break;
        }
        const updated = jukeboxDb.updateOfficePlaylist(msg.playlistId, {
          name: msg.name,
          description: msg.description,
          icon: msg.icon,
          accentColor: msg.accentColor,
          isCollaborative: msg.isCollaborative,
        });
        if (updated) {
          queueStore.refreshAutoDjPlaylistLabel(updated.id, updated.name);
          this.broadcastPlaylists();
          ws.send(
            JSON.stringify({
              type: "toast",
              message: `Updated "${updated.name}"`,
              toastType: "success",
            })
          );
        }
        break;
      }

      case "playlist:delete": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or Co-DJs can delete Office Playlists.",
              toastType: "warning",
            })
          );
          break;
        }
        const deleted = jukeboxDb.deleteOfficePlaylist(msg.playlistId);
        if (deleted) {
          if (queueStore.getState().autoDjPlaylistId === msg.playlistId) {
            await queueStore.setAutoDjSource(null);
          }
          this.broadcastPlaylists();
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Office Playlist deleted",
              toastType: "info",
            })
          );
        }
        break;
      }

      case "playlist:addTracks": {
        if (ws.data.role === "listener") {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Listeners cannot edit Office Playlists.",
              toastType: "warning",
            })
          );
          break;
        }
        const target = jukeboxDb.getOfficePlaylistById(msg.playlistId);
        if (!target) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Office Playlist not found.",
              toastType: "warning",
            })
          );
          break;
        }
        if (!target.isCollaborative && !canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: `"${target.name}" is locked to Host & Co-DJs only.`,
              toastType: "warning",
            })
          );
          break;
        }

        const actorName = ws.data.nickname || (isHostAuthorized(ws, msg.token) ? "Host DJ" : "Coworker");
        const addRes = jukeboxDb.addTracksToOfficePlaylist(
          msg.playlistId,
          Array.isArray(msg.tracks) ? msg.tracks : [],
          { clientId, nickname: actorName }
        );

        this.broadcastPlaylists();
        if (addRes.addedCount > 0) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: `Added ${addRes.addedCount} ${addRes.addedCount === 1 ? "track" : "tracks"} to "${target.name}"`,
              toastType: "success",
            })
          );
        } else {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: `Track is already in "${target.name}"`,
              toastType: "info",
            })
          );
        }
        break;
      }

      case "playlist:removeTrack": {
        const target = jukeboxDb.getOfficePlaylistById(msg.playlistId);
        if (!target) break;
        const trackItem = target.tracks.find((t) => t.id === msg.trackId);
        const canRemove =
          canUseDjDeck(ws, msg.token) ||
          (target.isCollaborative && trackItem?.addedByClientId === clientId);
        if (!canRemove) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "You can only remove tracks you added to a collaborative playlist.",
              toastType: "warning",
            })
          );
          break;
        }
        const removed = jukeboxDb.removeTrackFromOfficePlaylist(msg.playlistId, msg.trackId);
        if (removed) {
          this.broadcastPlaylists();
        }
        break;
      }

      case "playlist:reorderTrack": {
        if (!canUseDjDeck(ws, msg.token)) break;
        const updated = jukeboxDb.reorderOfficePlaylistTrack(
          msg.playlistId,
          msg.trackId,
          msg.toIndex
        );
        if (updated) {
          this.broadcastPlaylists();
        }
        break;
      }

      case "setOutputMode": {
        if (ws.data.isAdmin || (msg.token && verifyAdminToken(msg.token))) {
          queueStore.setOutputMode(msg.mode);
        }
        break;
      }

      case "setKaraokeMode": {
        if (canUseDjDeck(ws, msg.token)) {
          queueStore.setKaraokeMode(msg.enabled, msg.level);
        }
        break;
      }

      case "toggleVolumeNormalization": {
        if (ws.data.isAdmin || (msg.token && verifyAdminToken(msg.token))) {
          queueStore.setVolumeNormalization(!!msg.enabled);
        }
        break;
      }

      case "toggleRemoteAudio": {
        if (ws.data.isAdmin || (msg.token && verifyAdminToken(msg.token))) {
          queueStore.setAllowRemoteAudio(!!msg.enabled);
          queueStore.toast(
            msg.enabled
              ? "🎧 Remote headphone streaming enabled"
              : "⚠️ Remote headphone streaming paused (Bandwidth Saver ON)",
            msg.enabled ? "info" : "warning"
          );
        }
        break;
      }

      case "reaction": {
        const emoji = (msg.emoji || "").trim().slice(0, 8);
        if (!emoji) break;
        queueStore.recordReactionForCurrentTrack();

        const now = Date.now();
        let state = this.emojiCombos.get(emoji);
        if (!state) {
          state = {
            count: 0,
            lastUpdatedAt: 0,
            contributors: new Set<string>(),
            decayTimer: null,
            isClimaxing: false,
          };
          this.emojiCombos.set(emoji, state);
        }

        // If this emoji is currently in climax explosion cooldown,
        // do not increment combo and do not cancel or reset the auto-reset timer!
        if (state.isClimaxing) {
          this.broadcast({
            type: "reactionBroadcast",
            id: randomUUID(),
            clientId: ws.data.id,
            nickname: ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous"),
            role: ws.data.role,
            emoji,
            combo: 100,
            contributorsCount: state.contributors.size,
            isMilestone: false,
            isClimax: false,
            timestamp: now,
          });
          break;
        }

        const decayWindow = getComboDecayWindow(state.count);

        // Independent Collaborative Stacking per emoji:
        // Combo only increments and stacks if within decayWindow of reactions for the same emoji
        if (now - state.lastUpdatedAt < decayWindow && state.count > 0) {
          state.count++;
          state.contributors.add(ws.data.id);
        } else {
          state.count = 1;
          state.contributors = new Set([ws.data.id]);
        }

        state.lastUpdatedAt = now;

        const currentCombo = state.count;
        const contributorsCount = state.contributors.size;
        const isClimax = currentCombo >= 100;
        const isMilestone = isClimax || (currentCombo >= 10 && currentCombo % 5 === 0);

        // Reset decay timer specifically for this emoji
        if (state.decayTimer) clearTimeout(state.decayTimer);

        if (isClimax) {
          // Lock state so subsequent taps during explosion do not cancel or postpone reset
          state.isClimaxing = true;
          state.decayTimer = setTimeout(() => {
            const lastCombo = state.count;
            this.emojiCombos.delete(emoji);
            this.broadcast({
              type: "comboReset",
              lastCombo,
              emoji,
            });
          }, 3000);
        } else {
          const nextDecayWindow = getComboDecayWindow(currentCombo);
          state.decayTimer = setTimeout(() => {
            const lastCombo = state.count;
            this.emojiCombos.delete(emoji);
            this.broadcast({
              type: "comboReset",
              lastCombo,
              emoji,
            });
          }, nextDecayWindow);
        }

        this.broadcast({
          type: "reactionBroadcast",
          id: randomUUID(),
          clientId: ws.data.id,
          nickname: ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous"),
          role: ws.data.role,
          emoji,
          combo: currentCombo,
          contributorsCount,
          isMilestone,
          isClimax,
          timestamp: now,
        });

        if (isMilestone && currentCombo >= 20) {
          this.logActivity({
            category: "system",
            type: "combo_milestone",
            text: `🔥 The room hit a ${currentCombo}x ${emoji} combo!`,
            metadata: { emoji, combo: currentCombo, contributorsCount },
          });
        }
        break;
      }

      case "shoutout": {
        const text = (msg.text || "").trim().slice(0, 60);
        if (!text) break;

        const now = Date.now();
        const lastTime = this.lastShoutoutTimes.get(ws.data.id) || 0;
        if (now - lastTime < 2500) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Hang on a sec before sending another shoutout! ⏳",
              toastType: "warning",
            })
          );
          break;
        }

        this.lastShoutoutTimes.set(ws.data.id, now);
        const senderName = ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous");
        this.broadcast({
          type: "shoutoutBroadcast",
          id: randomUUID(),
          clientId: ws.data.id,
          nickname: senderName,
          role: ws.data.role,
          text,
          timestamp: now,
        });

        this.logActivity({
          category: "chat",
          type: "shoutout",
          text,
          sender: {
            clientId: ws.data.id,
            nickname: senderName,
            role: ws.data.role,
          },
        });
        break;
      }

      case "chat:send": {
        const text = (msg.text || "").trim().slice(0, 200);
        const hasGifPayload = Boolean(msg.gif && typeof msg.gif.url === "string" && msg.gif.url.trim());
        const hasImagePayload = Boolean(msg.image && typeof msg.image.dataUrl === "string" && msg.image.dataUrl.trim());
        const hasVoicePayload = Boolean(msg.voiceNote && typeof msg.voiceNote.dataUrl === "string" && msg.voiceNote.dataUrl.trim());
        if (!text && !hasGifPayload && !hasImagePayload && !hasVoicePayload) break;

        const now = Date.now();
        const lastTime = this.lastChatTimes.get(ws.data.id) || 0;
        const cooldownMs = hasImagePayload || hasVoicePayload ? 1000 : 500;
        if (now - lastTime < cooldownMs) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Slow down a bit—wait a moment before sending again! ⏳",
              toastType: "warning",
            })
          );
          break;
        }

        const senderNickname = ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous");
        const persistedMetadata: Record<string, any> = {};
        const liveMetadata: Record<string, any> = {};

        if (hasGifPayload && msg.gif) {
          const resolvedGif = await resolveGifUrl(msg.gif.url, msg.gif.title, msg.gif.provider);
          if (!resolvedGif) {
            ws.send(
              JSON.stringify({
                type: "toast",
                message: "Invalid or unsupported GIF link! Use a direct .gif/.webp, Giphy, or Tenor link.",
                toastType: "warning",
              })
            );
            break;
          }
          persistedMetadata.gif = resolvedGif;
          liveMetadata.gif = resolvedGif;
          jukeboxDb.upsertRoomGif({
            url: resolvedGif.url,
            previewUrl: resolvedGif.previewUrl,
            title: resolvedGif.title || text.slice(0, 60),
            tags: text.slice(0, 80),
            provider: resolvedGif.provider || "link",
            addedBy: senderNickname,
          });
        }

        const retentionHours = chatMediaStore.getRetentionHours();
        const savedMediaIds: string[] = [];
        const evictedMediaIds: string[] = [];
        const evictedMessageIds: number[] = [];

        if (hasImagePayload && msg.image) {
          const imageRes = validateEphemeralImage(msg.image);
          if (!imageRes.ok) {
            ws.send(
              JSON.stringify({
                type: "toast",
                message: imageRes.error,
                toastType: "warning",
              })
            );
            break;
          }
          if (retentionHours > 0) {
            const saved = chatMediaStore.saveMedia({
              kind: "image",
              bytes: imageRes.bytes,
              mimeType: imageRes.persisted.mimeType || "image/webp",
              ext: imageRes.ext,
            });
            savedMediaIds.push(saved.id);
            if (saved.evicted.mediaIds.length > 0) {
              evictedMediaIds.push(...saved.evicted.mediaIds);
              evictedMessageIds.push(...saved.evicted.messageIds);
            }
            const storedMeta = {
              ...imageRes.persisted,
              mediaId: saved.id,
              mediaUrl: saved.mediaUrl,
              expiresAt: saved.expiresAt,
              expired: false,
            };
            persistedMetadata.ephemeralImage = storedMeta;
            liveMetadata.ephemeralImage = storedMeta;
          } else {
            persistedMetadata.ephemeralImage = imageRes.persisted;
            liveMetadata.ephemeralImage = imageRes.live;
          }
        }

        if (hasVoicePayload && msg.voiceNote) {
          const voiceRes = validateEphemeralVoice(msg.voiceNote);
          if (!voiceRes.ok) {
            ws.send(
              JSON.stringify({
                type: "toast",
                message: voiceRes.error,
                toastType: "warning",
              })
            );
            break;
          }
          if (retentionHours > 0) {
            const saved = chatMediaStore.saveMedia({
              kind: "voice",
              bytes: voiceRes.bytes,
              mimeType: voiceRes.persisted.mimeType || "audio/webm",
              ext: voiceRes.ext,
            });
            savedMediaIds.push(saved.id);
            if (saved.evicted.mediaIds.length > 0) {
              evictedMediaIds.push(...saved.evicted.mediaIds);
              evictedMessageIds.push(...saved.evicted.messageIds);
            }
            const storedMeta = {
              ...voiceRes.persisted,
              mediaId: saved.id,
              mediaUrl: saved.mediaUrl,
              expiresAt: saved.expiresAt,
              expired: false,
            };
            persistedMetadata.ephemeralVoice = storedMeta;
            liveMetadata.ephemeralVoice = storedMeta;
          } else {
            persistedMetadata.ephemeralVoice = voiceRes.persisted;
            liveMetadata.ephemeralVoice = voiceRes.live;
          }
        }

        if (typeof msg.replyToId === "number" && msg.replyToId > 0) {
          const quoted = jukeboxDb.getChatMessageById(msg.replyToId);
          if (quoted) {
            const snippetText = (quoted.text || "").trim().slice(0, 120);
            const fallbackLabel = quoted.metadata?.gif
              ? "[GIF]"
              : quoted.metadata?.ephemeralImage
                ? "[Photo]"
                : quoted.metadata?.ephemeralVoice
                  ? "[Voice note]"
                  : "";
            const replyTo: ChatQuoteMetadata = {
              id: quoted.id,
              nickname: quoted.nickname,
              role: quoted.role,
              category: quoted.category,
              text: snippetText || fallbackLabel,
              hasGif: Boolean(quoted.metadata?.gif),
              hasImage: Boolean(quoted.metadata?.ephemeralImage),
              hasVoice: Boolean(quoted.metadata?.ephemeralVoice),
            };
            persistedMetadata.replyTo = replyTo;
            liveMetadata.replyTo = replyTo;
          }
        }

        this.lastChatTimes.set(ws.data.id, now);
        // Save ONLY persistedMetadata (zero binary image/voice bytes stored in SQLite)
        const savedMsg = jukeboxDb.saveChatMessage({
          clientId: ws.data.id,
          nickname: senderNickname,
          role: ws.data.role,
          category: "chat",
          type: "chat",
          text,
          metadata: persistedMetadata,
        });

        for (const mediaId of savedMediaIds) {
          chatMediaStore.attachMessageId(mediaId, savedMsg.id);
        }

        this.broadcast({
          type: "chat:new",
          message: {
            ...savedMsg,
            metadata: liveMetadata,
            reactions: [],
          },
        });

        if (evictedMediaIds.length > 0) {
          this.broadcastChatMediaPurged({
            mediaIds: evictedMediaIds,
            messageIds: Array.from(new Set(evictedMessageIds)),
            status: chatMediaStore.getStatus(),
          });
        } else if (savedMediaIds.length > 0) {
          this.broadcast({
            type: "chat:mediaStatusUpdated",
            status: chatMediaStore.getStatus(),
          });
        }
        break;
      }

      case "chat:updateMediaSettings": {
        if (!isHostAuthorized(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host can update chat media retention settings.",
              toastType: "error",
            })
          );
          break;
        }
        const status = chatMediaStore.setRetentionHours(msg.retentionHours);
        this.broadcast({
          type: "chat:mediaStatusUpdated",
          status,
        });
        ws.send(
          JSON.stringify({
            type: "toast",
            message:
              status.retentionHours === 0
                ? "Chat photos & voice notes set to Live-only (not saved to disk)."
                : `New chat photos & voice notes will auto-delete after ${status.retentionHours >= 24 ? `${status.retentionHours / 24}d` : `${status.retentionHours}h`}.`,
            toastType: "success",
          })
        );
        break;
      }

      case "chat:purgeAllMedia": {
        if (!isHostAuthorized(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host can purge stored chat media.",
              toastType: "error",
            })
          );
          break;
        }
        const purged = chatMediaStore.purgeAll();
        const status = chatMediaStore.getStatus();
        this.broadcastChatMediaPurged({
          all: true,
          mediaIds: purged.mediaIds,
          messageIds: purged.messageIds,
          status,
        });
        const freedMb = (purged.freedBytes / (1024 * 1024)).toFixed(2);
        ws.send(
          JSON.stringify({
            type: "toast",
            message:
              purged.mediaIds.length > 0
                ? `Cleared ${purged.mediaIds.length} stored media files (${freedMb} MB freed).`
                : "Chat media folder is already empty.",
            toastType: "success",
          })
        );
        break;
      }

      case "chat:toggleReaction": {
        const messageId = Number(msg.messageId);
        const emoji = typeof msg.emoji === "string" ? msg.emoji.trim() : "";
        if (
          !Number.isFinite(messageId) ||
          messageId <= 0 ||
          !(CHAT_REACTION_EMOJIS as readonly string[]).includes(emoji)
        ) {
          break;
        }

        const now = Date.now();
        const lastReact = this.lastReactionTimes.get(ws.data.id) || 0;
        if (now - lastReact < 150) break;
        this.lastReactionTimes.set(ws.data.id, now);

        const nickname = ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous");
        const res = jukeboxDb.toggleChatReaction({
          messageId,
          emoji,
          clientId: ws.data.id,
          nickname,
        });
        if (res.ok) {
          this.broadcast({
            type: "chat:reactionsUpdated",
            messageId,
            reactions: res.reactions,
          });
        }
        break;
      }

      // Live Stage Mic (WebRTC P2P Signaling)
      case "voice:joinStage": {
        const res = voiceStageManager.joinStage({
          clientId: ws.data.id,
          nickname: ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous"),
          role: ws.data.role,
          isHostOrDj: canUseDjDeck(ws),
          rawMode: msg.rawMode,
        });
        if (!res.ok) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "warning",
            })
          );
          break;
        }
        this.broadcast({
          type: "voice:stateSync",
          state: res.state,
        });
        ws.send(
          JSON.stringify({
            type: "voice:listenersSync",
            listenerIds: voiceStageManager.getListenerIds(ws.data.id),
          } satisfies ServerMessage)
        );
        break;
      }

      case "voice:leaveStage": {
        if (voiceStageManager.leaveStage(ws.data.id)) {
          this.broadcast({
            type: "voice:stateSync",
            state: voiceStageManager.getState(),
          });
        }
        break;
      }

      case "voice:setMuted": {
        if (voiceStageManager.setMuted(ws.data.id, Boolean(msg.muted))) {
          this.broadcast({
            type: "voice:stateSync",
            state: voiceStageManager.getState(),
          });
        }
        break;
      }

      case "voice:setRawMode": {
        if (voiceStageManager.setRawMode(ws.data.id, Boolean(msg.rawMode))) {
          this.broadcast({
            type: "voice:stateSync",
            state: voiceStageManager.getState(),
          });
        }
        break;
      }

      case "voice:setListening": {
        const enabled = Boolean(msg.enabled);
        const changed = voiceStageManager.setListening(
          {
            clientId: ws.data.id,
            nickname: ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous"),
            role: ws.data.role,
          },
          enabled
        );
        if (changed) {
          this.broadcast({
            type: "voice:stateSync",
            state: voiceStageManager.getState(),
          });
        }
        // Always notify active speakers on enable so reconnects/re-syncs establish WebRTC peers cleanly
        if (changed || enabled) {
          const eventType = enabled ? "voice:listenerJoined" : "voice:listenerLeft";
          for (const speakerId of voiceStageManager.getSpeakerIds(ws.data.id)) {
            const speakerWs = this.clientSockets.get(speakerId);
            if (speakerWs) {
              try {
                speakerWs.send(
                  JSON.stringify({
                    type: eventType,
                    listenerId: ws.data.id,
                  } satisfies ServerMessage)
                );
              } catch {}
            }
          }
        }
        break;
      }

      case "voice:signal": {
        if (!msg.targetClientId || !msg.signal || typeof msg.signal.type !== "string") break;
        const targetWs = this.clientSockets.get(msg.targetClientId);
        if (!targetWs || targetWs === ws) break;
        try {
          targetWs.send(
            JSON.stringify({
              type: "voice:signal",
              fromClientId: ws.data.id,
              signal: msg.signal,
            } satisfies ServerMessage)
          );
        } catch {}
        break;
      }

      case "voice:kickSpeaker": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can remove a speaker from the stage.",
              toastType: "error",
            })
          );
          break;
        }
        if (voiceStageManager.kickSpeaker(msg.targetClientId)) {
          this.broadcast({
            type: "voice:stateSync",
            state: voiceStageManager.getState(),
          });
          const targetWs = this.clientSockets.get(msg.targetClientId);
          if (targetWs) {
            try {
              targetWs.send(
                JSON.stringify({
                  type: "voice:kicked",
                  reason: "Removed from Live Stage Mic by Host/DJ",
                } satisfies ServerMessage)
              );
            } catch {}
          }
        }
        break;
      }

      case "voice:setLocked": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can lock or unlock the Live Stage Mic.",
              toastType: "error",
            })
          );
          break;
        }
        const nextState = voiceStageManager.setLocked(Boolean(msg.locked));
        this.broadcast({
          type: "voice:stateSync",
          state: nextState,
        });
        break;
      }

      // Trivia Song Guess Game Handlers
      case "trivia:create": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can start a Song Trivia session!",
              toastType: "error",
            })
          );
          break;
        }

        const res = await triviaGameManager.createLobby(
          ws.data.id,
          ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "DJ"),
          msg.settings
        );
        if (!res.success && res.message) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.message,
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "trivia:join": {
        triviaGameManager.joinLobby(
          ws.data.id,
          ws.data.nickname || "Anonymous",
          ws.data.role
        );
        break;
      }

      case "trivia:leave": {
        triviaGameManager.leaveLobby(ws.data.id, true);
        break;
      }

      case "trivia:ready": {
        triviaGameManager.setReady(ws.data.id, msg.isReady);
        break;
      }

      case "trivia:setHostPlaying": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can change play participation!",
              toastType: "error",
            })
          );
          break;
        }
        triviaGameManager.setHostPlaying(ws.data.id, msg.isPlaying);
        break;
      }

      case "trivia:forceStart": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can start the game!",
              toastType: "error",
            })
          );
          break;
        }
        triviaGameManager.forceStart(ws.data.id);
        break;
      }

      case "trivia:setAudioMode": {
        triviaGameManager.setPlayerAudioMode(ws.data.id, msg.mode);
        break;
      }

      case "trivia:audioReady": {
        triviaGameManager.onAudioReady(msg.roundIndex, ws.data.id);
        break;
      }

      case "trivia:answer": {
        triviaGameManager.submitAnswer(ws.data.id, msg.roundIndex, msg.optionId);
        break;
      }

      case "trivia:reportAudioIssue": {
        triviaGameManager.reportAudioIssue(ws.data.id, ws.data.nickname);
        break;
      }

      case "trivia:skipQuestion": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can skip questions!",
              toastType: "error",
            })
          );
          break;
        }
        triviaGameManager.skipCurrentQuestion(ws.data.id, true);
        break;
      }

      case "trivia:close": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can close the game!",
              toastType: "error",
            })
          );
          break;
        }
        triviaGameManager.closeGame();
        break;
      }

      // Lyric Bomb Game Handlers
      case "lyricbomb:create": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can create a Lyric Bomb game!",
              toastType: "error",
            })
          );
          break;
        }
        lyricBombGameManager.createLobby(ws.data.id, ws.data.nickname);
        break;
      }

      case "lyricbomb:join": {
        lyricBombGameManager.joinLobby(ws.data.id, ws.data.nickname);
        break;
      }

      case "lyricbomb:leave": {
        lyricBombGameManager.leaveLobby(ws.data.id, true);
        break;
      }

      case "lyricbomb:ready": {
        lyricBombGameManager.setReady(ws.data.id, msg.isReady);
        break;
      }

      case "lyricbomb:setHostPlaying": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can toggle Host participation!",
              toastType: "error",
            })
          );
          break;
        }
        lyricBombGameManager.setHostPlaying(ws.data.id, msg.isPlaying);
        break;
      }

      case "lyricbomb:setAudioMode": {
        lyricBombGameManager.setPlayerAudioMode(ws.data.id, msg.mode);
        break;
      }

      case "lyricbomb:audioReady": {
        lyricBombGameManager.onAudioReady(msg.segmentIndex, ws.data.id);
        break;
      }

      case "lyricbomb:setStartingDuration": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can set the starting bomb timer!",
              toastType: "error",
            })
          );
          break;
        }
        if (typeof msg.durationSec === "number") {
          lyricBombGameManager.setStartingDuration(msg.durationSec);
        }
        break;
      }

      case "lyricbomb:start": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can start the game!",
              toastType: "error",
            })
          );
          break;
        }
        const res = lyricBombGameManager.startGame();
        if (!res.success && res.error) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "lyricbomb:selectSong": {
        const res = await lyricBombGameManager.selectSong(ws.data.id, msg.song);
        if (!res.success && res.error) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "error",
            })
          );
        }
        break;
      }

      case "lyricbomb:randomSong": {
        const res = await lyricBombGameManager.pickRandomSong(ws.data.id);
        if (!res.success && res.error) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "error",
            })
          );
        }
        break;
      }

      case "lyricbomb:wordTap": {
        lyricBombGameManager.submitWordTap(ws.data.id, msg.chipId);
        break;
      }

      case "lyricbomb:useHint": {
        const res = lyricBombGameManager.useHint(ws.data.id);
        if (!res.success && res.error) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "lyricbomb:resetWords": {
        lyricBombGameManager.resetTappedWords(ws.data.id);
        break;
      }

      case "lyricbomb:reportAudioIssue": {
        const res = lyricBombGameManager.reportAudioIssue(ws.data.id, ws.data.nickname);
        if (!res.success && res.error) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "lyricbomb:skipSong": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can skip the current song!",
              toastType: "error",
            })
          );
          break;
        }
        const res = lyricBombGameManager.skipCurrentSong(ws.data.id, true);
        if (!res.success && res.error) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "lyricbomb:rematch": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can restart the game!",
              toastType: "error",
            })
          );
          break;
        }
        lyricBombGameManager.rematchGame();
        break;
      }

      case "lyricbomb:close": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can close the game!",
              toastType: "error",
            })
          );
          break;
        }
        lyricBombGameManager.closeGame();
        break;
      }

      // --- Beat Sprinter Game Cases ---
      case "beatsprinter:create": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can open Beat Sprinter!",
              toastType: "error",
            })
          );
          break;
        }
        beatSprinterGameManager.createLobby(ws.data.id, ws.data.nickname);
        break;
      }

      case "beatsprinter:join": {
        beatSprinterGameManager.join(ws.data.id, ws.data.nickname);
        break;
      }

      case "beatsprinter:leave": {
        beatSprinterGameManager.leave(ws.data.id);
        break;
      }

      case "beatsprinter:ready": {
        beatSprinterGameManager.setReady(ws.data.id, msg.isReady);
        break;
      }

      case "beatsprinter:setHostPlaying": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can toggle Host participation!",
              toastType: "error",
            })
          );
          break;
        }
        beatSprinterGameManager.setHostPlaying(msg.isPlaying);
        break;
      }

      case "beatsprinter:setTotalRaces": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can set the race count!",
              toastType: "error",
            })
          );
          break;
        }
        beatSprinterGameManager.setTotalRaces(msg.totalRaces);
        break;
      }

      case "beatsprinter:setAudioMode": {
        beatSprinterGameManager.setAudioMode(ws.data.id, msg.mode);
        break;
      }

      case "beatsprinter:start": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can start the tournament!",
              toastType: "error",
            })
          );
          break;
        }
        beatSprinterGameManager.startTournament();
        break;
      }

      case "beatsprinter:selectSong": {
        await beatSprinterGameManager.selectSong(msg.song);
        break;
      }

      case "beatsprinter:randomSong": {
        await beatSprinterGameManager.randomSong();
        break;
      }

      case "beatsprinter:audioReady": {
        beatSprinterGameManager.audioReady(ws.data.id);
        break;
      }

      case "beatsprinter:gateResult": {
        beatSprinterGameManager.handleGateResult(ws.data.id, msg.submission);
        break;
      }

      case "beatsprinter:reportAudioIssue": {
        beatSprinterGameManager.reportAudioIssue(ws.data.id, ws.data.nickname);
        break;
      }

      case "beatsprinter:skipSong": {
        const res = beatSprinterGameManager.skipCurrentSong(ws.data.id, ws.data.isAdmin);
        if (!res.success && res.error) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: res.error,
              toastType: "warning",
            })
          );
        }
        break;
      }

      case "beatsprinter:nextRace": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can advance to the next race!",
              toastType: "error",
            })
          );
          break;
        }
        beatSprinterGameManager.nextRace();
        break;
      }

      case "beatsprinter:rematch": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can start a rematch!",
              toastType: "error",
            })
          );
          break;
        }
        beatSprinterGameManager.rematch();
        break;
      }

      case "beatsprinter:close": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can close the game!",
              toastType: "error",
            })
          );
          break;
        }
        beatSprinterGameManager.close();
        break;
      }

      case "wrapped:share": {
        if (!canUseDjDeck(ws, msg.token)) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Only the Host or a DJ can share Office Wrapped to Room Chat!",
              toastType: "error",
            })
          );
          break;
        }
        const timeframe = sanitizeTimeframe(msg.timeframe);
        const summary = statsService.getOfficeStats({
          timeframe,
          scope: "room",
        });
        const topTrack = summary.topTracks[0] || null;
        const topDj = summary.djRankings[0] || null;
        const arcadeChamp = summary.arcadeHall[0] || null;
        const senderName =
          ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "DJ");

        const recapLine = topTrack
          ? `📊 ${senderName} shared ${summary.periodLabel} Office Wrapped: ${summary.totals.plays} plays (${summary.totals.totalMinutes} mins) • #1 "${topTrack.title}"`
          : `📊 ${senderName} shared ${summary.periodLabel} Office Wrapped!`;

        this.logActivity({
          category: "system",
          type: "wrapped_recap",
          text: recapLine,
          metadata: {
            timeframe: summary.timeframe,
            periodLabel: summary.periodLabel,
            totalPlays: summary.totals.plays,
            totalMinutes: summary.totals.totalMinutes,
            dominantMood: summary.dominantMood,
            topTrack: topTrack
              ? {
                  id: topTrack.id,
                  title: topTrack.title,
                  artist: topTrack.artist,
                  thumbnail: topTrack.thumbnail,
                  playCount: topTrack.playCount,
                }
              : null,
            topDj: topDj
              ? { nickname: topDj.nickname, djScore: topDj.djScore }
              : null,
            arcadeChamp: arcadeChamp
              ? {
                  nickname: arcadeChamp.nickname,
                  trophyPoints: arcadeChamp.trophyPoints,
                }
              : null,
          },
        });

        ws.send(
          JSON.stringify({
            type: "toast",
            message: `Shared ${summary.periodLabel} Office Wrapped to Room Chat!`,
            toastType: "success",
          })
        );
        break;
      }
    }
  }

  private sendVibeCheckAck(ws: ServerWebSocket<WsUserData>) {
    const state = queueStore.getState();
    try {
      ws.send(
        JSON.stringify({
          type: "vibeCheckAck",
          trackQueueId: state.nowPlaying?.queueId ?? null,
          hasVoted: queueStore.hasVibeCheckVoted(ws.data.id),
        })
      );
    } catch {}
  }

  private broadcastVibeCheckSkip(trackTitle: string) {
    this.broadcast({
      type: "vibeCheckSkipped",
      trackTitle,
    });
    queueStore.toast(
      "Crowd Vibe Check! Ruangan pengen ganti suasana, lanjut ke lagu berikutnya~ ⏭️✨",
      "info"
    );
    this.logActivity({
      category: "song",
      type: "vibe_check_skip",
      text: `🔄 Vibe Check ruangan tercapai — suasana berganti dari "${trackTitle}" ke lagu berikutnya!`,
      metadata: { title: trackTitle },
    });
  }

  private broadcastPlaylists() {
    this.broadcast({
      type: "playlists:updated",
      customPlaylists: jukeboxDb.listOfficePlaylists(),
      autoMixes: autoMixService.getAutoGeneratedMixes(),
    });
  }

  public broadcast(msg: ServerMessage) {
    const payload = JSON.stringify(msg);
    for (const socket of this.sockets) {
      try {
        socket.send(payload);
      } catch {
        // Socket closed
      }
    }
  }
}

export const wsHub = new JukeboxWsHub();
