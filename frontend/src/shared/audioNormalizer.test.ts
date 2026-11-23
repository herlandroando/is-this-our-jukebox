import { describe, expect, test } from "bun:test";
import {
  computeNextGainLinear,
  computeRmsDb,
  dbToLinear,
  linearToDb,
} from "./audioNormalizer.ts";

describe("Adaptive Audio Normalizer DSP math", () => {
  test("computeRmsDb handles silence and known sine wave RMS", () => {
    const silence = new Float32Array(1024);
    expect(computeRmsDb(silence)).toBe(-Infinity);
    expect(computeRmsDb(new Float32Array(0))).toBe(-Infinity);

    // Full-scale sine wave has RMS = 1/sqrt(2) ~= -3.0103 dBFS
    const sine = new Float32Array(4096);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.sin((2 * Math.PI * i) / 64);
    }
    const db = computeRmsDb(sine);
    expect(db).toBeGreaterThan(-3.1);
    expect(db).toBeLessThan(-2.9);
  });

  test("silence below noise gate leaves gain frozen", () => {
    const startGain = 1.4;
    const quietTailDb = -55;
    const next = computeNextGainLinear(quietTailDb, startGain, 0.1);
    expect(next).toBe(startGain);

    const infiniteSilence = computeNextGainLinear(-Infinity, startGain, 0.1);
    expect(infiniteSilence).toBe(startGain);
  });

  test("loud signals attenuate faster than quiet signals boost (asymmetric smoothing)", () => {
    // 8 dB louder than -16 dBFS target -> -8 dBFS
    const cutGain = computeNextGainLinear(-8, 1.0, 0.2);
    const cutDeltaDb = Math.abs(linearToDb(cutGain));

    // 8 dB quieter than -16 dBFS target -> -24 dBFS
    const boostGain = computeNextGainLinear(-24, 1.0, 0.2);
    const boostDeltaDb = Math.abs(linearToDb(boostGain));

    expect(cutGain).toBeLessThan(1.0);
    expect(boostGain).toBeGreaterThan(1.0);
    expect(cutDeltaDb).toBeGreaterThan(boostDeltaDb);
  });

  test("gain clamps cleanly within maxBoostDb (+8 dB) and maxCutDb (-12 dB)", () => {
    // Very quiet signal (-40 dBFS) should never exceed +8 dB boost
    let gain = 1.0;
    for (let i = 0; i < 120; i++) {
      gain = computeNextGainLinear(-40, gain, 0.1);
    }
    expect(linearToDb(gain)).toBeLessThanOrEqual(8.01);
    expect(linearToDb(gain)).toBeGreaterThan(7.5);

    // Extremely loud signal (0 dBFS) should never cut below -12 dB
    gain = 1.0;
    for (let i = 0; i < 120; i++) {
      gain = computeNextGainLinear(0, gain, 0.1);
    }
    expect(linearToDb(gain)).toBeGreaterThanOrEqual(-12.01);
    expect(linearToDb(gain)).toBeLessThan(-11.5);
  });

  test("signal at target loudness (-16 dBFS) converges to unity gain", () => {
    let gain = dbToLinear(5);
    for (let i = 0; i < 100; i++) {
      gain = computeNextGainLinear(-16, gain, 0.1);
    }
    expect(Math.abs(linearToDb(gain))).toBeLessThan(0.1);
  });
});
