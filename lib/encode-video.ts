import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  CmafOutputFormat,
  Conversion,
  HlsOutputFormat,
  Input,
  Output,
  PathedTarget,
  Quality,
  type VideoSample,
} from "mediabunny";
import { MASTER_PLAYLIST, POSTER_FILE } from "@/lib/upload-validation";
import { watermarkRect, type WatermarkSettings } from "@/lib/watermark";

/* Browser-only. Turns one video file into what the site streams: an HLS
 * ladder (master playlist + one playlist per quality) and a poster, ready to
 * be PUT into R2 as-is. Livepeer used to do the transcoding server-side; R2
 * only stores files, so the encode happens here instead, through WebCodecs —
 * the GPU's hardware codecs where available. The watermark, when there is
 * one, is drawn onto every frame on the way through.
 *
 * Two rungs, which is what the spiral was tuned against (see the cap
 * constants at the top of SpiralCarousel): a light one that cards on the
 * helix play, and a full one for the lightbox.
 */

const LOW_SHORT_SIDE = 480;
const LOW_BITRATE = 900_000;
const HIGH_SHORT_SIDE = 1080;
const HIGH_BITRATE_AT_1080 = 3_500_000;
// Below this the high rung would be barely sharper than the low one, so a
// small source gets a single rung instead.
const MIN_HIGH_SHORT_SIDE = 600;
// Key frames every 2 s, segments up to 4 s: short enough for quick starts
// and seeks, long enough not to multiply requests.
const KEY_FRAME_INTERVAL_S = 2;
const SEGMENT_TARGET_S = 4;
const POSTER_JPEG_QUALITY = 0.85;

export type EncodedFile = { path: string; blob: Blob };
export type EncodedVideo = { files: EncodedFile[]; aspectRatio: string };

type Rung = { width: number; height: number; bitrate: number };

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

function ladderFor(width: number, height: number): Rung[] {
  const short = Math.min(width, height);
  const sized = (shortSide: number, bitrate: number): Rung => {
    const scale = Math.min(1, shortSide / short);
    return { width: even(width * scale), height: even(height * scale), bitrate };
  };
  const rungs = [sized(LOW_SHORT_SIDE, LOW_BITRATE)];
  if (short >= MIN_HIGH_SHORT_SIDE) {
    const side = Math.min(short, HIGH_SHORT_SIDE);
    const bitrate = Math.round(HIGH_BITRATE_AT_1080 * (side / HIGH_SHORT_SIDE) ** 2);
    rungs.push(sized(side, Math.max(bitrate, 2 * LOW_BITRATE)));
  }
  return rungs;
}

const MIME_BY_EXT: Record<string, string> = {
  m3u8: "application/vnd.apple.mpegurl",
  m4s: "video/iso.segment",
  mp4: "video/mp4",
  jpg: "image/jpeg",
};
export function contentTypeFor(path: string): string {
  return MIME_BY_EXT[path.split(".").pop() ?? ""] ?? "application/octet-stream";
}

// Loaded once per upload rather than per frame. The blob is fetched rather
// than pointed at by an <img>, which would taint the canvas cross-origin.
export async function loadWatermarkLogo(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Couldn't load the watermark logo.");
  return createImageBitmap(await res.blob());
}

export async function encodeVideo(
  file: File,
  watermark: { settings: Pick<WatermarkSettings, "position" | "scale" | "opacity" | "margin">; logo: ImageBitmap } | null,
  { onProgress, signal }: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<EncodedVideo> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("This file has no video in it.");
    // Display size: after rotation, so a phone clip shot upright is portrait.
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const ladder = ladderFor(width, height);

    const files = new Map<string, Blob>();
    const output = new Output({
      format: new HlsOutputFormat({
        segmentFormat: new CmafOutputFormat(),
        // One file per quality, read by byte range: a handful of objects per
        // video in R2 instead of hundreds.
        singleFilePerPlaylist: true,
        targetDuration: SEGMENT_TARGET_S,
      }),
      target: new PathedTarget(MASTER_PLAYLIST, (request) => {
        const path = request.path.replace(/^(\.\/|\/)+/, "");
        return new BufferTarget({
          onFinalize: (buffer) => {
            files.set(path, new Blob([buffer], { type: contentTypeFor(path) }));
          },
        });
      }),
    });

    const poster: { current: Promise<Blob> | null } = { current: null };

    // One canvas per rung. Frames are drawn at the rung's size whatever size
    // they arrive at, so the watermark lands at the right scale in each.
    const makeProcess = (rung: Rung, takePoster: boolean) => {
      const canvas = new OffscreenCanvas(rung.width, rung.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D isn't available in this browser.");
      const rect = watermark
        ? watermarkRect({ width: rung.width, height: rung.height }, watermark.logo, watermark.settings)
        : null;
      return (sample: VideoSample) => {
        ctx.globalAlpha = 1;
        // drawWithFit applies the sample's own rotation, so a phone clip shot
        // vertically lands upright even though its pixels are stored sideways.
        sample.drawWithFit(ctx, { fit: "fill" });
        if (watermark && rect) {
          ctx.globalAlpha = watermark.settings.opacity;
          ctx.drawImage(watermark.logo, rect.x, rect.y, rect.width, rect.height);
        }
        // The first frame, as cards show it before their video starts — so
        // the swap from poster to playback doesn't jump. convertToBlob copies
        // the bitmap synchronously, before the next frame overwrites it.
        if (takePoster && !poster.current) {
          poster.current = canvas.convertToBlob({ type: "image/jpeg", quality: POSTER_JPEG_QUALITY });
        }
        return canvas;
      };
    };

    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      video: ladder.map((rung, i) => ({
        width: rung.width,
        height: rung.height,
        fit: "fill" as const,
        codec: "avc" as const,
        quality: new Quality({ bitrate: rung.bitrate }),
        keyFrameInterval: KEY_FRAME_INTERVAL_S,
        // Rotation is baked into the frames by `process`, so the output must
        // not also carry rotation metadata — it would rotate twice.
        allowTransformationMetadata: false,
        forceTranscode: true,
        process: makeProcess(rung, i === 0),
        processedWidth: rung.width,
        processedHeight: rung.height,
      })),
      audio: { codec: "aac" },
      showWarnings: false,
    });

    // A track dropped for any reason other than our own choice means the
    // output would silently lose its audio (or video) — refuse instead.
    const lost = conversion.discardedTracks.filter((t) => t.reason !== "discarded_by_user");
    if (!conversion.isValid || lost.length > 0) {
      const what = lost.some((t) => t.track.isAudioTrack()) ? "audio" : "video";
      throw new Error(`This browser can't encode the ${what} of this file.`);
    }

    if (onProgress) conversion.onProgress = (p) => onProgress(p);
    const onAbort = () => void conversion.cancel();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }

    if (!files.has(MASTER_PLAYLIST)) throw new Error("Encoding produced no playlist.");
    if (!poster.current) throw new Error("Encoding produced no frames.");
    files.set(POSTER_FILE, await poster.current);

    return {
      files: [...files].map(([path, blob]) => ({ path, blob })),
      aspectRatio: `${width}:${height}`,
    };
  } finally {
    input.dispose();
  }
}
