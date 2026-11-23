/**
 * Real-time Adaptive Web Audio Volume Normalizer.
 *
 * Measures incoming pre-gain RMS loudness at ~10 Hz (only when enabled and active),
 * ignores silence below a noise gate, smoothly adjusts gain toward a balanced target
 * RMS level without pumping, and protects against clipping via a transparent brickwall
 * safety limiter.
 */

export interface NormalizerConfig {
  /** Target RMS loudness in dBFS (default: -16 dBFS). */
  targetRmsDb: number;
  /** Minimum RMS threshold in dBFS below which gain stays frozen (default: -45 dBFS). */
  silenceGateDb: number;
  /** Maximum upward gain in dB for quiet tracks (default: +8 dB). */
  maxBoostDb: number;
  /** Maximum downward attenuation in dB for loud tracks (default: 12 dB). */
  maxCutDb: number;
  /** Smoothing time constant (seconds) when attenuating loud signals. */
  attackTauSec: number;
  /** Smoothing time constant (seconds) when boosting quiet signals. */
  releaseTauSec: number;
}

export const DEFAULT_NORMALIZER_CONFIG: NormalizerConfig = {
  targetRmsDb: -16,
  silenceGateDb: -45,
  maxBoostDb: 8,
  maxCutDb: 12,
  attackTauSec: 0.45,
  releaseTauSec: 1.6,
};

export interface AudioNormalizerHandle {
  input: GainNode;
  output: GainNode;
  setEnabled(enabled: boolean): void;
  setActive(active: boolean): void;
  reset(): void;
  getGainDb(): number;
  destroy(): void;
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  if (linear <= 1e-9) return -Infinity;
  return 20 * Math.log10(linear);
}

/**
 * Computes Root-Mean-Square level in dBFS for a PCM time-domain buffer.
 */
export function computeRmsDb(samples: Float32Array): number {
  if (samples.length === 0) return -Infinity;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= 1e-9) return -Infinity;
  return 20 * Math.log10(rms);
}

/**
 * Computes the next smoothed linear gain multiplier based on measured RMS dBFS.
 */
export function computeNextGainLinear(
  measuredDb: number,
  currentGainLinear: number,
  dtSec: number,
  config?: Partial<NormalizerConfig>
): number {
  const cfg = { ...DEFAULT_NORMALIZER_CONFIG, ...config };
  const minLinear = dbToLinear(-Math.abs(cfg.maxCutDb));
  const maxLinear = dbToLinear(Math.abs(cfg.maxBoostDb));
  const safeCurrent = Math.max(minLinear, Math.min(maxLinear, currentGainLinear || 1.0));

  // Ignore silence / quiet tails so the noise floor is never boosted
  if (!Number.isFinite(measuredDb) || measuredDb < cfg.silenceGateDb) {
    return safeCurrent;
  }

  const desiredDb = Math.max(-Math.abs(cfg.maxCutDb), Math.min(Math.abs(cfg.maxBoostDb), cfg.targetRmsDb - measuredDb));
  const targetLinear = dbToLinear(desiredDb);

  const tau = targetLinear < safeCurrent ? cfg.attackTauSec : cfg.releaseTauSec;
  const alpha = tau > 0 ? 1 - Math.exp(-Math.max(0, dtSec) / tau) : 1;

  const next = safeCurrent + (targetLinear - safeCurrent) * alpha;
  return Math.max(minLinear, Math.min(maxLinear, next));
}

/**
 * Attaches an isolated dry/wet Web Audio normalization chain ready to insert between
 * a source node and downstream gain/mixer stages.
 */
export function createAudioNormalizer(
  audioCtx: AudioContext,
  config?: Partial<NormalizerConfig>
): AudioNormalizerHandle {
  const mergedConfig: NormalizerConfig = { ...DEFAULT_NORMALIZER_CONFIG, ...config };

  const input = audioCtx.createGain();
  const output = audioCtx.createGain();

  // Dry bypass path (active when disabled)
  const dryGain = audioCtx.createGain();
  dryGain.gain.value = 1.0;

  // Wet normalized path (active when enabled)
  const wetGain = audioCtx.createGain();
  wetGain.gain.value = 0.0;

  const agcGain = audioCtx.createGain();
  agcGain.gain.value = 1.0;

  // Transparent brickwall safety limiter to prevent inter-sample / transient clipping
  const limiter = audioCtx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 3;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;

  const tapAnalyser = audioCtx.createAnalyser();
  tapAnalyser.fftSize = 1024;
  tapAnalyser.smoothingTimeConstant = 0;

  input.connect(dryGain);
  dryGain.connect(output);

  input.connect(tapAnalyser);
  input.connect(agcGain);
  agcGain.connect(limiter);
  limiter.connect(wetGain);
  wetGain.connect(output);

  const sampleBuffer = new Float32Array(tapAnalyser.fftSize);
  let enabled = false;
  let active = false;
  let destroyed = false;
  let currentGain = 1.0;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let lastSampleAt = 0;

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function step() {
    if (destroyed || !enabled || !active) return;
    const nowMs = performance.now();
    const dtSec = lastSampleAt > 0 ? Math.min(0.5, Math.max(0.02, (nowMs - lastSampleAt) / 1000)) : 0.1;
    lastSampleAt = nowMs;

    tapAnalyser.getFloatTimeDomainData(sampleBuffer);
    const rmsDb = computeRmsDb(sampleBuffer);
    currentGain = computeNextGainLinear(rmsDb, currentGain, dtSec, mergedConfig);
    agcGain.gain.setTargetAtTime(currentGain, audioCtx.currentTime, 0.06);
  }

  function syncPolling() {
    if (destroyed) return;
    if (enabled && active) {
      if (pollTimer === null) {
        lastSampleAt = performance.now();
        pollTimer = setInterval(step, 100);
      }
    } else {
      stopPolling();
    }
  }

  return {
    input,
    output,
    setEnabled(nextEnabled: boolean) {
      if (destroyed) return;
      enabled = nextEnabled;
      const now = audioCtx.currentTime;
      dryGain.gain.setTargetAtTime(enabled ? 0.0 : 1.0, now, 0.04);
      wetGain.gain.setTargetAtTime(enabled ? 1.0 : 0.0, now, 0.04);
      syncPolling();
    },
    setActive(nextActive: boolean) {
      if (destroyed) return;
      active = nextActive;
      syncPolling();
    },
    reset() {
      if (destroyed) return;
      currentGain = 1.0;
      const now = audioCtx.currentTime;
      agcGain.gain.cancelScheduledValues(now);
      agcGain.gain.setValueAtTime(1.0, now);
      lastSampleAt = performance.now();
    },
    getGainDb() {
      return linearToDb(currentGain);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopPolling();
      try {
        input.disconnect();
        dryGain.disconnect();
        tapAnalyser.disconnect();
        agcGain.disconnect();
        limiter.disconnect();
        wetGain.disconnect();
        output.disconnect();
      } catch {
        // ignore disconnect errors during teardown
      }
    },
  };
}
