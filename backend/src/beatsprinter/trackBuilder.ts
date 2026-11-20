import type { LyricLine } from "../types.ts";
import type { BeatSprinterGate, BeatSprinterRaceTrack } from "./types.ts";
import { cleanWord, pickTwoDistractors } from "./phoneticMatcher.ts";

const JAPANESE_CHAR_REGEX = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF]/;
const TARGET_RACE_DURATION_SEC = 75; // ~75 seconds of intense action
const MIN_GATE_INTERVAL_SEC = 1.1; // minimum spacing between rapid gates for mobile tapping comfort

export interface TrackBuilderOptions {
  targetDurationSec?: number;
  trackLengthMeters?: number;
}

export function extractWordsFromLine(line: LyricLine): {
  words: string[];
  rawText: string;
} {
  const raw = (line.text || "").trim();
  const romaji = (line.romaji || "").trim();

  // If Japanese text and romaji is present, use romaji for playable spaced words
  if (JAPANESE_CHAR_REGEX.test(raw) && romaji) {
    const rWords = romaji.split(/\s+/).map(cleanWord).filter(Boolean);
    if (rWords.length >= 2) {
      return { words: rWords, rawText: romaji };
    }
  }

  // Remove parenthetical noise like (Chorus), [Verse 1]
  const cleanedLine = raw
    .replace(/\[.*?\]/g, "")
    .replace(/\(.*?\)/g, "")
    .trim();

  const words = cleanedLine.split(/\s+/).map(cleanWord).filter(Boolean);
  return { words, rawText: cleanedLine || raw };
}

/**
 * Finds the optimal ~75s continuous window in the song with the highest lyric density.
 */
export function findBestDenseWindow(
  lines: LyricLine[],
  songDuration: number,
  targetDuration: number = TARGET_RACE_DURATION_SEC
): { startTimeSec: number; endTimeSec: number; windowLines: LyricLine[] } {
  const validLines = lines.filter((l) => typeof l.time === "number" && l.time >= 0 && l.text?.trim());

  if (validLines.length === 0 || songDuration <= targetDuration) {
    return {
      startTimeSec: 0,
      endTimeSec: Math.min(songDuration, targetDuration),
      windowLines: validLines,
    };
  }

  // If song is very short
  const maxStart = Math.max(0, songDuration - targetDuration);
  let bestStart = 0;
  let bestScore = -1;

  // Step through possible start times every 5 seconds
  for (let s = 0; s <= maxStart; s += 5) {
    const e = s + targetDuration;
    const linesInWindow = validLines.filter((l) => l.time >= s && l.time <= e);
    const wordCount = linesInWindow.reduce((acc, l) => acc + (l.text.split(/\s+/).length || 0), 0);

    // Score based on lines count and word density, favoring windows that start after intro (>15s)
    let score = linesInWindow.length * 10 + wordCount;
    if (s >= 15 && s <= maxStart * 0.75) {
      score += 15; // favor mid-song chorus / verse buildup
    }

    if (score > bestScore) {
      bestScore = score;
      bestStart = s;
    }
  }

  const bestEnd = Math.min(songDuration, bestStart + targetDuration);
  const windowLines = validLines.filter((l) => l.time >= bestStart && l.time <= bestEnd);

  return {
    startTimeSec: bestStart,
    endTimeSec: bestEnd,
    windowLines,
  };
}

/**
 * Builds the complete 3-Lane Race Track for Beat Sprinter.
 */
