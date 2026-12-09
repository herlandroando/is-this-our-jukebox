import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { jukeboxDb } from "../db.ts";
import { DEFAULT_ROOM_GUARDRAILS, HOST_PLAYLIST_BATCH_CAP, QueueStore } from "./store.ts";
import type { MemberInfo, SearchResult } from "../types.ts";

function makeTrack(id: string, title: string, duration = 210, artist = "Sheila On 7"): SearchResult {
  return {
    id,
    provider: "yt",
    title,
    artist,
    thumbnail: "https://i.ytimg.com/vi/QqJ-Vp8mvbk/hqdefault.jpg",
    duration,
  };
}

function makeMember(
  clientId: string,
  nickname: string,
  role: MemberInfo["role"] = "member",
  isHost = false
): MemberInfo {
  return {
    clientId,
    ip: "127.0.0.1",
    nickname,
    role,
    connectedAt: Date.now(),
    isHost,
  };
}

describe("Room Guardrails, Curator Vote, Fair Turn & Anonymous Vibe Check", () => {
  const prevGuardrails = jukeboxDb.getMeta("room_guardrails");
  const prevAutoDj = jukeboxDb.getMeta("auto_dj_enabled");

  beforeEach(() => {
    jukeboxDb.saveQueue([]);
    jukeboxDb.saveNowPlaying(null, 0, 0);
    jukeboxDb.saveMeta("room_guardrails", JSON.stringify(DEFAULT_ROOM_GUARDRAILS));
    jukeboxDb.saveMeta("auto_dj_enabled", "false");
  });

  afterAll(() => {
    jukeboxDb.saveQueue([]);
    jukeboxDb.saveNowPlaying(null, 0, 0);
    if (prevGuardrails !== null) {
      jukeboxDb.saveMeta("room_guardrails", prevGuardrails);
    } else {
      jukeboxDb.saveMeta("room_guardrails", JSON.stringify(DEFAULT_ROOM_GUARDRAILS));
    }
    if (prevAutoDj !== null) {
      jukeboxDb.saveMeta("auto_dj_enabled", prevAutoDj);
    }
  });

  it("enforces preventive guardrails (duration, queue cap for DJ & Member, duplicate & cooldown) while exempting Host", async () => {
    const store = new QueueStore();

    // First song starts playing immediately
    const r0 = await store.addTrack(makeTrack("yt_np_1", "Dan", 240), "c_ani", "Ani", "member");
    expect(r0.success).toBe(true);
    expect(store.getState().nowPlaying?.id).toBe("yt_np_1");

    // Listener cannot request
    const rListener = await store.addTrack(makeTrack("yt_l_1", "Lagu Listener", 200), "c_lala", "Lala", "listener");
    expect(rListener.success).toBe(false);

    // Duplicate of nowPlaying rejected
    const rDupNp = await store.addTrack(makeTrack("yt_np_1", "Dan", 240), "c_budi", "Budi", "dj");
    expect(rDupNp.success).toBe(false);

    // Duration > 8 minutes (480s) rejected for DJ & Member, allowed for Host, and duration=0 allowed
    const rTooLong = await store.addTrack(makeTrack("yt_long_1", "Podcast 1 Jam", 3600), "c_budi", "Budi", "dj");
    expect(rTooLong.success).toBe(false);

    const rZeroDur = await store.addTrack(makeTrack("yt_zero_1", "Lagu Tanpa Durasi", 0), "c_budi", "Budi", "dj");
    expect(rZeroDur.success).toBe(true);

    const rHostLong = await store.addTrack(makeTrack("yt_host_long", "Konser Full", 1800), "c_host", "Host", "host");
    expect(rHostLong.success).toBe(true);

    // DJ still subject to maxPendingPerClient (default 3)
    expect((await store.addTrack(makeTrack("yt_dj_2", "Lagu DJ 2", 200), "c_budi", "Budi", "dj")).success).toBe(true);
    expect((await store.addTrack(makeTrack("yt_dj_3", "Lagu DJ 3", 200), "c_budi", "Budi", "dj")).success).toBe(true);
    const rDj4 = await store.addTrack(makeTrack("yt_dj_4", "Lagu DJ 4", 200), "c_budi", "Budi", "dj");
    expect(rDj4.success).toBe(false);

    // Upvoting someone else's track does NOT consume your own pending quota
    const hostTrack = store.getState().queue.find((t) => t.id === "yt_host_long")!;
    expect(store.upvote(hostTrack.queueId, "c_ani", "Ani", "member").success).toBe(true);
    expect((await store.addTrack(makeTrack("yt_ani_1", "Lagu Ani 1", 180), "c_ani", "Ani", "member")).success).toBe(true);

    // Duplicate already in queue rejected
    const rDupQueue = await store.addTrack(makeTrack("yt_ani_1", "Lagu Ani 1", 180), "c_candra", "Candra", "member");
    expect(rDupQueue.success).toBe(false);

    // History cooldown blocks re-requesting yt_np_1 after advancing
    await store.nextTrack();
    const rCooldown = await store.addTrack(makeTrack("yt_np_1", "Dan", 240), "c_candra", "Candra", "member");
    expect(rCooldown.success).toBe(false);
  });

  it("enforces Curator Vote (1 initial vote for all roles, +3x only on others' tracks, blocks removeVote->upvote self-boost)", async () => {
    const store = new QueueStore();
    await store.addTrack(makeTrack("yt_np_cv", "Now Playing", 200), "c_host", "Host", "host");

    await store.addTrack(makeTrack("yt_budi_cv", "Budi Pick", 200), "c_budi", "Budi", "dj");
    await store.addTrack(makeTrack("yt_ani_cv", "Ani Pick", 200), "c_ani", "Ani", "member");

    let budiTrack = store.getState().queue.find((t) => t.id === "yt_budi_cv")!;
    let aniTrack = store.getState().queue.find((t) => t.id === "yt_ani_cv")!;

    // DJ request starts at 1 vote, not 3
    expect(budiTrack.votes).toBe(1);
    expect(aniTrack.votes).toBe(1);

    // DJ upvoting someone else's track gets +3 Curator Vote
    const upRes = store.upvote(aniTrack.queueId, "c_budi", "Budi", "dj");
    expect(upRes.success).toBe(true);
    expect(upRes.weight).toBe(3);

    aniTrack = store.getState().queue.find((t) => t.id === "yt_ani_cv")!;
    expect(aniTrack.votes).toBe(4);

    // Anti-exploit: DJ removes own vote then re-upvotes own track -> still +1, NOT +3
    expect(store.removeVote(budiTrack.queueId, "c_budi")).toBe(true);
    const selfReUp = store.upvote(budiTrack.queueId, "c_budi", "Budi", "dj");
    expect(selfReUp.success).toBe(true);
    expect(selfReUp.weight).toBe(1);

    budiTrack = store.getState().queue.find((t) => t.id === "yt_budi_cv")!;
    expect(budiTrack.votes).toBe(1);
  });

  it("sorts queue using Fair Turn interleaving and anti-back-to-back, and toggles back when fairTurnEnabled is false", async () => {
    const store = new QueueStore();

    // Budi is currently playing
    await store.addTrack(makeTrack("yt_ft_0", "Budi NP", 200), "c_budi", "Budi", "dj");

    // Budi queues 2 more songs; Ani & Candra each queue 1 song (Candra gets DJ boost)
    await store.addTrack(makeTrack("yt_ft_b1", "Budi Q1", 200), "c_budi", "Budi", "dj");
    await store.addTrack(makeTrack("yt_ft_b2", "Budi Q2", 200), "c_budi", "Budi", "dj");
    await store.addTrack(makeTrack("yt_ft_a1", "Ani Q1", 200), "c_ani", "Ani", "member");
    await store.addTrack(makeTrack("yt_ft_c1", "Candra Q1", 200), "c_candra", "Candra", "member");

    const candraTrack = store.getState().queue.find((t) => t.id === "yt_ft_c1")!;
    store.upvote(candraTrack.queueId, "c_budi", "Budi", "dj"); // Candra -> 4 votes

    // Expected order: Candra (turn 0, 4v) -> Ani (turn 0, 1v) -> Budi Q1 (turn 1 due to anti-back-to-back) -> Budi Q2 (turn 2)
    expect(store.getState().queue.map((t) => t.id)).toEqual([
      "yt_ft_c1",
      "yt_ft_a1",
      "yt_ft_b1",
      "yt_ft_b2",
    ]);

    // Give Budi Q1 a Host vote (+5 -> 6 votes) and turn Fair Turn OFF -> pure vote sort puts Budi Q1 first
    const budiQ1 = store.getState().queue.find((t) => t.id === "yt_ft_b1")!;
    store.upvote(budiQ1.queueId, "c_host", "Host", "host");

    // With Fair Turn still ON, Budi Q1 stays after Candra & Ani turn-0 tracks
    expect(store.getState().queue.map((t) => t.id)).toEqual([
      "yt_ft_c1",
      "yt_ft_a1",
      "yt_ft_b1",
      "yt_ft_b2",
    ]);

    store.updateGuardrails({ fairTurnEnabled: false });
    expect(store.getState().queue.map((t) => t.id)).toEqual([
      "yt_ft_b1",
      "yt_ft_c1",
      "yt_ft_a1",
      "yt_ft_b2",
    ]);
  });

  it("restricts DJ direct skip and track removal to own tracks (and Auto-DJ for skip)", async () => {
    const store = new QueueStore();

    await store.addTrack(makeTrack("yt_perm_ani", "Ani Song", 200), "c_ani", "Ani", "member");
    await store.addTrack(makeTrack("yt_perm_budi", "Budi Song", 200), "c_budi", "Budi", "dj");

    // Now playing is Ani's song
    expect(store.canClientDirectSkip("c_host", "host")).toBe(true);
    expect(store.canClientDirectSkip("c_budi", "dj")).toBe(false);
    expect(store.canClientDirectSkip("c_ani", "member")).toBe(false);

    // Queue has Budi's song; Ani cannot remove, Budi (DJ) can remove own, Host can remove any
    const budiQueueId = store.getState().queue[0].queueId;
    expect(store.canClientRemoveTrack(budiQueueId, "c_budi", "dj")).toBe(true);
    expect(store.canClientRemoveTrack(budiQueueId, "c_ani", "member")).toBe(false);

    // Add another track by Ani and advance to Budi's song
    await store.addTrack(makeTrack("yt_perm_ani2", "Ani Song 2", 200), "c_ani", "Ani", "member");
    const aniQueueId = store.getState().queue.find((t) => t.id === "yt_perm_ani2")!.queueId;
    expect(store.canClientRemoveTrack(aniQueueId, "c_budi", "dj")).toBe(false);
    expect(store.canClientRemoveTrack(aniQueueId, "c_host", "host")).toBe(true);

    await store.nextTrack(); // Now playing Budi's song
    expect(store.getState().nowPlaying?.id).toBe("yt_perm_budi");
    expect(store.canClientDirectSkip("c_budi", "dj")).toBe(true);

    // Auto-DJ track can be skipped by DJ
    (store as any).nowPlaying = {
      ...makeTrack("yt_autodj_1", "Auto Pick", 200),
      queueId: "q_auto_1",
      requestedBy: "Auto-DJ 🎧",
      requestedByClientId: "auto-dj",
      requestedAt: Date.now(),
      votes: 1,
      voters: [{ clientId: "auto-dj", nickname: "Auto-DJ 🎧", role: "host", weight: 1 }],
      votedIps: ["auto-dj"],
      status: "playing",
    };
    expect(store.canClientDirectSkip("c_budi", "dj")).toBe(true);
  });

  it("handles Anonymous Vibe Check quorum, 1-person-1-vote, undo, privacy, auto-reset, and disconnect reconciliation", async () => {
    const store = new QueueStore();
    store.setMember(makeMember("c_host", "Host", "host", true), 4);
    store.setMember(makeMember("c_budi", "Budi", "dj"), 4);
    store.setMember(makeMember("c_ani", "Ani", "member"), 4);
    store.setMember(makeMember("c_candra", "Candra", "member"), 4);
    store.setMember(makeMember("c_lala", "Lala", "listener"), 5); // Listener excluded from eligible voters

    await store.addTrack(makeTrack("yt_vc_1", "Lagu Aneh", 200), "c_budi", "Budi", "dj");
    await store.addTrack(makeTrack("yt_vc_2", "Lagu Normal", 200), "c_ani", "Ani", "member");

    // 4 eligible voters (Host, Budi, Ani, Candra) -> 50% = 2 votes required
    let vc = store.getState().vibeCheck!;
    expect(vc.eligibleVoters).toBe(4);
    expect(vc.requiredVotes).toBe(2);
    expect(vc.voteCount).toBe(0);

    // Listener cannot vote
    const listenerVote = await store.toggleVibeCheck("c_lala", "listener");
    expect(listenerVote.success).toBe(false);

    // DJ gets only 1 vote, cannot solo-skip
    const djVote = await store.toggleVibeCheck("c_budi", "dj");
    expect(djVote.success).toBe(true);
    expect(djVote.hasVoted).toBe(true);
    expect(djVote.skipped).toBe(false);
    expect(store.getState().vibeCheck?.voteCount).toBe(1);

    // Verify anonymity: ServerState.vibeCheck exposes zero voter IDs or nicknames
    const serialized = JSON.stringify(store.getState().vibeCheck);
    expect(serialized).not.toContain("c_budi");
    expect(serialized).not.toContain("Budi");

    // Undo works
    const undo = await store.toggleVibeCheck("c_budi", "dj");
    expect(undo.hasVoted).toBe(false);
    expect(store.getState().vibeCheck?.voteCount).toBe(0);

    // Re-vote by Ani + Candra triggers skip
    await store.toggleVibeCheck("c_ani", "member");
    expect(store.getState().vibeCheck?.voteCount).toBe(1);
    const secondVote = await store.toggleVibeCheck("c_candra", "member");
    expect(secondVote.skipped).toBe(true);
    expect(secondVote.skippedTitle).toBe("Lagu Aneh");

    // Auto-reset on new track
    expect(store.getState().nowPlaying?.id).toBe("yt_vc_2");
    expect(store.getState().vibeCheck?.voteCount).toBe(0);
    expect(store.hasVibeCheckVoted("c_ani")).toBe(false);

    // Disconnect reconciliation: 1 vote out of 4, then 2 members leave -> eligible=2, required=2; if quorum=50% and 1 of 2 leaves -> eligible=1, required=1 -> auto-skip
    await store.toggleVibeCheck("c_ani", "member");
    expect(store.getState().vibeCheck?.voteCount).toBe(1);
    store.removeMember("c_budi", 3);
    store.removeMember("c_candra", 2);
    store.removeMember("c_host", 1);
    const recRes = await store.reconcileVibeCheckAfterMemberChange();
    expect(recRes.skipped).toBe(true);
    expect(recRes.skippedTitle).toBe("Lagu Normal");
  });

  it("persists room_guardrails and requestedByClientId across fresh QueueStore instances", async () => {
    const store1 = new QueueStore();
    store1.updateGuardrails({
      maxDurationSec: 300,
      maxPendingPerClient: 2,
      duplicateCooldownCount: 10,
      vibeCheckQuorumPercent: 60,
      fairTurnEnabled: false,
    });

    await store1.addTrack(makeTrack("yt_persist_np", "Keep Playing", 200), "c_ani", "Ani", "member");
    await store1.addTrack(makeTrack("yt_persist_q1", "Persisted Track", 200), "c_budi", "Budi", "dj");

    const store2 = new QueueStore();
    expect(store2.getGuardrails()).toEqual({
      maxDurationSec: 300,
      maxPendingPerClient: 2,
      duplicateCooldownCount: 10,
      vibeCheckQuorumPercent: 60,
      fairTurnEnabled: false,
    });
    expect(store2.getState().queue.length).toBe(1);
    expect(store2.getState().queue[0].requestedByClientId).toBe("c_budi");
  });

  it("enforces Room Guardrails on batch playlist queueing (Host 25 cap vs DJ/Member remaining quota, duration, cooldown, Fair Turn)", async () => {
    const store = new QueueStore();

    // Seed nowPlaying + 1 history item for cooldown check
    await store.addTrack(makeTrack("yt_pl_hist", "Old Song", 200), "c_ani", "Ani", "member");
    await store.addTrack(makeTrack("yt_pl_np", "Now Playing", 200), "c_ani", "Ani", "member");
    await store.nextTrack(); // yt_pl_hist moves to history, yt_pl_np is nowPlaying

    // Listener cannot batch-queue a playlist
    const listenerRes = await store.addPlaylistTracks(
      [makeTrack("yt_pl_l1", "Track 1", 200)],
      "c_lala",
      "Lala",
      "listener"
    );
    expect(listenerRes.addedCount).toBe(0);

    // DJ already has 1 pending track; remaining quota is 2 (default maxPendingPerClient = 3)
    await store.addTrack(makeTrack("yt_pl_dj_existing", "DJ Existing", 200), "c_budi", "Budi", "dj");

    const djBatch = [
      makeTrack("yt_pl_np", "Now Playing", 200), // duplicate of nowPlaying
      makeTrack("yt_pl_hist", "Old Song", 200), // in cooldown history
      makeTrack("yt_pl_long", "Podcast 20m", 1200), // > 480s duration guardrail
      makeTrack("yt_pl_ok_1", "Valid 1", 210), // should enter (slot 2)
      makeTrack("yt_pl_ok_1", "Valid 1 Dup", 210), // duplicate inside same batch
      makeTrack("yt_pl_ok_2", "Valid 2", 220), // should enter (slot 3)
      makeTrack("yt_pl_ok_3", "Valid 3", 230), // exceeds remaining quota
    ];

    const djRes = await store.addPlaylistTracks(djBatch, "c_budi", "Budi", "dj");
    expect(djRes.addedCount).toBe(2);
    expect(djRes.skippedDuplicates).toBe(2);
    expect(djRes.skippedCooldown).toBe(1);
    expect(djRes.skippedDuration).toBe(1);
    expect(djRes.skippedQuota).toBe(1);

    // Every batch-added track by DJ starts at 1 vote
    const djQueued = store.getState().queue.filter((t) => t.requestedByClientId === "c_budi");
    expect(djQueued.length).toBe(3);
    expect(djQueued.every((t) => t.votes === 1)).toBe(true);

    // Member adds 1 song and should be interleaved ahead of DJ's 2nd/3rd tracks by Fair Turn
    await store.addTrack(makeTrack("yt_pl_candra_1", "Candra Pick", 200), "c_candra", "Candra", "member");
    const ids = store.getState().queue.map((t) => t.id);
    expect(ids.indexOf("yt_pl_candra_1")).toBeLessThan(ids.indexOf("yt_pl_ok_1"));

    // Host can batch-queue up to HOST_PLAYLIST_BATCH_CAP (25) tracks, exempt from duration/quota
    const hostTracks: SearchResult[] = Array.from({ length: 30 }, (_, i) =>
      makeTrack(`yt_host_pl_${i}`, `Host Song ${i}`, i === 0 ? 1800 : 210)
    );
    const hostRes = await store.addPlaylistTracks(hostTracks, "c_host", "Host", "host");
    expect(hostRes.addedCount).toBe(HOST_PLAYLIST_BATCH_CAP);
    expect(hostRes.cappedByBatchLimit).toBe(5);
  });
});
