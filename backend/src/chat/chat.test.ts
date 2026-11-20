import { describe, it, expect } from "bun:test";
import { jukeboxDb } from "../db.ts";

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
});