export function buildRaceTrack(
  song: {
    videoId: string;
    title: string;
    artist: string;
    thumbnail?: string;
    duration: number;
  },
  lyricsLines: LyricLine[],
  options?: TrackBuilderOptions
): BeatSprinterRaceTrack {
  const targetDuration = options?.targetDurationSec ?? TARGET_RACE_DURATION_SEC;
  const trackLength = options?.trackLengthMeters ?? 1000;

  // 1. Find optimal continuous window
  const { startTimeSec, endTimeSec, windowLines } = findBestDenseWindow(
    lyricsLines,
    song.duration || targetDuration,
    targetDuration
  );

  const durationSec = Math.max(20, endTimeSec - startTimeSec);

  // 2. Collect all words in song for the phonetic pool
  const songWordPool: string[] = [];
  for (const line of lyricsLines) {
    const { words } = extractWordsFromLine(line);
    for (const w of words) {
      if (w.length >= 2) songWordPool.push(w);
    }
  }

  // 3. Construct Gates from window lines
  const gates: BeatSprinterGate[] = [];
  let lastGateTime = -MIN_GATE_INTERVAL_SEC;

  // Process each line in the window
  for (let lineIdx = 0; lineIdx < windowLines.length; lineIdx++) {
    const line = windowLines[lineIdx];
    const { words, rawText } = extractWordsFromLine(line);
    if (words.length === 0) continue;

    // Line start time relative to race start
    const lineRelTime = Math.max(0, line.time - startTimeSec);
    // Determine line duration estimation (until next line or max 5s)
    const nextLineTime = windowLines[lineIdx + 1]
      ? windowLines[lineIdx + 1].time - startTimeSec
      : lineRelTime + 4.0;
    const lineSpan = Math.max(1.8, Math.min(6.0, nextLineTime - lineRelTime));

    // Determine gate count: 1 to 3 gates per line
    let gateCount = 1;
    if (words.length >= 8 && lineSpan >= 3.2) {
      gateCount = 3;
    } else if (words.length >= 5 && lineSpan >= 2.2) {
      gateCount = 2;
    }

    // Determine target word indices (avoiding words with length < 2 or pure numbers)
    const candidates = words
      .map((w, idx) => ({ word: w, idx }))
      .filter((c) => c.word.length >= 3 && !/^\d+$/.test(c.word));

    if (candidates.length === 0) continue;

    // Pick evenly spaced target indices
    const selectedIndices: number[] = [];
    if (gateCount === 1) {
      // Pick key word near the end or middle
      const pick = candidates[Math.floor(candidates.length * 0.7)] || candidates[0];
      selectedIndices.push(pick.idx);
    } else if (gateCount === 2) {
      const p1 = candidates[Math.floor(candidates.length * 0.3)] || candidates[0];
      const p2 = candidates[Math.floor(candidates.length * 0.8)] || candidates[candidates.length - 1];
      selectedIndices.push(p1.idx);
      if (p2.idx !== p1.idx) selectedIndices.push(p2.idx);
    } else {
      const p1 = candidates[0];
      const p2 = candidates[Math.floor(candidates.length * 0.5)];
      const p3 = candidates[candidates.length - 1];
      selectedIndices.push(p1.idx);
      if (p2.idx !== p1.idx) selectedIndices.push(p2.idx);
      if (p3.idx !== p2.idx && p3.idx !== p1.idx) selectedIndices.push(p3.idx);
    }

    for (let k = 0; k < selectedIndices.length; k++) {
      const wordIdx = selectedIndices[k];
      const targetWord = words[wordIdx];

      // Distribute trigger time along the line
      const progressFraction = (wordIdx + 1) / (words.length + 1);
      const estGateTime = lineRelTime + progressFraction * lineSpan;

      // Ensure minimum interval between gates
      const gateTime = Math.max(estGateTime, lastGateTime + MIN_GATE_INTERVAL_SEC);
      if (gateTime > durationSec - 1.0) continue; // don't spawn past finish line

      lastGateTime = gateTime;

      // Split line into contextBefore and contextAfter
      const contextBefore = words.slice(Math.max(0, wordIdx - 3), wordIdx).join(" ");
      const contextAfter = words.slice(wordIdx + 1, Math.min(words.length, wordIdx + 4)).join(" ");

      // Pick 2 distractors
      const [d1, d2] = pickTwoDistractors(targetWord, songWordPool, gates.length * 7 + k);

      // Randomly assign correctLane: 0 (Left), 1 (Center), or 2 (Right)
      const correctLane = (Math.floor(Math.random() * 3) % 3) as 0 | 1 | 2;
      const lanes: [string, string, string] = ["", "", ""];
      lanes[correctLane] = targetWord;

      const otherLanes = [0, 1, 2].filter((l) => l !== correctLane) as [number, number];
      lanes[otherLanes[0]] = d1;
      lanes[otherLanes[1]] = d2;

      gates.push({
        gateIndex: gates.length,
        lineIndex: lineIdx,
        triggerTimeSec: Number(gateTime.toFixed(2)),
        windowStartSec: Number(Math.max(0, gateTime - 1.2).toFixed(2)),
        windowEndSec: Number((gateTime + 0.5).toFixed(2)),
        contextBefore,
        contextAfter,
        lanes,
        correctLane,
        targetWord,
      });
    }
  }

  // Normalize lyrics lines to be relative to race start
  const normalizedLines = windowLines.map((l) => ({
    time: Math.max(0, Number((l.time - startTimeSec).toFixed(2))),
    text: l.text,
    romaji: l.romaji,
    translation: l.translation,
  }));

  return {
    song,
    startTimeSec: Number(startTimeSec.toFixed(2)),
    endTimeSec: Number(endTimeSec.toFixed(2)),
    durationSec: Number(durationSec.toFixed(2)),
    trackLengthMeters: trackLength,
    gates,
    lyricsLines: normalizedLines,
  };
}
