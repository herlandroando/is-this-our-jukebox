import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jukeboxDb } from "../db.ts";
import type { ChatMediaStatus } from "../types.ts";

export const ALLOWED_RETENTION_HOURS = [0, 1, 6, 24, 72, 168] as const;
export const DEFAULT_RETENTION_HOURS = 24;
export const DEFAULT_MAX_MB = 200;
export const DEFAULT_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

const CHAT_MEDIA_SETTINGS_KEY = "chat_media_settings";
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_EXT_RE = /^[a-z0-9]{2,5}$/;

export function sanitizeRetentionHours(
  val: unknown,
  fallback: number = DEFAULT_RETENTION_HOURS
): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  if ((ALLOWED_RETENTION_HOURS as readonly number[]).includes(num)) {
    return num;
  }
  if (num <= 0) return 0;
  // Snap to closest allowed preset
  let closest: number = ALLOWED_RETENTION_HOURS[1];
  let bestDiff = Math.abs(num - closest);
  for (const preset of ALLOWED_RETENTION_HOURS) {
    if (preset === 0) continue;
    const diff = Math.abs(num - preset);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = preset;
    }
  }
  return closest;
}

function parseEnvMaxBytes(): number {
  const raw = Number(process.env.CHAT_MEDIA_MAX_MB);
  if (Number.isFinite(raw) && raw > 0) {
    const clampedMb = Math.min(2048, Math.max(10, Math.round(raw)));
    return clampedMb * 1024 * 1024;
  }
  return DEFAULT_MAX_MB * 1024 * 1024;
}

function parseEnvDefaultRetention(): number {
  if (process.env.CHAT_MEDIA_TTL_HOURS !== undefined && process.env.CHAT_MEDIA_TTL_HOURS !== "") {
    return sanitizeRetentionHours(process.env.CHAT_MEDIA_TTL_HOURS, DEFAULT_RETENTION_HOURS);
  }
  return DEFAULT_RETENTION_HOURS;
}

function safeUnlink(filePath: string): boolean {
  try {
    unlinkSync(filePath);
    return true;
  } catch (err: any) {
    if (err?.code === "ENOENT") return true;
    console.warn(`[chat-media] Could not unlink ${filePath}:`, err?.message || err);
    return false;
  }
}

export interface ChatMediaPurgeResult {
  mediaIds: string[];
  messageIds: number[];
  freedBytes: number;
}

export interface ChatMediaStoreOptions {
  db?: typeof jukeboxDb;
  mediaDir?: string;
  defaultRetentionHours?: number;
  maxBytes?: number;
  cleanupIntervalMs?: number;
}

