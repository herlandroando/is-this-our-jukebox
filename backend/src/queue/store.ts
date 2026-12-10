import { randomUUID } from "node:crypto";
import type {
  MemberInfo,
  MemberRole,
  QueueTrack,
  RoomGuardrails,
  SearchResult,
  ServerState,
  TrackVoter,
  VibeCheckState,
} from "../types.ts";
import { preResolveTrack } from "../stream/resolver.ts";
import { searchFallback } from "../search/index.ts";
import { autoDj } from "../stream/autoDj.ts";
import { jukeboxDb } from "../db.ts";
import { autoMixService } from "../playlists/autoMixService.ts";
import { resolveTrackMetadata } from "../metadata/index.ts";
import { memoryBufferManager } from "../stream/memoryBuffer.ts";

export type StateListener = (state: ServerState) => void;
export type ToastListener = (message: string, type: "info" | "success" | "warning" | "error") => void;

export const DEFAULT_ROOM_GUARDRAILS: RoomGuardrails = {
  maxDurationSec: 480, // 8 minutes
  maxPendingPerClient: 3,
  duplicateCooldownCount: 5,
  vibeCheckQuorumPercent: 50,
  fairTurnEnabled: true,
};

export const HOST_PLAYLIST_BATCH_CAP = 25;

type GuardrailRejectReason =
  | "listener"
  | "now_playing"
  | "duplicate"
  | "cooldown"
  | "duration"
  | "quota";

export interface BatchPlaylistAddResult {
  addedCount: number;
  skippedDuplicates: number;
  skippedDuration: number;
  skippedQuota: number;
  skippedCooldown: number;
  cappedByBatchLimit: number;
  message?: string;
}

export function getTrackRequesterClientId(track: QueueTrack): string | undefined {
  return track.requestedByClientId || track.voters?.[0]?.clientId;
}

export function isAutoDjTrack(track: QueueTrack): boolean {
  return getTrackRequesterClientId(track) === "auto-dj" || track.requestedBy === "Auto-DJ 🎧";
}

function sanitizeGuardrails(
  raw: Partial<RoomGuardrails> | null | undefined,
  base: RoomGuardrails = DEFAULT_ROOM_GUARDRAILS
): RoomGuardrails {
  const maxDurationSec =
    typeof raw?.maxDurationSec === "number" && Number.isFinite(raw.maxDurationSec)
      ? raw.maxDurationSec <= 0
        ? 0
        : Math.max(60, Math.min(3600, Math.round(raw.maxDurationSec)))
      : base.maxDurationSec;

  const maxPendingPerClient =
    typeof raw?.maxPendingPerClient === "number" && Number.isFinite(raw.maxPendingPerClient)
      ? raw.maxPendingPerClient <= 0
        ? 0
        : Math.max(1, Math.min(20, Math.round(raw.maxPendingPerClient)))
      : base.maxPendingPerClient;

  const duplicateCooldownCount =
    typeof raw?.duplicateCooldownCount === "number" && Number.isFinite(raw.duplicateCooldownCount)
      ? raw.duplicateCooldownCount <= 0
        ? 0
        : Math.max(1, Math.min(30, Math.round(raw.duplicateCooldownCount)))
      : base.duplicateCooldownCount;

  const vibeCheckQuorumPercent =
    typeof raw?.vibeCheckQuorumPercent === "number" && Number.isFinite(raw.vibeCheckQuorumPercent)
      ? Math.max(25, Math.min(100, Math.round(raw.vibeCheckQuorumPercent)))
      : base.vibeCheckQuorumPercent;

  const fairTurnEnabled =
    typeof raw?.fairTurnEnabled === "boolean" ? raw.fairTurnEnabled : base.fairTurnEnabled;

  return {
    maxDurationSec,
    maxPendingPerClient,
    duplicateCooldownCount,
    vibeCheckQuorumPercent,
    fairTurnEnabled,
  };
}

export function getRoleVoteWeight(role: MemberRole): number {
  switch (role) {
    case "host":
      return 5;
    case "dj":
      return 3;
    case "vip":
      return 2;
    case "member":
      return 1;
    case "listener":
      return 0;
    default:
      return 1;
  }
}

export class QueueStore {
  private queue: QueueTrack[] = [];
  private history: QueueTrack[] = [];
  private nowPlaying: QueueTrack | null = null;
  private isPlaying = false;
  private currentTime = 0;
  private duration = 0;
  private volume = 80;
  private outputMode: "browser" | "native" = "browser";
  private autoDjEnabled = true;
  private autoDjPlaylistId: string | null = null;
  private autoDjPlaylistName: string | null = null;
  private karaokeEnabled = false;
  private karaokeLevel = 90;
  private volumeNormalizationEnabled = false;
  private activeListeners = 0;
  private members: Map<string, MemberInfo> = new Map();
  private djPasscode = "office-dj";
  private allowRemoteAudio = process.env.ALLOW_REMOTE_AUDIO !== "false";
  private publicUrl: string | null = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.trim().replace(/\/+$/, "") : null;
  private tunnelMode: string = process.env.TUNNEL_MODE || (process.env.PUBLIC_URL ? "named" : "off");
  private failedPasscodeAttempts = new Map<string, { count: number; lockedUntil: number }>();
  private savedJukeboxState: {
    track: QueueTrack | null;
    currentTime: number;
    duration: number;
    isPlaying: boolean;
  } | null = null;

  private stateListeners: Set<StateListener> = new Set();
  private toastListeners: Set<ToastListener> = new Set();
  private guardrails: RoomGuardrails = { ...DEFAULT_ROOM_GUARDRAILS };
  private vibeCheckVoters = new Set<string>();
  private currentTrackReactions = 0;
  private preResolveQueue: string[] = [];
  private activePreResolves = 0;
  private readonly MAX_CONCURRENT_PRE_RESOLVES = 2;

