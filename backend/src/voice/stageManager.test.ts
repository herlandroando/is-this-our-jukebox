import { describe, it, expect, beforeEach } from "bun:test";
import { VoiceStageManager } from "./stageManager.ts";

describe("VoiceStageManager", () => {
  let manager: VoiceStageManager;

  beforeEach(() => {
    manager = new VoiceStageManager();
  });

  it("allows up to 4 speakers and rejects a 5th speaker", () => {
    for (let i = 1; i <= 4; i++) {
      const res = manager.joinStage({
        clientId: `c_${i}`,
        nickname: `User ${i}`,
        role: "member",
        isHostOrDj: false,
      });
      expect(res.ok).toBe(true);
    }

    const fifth = manager.joinStage({
      clientId: "c_5",
      nickname: "User 5",
      role: "member",
      isHostOrDj: false,
    });
    expect(fifth.ok).toBe(false);
    expect(manager.getState().speakers.length).toBe(4);
  });

  it("enforces host/DJ lock and unlocks cleanly", () => {
    manager.setLocked(true);

    const memberAttempt = manager.joinStage({
      clientId: "c_member",
      nickname: "Member",
      role: "member",
      isHostOrDj: false,
    });
    expect(memberAttempt.ok).toBe(false);

    const djAttempt = manager.joinStage({
      clientId: "c_dj",
      nickname: "DJ",
      role: "dj",
      isHostOrDj: true,
      rawMode: true,
    });
    expect(djAttempt.ok).toBe(true);
    expect(manager.getState().speakers[0].rawMode).toBe(true);

    manager.setLocked(false);
    const unlockedAttempt = manager.joinStage({
      clientId: "c_member",
      nickname: "Member",
      role: "member",
      isHostOrDj: false,
    });
    expect(unlockedAttempt.ok).toBe(true);
  });

  it("tracks mute, raw mode, listener counts, kick, and disconnect cleanup", () => {
    manager.joinStage({
      clientId: "c_1",
      nickname: "Alice",
      role: "member",
      isHostOrDj: false,
    });

    expect(manager.setMuted("c_1", true)).toBe(true);
    expect(manager.setRawMode("c_1", true)).toBe(true);
    expect(manager.setListening("c_2", true)).toBe(true);
    expect(manager.setListening("c_3", true)).toBe(true);

    const state = manager.getState();
    expect(state.speakers[0].muted).toBe(true);
    expect(state.speakers[0].rawMode).toBe(true);
    expect(state.listenerCount).toBe(2);
    expect(manager.getListenerIds()).toEqual(["c_2", "c_3"]);

    expect(manager.kickSpeaker("c_1")).toBe(true);
    expect(manager.getState().speakers.length).toBe(0);

    const removed = manager.removeClient("c_2");
    expect(removed.wasListener).toBe(true);
    expect(removed.changed).toBe(true);
    expect(manager.getState().listenerCount).toBe(1);
  });

  it("tracks named Stage Mic listeners, updates nicknames/roles, and cleans up on disconnect", () => {
    expect(
      manager.setListening({ clientId: "c_l1", nickname: "Dina", role: "vip" }, true)
    ).toBe(true);
    expect(
      manager.setListening({ clientId: "c_l2", nickname: "Ando", role: "member" }, true)
    ).toBe(true);

    let state = manager.getState();
    expect(state.listenerCount).toBe(2);
    expect(state.listeners.map((l) => `${l.nickname}:${l.role}`)).toEqual([
      "Dina:vip",
      "Ando:member",
    ]);

    expect(manager.updateNicknameOrRole("c_l2", "Ando DJ", "dj")).toBe(true);
    state = manager.getState();
    expect(state.listeners.find((l) => l.clientId === "c_l2")).toMatchObject({
      nickname: "Ando DJ",
      role: "dj",
    });

    manager.removeClient("c_l1");
    state = manager.getState();
    expect(state.listenerCount).toBe(1);
    expect(state.listeners.map((l) => l.clientId)).toEqual(["c_l2"]);
  });
});
