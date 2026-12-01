// Shared by the upload and library routes: what a client may send back about
// a finished upload. Kept strict because these values end up as R2 keys and
// in the public carousel.

// The two files every uploaded video folder must have; the rest are named by
// the HLS muxer.
export const MASTER_PLAYLIST = "master.m3u8";
export const POSTER_FILE = "poster.jpg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isStorageId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function isAspectRatio(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{0,4}:[1-9]\d{0,4}$/.test(value);
}

// File names inside one video's folder, as the HLS muxer writes them
// ("master.m3u8", "playlist-1.m3u8", "segments-1.m4s", …). One level deep
// at most, no dot-segments.
export function isUploadPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 120 &&
    /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)?$/.test(value)
  );
}