  constructor() {
    // Restore persistent queue and playback state from SQLite
    try {
      const savedGuardrailsRaw = jukeboxDb.getMeta("room_guardrails");
      if (savedGuardrailsRaw) {
        try {
          const parsed = JSON.parse(savedGuardrailsRaw) as Partial<RoomGuardrails>;
          this.guardrails = sanitizeGuardrails(parsed, DEFAULT_ROOM_GUARDRAILS);
        } catch {}
      }

      const restoredQueue = jukeboxDb.loadQueue();
      if (restoredQueue.length > 0) {
        this.queue = restoredQueue;
        this.sortQueue();
        console.log(`[queue] Restored ${restoredQueue.length} tracks from persistent storage.`);
      }

      const restoredNowPlaying = jukeboxDb.loadNowPlaying();
      if (restoredNowPlaying && restoredNowPlaying.track) {
        this.nowPlaying = restoredNowPlaying.track;
        this.currentTime = restoredNowPlaying.currentTime || 0;
        this.duration = restoredNowPlaying.duration || restoredNowPlaying.track.duration || 0;
        this.isPlaying = false; // Restored in paused state as requested
        console.log(`[queue] Restored now-playing track: "${this.nowPlaying.title}" (paused).`);
        if (!this.nowPlaying.mood) {
          this.enrichTrackMetadata(this.nowPlaying);
        }
      }

      const savedAutoDj = jukeboxDb.getMeta("auto_dj_enabled");
      if (savedAutoDj !== null) this.autoDjEnabled = savedAutoDj === "true";

      const savedAutoDjSource = jukeboxDb.getMeta("auto_dj_playlist_id");
      if (savedAutoDjSource) {
        const resolved = autoMixService.resolveAnyPlaylist(savedAutoDjSource);
        if (resolved && resolved.tracks.length > 0) {
          this.autoDjPlaylistId = resolved.id;
          this.autoDjPlaylistName = resolved.name;
        } else {
          jukeboxDb.saveMeta("auto_dj_playlist_id", "");
        }
      }

      const recentHistory = jukeboxDb.getRecentTracks({ limit: 20 });
      if (recentHistory.length > 0) {
        this.history = recentHistory.map((r) => ({
          id: r.id,
          provider: r.provider,
          permalink: r.permalink,
          title: r.title,
          artist: r.artist,
          thumbnail: r.thumbnail,
          duration: r.duration,
          queueId: `hist_${r.id}_${r.lastPlayedAt}`,
          requestedBy: r.lastRequestedBy || "Room History",
          requestedByClientId: r.lastRequestedByClientId,
          requestedAt: r.lastPlayedAt,
          votes: 1,
          voters: [],
          votedIps: [],
          status: "played",
          genre: r.genre,
          mood: r.mood,
        }));
      }

      const savedDjPasscode = jukeboxDb.getMeta("dj_passcode");
      if (savedDjPasscode !== null) this.djPasscode = savedDjPasscode;

      const savedVolume = jukeboxDb.getMeta("volume");
      if (savedVolume !== null) this.volume = Number(savedVolume);

      const savedVolNorm = jukeboxDb.getMeta("volume_normalization_enabled");
      if (savedVolNorm !== null) this.volumeNormalizationEnabled = savedVolNorm === "true";
    } catch (err) {
      console.warn("[queue] Error restoring state from db:", err);
    }
  }

