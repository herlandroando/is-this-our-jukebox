import type { ChatEphemeralImageMetadata, ChatEphemeralVoiceMetadata } from "../types.ts";

export const MAX_EPHEMERAL_IMAGE_BYTES = 260 * 1024;
export const MAX_EPHEMERAL_VOICE_BYTES = 180 * 1024;
export const MAX_VOICE_DURATION_SEC = 22;

const IMAGE_DATA_URL_RE = /^data:(image\/(?:webp|jpeg|jpg|png));base64,([A-Za-z0-9+/=]+)$/;
const AUDIO_DATA_URL_RE = /^data:(audio\/(?:webm|ogg|mp4|mpeg|wav)(?:;[a-zA-Z0-9=._-]+)*);base64,([A-Za-z0-9+/=]+)$/;

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
};

const AUDIO_MIME_TO_EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

function imageExtFromMime(mimeType: string): string {
  return IMAGE_MIME_TO_EXT[mimeType.toLowerCase()] || "webp";
}

function audioExtFromMime(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() || "";
  return AUDIO_MIME_TO_EXT[base] || "webm";
}

function decodeBase64ByteLength(b64: string): number {
  if (!b64 || b64.length % 4 === 1) return -1;
  let padding = 0;
  if (b64.endsWith("==")) padding = 2;
  else if (b64.endsWith("=")) padding = 1;
  return Math.floor((b64.length * 3) / 4) - padding;
}

function clampDimension(val: unknown): number | undefined {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.min(4096, Math.round(num));
}

export type EphemeralImageValidationResult =
  | {
      ok: true;
      persisted: ChatEphemeralImageMetadata;
      live: ChatEphemeralImageMetadata;
      bytes: Uint8Array;
      ext: string;
    }
  | { ok: false; error: string };

export function validateEphemeralImage(input: {
  dataUrl?: string;
  width?: number;
  height?: number;
}): EphemeralImageValidationResult {
  const raw = typeof input?.dataUrl === "string" ? input.dataUrl.trim() : "";
  if (!raw) {
    return { ok: false, error: "Image payload is empty." };
  }

  const match = raw.match(IMAGE_DATA_URL_RE);
  if (!match) {
    return { ok: false, error: "Unsupported image format. Use WebP, JPEG, or PNG." };
  }

  const mimeType = match[1].toLowerCase();
  const b64 = match[2];
  const declaredBytes = decodeBase64ByteLength(b64);
  if (declaredBytes <= 0 || declaredBytes > MAX_EPHEMERAL_IMAGE_BYTES) {
    return {
      ok: false,
      error: `Photo is too large (${Math.round(declaredBytes / 1024)} KB). Max allowed is ${Math.round(MAX_EPHEMERAL_IMAGE_BYTES / 1024)} KB.`,
    };
  }
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  const sizeBytes = bytes.byteLength;
  if (sizeBytes <= 0 || sizeBytes > MAX_EPHEMERAL_IMAGE_BYTES) {
    return {
      ok: false,
      error: `Photo is too large (${Math.round(sizeBytes / 1024)} KB). Max allowed is ${Math.round(MAX_EPHEMERAL_IMAGE_BYTES / 1024)} KB.`,
    };
  }

  const width = clampDimension(input.width);
  const height = clampDimension(input.height);

  const persisted: ChatEphemeralImageMetadata = {
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    mimeType,
    sizeBytes,
    expired: true,
  };

  const live: ChatEphemeralImageMetadata = {
    ...persisted,
    expired: false,
    dataUrl: raw,
  };

  return { ok: true, persisted, live, bytes, ext: imageExtFromMime(mimeType) };
}

export type EphemeralVoiceValidationResult =
  | {
      ok: true;
      persisted: ChatEphemeralVoiceMetadata;
      live: ChatEphemeralVoiceMetadata;
      bytes: Uint8Array;
      ext: string;
    }
  | { ok: false; error: string };

export function validateEphemeralVoice(input: {
  dataUrl?: string;
  durationSec?: number;
  peaks?: number[];
}): EphemeralVoiceValidationResult {
  const raw = typeof input?.dataUrl === "string" ? input.dataUrl.trim() : "";
  if (!raw) {
    return { ok: false, error: "Voice note payload is empty." };
  }

  const match = raw.match(AUDIO_DATA_URL_RE);
  if (!match) {
    return { ok: false, error: "Unsupported voice note audio format." };
  }

  const mimeType = match[1].toLowerCase();
  const b64 = match[2];
  const declaredBytes = decodeBase64ByteLength(b64);
  if (declaredBytes <= 0 || declaredBytes > MAX_EPHEMERAL_VOICE_BYTES) {
    return {
      ok: false,
      error: `Voice note is too large (${Math.round(declaredBytes / 1024)} KB). Max allowed is ${Math.round(MAX_EPHEMERAL_VOICE_BYTES / 1024)} KB.`,
    };
  }
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  const sizeBytes = bytes.byteLength;
  if (sizeBytes <= 0 || sizeBytes > MAX_EPHEMERAL_VOICE_BYTES) {
    return {
      ok: false,
      error: `Voice note is too large (${Math.round(sizeBytes / 1024)} KB). Max allowed is ${Math.round(MAX_EPHEMERAL_VOICE_BYTES / 1024)} KB.`,
    };
  }

  const rawDur = Number(input.durationSec);
  if (!Number.isFinite(rawDur) || rawDur < 0.3 || rawDur > MAX_VOICE_DURATION_SEC) {
    return {
      ok: false,
      error: `Voice note duration must be between 0.3s and ${MAX_VOICE_DURATION_SEC}s.`,
    };
  }
  const durationSec = Math.round(rawDur * 10) / 10;

  const peaks = Array.isArray(input.peaks)
    ? input.peaks
        .slice(0, 32)
        .map((p) => {
          const n = Number(p);
          if (!Number.isFinite(n)) return 15;
          return Math.max(0, Math.min(100, Math.round(n)));
        })
    : undefined;

  const persisted: ChatEphemeralVoiceMetadata = {
    durationSec,
    mimeType,
    sizeBytes,
    ...(peaks && peaks.length > 0 ? { peaks } : {}),
    expired: true,
  };

  const live: ChatEphemeralVoiceMetadata = {
    ...persisted,
    expired: false,
    dataUrl: raw,
  };

  return { ok: true, persisted, live, bytes, ext: audioExtFromMime(mimeType) };
}
