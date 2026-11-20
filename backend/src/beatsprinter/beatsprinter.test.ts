import { describe, expect, it, beforeEach, spyOn } from "bun:test";
import * as lyricsModule from "../lyrics/index.ts";
import {
  cleanWord,
  extractVowelSkeleton,
  getRhymeSuffix,
  computePhoneticSimilarity,
  mutateWordPhonetically,
  pickTwoDistractors,
} from "./phoneticMatcher.ts";
import { buildRaceTrack, findBestDenseWindow } from "./trackBuilder.ts";
import { beatSprinterGameManager } from "./gameManager.ts";

describe("Beat Sprinter — Phonetic Matcher", () => {
  it("cleans words and normalizes unicode/accents", () => {
    expect(cleanWord("Menari,")).toBe("menari");
    expect(cleanWord("Hati-hati!")).toBe("hatihati");
    expect(cleanWord("Café")).toBe("cafe");
  });

  it("extracts vowel skeletons correctly across languages", () => {
    expect(extractVowelSkeleton("melodi")).toBe("eoi");
    expect(extractVowelSkeleton("cinta")).toBe("ia");
    expect(extractVowelSkeleton("kokoro")).toBe("ooo");
    expect(extractVowelSkeleton("running")).toBe("ui");
  });

  it("extracts rhyme suffixes", () => {
    expect(getRhymeSuffix("melodi", 2)).toBe("di");
    expect(getRhymeSuffix("menanti", 3)).toBe("nti");
    expect(getRhymeSuffix("say", 2)).toBe("ay");
  });

  it("computes phonetic similarity scoring", () => {
    // Identical words must return -1 (cannot be used as distractor)
    expect(computePhoneticSimilarity("hati", "hati")).toBe(-1);

    // Rhyme matches should score high (> 0.4)
    const scoreRhyme = computePhoneticSimilarity("mati", "hati");
    expect(scoreRhyme).toBeGreaterThan(0.4);

    // Far words should score low
    const scoreFar = computePhoneticSimilarity("komputer", "hati");
    expect(scoreFar).toBeLessThan(scoreRhyme);
  });

  it("mutates consonants phonetically for fallback", () => {
    const mutated1 = mutateWordPhonetically("bintang", 0);
    expect(mutated1).not.toBe("bintang");
    expect(mutated1.length).toBeGreaterThan(0);

    const mutated2 = mutateWordPhonetically("sayang", 1);
    expect(mutated2).not.toBe("sayang");
  });

  it("picks two unique non-identical distractors", () => {
    const songWords = ["hati", "mati", "pasti", "nanti", "pergi", "mimpi", "indah", "cahaya"];
    const [d1, d2] = pickTwoDistractors("hati", songWords, 123);

    expect(d1).not.toBe("hati");
    expect(d2).not.toBe("hati");
    expect(d1).not.toBe(d2);
    expect(d1.length).toBeGreaterThan(1);
    expect(d2.length).toBeGreaterThan(1);
  });
});

describe("Beat Sprinter — Track Builder", () => {
  const sampleLyrics = [
    { time: 5, text: "Intro musik yang tenang" },
    { time: 15, text: "Malam sunyi ku berjalan sendiri menatap bintang" },
    { time: 21, text: "Langkah kaki membawaku pulang ke pelukanmu" },
    { time: 27, text: "Jangan pernah kau lepaskan janji setia kita berdua selamanya" },
    { time: 35, text: "Kuharap engkau mendengar bisikan hati ini" },
    { time: 42, text: "Terbang tinggi menembus batas awan dan mimpi" },
  ];

  it("finds dense lyric windows", () => {
    const window = findBestDenseWindow(sampleLyrics, 180, 75);
    expect(window.windowLines.length).toBeGreaterThan(0);
    expect(window.endTimeSec - window.startTimeSec).toBeLessThanOrEqual(75);
  });

  it("builds a 3-lane race track with appropriate gate intervals", () => {
    const track = buildRaceTrack(
      {
        videoId: "test_video_123",
        title: "Lagu Uji Coba",
        artist: "Penyanyi Hebat",
        duration: 120,
      },
      sampleLyrics,
      { targetDurationSec: 60, trackLengthMeters: 800 }
    );

    expect(track.gates.length).toBeGreaterThan(0);
    expect(track.trackLengthMeters).toBe(800);

    // Check each gate properties
    for (let i = 0; i < track.gates.length; i++) {
      const g = track.gates[i];
      expect(g.lanes.length).toBe(3);
      expect([0, 1, 2]).toContain(g.correctLane);
      expect(g.lanes[g.correctLane]).toBe(g.targetWord);
      expect(g.lanes[0]).not.toBe(g.lanes[1]);
      expect(g.lanes[1]).not.toBe(g.lanes[2]);

      // Spacing check
      if (i > 0) {
        expect(g.triggerTimeSec).toBeGreaterThanOrEqual(track.gates[i - 1].triggerTimeSec + 1.0);
      }
    }
  });
});