  public subscribe(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  public onToast(listener: ToastListener): () => void {
    this.toastListeners.add(listener);
    return () => this.toastListeners.delete(listener);
  }

  private notify() {
    const s = this.getState();
    for (const listener of this.stateListeners) {
      listener(s);
    }
  }

  public toast(message: string, type: "info" | "success" | "warning" | "error" = "info") {
    for (const listener of this.toastListeners) {
      listener(message, type);
    }
  }

  public getState(): ServerState {
    return {
      nowPlaying: this.nowPlaying,
      isPlaying: this.isPlaying,
      currentTime: this.currentTime,
      duration: this.duration,
      volume: this.volume,
      outputMode: this.outputMode,
      autoDjEnabled: this.autoDjEnabled,
      autoDjPlaylistId: this.autoDjPlaylistId,
      autoDjPlaylistName: this.autoDjPlaylistName,
      karaokeEnabled: this.karaokeEnabled,
      karaokeLevel: this.karaokeLevel,
      volumeNormalizationEnabled: this.volumeNormalizationEnabled,
      queue: [...this.queue],
      history: [...this.history],
      activeListeners: this.activeListeners,
      members: Array.from(this.members.values()),
      djPasscodeEnabled: !!this.djPasscode,
      allowRemoteAudio: this.allowRemoteAudio,
      publicUrl: this.publicUrl,
      tunnelMode: this.tunnelMode,
      guardrails: { ...this.guardrails },
      vibeCheck: this.getVibeCheckState(),
    };
  }

  public getGuardrails(): RoomGuardrails {
    return { ...this.guardrails };
  }

  public updateGuardrails(patch: Partial<RoomGuardrails>): RoomGuardrails {
    this.guardrails = sanitizeGuardrails(patch, this.guardrails);
    jukeboxDb.saveMeta("room_guardrails", JSON.stringify(this.guardrails));
    this.sortQueue();
    this.notify();
    return { ...this.guardrails };
  }

  public getAllowRemoteAudio(): boolean {
    return this.allowRemoteAudio;
  }

  public setAllowRemoteAudio(allowed: boolean) {
    this.allowRemoteAudio = allowed;
    this.notify();
  }

  public getPublicUrl(): string | null {
    return this.publicUrl;
  }

  public setPublicUrl(url: string | null, mode?: string) {
    this.publicUrl = url ? url.trim().replace(/\/+$/, "") : null;
    if (mode) this.tunnelMode = mode;
    this.notify();
  }

  public getTunnelMode(): string {
    return this.tunnelMode;
  }

  public checkPasscodeRateLimit(clientKey: string): { locked: boolean; retryAfterSeconds: number } {
    const record = this.failedPasscodeAttempts.get(clientKey);
    if (!record) return { locked: false, retryAfterSeconds: 0 };
    const now = Date.now();
    if (record.lockedUntil > now) {
      return { locked: true, retryAfterSeconds: Math.ceil((record.lockedUntil - now) / 1000) };
    }
    if (record.lockedUntil > 0 && record.lockedUntil <= now) {
      this.failedPasscodeAttempts.delete(clientKey);
    }
    return { locked: false, retryAfterSeconds: 0 };
  }

  public recordPasscodeAttempt(clientKey: string, success: boolean) {
    if (success) {
      this.failedPasscodeAttempts.delete(clientKey);
      return;
    }
    const now = Date.now();
    const record = this.failedPasscodeAttempts.get(clientKey) || { count: 0, lockedUntil: 0 };
    record.count += 1;
    if (record.count >= 5) {
      record.lockedUntil = now + 2 * 60 * 1000; // 2 minutes lock
    }
    this.failedPasscodeAttempts.set(clientKey, record);
  }

  public setActiveListeners(count: number) {
    this.activeListeners = count;
    this.notify();
  }

  public setMember(info: MemberInfo, activeListeners?: number) {
    this.members.set(info.clientId, info);
    if (activeListeners !== undefined) {
      this.activeListeners = activeListeners;
    }
    this.notify();
  }

  public removeMember(clientId: string, activeListeners?: number) {
    this.members.delete(clientId);
    this.vibeCheckVoters.delete(clientId);
    if (activeListeners !== undefined) {
      this.activeListeners = activeListeners;
    }
    this.notify();
  }

  public getMember(clientId: string): MemberInfo | undefined {
    return this.members.get(clientId);
  }

  public updateMemberRole(clientId: string, role: MemberRole): boolean {
    const member = this.members.get(clientId);
    if (!member) return false;
    member.role = role;
    if (role === "listener") {
      this.vibeCheckVoters.delete(clientId);
    }
    this.notify();
    return true;
  }

  public updateMemberNickname(clientId: string, nickname: string): boolean {
    const member = this.members.get(clientId);
    if (!member) return false;
    member.nickname = nickname;
    this.notify();
    return true;
  }

  public updateMemberListening(clientId: string, isListening: boolean): boolean {
    const member = this.members.get(clientId);
    if (!member) return false;
    member.isListening = isListening;
    this.notify();
    return true;
  }

  public verifyDjPasscode(candidate: string): boolean {
    if (!this.djPasscode) return false;
    return candidate.trim().toLowerCase() === this.djPasscode.trim().toLowerCase();
  }

  public getDjPasscode(): string {
    return this.djPasscode;
  }

  public setDjPasscode(passcode: string) {
    this.djPasscode = passcode.trim();
    jukeboxDb.saveMeta("dj_passcode", this.djPasscode);
    this.toast("DJ Passcode updated by Host", "info");
    this.notify();
  }

  private persistQueue() {
    try {
      jukeboxDb.saveQueue(this.queue);
    } catch (err) {
      console.error("[queue] Failed to persist queue:", err);
    }
  }

  private persistNowPlaying() {
    try {
      jukeboxDb.saveNowPlaying(this.nowPlaying, this.currentTime, this.duration);
    } catch (err) {
      console.error("[queue] Failed to persist now-playing:", err);
    }
  }

  private async enrichTrackMetadata(track: QueueTrack | null) {
    if (!track) return;
    try {
      const meta = await resolveTrackMetadata(track);
      if (this.nowPlaying && this.nowPlaying.id === track.id) {
        this.nowPlaying.genre = meta.genre;
        this.nowPlaying.mood = meta.mood;
        this.nowPlaying.metadataSource = meta.source;
        this.persistNowPlaying();
        this.notify();
      }
    } catch (err) {
      console.warn("[queue] enrichTrackMetadata error:", err);
    }
  }

  private sortQueue() {
    if (!this.guardrails.fairTurnEnabled) {
      this.queue.sort((a, b) => {
        if (b.votes !== a.votes) {
          return b.votes - a.votes;
        }
        return a.requestedAt - b.requestedAt;
      });
      this.persistQueue();
      return;
    }

    const buckets = new Map<string, QueueTrack[]>();
    for (const track of this.queue) {
      const key = getTrackRequesterClientId(track) || track.requestedBy;
      const list = buckets.get(key);
      if (list) {
        list.push(track);
      } else {
        buckets.set(key, [track]);
      }
    }

    const activeRequesterKey =
      this.nowPlaying && !isAutoDjTrack(this.nowPlaying)
        ? getTrackRequesterClientId(this.nowPlaying) || this.nowPlaying.requestedBy
        : null;
    const hasOtherRequesters = activeRequesterKey
      ? Array.from(buckets.keys()).some((k) => k !== activeRequesterKey)
      : false;

    const annotated: { track: QueueTrack; effectiveTurn: number }[] = [];
    for (const [requesterKey, list] of buckets.entries()) {
      list.sort((a, b) => {
        if (b.votes !== a.votes) return b.votes - a.votes;
        return a.requestedAt - b.requestedAt;
      });
      const turnOffset = hasOtherRequesters && requesterKey === activeRequesterKey ? 1 : 0;
      list.forEach((track, idx) => {
        annotated.push({ track, effectiveTurn: idx + turnOffset });
      });
    }

    annotated.sort((a, b) => {
      if (a.effectiveTurn !== b.effectiveTurn) {
        return a.effectiveTurn - b.effectiveTurn;
      }
      if (b.track.votes !== a.track.votes) {
        return b.track.votes - a.track.votes;
      }
      return a.track.requestedAt - b.track.requestedAt;
    });

    this.queue = annotated.map((entry) => entry.track);
    this.persistQueue();
  }

  private countClientPending(clientId: string): number {
    return this.queue.filter((t) => getTrackRequesterClientId(t) === clientId).length;
  }

  private validateTrackForClient(
    track: SearchResult,
    clientId: string,
    role: MemberRole,
    extraPendingCount = 0,
    extraSeenIds?: Set<string>
  ): { ok: true } | { ok: false; reason: GuardrailRejectReason; message: string } {
    if (role === "listener") {
      return {
        ok: false,
        reason: "listener",
        message: "Juke-chan: Role Listener khusus mendengarkan aja ya~ Minta Host ubah ke Member kalau mau request! 🎧",
      };
    }

    if (this.nowPlaying?.id === track.id) {
      return {
        ok: false,
        reason: "now_playing",
        message: "Juke-chan: Lagu ini lagi diputar sekarang kok~ Tunggu giliran berikutnya ya! 🎵",
      };
    }

    if (this.queue.some((t) => t.id === track.id) || extraSeenIds?.has(track.id)) {
      return {
        ok: false,
        reason: "duplicate",
        message: "Juke-chan: Lagu ini sudah ada di antrean! Kamu bisa langsung upvote biar makin cepat naik ⚡",
      };
    }

    if (role !== "host") {
      if (this.guardrails.duplicateCooldownCount > 0) {
        const recentWindow = this.history.slice(0, this.guardrails.duplicateCooldownCount);
        if (recentWindow.some((t) => t.id === track.id)) {
          return {
            ok: false,
            reason: "cooldown",
            message: "Juke-chan: Lagu ini baru aja diputar beberapa lagu lalu~ Kasih jeda dulu biar suasana makin variatif ya! 🔄",
          };
        }
      }

      if (
        this.guardrails.maxDurationSec > 0 &&
        track.duration > 0 &&
        track.duration > this.guardrails.maxDurationSec
      ) {
        const maxMin = Math.round(this.guardrails.maxDurationSec / 60);
        return {
          ok: false,
          reason: "duration",
          message: `Juke-chan: Wah durasi lagunya kepanjangan buat jam kerja (maks ${maxMin} menit)~ Cari versi pendeknya yuk! ⏱️`,
        };
      }

      if (this.guardrails.maxPendingPerClient > 0) {
        const pendingCount = this.countClientPending(clientId) + extraPendingCount;
        if (pendingCount >= this.guardrails.maxPendingPerClient) {
          return {
            ok: false,
            reason: "quota",
            message: `Juke-chan: Antrean kamu sudah penuh (${this.guardrails.maxPendingPerClient} lagu aktif)~ Tunggu satu lagumu selesai diputar biar gantian sama yang lain ya! 🎧`,
          };
        }
      }
    }

    return { ok: true };
  }

  private createQueueItem(
    track: SearchResult,
    clientId: string,
    displayName: string,
    role: MemberRole,
    status: "pending" | "resolving" = "resolving"
  ): QueueTrack {
    const initialWeight = 1;
    return {
      ...track,
      queueId: randomUUID(),
      requestedBy: displayName,
      requestedByClientId: clientId,
      requestedAt: Date.now(),
      votes: initialWeight,
      voters: [
        {
          clientId,
          nickname: displayName,
          role,
          weight: initialWeight,
        },
      ],
      votedIps: [clientId],
      status,
    };
  }

  private enqueuePreResolve(queueIds: string[]) {
    for (const id of queueIds) {
      if (!this.preResolveQueue.includes(id)) {
        this.preResolveQueue.push(id);
      }
    }
    this.pumpPreResolve();
  }

  private pumpPreResolve() {
    while (
      this.activePreResolves < this.MAX_CONCURRENT_PRE_RESOLVES &&
      this.preResolveQueue.length > 0
    ) {
      const queueId = this.preResolveQueue.shift()!;
      const target = this.queue.find((t) => t.queueId === queueId);
      if (!target) continue;

      this.activePreResolves++;
      void (async () => {
        try {
          if (target.status === "pending") {
            target.status = "resolving";
          }
          resolveTrackMetadata(target).catch(() => {});
          const res = await preResolveTrack(target, (q) => searchFallback(q, target.provider));
          const liveTarget = this.queue.find((t) => t.queueId === queueId);
          if (liveTarget) {
            if (res.fallbackTrack) {
              Object.assign(liveTarget, res.fallbackTrack);
              liveTarget.status = "ready";
              liveTarget.fallbackCount = (liveTarget.fallbackCount || 0) + 1;
              this.persistQueue();
              this.toast(
                `Replaced "${target.title}" with playable match "${res.fallbackTrack.title}"`,
                "info"
              );
            } else {
              liveTarget.status = res.success ? "ready" : "failed";
              this.persistQueue();
            }
            this.notify();
          }
        } finally {
          this.activePreResolves = Math.max(0, this.activePreResolves - 1);
          this.pumpPreResolve();
        }
      })();
    }
  }

  /**
   * Coworker requests a new track.
   */
  public async addTrack(
    track: SearchResult,
    clientId: string,
    nickname?: string,
    role: MemberRole = "member"
  ): Promise<{ success: boolean; message?: string }> {
    const check = this.validateTrackForClient(track, clientId, role);
    if (!check.ok) {
      return { success: false, message: check.message };
    }

    const displayName = nickname?.trim() || "Anonymous Coworker";
    const queueItem = this.createQueueItem(track, clientId, displayName, role, "resolving");

    this.queue.push(queueItem);
    this.sortQueue();
    autoDj.resetPool();

    this.toast(`"${track.title}" requested by ${displayName}`, "info");

    // If nothing is playing, advance to start playback immediately
    if (!this.nowPlaying) {
      await this.nextTrack();
    } else {
      this.notify();
    }

    // Pre-resolve stream & metadata in the background (bounded concurrency)
    this.enqueuePreResolve([queueItem.queueId]);

    return { success: true };
  }

  /**
   * Batch-queues tracks from a playlist while strictly enforcing Room Guardrails
   * (Host exempt from duration/quota up to HOST_PLAYLIST_BATCH_CAP; non-Host fills remaining quota).
   */
  public async addPlaylistTracks(
    tracks: SearchResult[],
    clientId: string,
    nickname?: string,
    role: MemberRole = "member",
    options?: { shuffle?: boolean; playlistTitle?: string }
  ): Promise<BatchPlaylistAddResult> {
    const result: BatchPlaylistAddResult = {
      addedCount: 0,
      skippedDuplicates: 0,
      skippedDuration: 0,
      skippedQuota: 0,
      skippedCooldown: 0,
      cappedByBatchLimit: 0,
    };

    if (!Array.isArray(tracks) || tracks.length === 0) {
      return {
        ...result,
        message: "Daftar lagu playlist kosong.",
      };
    }

    if (role === "listener") {
      return {
        ...result,
        message: "Juke-chan: Role Listener khusus mendengarkan aja ya~ Minta Host ubah ke Member kalau mau request! 🎧",
      };
    }

    const isHost = role === "host";
    const remainingQuota =
      !isHost && this.guardrails.maxPendingPerClient > 0
        ? Math.max(0, this.guardrails.maxPendingPerClient - this.countClientPending(clientId))
        : HOST_PLAYLIST_BATCH_CAP;

    if (!isHost && this.guardrails.maxPendingPerClient > 0 && remainingQuota === 0) {
      return {
        ...result,
        skippedQuota: tracks.length,
        message: `Juke-chan: Antrean kamu sudah penuh (${this.guardrails.maxPendingPerClient} lagu aktif)~ Tunggu lagumu diputar dulu biar gantian ya! 🎧`,
      };
    }

    const maxToAdd = isHost
      ? HOST_PLAYLIST_BATCH_CAP
      : Math.min(HOST_PLAYLIST_BATCH_CAP, remainingQuota);

    const candidates = [...tracks];
    if (options?.shuffle) {
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
    }

    const displayName = nickname?.trim() || (isHost ? "Host DJ 🎧" : "Anonymous Coworker");
    const addedItems: QueueTrack[] = [];
    const seenBatchIds = new Set<string>();
    const baseTimestamp = Date.now();

    for (const track of candidates) {
      if (!track || !track.id || !track.title) continue;

      if (addedItems.length >= maxToAdd) {
        if (
          this.nowPlaying?.id === track.id ||
          this.queue.some((t) => t.id === track.id) ||
          seenBatchIds.has(track.id)
        ) {
          result.skippedDuplicates++;
        } else if (!isHost && this.guardrails.maxPendingPerClient > 0) {
          result.skippedQuota++;
        } else {
          result.cappedByBatchLimit++;
        }
        continue;
      }

      const check = this.validateTrackForClient(
        track,
        clientId,
        role,
        addedItems.length,
        seenBatchIds
      );

      if (!check.ok) {
        switch (check.reason) {
          case "now_playing":
          case "duplicate":
            result.skippedDuplicates++;
            break;
          case "cooldown":
            result.skippedCooldown++;
            break;
          case "duration":
            result.skippedDuration++;
            break;
          case "quota":
            result.skippedQuota++;
            break;
        }
        continue;
      }

      seenBatchIds.add(track.id);
      const item = this.createQueueItem(
        track,
        clientId,
        displayName,
        role,
        addedItems.length < 2 ? "resolving" : "pending"
      );
      // Preserve selection/shuffle order deterministically in tie-breaker timestamps
      item.requestedAt = baseTimestamp + addedItems.length;
      addedItems.push(item);
    }

    if (addedItems.length === 0) {
      if (result.skippedDuration > 0 && result.skippedDuplicates === 0 && result.skippedCooldown === 0) {
        const maxMin = Math.round(this.guardrails.maxDurationSec / 60);
        result.message = `Juke-chan: Semua lagu yang dipilih melebihi batas durasi (${maxMin} menit) untuk jam kerja~ ⏱️`;
      } else if (result.skippedDuplicates > 0 && result.skippedCooldown === 0) {
        result.message = "Juke-chan: Semua lagu dari playlist ini sudah ada di antrean atau sedang diputar! ⚡";
      } else if (result.skippedCooldown > 0) {
        result.message = "Juke-chan: Lagu-lagu ini baru saja diputar — kasih jeda dulu biar variatif ya! 🔄";
      } else {
        result.message = "Tidak ada lagu baru yang bisa ditambahkan dari playlist ini.";
      }
      return result;
    }

    result.addedCount = addedItems.length;
    this.queue.push(...addedItems);
    this.sortQueue();
    autoDj.resetPool();

    if (!this.nowPlaying) {
      await this.nextTrack();
    } else {
      this.notify();
    }

    this.enqueuePreResolve(addedItems.map((t) => t.queueId));
    return result;
  }

  /**
   * Democratic weighted upvoting
   */
  public upvote(
    queueId: string,
    clientId: string,
    nickname?: string,
    role: MemberRole = "member"
  ): { success: boolean; weight: number } {
    const item = this.queue.find((t) => t.queueId === queueId);
    if (!item) return { success: false, weight: 0 };

    if (role === "listener") {
      this.toast("Listener role is view-only and cannot upvote", "warning");
      return { success: false, weight: 0 };
    }

    if (item.votedIps.includes(clientId) || item.voters?.some((v) => v.clientId === clientId)) {
      return { success: false, weight: 0 }; // already voted
    }

    const isSelfRequest = getTrackRequesterClientId(item) === clientId;
    const weight = isSelfRequest ? 1 : getRoleVoteWeight(role);
    const voterName = nickname?.trim() || "Coworker";

    if (!item.voters) item.voters = [];
    item.voters.push({
      clientId,
      nickname: voterName,
      role,
      weight,
    });
    item.votedIps.push(clientId);
    item.votes = item.voters.reduce((sum, v) => sum + v.weight, 0);

    this.sortQueue();

    if (role === "dj" && weight > 1) {
      this.toast(`🎧 ${voterName} (Curator +${weight}) mendukung "${item.title}"!`, "info");
    } else {
      const roleBadge = role === "host" ? "👑" : role === "dj" ? "🎧" : role === "vip" ? "⭐" : "";
      const weightText = weight > 1 ? ` (+${weight} votes!)` : "";
      this.toast(`${voterName} ${roleBadge} voted for "${item.title}"${weightText}`, "info");
    }

    this.notify();
    return { success: true, weight };
  }

  public removeVote(queueId: string, clientId: string): boolean {
    const item = this.queue.find((t) => t.queueId === queueId);
    if (!item) return false;

    const voterIdx = item.voters ? item.voters.findIndex((v) => v.clientId === clientId) : -1;
    if (voterIdx !== -1) {
      item.voters.splice(voterIdx, 1);
    }

    const ipIdx = item.votedIps.indexOf(clientId);
    if (ipIdx !== -1) {
      item.votedIps.splice(ipIdx, 1);
    }

    item.votes = (item.voters || []).reduce((sum, v) => sum + v.weight, 0);
    this.sortQueue();
    this.notify();
    return true;
  }

  public recordReactionForCurrentTrack(): void {
    if (this.nowPlaying) {
      this.currentTrackReactions += 1;
    }
  }

  /**
   * Advance to the next track.
   */
  public async nextTrack(options?: { wasVibeSkipped?: boolean }): Promise<void> {
    this.vibeCheckVoters.clear();

    if (this.nowPlaying) {
      this.nowPlaying.status = "played";
      this.history.unshift(this.nowPlaying);
      autoDj.markPlayed(this.nowPlaying.id);
      jukeboxDb.recordTrackPlayed(this.nowPlaying, {
        clientId: getTrackRequesterClientId(this.nowPlaying),
        reactionsCount: this.currentTrackReactions,
        wasVibeSkipped: Boolean(options?.wasVibeSkipped),
        wasAutoDj: isAutoDjTrack(this.nowPlaying),
      });
      this.currentTrackReactions = 0;
      if (this.history.length > 20) {
        this.history = this.history.slice(0, 20);
      }
    } else {
      this.currentTrackReactions = 0;
    }

    if (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next.status = "playing";
      this.nowPlaying = next;
      this.isPlaying = true;
      this.currentTime = 0;
      this.duration = next.duration;
      this.sortQueue();
      this.persistNowPlaying();
      this.enrichTrackMetadata(next);
      this.notify();
      this.manageMemoryBuffers();
      return;
    }

    // Queue is empty: check Auto-DJ
    if (this.autoDjEnabled) {
      const currentQueueIds = this.queue.map((t) => t.id);

      // Pinned Office Playlist / Auto-Mix station mode
      if (this.autoDjPlaylistId) {
        const pinned = autoMixService.resolveAnyPlaylist(this.autoDjPlaylistId);
        if (pinned && pinned.tracks.length > 0) {
          this.autoDjPlaylistName = pinned.name;
          const avoidRecentCount = Math.min(8, Math.max(0, pinned.tracks.length - 1));
          const recentIds = new Set(this.history.slice(0, avoidRecentCount).map((h) => h.id));
          const queueIdSet = new Set(currentQueueIds);

          let pool = pinned.tracks.filter((t) => !queueIdSet.has(t.id) && !recentIds.has(t.id));
          if (pool.length === 0) {
            pool = pinned.tracks.filter((t) => !queueIdSet.has(t.id));
          }
          if (pool.length === 0) {
            pool = pinned.tracks;
          }

          const picked = pool[Math.floor(Math.random() * pool.length)];
          if (picked) {
            autoDj.markPlayed(picked.id);
            const autoTrack: QueueTrack = {
              id: picked.id,
              provider: picked.provider,
              permalink: picked.permalink,
              title: picked.title,
              artist: picked.artist,
              thumbnail: picked.thumbnail,
              duration: picked.duration,
              queueId: randomUUID(),
              requestedBy: `Auto-DJ • ${pinned.name}`,
              requestedByClientId: "auto-dj",
              requestedAt: Date.now(),
              votes: 1,
              voters: [
                {
                  clientId: "auto-dj",
                  nickname: `Auto-DJ • ${pinned.name}`,
                  role: "host",
                  weight: 1,
                },
              ],
              votedIps: ["auto-dj"],
              status: "playing",
            };
            this.nowPlaying = autoTrack;
            this.isPlaying = true;
            this.currentTime = 0;
            this.duration = autoTrack.duration;
            this.persistNowPlaying();
            this.toast(`Auto-DJ (${pinned.name}) spinning "${picked.title}"`, "info");
            this.enrichTrackMetadata(autoTrack);
            this.notify();
            this.manageMemoryBuffers();
            return;
          }
        } else {
          this.autoDjPlaylistId = null;
          this.autoDjPlaylistName = null;
          jukeboxDb.saveMeta("auto_dj_playlist_id", "");
        }
      }

      console.log("[queue] Queue empty, requesting Auto-DJ track...");
      const rec = await autoDj.getNextRecommendation(this.history, currentQueueIds);
      if (rec) {
        const autoTrack: QueueTrack = {
          ...rec,
          queueId: randomUUID(),
          requestedBy: "Auto-DJ 🎧",
          requestedByClientId: "auto-dj",
          requestedAt: Date.now(),
          votes: 1,
          voters: [
            {
              clientId: "auto-dj",
              nickname: "Auto-DJ 🎧",
              role: "host",
              weight: 1,
            },
          ],
          votedIps: ["auto-dj"],
          status: "playing",
        };
        this.nowPlaying = autoTrack;
        this.isPlaying = true;
        this.currentTime = 0;
        this.duration = autoTrack.duration;
        this.persistNowPlaying();
        this.toast(`Auto-DJ selected "${rec.title}" by ${rec.artist}`, "info");
        this.enrichTrackMetadata(autoTrack);
        this.notify();
        this.manageMemoryBuffers();
        return;
      }
    }

    // Nothing to play
    this.nowPlaying = null;
    this.isPlaying = false;
    this.currentTime = 0;
    this.duration = 0;
    this.persistNowPlaying();
    this.notify();
    this.manageMemoryBuffers();
  }

  /**
   * Manages ephemeral memory buffers: retains active & next queued track, pre-buffers upcoming in RAM.
   */
  private manageMemoryBuffers() {
    const activeIds: string[] = [];
    if (this.nowPlaying) activeIds.push(this.nowPlaying.id);
    if (this.queue.length > 0) activeIds.push(this.queue[0].id);
    memoryBufferManager.retainOnly(activeIds);

    if (this.queue.length > 0) {
      const nextUp = this.queue[0];
      void (async () => {
        try {
          const { resolveStreamUrl } = await import("../stream/resolver.ts");
          const streamUrl = await resolveStreamUrl(nextUp.id, nextUp.provider, nextUp.permalink);
          if (streamUrl) {
            await memoryBufferManager.getOrStartBuffer(nextUp.id, nextUp.provider, streamUrl);
          }
        } catch {}
      })();
    }
  }

  /**
   * Handle unplayable track error seamlessly without skip loops.
   */
  public async handleTrackError(errorMessage: string) {
    if (!this.nowPlaying) return;

    const failed = this.nowPlaying;
    console.warn(`[queue] Playback error for "${failed.title}": ${errorMessage}`);

    // If it hasn't had a fallback yet, try a fallback search
    if (!failed.fallbackCount) {
      this.toast(`Stream error on "${failed.title}". Searching alternative...`, "warning");
      const alt = await searchFallback(`${failed.title} ${failed.artist}`, failed.provider);
      if (alt && alt.id !== failed.id) {
        console.log(`[queue] Swapping to fallback: ${alt.title} (${alt.provider})`);
        this.nowPlaying = {
          ...alt,
          queueId: failed.queueId,
          requestedBy: failed.requestedBy,
          requestedByClientId: failed.requestedByClientId,
          requestedAt: failed.requestedAt,
          votes: failed.votes,
          voters: failed.voters || [],
          votedIps: failed.votedIps,
          status: "playing",
          fallbackCount: 1,
        };
        this.vibeCheckVoters.clear();
        this.currentTime = 0;
        this.isPlaying = true;
        this.persistNowPlaying();
        this.toast(`Playing fallback: "${alt.title}"`, "info");
        this.notify();
        return;
      }
    }

    // Otherwise, cleanly advance to next song
    this.toast(`Could not stream "${failed.title}". Moving to next song.`, "warning");
    await this.nextTrack();
  }

  // Transport controls
  public play() {
    this.isPlaying = true;
    this.notify();
  }

  public pause() {
    this.isPlaying = false;
    this.persistNowPlaying();
    this.notify();
  }

  public pauseForTrivia(): { pausedTrackTitle: string | null } {
    if (this.nowPlaying) {
      this.savedJukeboxState = {
        track: this.nowPlaying,
        currentTime: this.currentTime,
        duration: this.duration,
        isPlaying: this.isPlaying,
      };
      const title = this.nowPlaying.title;
      this.isPlaying = false;
      this.persistNowPlaying();
      this.notify();
      this.toast("Jukebox paused for Guess the Song 🎮", "info");
      return { pausedTrackTitle: title };
    }
    return { pausedTrackTitle: null };
  }

  public resumeAfterTrivia() {
    if (this.savedJukeboxState && this.savedJukeboxState.track) {
      this.nowPlaying = this.savedJukeboxState.track;
      this.currentTime = this.savedJukeboxState.currentTime;
      this.duration = this.savedJukeboxState.duration;
      const shouldPlay = Boolean(this.savedJukeboxState.isPlaying);
      this.isPlaying = shouldPlay;
      const title = this.nowPlaying.title;
      this.savedJukeboxState = null;
      this.persistNowPlaying();
      this.notify();
      if (shouldPlay) {
        this.toast(`Resuming track: "${title}" 🎵`, "success");
      }
    }
  }

  public setVolume(v: number) {
    this.volume = Math.max(0, Math.min(100, v));
    jukeboxDb.saveMeta("volume", String(this.volume));
    this.notify();
  }

  public setTime(current: number, dur: number) {
    this.currentTime = current;
    if (dur > 0) this.duration = dur;
    // Don't flood listeners with every 200ms tick, but keep state updated
  }

  public seek(time: number) {
    this.currentTime = Math.max(0, time);
    this.persistNowPlaying();
    this.notify();
  }

  public removeTrack(queueId: string): boolean {
    const idx = this.queue.findIndex((t) => t.queueId === queueId);
    if (idx !== -1) {
      const removed = this.queue.splice(idx, 1)[0];
      this.persistQueue();
      this.toast(`Removed "${removed.title}" from queue`, "info");
      this.notify();
      return true;
    }
    return false;
  }

  public async toggleAutoDj(enabled: boolean) {
    this.autoDjEnabled = enabled;
    jukeboxDb.saveMeta("auto_dj_enabled", String(enabled));
    this.toast(`Auto-DJ ${enabled ? "enabled" : "disabled"}`, "info");
    this.notify();
    if (enabled && !this.nowPlaying && this.queue.length === 0) {
      await this.nextTrack();
    }
  }

  public async setAutoDjSource(playlistId: string | null): Promise<boolean> {
    const cleanId = playlistId?.trim() || null;
    if (!cleanId) {
      this.autoDjPlaylistId = null;
      this.autoDjPlaylistName = null;
      jukeboxDb.saveMeta("auto_dj_playlist_id", "");
      this.toast("Auto-DJ switched to Smart Room Radio", "info");
      this.notify();
      return true;
    }

    const resolved = autoMixService.resolveAnyPlaylist(cleanId);
    if (!resolved || resolved.tracks.length === 0) {
      this.toast("Selected playlist has no tracks for Auto-DJ yet", "warning");
      return false;
    }

    this.autoDjPlaylistId = resolved.id;
    this.autoDjPlaylistName = resolved.name;
    jukeboxDb.saveMeta("auto_dj_playlist_id", resolved.id);
    this.toast(`Auto-DJ station pinned to "${resolved.name}"`, "success");
    this.notify();

    if (this.autoDjEnabled && !this.nowPlaying && this.queue.length === 0) {
      await this.nextTrack();
    }
    return true;
  }

  public refreshAutoDjPlaylistLabel(playlistId: string, newName: string) {
    if (this.autoDjPlaylistId === playlistId) {
      this.autoDjPlaylistName = newName;
      this.notify();
    }
  }

  public setOutputMode(mode: "browser" | "native") {
    this.outputMode = mode;
    this.toast(`Output mode set to ${mode}`, "info");
    this.notify();
  }

  public setKaraokeMode(enabled: boolean, level?: number) {
    this.karaokeEnabled = enabled;
    if (typeof level === "number" && !isNaN(level)) {
      this.karaokeLevel = Math.max(0, Math.min(100, Math.round(level)));
    }
    this.toast(
      enabled
        ? `🎤 Karaoke Mode ON (Vocal Cut: ${this.karaokeLevel}%)`
        : "Karaoke Mode OFF",
      enabled ? "success" : "info"
    );
    this.notify();
  }

  public setVolumeNormalization(enabled: boolean) {
    this.volumeNormalizationEnabled = enabled;
    jukeboxDb.saveMeta("volume_normalization_enabled", String(enabled));
    this.toast(
      enabled ? "🔊 Volume Normalization ON" : "Volume Normalization OFF",
      enabled ? "success" : "info"
    );
    this.notify();
  }

  public canClientDirectSkip(clientId: string, role: MemberRole): boolean {
    if (role === "host") return true;
    if (role !== "dj" || !this.nowPlaying) return false;
    return isAutoDjTrack(this.nowPlaying) || getTrackRequesterClientId(this.nowPlaying) === clientId;
  }

  public canClientRemoveTrack(queueId: string, clientId: string, role: MemberRole): boolean {
    if (role === "host") return true;
    if (role !== "dj") return false;
    const item = this.queue.find((t) => t.queueId === queueId);
    if (!item) return false;
    return getTrackRequesterClientId(item) === clientId;
  }

  public getEligibleVibeVotersCount(): number {
    return Array.from(this.members.values()).filter((m) => m.role !== "listener").length;
  }

  public getVibeCheckRequiredVotes(eligibleCount: number): number {
    if (eligibleCount <= 1) return 1;
    return Math.min(
      eligibleCount,
      Math.max(2, Math.ceil(eligibleCount * (this.guardrails.vibeCheckQuorumPercent / 100)))
    );
  }

  public getVibeCheckState(): VibeCheckState | null {
    if (!this.nowPlaying) return null;
    const eligibleVoters = this.getEligibleVibeVotersCount();
    return {
      trackQueueId: this.nowPlaying.queueId,
      voteCount: this.vibeCheckVoters.size,
      requiredVotes: this.getVibeCheckRequiredVotes(eligibleVoters),
      eligibleVoters,
    };
  }

  public hasVibeCheckVoted(clientId: string): boolean {
    return this.vibeCheckVoters.has(clientId);
  }

  public async toggleVibeCheck(
    clientId: string,
    role: MemberRole,
    forceAddOnly = false
  ): Promise<{
    success: boolean;
    hasVoted: boolean;
    skipped: boolean;
    skippedTitle?: string;
    message?: string;
  }> {
    if (!this.nowPlaying) {
      return {
        success: false,
        hasVoted: false,
        skipped: false,
        message: "Belum ada lagu yang sedang diputar.",
      };
    }

    if (role === "listener") {
      return {
        success: false,
        hasVoted: false,
        skipped: false,
        message: "Juke-chan: Role Listener hanya untuk mendengarkan ya~",
      };
    }

    if (this.vibeCheckVoters.has(clientId)) {
      if (forceAddOnly) {
        return {
          success: true,
          hasVoted: true,
          skipped: false,
          message: "Suara Vibe Check kamu sudah tercatat — tunggu dukungan ruangan ya~ 🎧",
        };
      }
      this.vibeCheckVoters.delete(clientId);
      this.notify();
      return { success: true, hasVoted: false, skipped: false };
    }

    this.vibeCheckVoters.add(clientId);
    const required = this.getVibeCheckRequiredVotes(this.getEligibleVibeVotersCount());

    if (this.vibeCheckVoters.size >= required) {
      const skippedTitle = this.nowPlaying.title;
      this.vibeCheckVoters.clear();
      await this.nextTrack({ wasVibeSkipped: true });
      return {
        success: true,
        hasVoted: false,
        skipped: true,
        skippedTitle,
      };
    }

    this.notify();
    return { success: true, hasVoted: true, skipped: false };
  }

  public async reconcileVibeCheckAfterMemberChange(): Promise<{
    skipped: boolean;
    skippedTitle?: string;
  }> {
    for (const voterId of Array.from(this.vibeCheckVoters)) {
      const m = this.members.get(voterId);
      if (!m || m.role === "listener") {
        this.vibeCheckVoters.delete(voterId);
      }
    }

    if (this.nowPlaying && this.vibeCheckVoters.size > 0) {
      const required = this.getVibeCheckRequiredVotes(this.getEligibleVibeVotersCount());
      if (this.vibeCheckVoters.size >= required) {
        const skippedTitle = this.nowPlaying.title;
        this.vibeCheckVoters.clear();
        await this.nextTrack({ wasVibeSkipped: true });
        return { skipped: true, skippedTitle };
      }
    }

    return { skipped: false };
  }
}

export const queueStore = new QueueStore();
