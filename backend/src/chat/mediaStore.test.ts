import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jukeboxDb } from "../db.ts";
import { validateEphemeralImage, validateEphemeralVoice } from "./ephemeralMedia.ts";
import { ChatMediaStore } from "./mediaStore.ts";

describe("ChatMediaStore (Compressed Disk Storage & Scheduled Auto-Delete)", () => {
  let tempDir: string;
  let store: ChatMediaStore;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), "jukebox-mediastore-test-"));
    store = new ChatMediaStore({
      db: jukeboxDb,
      mediaDir: tempDir,
      defaultRetentionHours: 24,
      maxBytes: 250, // Small cap to verify oldest-first eviction
    });
  });

  afterAll(() => {
    store.stopScheduler();
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it("saves compressed photo and voice note to disk, links message_id, and rejects path traversal", () => {
    const imgBytes = Buffer.from("webp-compressed-image-payload-01");
    const imgRes = validateEphemeralImage({
      dataUrl: `data:image/webp;base64,${imgBytes.toString("base64")}`,
      width: 640,
      height: 480,
    });
    expect(imgRes.ok).toBe(true);
    if (!imgRes.ok) return;
    expect(imgRes.ext).toBe("webp");

    const now = Date.now();
    const savedImg = store.saveMedia({
      kind: "image",
      bytes: imgRes.bytes,
      mimeType: "image/webp",
      ext: imgRes.ext,
      nowMs: now,
    });

    const msg = jukeboxDb.saveChatMessage({
      clientId: "c_media_1",
      nickname: "Ando",
      role: "host",
      category: "chat",
      type: "chat",
      text: "Check this photo",
      metadata: {
        ephemeralImage: {
          ...imgRes.persisted,
          mediaId: savedImg.id,
          mediaUrl: savedImg.mediaUrl,
          expiresAt: savedImg.expiresAt,
          expired: false,
        },
      },
    });
    store.attachMessageId(savedImg.id, msg.id);

    const resolved = store.resolveMediaFile(savedImg.id, now + 1000);
    expect(resolved).not.toBeNull();
    expect(resolved?.mimeType).toBe("image/webp");
    expect(existsSync(resolved!.filePath)).toBe(true);

    // Path traversal / malformed IDs rejected
    expect(store.resolveMediaFile("../secret")).toBeNull();
    expect(store.resolveMediaFile("not-a-uuid")).toBeNull();

    // History returns active mediaUrl while unexpired
    const fetched = jukeboxDb.getChatMessageById(msg.id);
    expect(fetched?.metadata?.ephemeralImage?.expired).toBe(false);
    expect(fetched?.metadata?.ephemeralImage?.mediaUrl).toBe(savedImg.mediaUrl);

    // Read-time normalization marks expired once past expiresAt
    const audioBytes = Buffer.from("opus-voice-clip-payload");
    const voiceRes = validateEphemeralVoice({
      dataUrl: `data:audio/webm;codecs=opus;base64,${audioBytes.toString("base64")}`,
      durationSec: 2.5,
      peaks: [20, 60, 40],
    });
    expect(voiceRes.ok).toBe(true);
    if (!voiceRes.ok) return;
    expect(voiceRes.ext).toBe("webm");

    const savedVoice = store.saveMedia({
      kind: "voice",
      bytes: voiceRes.bytes,
      mimeType: "audio/webm;codecs=opus",
      ext: voiceRes.ext,
      nowMs: now,
    });
    const voiceMsg = jukeboxDb.saveChatMessage({
      clientId: "c_media_1",
      nickname: "Ando",
      role: "host",
      category: "chat",
      type: "chat",
      text: "",
      metadata: {
        ephemeralVoice: {
          ...voiceRes.persisted,
          mediaId: savedVoice.id,
          mediaUrl: savedVoice.mediaUrl,
          expiresAt: savedVoice.expiresAt,
          expired: false,
        },
      },
    });
    store.attachMessageId(savedVoice.id, voiceMsg.id);

    // Purge expired items after 24h+
    const futureMs = savedImg.expiresAt + 1000;
    const purged = store.purgeExpired(futureMs);
    expect(purged.mediaIds).toContain(savedImg.id);
    expect(purged.mediaIds).toContain(savedVoice.id);
    expect(purged.messageIds).toContain(msg.id);
    expect(purged.messageIds).toContain(voiceMsg.id);
    expect(existsSync(resolved!.filePath)).toBe(false);

    const afterPurgeImg = jukeboxDb.getChatMessageById(msg.id);
    expect(afterPurgeImg?.metadata?.ephemeralImage?.expired).toBe(true);
    expect(afterPurgeImg?.metadata?.ephemeralImage?.mediaUrl).toBeUndefined();
  });

  it("evicts oldest media files when maxBytes cap is exceeded", () => {
    const base = Date.now();
    // 3 files x 100 bytes = 300 bytes > 250 maxBytes => oldest 1 must be evicted
    const first = store.saveMedia({
      kind: "image",
      bytes: new Uint8Array(100).fill(1),
      mimeType: "image/webp",
      ext: "webp",
      nowMs: base,
    });
    const second = store.saveMedia({
      kind: "image",
      bytes: new Uint8Array(100).fill(2),
      mimeType: "image/webp",
      ext: "webp",
      nowMs: base + 100,
    });
    const third = store.saveMedia({
      kind: "image",
      bytes: new Uint8Array(100).fill(3),
      mimeType: "image/webp",
      ext: "webp",
      nowMs: base + 200,
    });

    expect(third.evicted.mediaIds).toContain(first.id);
    expect(store.resolveMediaFile(first.id, base + 300)).toBeNull();
    expect(store.resolveMediaFile(second.id, base + 300)).not.toBeNull();
    expect(store.resolveMediaFile(third.id, base + 300)).not.toBeNull();
  });

  it("reconciles stale orphan files and supports purgeAll + Live-only (0h) setting", () => {
    const now = Date.now();
    const orphanPath = join(tempDir, "orphan-stale.webp");
    writeFileSync(orphanPath, Buffer.from("stale-orphan"));
    const staleDate = new Date(now - 120_000);
    utimesSync(orphanPath, staleDate, staleDate);

    const removedOrphans = store.reconcileOrphanFiles(now, 60_000);
    expect(removedOrphans).toBeGreaterThanOrEqual(1);
    expect(existsSync(orphanPath)).toBe(false);

    const statusBefore = store.getStatus(now);
    expect(statusBefore.activeCount).toBeGreaterThan(0);

    const cleared = store.purgeAll(now);
    expect(cleared.mediaIds.length).toBeGreaterThan(0);
    const statusAfter = store.getStatus(now);
    expect(statusAfter.activeCount).toBe(0);
    expect(statusAfter.activeBytes).toBe(0);

    // Setting retentionHours = 0 switches to Live-only mode
    const liveStatus = store.setRetentionHours(0);
    expect(liveStatus.retentionHours).toBe(0);
    expect(() =>
      store.saveMedia({
        kind: "image",
        bytes: new Uint8Array(10),
        mimeType: "image/webp",
        ext: "webp",
      })
    ).toThrow();

    // Restore 24h
    expect(store.setRetentionHours(24).retentionHours).toBe(24);
  });
});
