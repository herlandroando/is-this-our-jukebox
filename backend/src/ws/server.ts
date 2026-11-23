import type { ServerWebSocket } from "bun";
import { randomUUID } from "node:crypto";
import type { ClientMessage, MemberRole, ServerMessage, ServerState, ChatMessage } from "../types.ts";
import { queueStore } from "../queue/store.ts";
import { verifyAdminToken } from "../adminToken.ts";
import { triviaGameManager } from "../trivia/gameManager.ts";
import { lyricBombGameManager } from "../lyricbomb/gameManager.ts";
import { beatSprinterGameManager } from "../beatsprinter/gameManager.ts";
import { jukeboxDb } from "../db.ts";

export interface WsUserData {
  id: string;
  ip: string;
  nickname: string;
  role: MemberRole;
  isAdmin: boolean;
  connectedAt: number;
}

function canControlPlayback(ws: ServerWebSocket<WsUserData>, token?: string): boolean {
  if (ws.data.isAdmin || ws.data.role === "host" || ws.data.role === "dj") return true;
  if (token && verifyAdminToken(token)) return true;
  return false;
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
  private emojiCombos = new Map<string, EmojiComboState>();
  private lastPlayedTrackId: string | null = null;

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

  constructor() {
    // Listen to queue store state changes and broadcast to all
    queueStore.subscribe((state) => {
      this.broadcast({
        type: "stateSync",
        state,
      });

      if (state.nowPlaying && state.nowPlaying.id !== this.lastPlayedTrackId) {
        this.lastPlayedTrackId = state.nowPlaying.id;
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
      } else if (eventType === "gameOver" && payload?.winner) {
        this.logActivity({
          category: "game",
          type: "lyricbomb_win",
          text: `🏆 ${payload.winner.nickname} survived and won Lyric Bomb!`,
          metadata: { winner: payload.winner.nickname },
        });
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
        const champ = payload.podium[0];
        this.logActivity({
          category: "game",
          type: "beatsprinter_win",
          text: `🏁 ${champ.nickname} won the Beat Sprinter Grand Prix!`,
          metadata: { winner: champ.nickname, points: champ.points },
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
    };
    ws.send(JSON.stringify(welcome));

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
  }

  public handleClose(ws: ServerWebSocket<WsUserData>) {
    const clientId = ws.data.id;
    this.sockets.delete(ws);

    // If this closing socket is still the active socket registered for this client,
    // perform full cleanup. If it was already superseded by a new connection, skip removal.
    if (this.clientSockets.get(clientId) === ws) {
      this.clientSockets.delete(clientId);
      this.lastShoutoutTimes.delete(clientId);
      this.lastChatTimes.delete(clientId);
      triviaGameManager.leaveLobby(clientId, false);
      lyricBombGameManager.leaveLobby(clientId, false);
      beatSprinterGameManager.leave(clientId);
      queueStore.removeMember(clientId, this.clientSockets.size);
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

    const { id: clientId } = ws.data;

    switch (msg.type) {
      case "ping": {
        try {
          ws.send(JSON.stringify({ type: "pong" }));
        } catch {}
        break;
      }

      case "hello": {
        if (msg.clientId && /^[a-zA-Z0-9_-]{4,64}$/.test(msg.clientId) && msg.clientId !== ws.data.id) {
          const oldId = ws.data.id;
          if (this.clientSockets.get(oldId) === ws) {
            this.clientSockets.delete(oldId);
          }
          queueStore.removeMember(oldId);
          ws.data.id = msg.clientId;
          this.clientSockets.set(msg.clientId, ws);
        }
        if (msg.nickname) {
          ws.data.nickname = msg.nickname.trim();
        }
        if (msg.token && verifyAdminToken(msg.token)) {
          ws.data.isAdmin = true;
          ws.data.role = "host";
          ws.data.nickname = ws.data.nickname || "Host DJ 🎧";
        }
        queueStore.setMember({
          clientId: ws.data.id,
          ip: ws.data.ip,
          nickname: ws.data.nickname,
          role: ws.data.role,
          connectedAt: ws.data.connectedAt,
          isHost: ws.data.isAdmin,
        }, this.clientSockets.size);

        ws.send(
          JSON.stringify({
            type: "welcome",
            isAdmin: ws.data.isAdmin,
            clientId: ws.data.id,
            role: ws.data.role,
          })
        );
        break;
      }

      case "setNickname": {
        const cleanName = msg.nickname?.trim() || "Anonymous";
        ws.data.nickname = cleanName;
        queueStore.updateMemberNickname(clientId, cleanName);
        triviaGameManager.updatePlayerNickname(clientId, cleanName);
        lyricBombGameManager.updatePlayerNickname(clientId, cleanName);
        break;
      }

      case "setListening": {
        queueStore.updateMemberListening(clientId, !!msg.isListening);
        break;
      }

      case "setRole": {
        const isAuth = ws.data.isAdmin || (msg.token && verifyAdminToken(msg.token));
        if (!isAuth) {
          ws.send(JSON.stringify({ type: "toast", message: "Only the Host can assign roles", toastType: "error" }));
          return;
        }

        // Find target socket
        for (const sock of this.sockets) {
          if (sock.data.id === msg.targetClientId) {
            sock.data.role = msg.role;
            sock.send(
              JSON.stringify({
                type: "roleGranted",
                role: msg.role,
                message: `Your role has been set to ${msg.role.toUpperCase()} by Host`,
              })
            );
            break;
          }
        }

        queueStore.updateMemberRole(msg.targetClientId, msg.role);
        queueStore.toast(`Role updated to ${msg.role.toUpperCase()}`, "info");

        const targetMember = queueStore.getMember(msg.targetClientId);
        this.logActivity({
          category: "system",
          type: "role_changed",
          text: `👑 ${ws.data.nickname} menetapkan role ${targetMember?.nickname || "Member"} sebagai ${msg.role.toUpperCase()}`,
          metadata: { targetClientId: msg.targetClientId, role: msg.role },
          sender: { clientId, nickname: ws.data.nickname, role: ws.data.role },
        });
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
          queueStore.recordPasscodeAttempt(clientKey, true);
          ws.data.isAdmin = true;
          ws.data.role = "host";
          ws.data.nickname = ws.data.nickname || "Host DJ 🎧";
          queueStore.updateMemberRole(clientId, "host");
          ws.send(
            JSON.stringify({
              type: "welcome",
              isAdmin: true,
              clientId,
              role: "host",
            })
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
          queueStore.recordPasscodeAttempt(clientKey, true);
          ws.data.role = "dj";
          queueStore.updateMemberRole(clientId, "dj");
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
        if (isAuth) {
          queueStore.setDjPasscode(msg.passcode);
        }
        break;
      }

      case "requestTrack": {
        await queueStore.addTrack(msg.track, clientId, msg.nickname || ws.data.nickname, ws.data.role);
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

      // Player Controls (Admin OR DJ)
      case "play": {
        if (canControlPlayback(ws, msg.token)) {
          queueStore.play();
        }
        break;
      }

      case "pause": {
        if (canControlPlayback(ws, msg.token)) {
          queueStore.pause();
        }
        break;
      }

      case "skip": {
        if (canControlPlayback(ws, msg.token)) {
          const current = queueStore.getState().nowPlaying;
          const skipperName = ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "DJ");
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
        }
        break;
      }

      case "seek": {
        if (canControlPlayback(ws, msg.token)) {
          queueStore.seek(msg.time);
          this.broadcast({
            type: "seek",
            time: msg.time,
          });
        }
        break;
      }

      case "volume": {
        if (canControlPlayback(ws, msg.token)) {
          queueStore.setVolume(msg.value);
        }
        break;
      }

      case "removeTrack": {
        if (canControlPlayback(ws, msg.token)) {
          queueStore.removeTrack(msg.queueId);
        }
        break;
      }

      case "toggleAutoDj": {
        if (ws.data.isAdmin || (msg.token && verifyAdminToken(msg.token))) {
          void queueStore.toggleAutoDj(msg.enabled);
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
        if (canControlPlayback(ws, msg.token)) {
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
        if (!text) break;

        const now = Date.now();
        const lastTime = this.lastChatTimes.get(ws.data.id) || 0;
        if (now - lastTime < 500) {
          ws.send(
            JSON.stringify({
              type: "toast",
              message: "Slow down a bit—wait a moment before sending again! ⏳",
              toastType: "warning",
            })
          );
          break;
        }

        this.lastChatTimes.set(ws.data.id, now);
        this.logActivity({
          category: "chat",
          type: "chat",
          text,
          sender: {
            clientId: ws.data.id,
            nickname: ws.data.nickname || (ws.data.isAdmin ? "Host DJ 🎧" : "Anonymous"),
            role: ws.data.role,
          },
        });
        break;
      }

      // Trivia Song Guess Game Handlers
      case "trivia:create": {
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
        if (!canControlPlayback(ws, msg.token)) {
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
    }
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
