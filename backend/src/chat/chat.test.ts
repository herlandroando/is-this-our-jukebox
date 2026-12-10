import { describe, it, expect } from "bun:test";
import { jukeboxDb } from "../db.ts";
import { normalizeGifAttachment } from "../gifs/index.ts";
import {
  validateEphemeralImage,
  validateEphemeralVoice,
  MAX_EPHEMERAL_IMAGE_BYTES,
  MAX_EPHEMERAL_VOICE_BYTES,
} from "./ephemeralMedia.ts";

describe("Chat & Activity Log Persistence", () => {
  it("saves a user chat message and retrieves it", () => {
    const saved = jukeboxDb.saveChatMessage({
      clientId: "client-123",
      nickname: "Ando",
      role: "host",
      category: "chat",
      type: "chat",
      text: "Halo semuanya! Selamat menikmati jukebox!",
    });

    expect(saved.id).toBeGreaterThan(0);
    expect(saved.nickname).toBe("Ando");
    expect(saved.role).toBe("host");
    expect(saved.category).toBe("chat");
    expect(saved.text).toBe("Halo semuanya! Selamat menikmati jukebox!");
    expect(saved.createdAt).toBeGreaterThan(0);
  });

  it("saves an activity log with metadata and retrieves it correctly", () => {
    const log = jukeboxDb.saveChatMessage({
      clientId: "client-456",
      nickname: "Budi",
      role: "dj",
      category: "song",
      type: "track_requested",
      text: "Budi me-request lagu 'Plastic Love'",
      metadata: {
        title: "Plastic Love",
        artist: "Mariya Takeuchi",
        thumbnail: "https://example.com/thumb.jpg",
      },
    });

    expect(log.id).toBeGreaterThan(0);
    expect(log.category).toBe("song");
    expect(log.type).toBe("track_requested");
    expect(log.metadata?.title).toBe("Plastic Love");
  });

  it("paginates chat history with beforeId and limit (infinite scroll navigation)", () => {
    // Insert 50 sequential messages
    for (let i = 1; i <= 50; i++) {
      jukeboxDb.saveChatMessage({
        clientId: `client-${i}`,
        nickname: `User${i}`,
        role: "member",
        category: i % 2 === 0 ? "chat" : "song",
        type: i % 2 === 0 ? "chat" : "track_requested",
        text: `Message #${i}`,
      });
    }

    // Page 1: latest 20 items
    const page1 = jukeboxDb.getChatHistory({ limit: 20 });
    expect(page1.messages.length).toBe(20);
    expect(page1.hasMore).toBe(true);

    // Messages must be chronologically ordered (oldest to newest)
    const p1Last = page1.messages[page1.messages.length - 1];
    const p1First = page1.messages[0];
    expect(p1Last.id).toBeGreaterThan(p1First.id);

    // Page 2: 20 items before the earliest item of page 1
    const page2 = jukeboxDb.getChatHistory({ beforeId: p1First.id, limit: 20 });
    expect(page2.messages.length).toBe(20);
    expect(page2.hasMore).toBe(true);
    expect(page2.messages[page2.messages.length - 1].id).toBeLessThan(p1First.id);

    // Filter by category: chat only
    const chatOnly = jukeboxDb.getChatHistory({ category: "chat", limit: 10 });
    expect(chatOnly.messages.length).toBeGreaterThan(0);
    expect(chatOnly.messages.every((m) => m.category === "chat")).toBe(true);

    // Filter by category: log only ('song', 'game', 'system')
    const logOnly = jukeboxDb.getChatHistory({ category: "log", limit: 10 });
    expect(logOnly.messages.length).toBeGreaterThan(0);
    expect(logOnly.messages.every((m) => ["song", "game", "system"].includes(m.category))).toBe(true);
  });

  it("retrieves message by id and persists quote & GIF metadata", () => {
    const original = jukeboxDb.saveChatMessage({
      clientId: "client-orig",
      nickname: "Dina",
      role: "dj",
      category: "chat",
      type: "chat",
      text: "Lagu ini asik banget!",
    });

    const fetched = jukeboxDb.getChatMessageById(original.id);
    expect(fetched).not.toBeNull();
    expect(fetched?.nickname).toBe("Dina");
    expect(fetched?.text).toBe("Lagu ini asik banget!");

    const reply = jukeboxDb.saveChatMessage({
      clientId: "client-reply",
      nickname: "Ando",
      role: "member",
      category: "chat",
      type: "chat",
      text: "",
      metadata: {
        replyTo: {
          id: original.id,
          nickname: original.nickname,
          role: original.role,
          category: original.category,
          text: original.text,
          hasGif: false,
        },
        gif: {
          url: "https://media.giphy.com/media/abc123/giphy.gif",
          previewUrl: "https://media.giphy.com/media/abc123/giphy.gif",
          title: "Vibing cat",
          provider: "giphy",
        },
      },
    });

    const roundTrip = jukeboxDb.getChatMessageById(reply.id);
    expect(roundTrip?.metadata?.replyTo?.id).toBe(original.id);
    expect(roundTrip?.metadata?.replyTo?.nickname).toBe("Dina");
    expect(roundTrip?.metadata?.gif?.url).toBe("https://media.giphy.com/media/abc123/giphy.gif");
  });

  it("upserts, searches, and deletes Room GIFs locally with zero external API keys", () => {
    const g1 = jukeboxDb.upsertRoomGif({
      url: "https://media.giphy.com/media/xyz999/giphy.gif",
      title: "Dancing Cat Party",
      tags: "cat dance hype",
      provider: "giphy",
      addedBy: "Ando",
    });
    expect(g1).not.toBeNull();
    expect(g1?.useCount).toBe(1);

    // Upserting same URL increments useCount
    const g1Again = jukeboxDb.upsertRoomGif({
      url: "https://media.giphy.com/media/xyz999/giphy.gif",
      addedBy: "Budi",
    });
    expect(g1Again?.useCount).toBe(2);

    const results = jukeboxDb.searchRoomGifs("dancing cat");
    expect(results.some((r) => r.url === "https://media.giphy.com/media/xyz999/giphy.gif")).toBe(true);

    if (g1) {
      expect(jukeboxDb.deleteRoomGif(g1.id)).toBe(true);
      expect(jukeboxDb.deleteRoomGif(g1.id)).toBe(false);
    }
  });

  it("validates and normalizes GIF links safely", () => {
    // Rejects dangerous protocols
    expect(normalizeGifAttachment({ url: "javascript:alert(1)" })).toBeNull();
    expect(normalizeGifAttachment({ url: "data:image/gif;base64,R0lGODlh" })).toBeNull();

    // Converts giphy.com page URL to direct media URL
    const giphyPage = normalizeGifAttachment({
      url: "https://giphy.com/gifs/cat-vibing-music-Ju7l5y9osyymQ",
    });
    expect(giphyPage?.url).toBe("https://media.giphy.com/media/Ju7l5y9osyymQ/giphy.gif");
    expect(giphyPage?.provider).toBe("giphy");

    // Accepts direct .gif / .webp URLs
    const direct = normalizeGifAttachment({
      url: "https://example.org/reaction/cool.webp",
      title: "Cool reaction",
    });
    expect(direct?.url).toBe("https://example.org/reaction/cool.webp");
    expect(direct?.provider).toBe("link");
  });

  it("validates ephemeral images and strips binary dataUrl from persisted metadata", () => {
    const sampleBytes = Buffer.from("fake-webp-bytes-for-test").toString("base64");
    const valid = validateEphemeralImage({
      dataUrl: `data:image/webp;base64,${sampleBytes}`,
      width: 800,
      height: 600,
    });

    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.live.dataUrl).toBe(`data:image/webp;base64,${sampleBytes}`);
      expect(valid.live.expired).toBe(false);
      expect(valid.persisted.dataUrl).toBeUndefined();
      expect(valid.persisted.expired).toBe(true);
      expect(valid.persisted.width).toBe(800);
      expect(valid.persisted.height).toBe(600);

      // Saving persisted metadata into SQLite leaves zero image bytes on disk
      const saved = jukeboxDb.saveChatMessage({
        clientId: "client-ephemeral-img",
        nickname: "Ando",
        role: "member",
        category: "chat",
        type: "chat",
        text: "Look at this!",
        metadata: { ephemeralImage: valid.persisted },
      });
      const fetched = jukeboxDb.getChatMessageById(saved.id);
      expect(fetched?.metadata?.ephemeralImage?.expired).toBe(true);
      expect(fetched?.metadata?.ephemeralImage?.dataUrl).toBeUndefined();
    }

    // Rejects SVG / HTML MIME types
    const svgRes = validateEphemeralImage({
      dataUrl: `data:image/svg+xml;base64,${Buffer.from("<svg></svg>").toString("base64")}`,
    });
    expect(svgRes.ok).toBe(false);

    // Rejects oversized image payload
    const hugeB64 = Buffer.alloc(MAX_EPHEMERAL_IMAGE_BYTES + 128, 65).toString("base64");
    const hugeRes = validateEphemeralImage({ dataUrl: `data:image/jpeg;base64,${hugeB64}` });
    expect(hugeRes.ok).toBe(false);
  });

  it("validates ephemeral voice notes and strips audio bytes from persisted metadata", () => {
    const sampleAudio = Buffer.from("opus-audio-frame").toString("base64");
    const valid = validateEphemeralVoice({
      dataUrl: `data:audio/webm;codecs=opus;base64,${sampleAudio}`,
      durationSec: 4.26,
      peaks: [10, 150, -5, 75],
    });

    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.live.dataUrl).toBe(`data:audio/webm;codecs=opus;base64,${sampleAudio}`);
      expect(valid.persisted.dataUrl).toBeUndefined();
      expect(valid.persisted.expired).toBe(true);
      expect(valid.persisted.durationSec).toBe(4.3);
      expect(valid.persisted.peaks).toEqual([10, 100, 0, 75]);
    }

    // Rejects duration beyond limit
    const tooLong = validateEphemeralVoice({
      dataUrl: `data:audio/webm;base64,${sampleAudio}`,
      durationSec: 30,
    });
    expect(tooLong.ok).toBe(false);

    // Rejects oversized voice payload
    const hugeB64 = Buffer.alloc(MAX_EPHEMERAL_VOICE_BYTES + 128, 66).toString("base64");
    const hugeRes = validateEphemeralVoice({
      dataUrl: `data:audio/webm;base64,${hugeB64}`,
      durationSec: 5,
    });
    expect(hugeRes.ok).toBe(false);
  });

  it("paginates Room GIFs with offset, total, and hasMore", () => {
    const createdIds: number[] = [];
    for (let i = 1; i <= 5; i++) {
      const g = jukeboxDb.upsertRoomGif({
        url: `https://media.giphy.com/media/paginateTest${i}_${Date.now()}/giphy.gif`,
        title: `PaginateTest ${i}`,
        tags: "paginatetest",
        provider: "giphy",
        addedBy: "Tester",
      });
      if (g) createdIds.push(g.id);
    }

    const page1 = jukeboxDb.searchRoomGifsPaginated("paginatetest", 2, 0);
    const page2 = jukeboxDb.searchRoomGifsPaginated("paginatetest", 2, 2);
    const page3 = jukeboxDb.searchRoomGifsPaginated("paginatetest", 2, 4);

    expect(page1.total).toBeGreaterThanOrEqual(5);
    expect(page1.items.length).toBe(2);
    expect(page1.hasMore).toBe(true);
    expect(page2.items.length).toBe(2);
    expect(page2.items[0].id).not.toBe(page1.items[0].id);
    expect(page3.items.length).toBeGreaterThanOrEqual(1);

    for (const id of createdIds) {
      jukeboxDb.deleteRoomGif(id);
    }
  });

  it("toggles per-message emoji reactions on chat and activity cards and hydrates history", () => {
    const msg = jukeboxDb.saveChatMessage({
      clientId: "client-react-host",
      nickname: "Host",
      role: "host",
      category: "song",
      type: "track_playing",
      text: "Now playing Plastic Love",
    });

    const add1 = jukeboxDb.toggleChatReaction({
      messageId: msg.id,
      emoji: "🔥",
      clientId: "c_u1",
      nickname: "Ando",
    });
    expect(add1.ok).toBe(true);
    expect(add1.added).toBe(true);
    expect(add1.reactions).toEqual([
      { emoji: "🔥", count: 1, clientIds: ["c_u1"], nicknames: ["Ando"] },
    ]);

    const add2 = jukeboxDb.toggleChatReaction({
      messageId: msg.id,
      emoji: "🔥",
      clientId: "c_u2",
      nickname: "Budi",
    });
    expect(add2.reactions[0].count).toBe(2);
    expect(add2.reactions[0].nicknames).toEqual(["Ando", "Budi"]);

    const addHeart = jukeboxDb.toggleChatReaction({
      messageId: msg.id,
      emoji: "❤️",
      clientId: "c_u1",
      nickname: "Ando",
    });
    expect(addHeart.reactions.length).toBe(2);

    // Hydrates on getChatMessageById & getChatHistory
    const fetched = jukeboxDb.getChatMessageById(msg.id);
    expect(fetched?.reactions?.length).toBe(2);
    const history = jukeboxDb.getChatHistory({ limit: 5 });
    const inHist = history.messages.find((m) => m.id === msg.id);
    expect(inHist?.reactions?.[0].count).toBe(2);

    // Toggling same emoji again removes user reaction
    const remove1 = jukeboxDb.toggleChatReaction({
      messageId: msg.id,
      emoji: "🔥",
      clientId: "c_u1",
      nickname: "Ando",
    });
    expect(remove1.added).toBe(false);
    expect(remove1.reactions.find((r) => r.emoji === "🔥")?.count).toBe(1);

    // Non-existent message returns ok: false
    const missing = jukeboxDb.toggleChatReaction({
      messageId: 99999999,
      emoji: "🔥",
      clientId: "c_u1",
      nickname: "Ando",
    });
    expect(missing.ok).toBe(false);
  });
});
