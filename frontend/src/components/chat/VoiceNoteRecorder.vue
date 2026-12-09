<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from "vue";
import { blobToDataUrl, extractAudioPeaks } from "../../shared/mediaCompress.ts";
import UiIcon from "../UiIcon.vue";

const MAX_RECORD_SEC = 20;
const MAX_VOICE_BYTES = 165 * 1024;

const emit = defineEmits<{
  (e: "recorded", payload: { dataUrl: string; durationSec: number; peaks: number[]; sizeBytes: number }): void;
  (e: "recordingChange", active: boolean): void;
  (e: "error", message: string): void;
}>();

const isMicSupported =
  typeof window !== "undefined" &&
  window.isSecureContext &&
  typeof navigator !== "undefined" &&
  Boolean(navigator.mediaDevices?.getUserMedia) &&
  typeof MediaRecorder !== "undefined";

const isRecording = ref(false);
const isProcessing = ref(false);
const elapsedSec = ref(0);
const levelPercent = ref(10);

let mediaStream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: BlobPart[] = [];
let tickTimer: ReturnType<typeof setInterval> | null = null;
let startedAt = 0;
let cancelled = false;
let audioCtx: AudioContext | null = null;
let analyserTimer: ReturnType<typeof setInterval> | null = null;

const formattedTimer = computed(() => {
  const sec = Math.floor(elapsedSec.value);
  return `0:${String(sec).padStart(2, "0")}`;
});

function pickSupportedMime(): string {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

function cleanupStream() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (analyserTimer) {
    clearInterval(analyserTimer);
    analyserTimer = null;
  }
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  if (mediaStream) {
    for (const t of mediaStream.getTracks()) {
      try {
        t.stop();
      } catch {}
    }
    mediaStream = null;
  }
  recorder = null;
  levelPercent.value = 10;
}

function startLevelMeter(stream: MediaStream) {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    audioCtx = new AudioCtx();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyserTimer = setInterval(() => {
      analyser.getByteTimeDomainData(buf);
      let maxDev = 0;
      for (let i = 0; i < buf.length; i++) {
        const d = Math.abs(buf[i] - 128);
        if (d > maxDev) maxDev = d;
      }
      levelPercent.value = Math.min(100, Math.max(12, Math.round((maxDev / 64) * 100)));
    }, 80);
  } catch {
    // Level meter is decorative only
  }
}

async function startRecording() {
  if (isRecording.value || isProcessing.value) return;
  if (!isMicSupported) {
    emit("error", "Voice notes require HTTPS (Cloudflare Tunnel) or localhost.");
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    cancelled = false;
    chunks = [];
    mediaStream = stream;
    const mime = pickSupportedMime();
    recorder = new MediaRecorder(stream, {
      ...(mime ? { mimeType: mime } : {}),
      audioBitsPerSecond: 24_000,
    });

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      const durationSec = Math.max(0.3, Math.round(((Date.now() - startedAt) / 1000) * 10) / 10);
      const mimeType = recorder?.mimeType || mime || "audio/webm";
      const capturedChunks = [...chunks];
      chunks = [];
      cleanupStream();
      isRecording.value = false;
      emit("recordingChange", false);

      if (cancelled || capturedChunks.length === 0) return;

      isProcessing.value = true;
      try {
        const blob = new Blob(capturedChunks, { type: mimeType });
        if (blob.size > MAX_VOICE_BYTES) {
          emit("error", `Voice clip is too large (${Math.round(blob.size / 1024)} KB). Try a shorter clip.`);
          return;
        }
        const [dataUrl, peaks] = await Promise.all([blobToDataUrl(blob), extractAudioPeaks(blob, 24)]);
        emit("recorded", {
          dataUrl,
          durationSec: Math.min(MAX_RECORD_SEC, durationSec),
          peaks,
          sizeBytes: blob.size,
        });
      } catch (err: any) {
        emit("error", err?.message || "Could not process voice note.");
      } finally {
        isProcessing.value = false;
      }
    };

    startedAt = Date.now();
    elapsedSec.value = 0;
    isRecording.value = true;
    emit("recordingChange", true);
    startLevelMeter(stream);
    recorder.start(250);

    tickTimer = setInterval(() => {
      const sec = (Date.now() - startedAt) / 1000;
      elapsedSec.value = Math.min(MAX_RECORD_SEC, sec);
      if (sec >= MAX_RECORD_SEC) {
        stopRecording();
      }
    }, 100);
  } catch (err: any) {
    cleanupStream();
    isRecording.value = false;
    emit("recordingChange", false);
    emit(
      "error",
      err?.name === "NotAllowedError"
        ? "Microphone permission denied. Allow mic access in your browser."
        : err?.message || "Could not start recording."
    );
  }
}

function stopRecording() {
  if (!recorder || recorder.state === "inactive") return;
  try {
    recorder.stop();
  } catch {
    cleanupStream();
    isRecording.value = false;
    emit("recordingChange", false);
  }
}

function cancelRecording() {
  cancelled = true;
  stopRecording();
}

onBeforeUnmount(() => {
  cancelled = true;
  if (recorder && recorder.state !== "inactive") {
    try {
      recorder.stop();
    } catch {}
  }
  cleanupStream();
});
</script>

<template>
  <!-- Recording Strip (takes over composer row when active) -->
  <div
    v-if="isRecording"
    class="flex-1 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#161a25] border-2 border-[#ff3366]"
  >
    <div class="flex items-center gap-2 min-w-0">
      <span class="w-2.5 h-2.5 rounded-full bg-[#ff3366] animate-pulse shrink-0" />
      <span class="font-mono text-xs font-bold text-white tabular-nums shrink-0">{{ formattedTimer }} / 0:20</span>
      <div class="w-20 sm:w-28 h-2 rounded-full bg-[#090b10] overflow-hidden border border-white/10">
        <div
          class="h-full bg-gradient-to-r from-[#00f0ff] to-[#ff3366] transition-all duration-75"
          :style="{ width: `${levelPercent}%` }"
        />
      </div>
    </div>

    <div class="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        class="px-2 py-1 rounded bg-[#090b10] border border-white/20 text-[11px] font-mono font-bold text-[#9ba3b8] hover:text-white cursor-pointer"
        title="Cancel voice note"
        @click="cancelRecording"
      >
        Cancel
      </button>
      <button
        type="button"
        class="px-2.5 py-1 rounded bg-[#ff3366] hover:bg-white text-white hover:text-[#090b10] border border-white text-[11px] font-display font-bold uppercase tracking-wider flex items-center gap-1 cursor-pointer"
        title="Finish & attach voice note"
        @click="stopRecording"
      >
        <UiIcon name="square" :size="10" />
        <span>Done</span>
      </button>
    </div>
  </div>

  <!-- Idle Mic Button -->
  <button
    v-else
    type="button"
    class="p-2 rounded-lg border flex items-center justify-center cursor-pointer transition-all active:scale-95 shrink-0"
    :class="
      isMicSupported
        ? 'bg-[#161a25] text-[#9ba3b8] border-white/20 hover:border-[#ff3366] hover:text-[#ff3366]'
        : 'bg-[#161a25]/60 text-[#6c748a] border-white/10 opacity-65'
    "
    :disabled="isProcessing"
    :title="isMicSupported ? 'Record ephemeral voice note (max 20s)' : 'Voice notes require HTTPS (Cloudflare Tunnel) or localhost'"
    @click="startRecording"
  >
    <UiIcon :name="isMicSupported ? 'mic' : 'mic-off'" :size="15" />
  </button>
</template>
