export interface CompressedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  mimeType: string;
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return 0;
  const b64 = dataUrl.slice(commaIdx + 1);
  let padding = 0;
  if (b64.endsWith("==")) padding = 2;
  else if (b64.endsWith("=")) padding = 1;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

async function decodeImageSource(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not load image file."));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): { dataUrl: string; mimeType: string; sizeBytes: number } {
  const dataUrl = canvas.toDataURL(mimeType, quality);
  const actualMime = dataUrl.slice(5, dataUrl.indexOf(";")).toLowerCase() || mimeType;
  return {
    dataUrl,
    mimeType: actualMime,
    sizeBytes: estimateBase64Bytes(dataUrl),
  };
}

export async function compressImageFile(
  file: File,
  options: { maxDimension?: number; targetBytes?: number; hardMaxBytes?: number } = {}
): Promise<CompressedImageResult> {
  if (!file || !file.type.startsWith("image/")) {
    throw new Error("Please choose a valid image file (PNG, JPEG, or WebP).");
  }

  const initialMaxDim = options.maxDimension ?? 960;
  const targetBytes = options.targetBytes ?? 180 * 1024;
  const hardMaxBytes = options.hardMaxBytes ?? 245 * 1024;

  const decoded = await decodeImageSource(file);
  try {
    if (!decoded.width || !decoded.height) {
      throw new Error("Invalid image dimensions.");
    }

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D is unavailable in this browser.");
    }

    const dimensionPasses = [initialMaxDim, 720, 540];
    const qualities = [0.82, 0.72, 0.6, 0.48];
    let best: { dataUrl: string; mimeType: string; sizeBytes: number; width: number; height: number } | null = null;

    for (const maxDim of dimensionPasses) {
      const scale = Math.min(1, maxDim / Math.max(decoded.width, decoded.height));
      const w = Math.max(1, Math.round(decoded.width * scale));
      const h = Math.max(1, Math.round(decoded.height * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      decoded.draw(ctx, w, h);

      for (const quality of qualities) {
        let encoded = encodeCanvas(canvas, "image/webp", quality);
        // Safari/older browsers may ignore image/webp and emit image/png
        if (encoded.mimeType === "image/png") {
          encoded = encodeCanvas(canvas, "image/jpeg", quality);
        }

        if (!best || encoded.sizeBytes < best.sizeBytes) {
          best = { ...encoded, width: w, height: h };
        }

        if (encoded.sizeBytes <= targetBytes) {
          return {
            dataUrl: encoded.dataUrl,
            width: w,
            height: h,
            sizeBytes: encoded.sizeBytes,
            mimeType: encoded.mimeType,
          };
        }
      }
    }

    if (best && best.sizeBytes <= hardMaxBytes) {
      return best;
    }

    throw new Error("Image is still too large after compression. Try a smaller photo.");
  } finally {
    decoded.cleanup();
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read media blob."));
      }
    };
    reader.onerror = () => reject(reader.error || new Error("Failed to read media blob."));
    reader.readAsDataURL(blob);
  });
}

function defaultPeaks(barCount: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < barCount; i++) {
    const wave = Math.sin((i / Math.max(1, barCount - 1)) * Math.PI);
    out.push(Math.round(22 + wave * 48));
  }
  return out;
}

export async function extractAudioPeaks(blob: Blob, barCount = 24): Promise<number[]> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return defaultPeaks(barCount);

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    if (!channelData || channelData.length === 0) return defaultPeaks(barCount);

    const bucketSize = Math.max(1, Math.floor(channelData.length / barCount));
    const rawPeaks: number[] = [];
    let maxPeak = 0.001;

    for (let i = 0; i < barCount; i++) {
      const start = i * bucketSize;
      const end = Math.min(channelData.length, start + bucketSize);
      let sumSq = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        const s = channelData[j];
        sumSq += s * s;
        count++;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      rawPeaks.push(rms);
      if (rms > maxPeak) maxPeak = rms;
    }

    return rawPeaks.map((p) => Math.max(10, Math.min(100, Math.round((p / maxPeak) * 100))));
  } catch {
    return defaultPeaks(barCount);
  } finally {
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }
}