describe("Beat Sprinter — Game Manager & Rotating Picker", () => {
  beforeEach(() => {
    beatSprinterGameManager.close();
  });

  it("creates lobby, handles joins, and ready status", () => {
    const lobby = beatSprinterGameManager.createLobby("host_1", "Host Jukebox");
    expect(lobby.status).toBe("lobby");
    expect(lobby.hostClientId).toBe("host_1");
    expect(lobby.players["host_1"].isHost).toBe(true);

    beatSprinterGameManager.join("player_2", "Racer Two");
    beatSprinterGameManager.join("player_3", "Racer Three");

    expect(Object.keys(lobby.players).length).toBe(3);
    expect(lobby.players["player_2"].isReady).toBe(false);

    beatSprinterGameManager.setReady("player_2", true);
    expect(lobby.players["player_2"].isReady).toBe(true);
  });

  it("implements Rotating Picker with Loser Picks Next", () => {
    beatSprinterGameManager.createLobby("host_1", "Host");
    beatSprinterGameManager.join("player_2", "Racer 2");
    beatSprinterGameManager.join("player_3", "Racer 3");

    // Race 1: Should pick one of the active players
    const picker1 = beatSprinterGameManager.selectNextPicker();
    expect(["host_1", "player_2", "player_3"]).toContain(picker1!);

    // Simulate Race 1 outcome:
    // host_1 = Rank 1, player_2 = Rank 2, player_3 = Rank 3 (lowest rank)
    const state = beatSprinterGameManager.getState();
    state.currentRace = 2;
    state.players[picker1!].hasPickedSong = true;
    state.players["host_1"].lastRaceRank = 1;
    state.players["player_2"].lastRaceRank = 2;
    state.players["player_3"].lastRaceRank = 3;

    // Race 2 picker must prioritize the lowest rank who hasn't picked yet
    const picker2 = beatSprinterGameManager.selectNextPicker();
    if (picker1 !== "player_3") {
      expect(picker2).toBe("player_3"); // Rank 3 picks next!
    } else {
      expect(picker2).toBe("player_2"); // Rank 2 picks next!
    }
  });

  it("handles gate hits, streaks, and slipstream acceleration", async () => {
    const lyricsSpy = spyOn(lyricsModule, "getLyrics").mockResolvedValue({
      synced: true,
      instrumental: false,
      lines: [
        { time: 5, text: "Lari kencang mengejar impian hati kita" },
        { time: 10, text: "Jangan pernah berhenti menatap masa depan" },
        { time: 16, text: "Bersama kita raih piala kebanggaan kantor" },
        { time: 22, text: "Kibar bendera kemenangan di garis finish" },
      ],
    });

    beatSprinterGameManager.createLobby("host_1", "Host");
    beatSprinterGameManager.join("racer_fast", "Fast Runner");
    beatSprinterGameManager.join("racer_chaser", "Chaser");

    beatSprinterGameManager.startTournament();

    await beatSprinterGameManager.selectSong({
      videoId: "sample_vid",
      title: "Sample Song",
      artist: "Band",
      duration: 100,
    });

    const state = beatSprinterGameManager.getState();
    expect(state.status).toBe("countdown");

    // Advance to racing
    state.status = "racing";
    state.raceStartTime = Date.now();

    const track = state.currentTrack!;
    expect(track.gates.length).toBeGreaterThan(0);

    const firstGate = track.gates[0];

    // racer_fast hits correct lane with fast reaction (< 350ms -> PERFECT)
    beatSprinterGameManager.handleGateResult("racer_fast", {
      gateIndex: 0,
      chosenLane: firstGate.correctLane,
      reactionMs: 250,
      clientAudioTime: firstGate.triggerTimeSec,
    });

    const pFast = state.players["racer_fast"];
    expect(pFast.combo).toBe(1);
    expect(pFast.perfectCount).toBe(1);
    expect(pFast.raceScore).toBeGreaterThan(100);

    // Make racer_fast lead by 100m
    pFast.distanceMeters = 300;

    // racer_chaser is trailing behind (> 80m behind) with combo >= 2
    const pChaser = state.players["racer_chaser"];
    pChaser.distanceMeters = 150;
    pChaser.combo = 2;
    pChaser.isSlipstreamActive = true;

    const initialScore = pChaser.raceScore;
    const initialDist = pChaser.distanceMeters;

    // racer_chaser hits gate while slipstream is active
    beatSprinterGameManager.handleGateResult("racer_chaser", {
      gateIndex: 0,
      chosenLane: firstGate.correctLane,
      reactionMs: 300,
      clientAudioTime: firstGate.triggerTimeSec,
    });

    // Should receive extra slipstream bonus (+12m distance & +30 pts)
    expect(pChaser.distanceMeters - initialDist).toBeGreaterThan(40);
    expect(pChaser.raceScore - initialScore).toBeGreaterThan(180);

    // Anti-spam verification: spamming the same gate again must return false and NOT increment score
    const scoreBeforeSpam = pFast.raceScore;
    const comboBeforeSpam = pFast.combo;
    const spamRes = beatSprinterGameManager.handleGateResult("racer_fast", {
      gateIndex: 0,
      chosenLane: firstGate.correctLane,
      reactionMs: 200,
      clientAudioTime: firstGate.triggerTimeSec,
    });
    expect(spamRes).toBe(false);
    expect(pFast.raceScore).toBe(scoreBeforeSpam);
    expect(pFast.combo).toBe(comboBeforeSpam);

    lyricsSpy.mockRestore();
  });

  it("supports reporting audio issue and skipping song back to same picker untimed", async () => {
    const lyricsSpy = spyOn(lyricsModule, "getLyrics").mockResolvedValue({
      synced: true,
      instrumental: false,
      lines: [
        { time: 5, text: "Lari kencang bersama kawan kantor" },
        { time: 10, text: "Melewati rintangan dan menatap impian" },
      ],
    });

    beatSprinterGameManager.createLobby("host_1", "Host");
    beatSprinterGameManager.join("racer_1", "Racer 1");

    beatSprinterGameManager.startTournament();
    const state = beatSprinterGameManager.getState();

    // Verify untimed picker
    expect(state.status).toBe("picking_song");
    expect(state.pickerTimeLeft).toBeNull();

    const currentPicker = state.pickerPlayerId;
    expect(currentPicker).toBeDefined();

    await beatSprinterGameManager.selectSong({
      videoId: "sample_vid_silent",
      title: "Broken Silent Song",
      artist: "Band",
      duration: 120,
    });

    state.status = "racing";
    state.raceStartTime = Date.now();

    // Racer reports audio issue
    const reportRes = beatSprinterGameManager.reportAudioIssue("racer_1", "Racer 1");
    expect(reportRes.success).toBe(true);
    expect(state.audioIssueReports?.length).toBe(1);

    // Host skips current broken song
    const skipRes = beatSprinterGameManager.skipCurrentSong("host_1", true);
    expect(skipRes.success).toBe(true);

    // Should return to picking_song with the SAME picker
    expect((state.status as string)).toBe("picking_song");
    expect(state.pickerPlayerId).toBe(currentPicker);
    expect(state.pickerTimeLeft).toBeNull();
    expect(state.currentTrack).toBeNull();

    lyricsSpy.mockRestore();
  });

  it("finishes races and builds final Grand Prix Cup podium", () => {
    beatSprinterGameManager.createLobby("host_1", "Host");
    beatSprinterGameManager.join("racer_1", "Racer 1");
    beatSprinterGameManager.join("racer_2", "Racer 2");

    const state = beatSprinterGameManager.getState();
    state.status = "racing";
    state.currentRace = 3;
    state.totalRaces = 3;

    state.players["racer_1"].distanceMeters = 950;
    state.players["racer_1"].raceScore = 1500;
    state.players["racer_2"].distanceMeters = 800;
    state.players["racer_2"].raceScore = 1100;

    beatSprinterGameManager.finishCurrentRace();

    expect(state.status as string).toBe("game_over");
    expect(state.podium).toBeDefined();
    expect(state.podium!.length).toBe(3);
    expect(state.podium![0].id).toBe("racer_1");
    expect(state.podium![0].rank).toBe(1);
  });
});