export class ChatMediaStore {
  private readonly db: typeof jukeboxDb;
  private readonly mediaDir: string;
  private readonly maxBytes: number;
  private readonly cleanupIntervalMs: number;
  private retentionHours: number;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: ChatMediaStoreOptions = {}) {
    this.db = options.db ?? jukeboxDb;
    const defaultRetention =
      options.defaultRetentionHours !== undefined
        ? sanitizeRetentionHours(options.defaultRetentionHours)
        : parseEnvDefaultRetention();

    this.maxBytes =
      typeof options.maxBytes === "number" && options.maxBytes > 0
        ? Math.round(options.maxBytes)
        : parseEnvMaxBytes();

    this.cleanupIntervalMs =
      typeof options.cleanupIntervalMs === "number" && options.cleanupIntervalMs > 0
        ? options.cleanupIntervalMs
        : DEFAULT_CLEANUP_INTERVAL_MS;

    if (options.mediaDir) {
      this.mediaDir = options.mediaDir;
    } else if (process.env.CHAT_MEDIA_DIR) {
      this.mediaDir = process.env.CHAT_MEDIA_DIR;
    } else {
      const dataDir = this.db.getDataDir();
      this.mediaDir = dataDir
        ? join(dataDir, "chat-media")
        : mkdtempSync(join(tmpdir(), "jukebox-chat-media-"));
    }

    this.retentionHours = defaultRetention;
    const saved = this.db.getMeta(CHAT_MEDIA_SETTINGS_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === "object" && "retentionHours" in parsed) {
          this.retentionHours = sanitizeRetentionHours(parsed.retentionHours, defaultRetention);
        }
      } catch {
        // Keep default retention on malformed meta
      }
    }
  }

  public getMediaDir(): string {
    return this.mediaDir;
  }

  public getMaxBytes(): number {
    return this.maxBytes;
  }

  public getRetentionHours(): number {
    return this.retentionHours;
  }

  public setRetentionHours(hours: number): ChatMediaStatus {
    this.retentionHours = sanitizeRetentionHours(hours, this.retentionHours);
    this.db.saveMeta(
      CHAT_MEDIA_SETTINGS_KEY,
      JSON.stringify({ retentionHours: this.retentionHours })
    );
    return this.getStatus();
  }

  public getStatus(nowMs: number = Date.now()): ChatMediaStatus {
    const stats = this.db.getChatMediaStats(nowMs);
    return {
      retentionHours: this.retentionHours,
      maxBytes: this.maxBytes,
      activeCount: stats.activeCount,
      activeBytes: stats.activeBytes,
      nextExpiryAt: stats.nextExpiryAt,
    };
  }

  public saveMedia(input: {
    kind: "image" | "voice";
    bytes: Uint8Array;
    mimeType: string;
    ext: string;
    nowMs?: number;
  }): {
    id: string;
    mediaUrl: string;
    expiresAt: number;
    sizeBytes: number;
    evicted: ChatMediaPurgeResult;
  } {
    if (this.retentionHours <= 0) {
      throw new Error("Cannot persist chat media while retentionHours is 0 (Live-only mode).");
    }

    const nowMs = input.nowMs ?? Date.now();
    const safeExt = SAFE_EXT_RE.test(input.ext) ? input.ext : input.kind === "voice" ? "webm" : "webp";
    const id = randomUUID();
    const fileName = `${id}.${safeExt}`;

    if (!existsSync(this.mediaDir)) {
      mkdirSync(this.mediaDir, { recursive: true });
    }

    const filePath = join(this.mediaDir, fileName);
    writeFileSync(filePath, input.bytes);

    const expiresAt = nowMs + this.retentionHours * 3_600_000;
    const sizeBytes = input.bytes.byteLength;

    this.db.insertChatMedia({
      id,
      messageId: null,
      kind: input.kind,
      fileName,
      mimeType: input.mimeType,
      sizeBytes,
      createdAt: nowMs,
      expiresAt,
    });

    const evicted = this.evictToCap(id, nowMs);

    return {
      id,
      mediaUrl: `/api/chat/media/${id}`,
      expiresAt,
      sizeBytes,
      evicted,
    };
  }

  public attachMessageId(mediaId: string, messageId: number): void {
    this.db.attachChatMediaMessageId(mediaId, messageId);
  }

  public resolveMediaFile(
    id: string,
    nowMs: number = Date.now()
  ): { filePath: string; mimeType: string; sizeBytes: number; expiresAt: number } | null {
    if (!id || !UUID_V4_RE.test(id)) return null;
    const rec = this.db.getActiveChatMedia(id);
    if (!rec) return null;

    const filePath = join(this.mediaDir, rec.fileName);
    if (rec.expiresAt <= nowMs || !existsSync(filePath)) {
      safeUnlink(filePath);
      this.db.markChatMediaDeleted([rec.id], nowMs);
      return null;
    }

    return {
      filePath,
      mimeType: rec.mimeType,
      sizeBytes: rec.sizeBytes,
      expiresAt: rec.expiresAt,
    };
  }

  public purgeExpired(nowMs: number = Date.now()): ChatMediaPurgeResult {
    const expired = this.db.listExpiredChatMedia(nowMs);
    if (expired.length === 0) {
      return { mediaIds: [], messageIds: [], freedBytes: 0 };
    }

    const deletedIds: string[] = [];
    let freedBytes = 0;
    for (const rec of expired) {
      const filePath = join(this.mediaDir, rec.fileName);
      if (safeUnlink(filePath)) {
        deletedIds.push(rec.id);
        freedBytes += rec.sizeBytes;
      }
    }

    const messageIds = this.db.markChatMediaDeleted(deletedIds, nowMs);
    return { mediaIds: deletedIds, messageIds, freedBytes };
  }

  public evictToCap(excludeId?: string, nowMs: number = Date.now()): ChatMediaPurgeResult {
    const stats = this.db.getChatMediaStats(nowMs);
    if (stats.activeBytes <= this.maxBytes) {
      return { mediaIds: [], messageIds: [], freedBytes: 0 };
    }

    let remainingBytes = stats.activeBytes;
    const candidates = this.db.listOldestActiveChatMedia(excludeId);
    const evictedIds: string[] = [];
    let freedBytes = 0;

    for (const rec of candidates) {
      if (remainingBytes <= this.maxBytes) break;
      const filePath = join(this.mediaDir, rec.fileName);
      if (safeUnlink(filePath)) {
        evictedIds.push(rec.id);
        freedBytes += rec.sizeBytes;
        remainingBytes = Math.max(0, remainingBytes - rec.sizeBytes);
      }
    }

    const messageIds = this.db.markChatMediaDeleted(evictedIds, nowMs);
    return { mediaIds: evictedIds, messageIds, freedBytes };
  }

  public purgeAll(nowMs: number = Date.now()): ChatMediaPurgeResult {
    const active = this.db.listAllActiveChatMedia();
    const deletedIds: string[] = [];
    let freedBytes = 0;

    for (const rec of active) {
      const filePath = join(this.mediaDir, rec.fileName);
      if (safeUnlink(filePath)) {
        deletedIds.push(rec.id);
        freedBytes += rec.sizeBytes;
      }
    }

    const messageIds = this.db.markChatMediaDeleted(deletedIds, nowMs);
    // Also remove any leftover files inside mediaDir on explicit full purge
    if (existsSync(this.mediaDir)) {
      try {
        for (const entry of readdirSync(this.mediaDir)) {
          safeUnlink(join(this.mediaDir, entry));
        }
      } catch {}
    }

    return { mediaIds: deletedIds, messageIds, freedBytes };
  }

  public reconcileOrphanFiles(nowMs: number = Date.now(), minAgeMs: number = 60_000): number {
    if (!existsSync(this.mediaDir)) return 0;
    const activeFiles = new Set(this.db.listAllActiveChatMedia().map((r) => r.fileName));
    let removed = 0;
    try {
      for (const entry of readdirSync(this.mediaDir)) {
        if (activeFiles.has(entry)) continue;
        const fullPath = join(this.mediaDir, entry);
        try {
          const st = statSync(fullPath);
          if (!st.isFile()) continue;
          if (st.mtimeMs <= nowMs - minAgeMs && safeUnlink(fullPath)) {
            removed++;
          }
        } catch {}
      }
    } catch {}
    return removed;
  }

  public startScheduler(
    onPurged?: (payload: {
      all?: boolean;
      mediaIds: string[];
      messageIds: number[];
      status: ChatMediaStatus;
    }) => void
  ): void {
    this.stopScheduler();

    const expired = this.purgeExpired();
    const evicted = this.evictToCap();
    const orphansRemoved = this.reconcileOrphanFiles();
    const startupTotal = expired.mediaIds.length + evicted.mediaIds.length + orphansRemoved;
    if (startupTotal > 0) {
      console.log(
        `[chat-media] Startup cleanup: expired=${expired.mediaIds.length}, evicted=${evicted.mediaIds.length}, orphans=${orphansRemoved}`
      );
    }

    this.schedulerTimer = setInterval(() => {
      const nowMs = Date.now();
      const expRes = this.purgeExpired(nowMs);
      const capRes = this.evictToCap(undefined, nowMs);
      const combinedMediaIds = [...expRes.mediaIds, ...capRes.mediaIds];
      const combinedMessageIds = Array.from(new Set([...expRes.messageIds, ...capRes.messageIds]));
      if (combinedMediaIds.length > 0) {
        console.log(
          `[chat-media] Scheduled cleanup: removed ${combinedMediaIds.length} files (${Math.round((expRes.freedBytes + capRes.freedBytes) / 1024)} KB)`
        );
        onPurged?.({
          mediaIds: combinedMediaIds,
          messageIds: combinedMessageIds,
          status: this.getStatus(nowMs),
        });
      }
    }, this.cleanupIntervalMs);

    if (typeof this.schedulerTimer.unref === "function") {
      this.schedulerTimer.unref();
    }
  }

  public stopScheduler(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }
}

export const chatMediaStore = new ChatMediaStore();
