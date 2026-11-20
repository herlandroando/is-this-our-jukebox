/**
 * Dynamic In-Song Phonetic Matcher
 * Zero hardcoded dictionary, 100% dynamic, multi-language support (ID, EN, JP Romaji, KR, etc.)
 */

export function cleanWord(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip diacritics
    .replace(/[^\p{L}\p{N}]/gu, "")
    .trim()
    .toLowerCase();
}

export function extractVowelSkeleton(word: string): string {
  const cleaned = cleanWord(word);
  return cleaned.replace(/[^aeiouy]/g, "");
}

export function getRhymeSuffix(word: string, length = 2): string {
  const cleaned = cleanWord(word);
  if (cleaned.length <= length) return cleaned;
  return cleaned.slice(-length);
}

export function levenshteinDistance(a: string, b: string): number {
  const s1 = cleanWord(a);
  const s2 = cleanWord(b);
  const m = s1.length;
  const n = s2.length;

  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1, // deletion
        dp[i][j - 1] + 1, // insertion
        dp[i - 1][j - 1] + cost // substitution
      );
    }
  }

  return dp[m][n];
}

export function computePhoneticSimilarity(target: string, candidate: string): number {
  const t = cleanWord(target);
  const c = cleanWord(candidate);

  if (!t || !c) return 0;
  if (t === c) return -1; // Must never pick the exact target as distractor

  let score = 0;

  // 1. Rhyme suffix match (weight up to 0.40)
  const tSuff3 = getRhymeSuffix(t, 3);
  const cSuff3 = getRhymeSuffix(c, 3);
  const tSuff2 = getRhymeSuffix(t, 2);
  const cSuff2 = getRhymeSuffix(c, 2);

  if (tSuff3.length >= 3 && tSuff3 === cSuff3) {
    score += 0.40;
  } else if (tSuff2.length >= 2 && tSuff2 === cSuff2) {
    score += 0.28;
  } else if (t.slice(-1) === c.slice(-1)) {
    score += 0.12;
  }

  // 2. Vowel skeleton similarity (weight up to 0.25)
  const tVowels = extractVowelSkeleton(t);
  const cVowels = extractVowelSkeleton(c);

  if (tVowels && cVowels) {
    if (tVowels === cVowels) {
      score += 0.25;
    } else {
      const vDist = levenshteinDistance(tVowels, cVowels);
      const maxVLen = Math.max(tVowels.length, cVowels.length);
      const vSim = 1 - vDist / maxVLen;
      if (vSim > 0.5) {
        score += vSim * 0.20;
      }
    }
  }

  // 3. Length difference penalty/bonus (weight up to 0.20)
  const lenDiff = Math.abs(t.length - c.length);
  if (lenDiff === 0) {
    score += 0.20;
  } else if (lenDiff === 1) {
    score += 0.14;
  } else if (lenDiff === 2) {
    score += 0.07;
  } else {
    score -= 0.10 * (lenDiff - 2);
  }

  // 4. First letter match (Alliteration)
  if (t[0] === c[0]) {
    score += 0.10;
  }

  // 5. Overall string edit distance ratio (weight up to 0.15)
  const dist = levenshteinDistance(t, c);
  const maxLen = Math.max(t.length, c.length);
  const simRatio = 1 - dist / maxLen;
  if (simRatio > 0.4) {
    score += simRatio * 0.15;
  }

  return Math.max(0, score);
}

// Fallback consonant groups for smart mutation
const CONSONANT_SWAP_MAP: Record<string, string[]> = {
  p: ["b", "m", "f"],
  b: ["p", "v", "d"],
  m: ["n", "ng"],
  n: ["m", "ny", "l"],
  t: ["d", "s", "k"],
  d: ["t", "g", "b"],
  k: ["g", "c", "t"],
  g: ["k", "d", "j"],
  s: ["c", "z", "t"],
  c: ["s", "j", "k"],
  j: ["c", "g", "z"],
  l: ["r", "n", "w"],
  r: ["l", "w", "h"],
  h: ["k", "f"],
  w: ["v", "y", "l"],
  f: ["v", "p"],
  v: ["f", "b"],
};

export function mutateWordPhonetically(word: string, variantIndex: number): string {
  const cleaned = cleanWord(word);
  if (!cleaned) return variantIndex === 0 ? "nada" : "irama";

  const chars = cleaned.split("");
  let mutated = false;

  // Prefer swapping the first consonant or middle consonant
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const replacements = CONSONANT_SWAP_MAP[ch];
    if (replacements && replacements.length > 0) {
      const rep = replacements[variantIndex % replacements.length];
      chars[i] = rep;
      mutated = true;
      break;
    }
  }

  if (mutated) {
    return chars.join("");
  }

  // If no consonant found (e.g. all vowels "ia"), prepend or append
  if (variantIndex % 2 === 0) {
    return "s" + cleaned;
  }
  return cleaned + "n";
}

/**
 * Given a target word and a pool of words from the song,
 * picks 2 best distractors that sound similar or share rhythmic context.
 */
export function pickTwoDistractors(
  targetWord: string,
  songWordPool: string[],
  seed = 0
): [string, string] {
  const cleanedTarget = cleanWord(targetWord);
  if (!cleanedTarget) {
    return ["irama", "melodi"];
  }

  // De-duplicate unique candidates from song pool
  const candidateSet = new Set<string>();
  for (const raw of songWordPool) {
    const c = cleanWord(raw);
    if (c && c !== cleanedTarget && Math.abs(c.length - cleanedTarget.length) <= 4) {
      candidateSet.add(c);
    }
  }

  const scoredCandidates: Array<{ word: string; score: number }> = [];
  for (const cand of candidateSet) {
    const s = computePhoneticSimilarity(cleanedTarget, cand);
    if (s > 0) {
      scoredCandidates.push({ word: cand, score: s });
    }
  }

  // Sort descending by score
  scoredCandidates.sort((a, b) => b.score - a.score);

  const chosen: string[] = [];

  // Pick top candidates if available
  for (const item of scoredCandidates) {
    if (!chosen.includes(item.word)) {
      chosen.push(item.word);
      if (chosen.length === 2) break;
    }
  }

  // If fewer than 2 candidates found, supplement with phonetic mutations
  let mutationVariant = Math.abs(seed);
  while (chosen.length < 2) {
    const mutated = mutateWordPhonetically(cleanedTarget, mutationVariant);
    mutationVariant++;
    if (mutated !== cleanedTarget && !chosen.includes(mutated)) {
      chosen.push(mutated);
    }
  }

  return [chosen[0], chosen[1]];
}
