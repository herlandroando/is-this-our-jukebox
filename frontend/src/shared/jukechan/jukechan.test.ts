import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DampedSpring, HairSpringChain } from "./spring.ts";
import { sampleBeatDriver, setPlaybackSync } from "./beatDriver.ts";
import { pickDialogue } from "./dialogue.ts";
import { useJukeChanMood } from "../useJukeChanMood.ts";
import {
  jukeChanRenderMode,
  setJukeChanRenderMode,
  toggleJukeChanRenderMode,
} from "./renderMode.ts";
import {
  ARM_POSE_CONFIGS,
  DEFAULT_RIG_ANCHORS,
} from "./rigAnchors.ts";
import type { ArmPoseKey } from "./params.ts";

describe("Juke-chan Live2D-style Rig & Interaction Engine", () => {
  test("DampedSpring converges smoothly toward target without NaN", () => {
    const spring = new DampedSpring(0, { stiffness: 150, damping: 14 });
    spring.target = 10;
    spring.impulse(25);

    for (let i = 0; i < 120; i++) {
      const val = spring.step(1 / 60);
      expect(Number.isFinite(val)).toBe(true);
    }
    expect(Math.abs(spring.value - 10)).toBeLessThan(0.15);
  });

  test("HairSpringChain produces secondary motion and settles back to rest", () => {
    const chain = new HairSpringChain({ stiffness: 130, damping: 10 });
    const deflected = chain.step(1 / 60, 18);
    expect(Math.abs(deflected)).toBeGreaterThan(0);

    for (let i = 0; i < 180; i++) {
      chain.step(1 / 60, 0);
    }
    expect(Math.abs(chain.step(1 / 60, 0))).toBeLessThan(0.1);
  });

  test("pickDialogue avoids immediate repeat and substitutes variables", () => {
    const first = pickDialogue("patHead");
    const second = pickDialogue("patHead");
    expect(first.text).not.toEqual(second.text);

    const welcome = pickDialogue("memberJoin", { name: "Ando" });
    expect(welcome.text).toContain("Ando");
  });

  test("BeatDriver outputs valid phase and energy in synthetic playback mode", () => {
    setPlaybackSync(true, 12.5);
    const frame = sampleBeatDriver(1050, "hype");
    expect(frame.isPlaying).toBe(true);
    expect(frame.beatPhase).toBeGreaterThanOrEqual(0);
    expect(frame.beatPhase).toBeLessThanOrEqual(1);
    expect(frame.bassEnergy).toBeGreaterThan(0);
  });

  test("Hit-zones trigger distinct gestures and 6 rapid taps trigger 5s pout", () => {
    const mood = useJukeChanMood();

    mood.onZoneTap("ahoge");
    expect(mood.activeGesture.value).toBe("flickAhoge");
    expect(mood.emotion.value).toBe("surprised");

    // Trigger 5 more rapid taps within 3 seconds (total 6 taps) -> poutSulking
    mood.onZoneTap("cheek");
    mood.onZoneTap("head");
    mood.onZoneTap("headphone");
    mood.onZoneTap("body");
    mood.onZoneTap("cheek");

    expect(mood.activeGesture.value).toBe("poutSulking");
    expect(mood.emotion.value).toBe("pout");
  });

  test("Render mode defaults to live2d and toggles cleanly between live2d and svg", () => {
    setJukeChanRenderMode("live2d");
    expect(jukeChanRenderMode.value).toBe("live2d");

    const toggled = toggleJukeChanRenderMode();
    expect(toggled).toBe("svg");
    expect(jukeChanRenderMode.value).toBe("svg");

    const back = toggleJukeChanRenderMode();
    expect(back).toBe("live2d");
    expect(jukeChanRenderMode.value).toBe("live2d");
  });

  test("All 13 ArmPoseKey configs map to valid rig anchors and generated manifest assets", () => {
    const manifestPath = join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "public",
      "assets",
      "jukechan",
      "manifest.json"
    );
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
      string,
      { file: string; width: number; height: number }
    >;

    const allPoses: ArmPoseKey[] = [
      "relaxed",
      "holdEarcup",
      "peace",
      "wave",
      "clap",
      "heartHands",
      "fanHot",
      "airGuitar",
      "crossedPout",
      "claspedSad",
      "thumbsUp",
      "holdMic",
      "surprisedUp",
    ];

    for (const pose of allPoses) {
      const pieces = ARM_POSE_CONFIGS[pose];
      expect(pieces.length).toBeGreaterThan(0);
      for (const piece of pieces) {
        expect(DEFAULT_RIG_ANCHORS[piece.anchorKey]).toBeDefined();
        expect(manifest[piece.assetKey]).toBeDefined();
      }
    }

    const requiredCoreKeys = [
      "mini_avatar",
      "back_hair",
      "torso_hoodie",
      "head_neck_blank",
      "front_bangs_gear",
      "side_lock_L",
      "side_lock_R",
      "ahoge",
      "eye_sclera_L",
      "eye_sclera_R",
      "eye_iris_L",
      "eye_iris_R",
      "eyes_happy",
      "eyes_closed",
      "eyes_half",
      "eyes_teary",
      "brows_neutral",
      "brows_happy",
      "brows_angry",
      "brows_sad",
      "cheek_pout",
      "eye_fx_heart",
      "eye_fx_star",
      "eye_fx_spiral",
      "mouth_smile",
      "mouth_cat",
      "mouth_open_a",
      "mouth_open_i",
      "mouth_open_o",
      "mouth_pout",
    ];
    for (const key of requiredCoreKeys) {
      expect(manifest[key]).toBeDefined();
      expect(manifest[key].width).toBeGreaterThan(0);
      expect(manifest[key].height).toBeGreaterThan(0);
    }
  });
});
