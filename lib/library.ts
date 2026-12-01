import { db } from "@/lib/kv";
import { MASTER_PLAYLIST, POSTER_FILE, publicUrl, videoPrefix } from "@/lib/r2";

/* What Redis holds per video. Videos live in Cloudflare R2 under
 * `storageKey`; public URLs are derived from it at read time, so moving the
 * bucket to another domain never means rewriting stored entries.
 *
 * Entries without a `storageKey` date from Livepeer Studio, which shut down
 * in December 2026 and deleted every asset. Their title, description and
 * place in the order are still worth keeping, so they stay in the list as
 * "lost" until the admin re-uploads the file onto them.
 */
type StoredVideo = {
  id: string;
  title: string;
  description?: string;
  aspectRatio: string; // "W:H", e.g. "16:9"
  createdAt: number;
  storageKey?: string;
  // Livepeer leftovers, kept only so old entries still parse.
  assetId?: string;
  playbackId?: string;
  hlsUrl?: string;
  posterUrl?: string;
};

export type LibraryVideo = {
  id: string;
  title: string;
  description?: string;
  aspectRatio: string;
  createdAt: number;
  hlsUrl: string | null; // null while the video is lost
  posterUrl?: string;
  lost: boolean;
};

// The key predates the move to R2; renaming it would orphan the library.
const LIBRARY_KEY = "livepeer:library";

async function getStored(): Promise<StoredVideo[]> {
  return (await db().get<StoredVideo[]>(LIBRARY_KEY)) ?? [];
}

function toLibraryVideo(video: StoredVideo): LibraryVideo {
  const base = {
    id: video.id,
    title: video.title,
    description: video.description,
    aspectRatio: video.aspectRatio,
    createdAt: video.createdAt,
  };
  if (!video.storageKey) return { ...base, hlsUrl: null, lost: true };
  return {
    ...base,
    hlsUrl: publicUrl(`${video.storageKey}/${MASTER_PLAYLIST}`),
    posterUrl: publicUrl(`${video.storageKey}/${POSTER_FILE}`),
    lost: false,
  };
}

export async function getLibrary(): Promise<LibraryVideo[]> {
  return (await getStored()).map(toLibraryVideo);
}

export async function getStoredVideo(id: string): Promise<StoredVideo | null> {
  return (await getStored()).find((v) => v.id === id) ?? null;
}

export async function addLibraryVideo(entry: {
  title: string;
  description?: string;
  aspectRatio: string;
  storageId: string;
}): Promise<LibraryVideo> {
  const video: StoredVideo = {
    id: crypto.randomUUID(),
    title: entry.title,
    description: entry.description,
    aspectRatio: entry.aspectRatio,
    storageKey: videoPrefix(entry.storageId),
    createdAt: Date.now(),
  };
  const library = await getStored();
  library.push(video);
  await db().set(LIBRARY_KEY, library);
  return toLibraryVideo(video);
}

/* Puts new media onto an existing entry — how a lost video comes back, and
 * also how a live one gets its file swapped. Title, description, createdAt
 * and position are untouched, so the spiral's order doesn't change. Returns
 * the previous storage key so the caller can clean it up.
 */
export async function replaceLibraryMedia(
  id: string,
  media: { aspectRatio: string; storageId: string },
): Promise<{ video: LibraryVideo; previousKey?: string } | null> {
  const library = await getStored();
  const index = library.findIndex((v) => v.id === id);
  if (index === -1) return null;
  const previous = library[index];
  const next: StoredVideo = {
    id: previous.id,
    title: previous.title,
    description: previous.description,
    createdAt: previous.createdAt,
    aspectRatio: media.aspectRatio,
    storageKey: videoPrefix(media.storageId),
  };
  library[index] = next;
  await db().set(LIBRARY_KEY, library);
  return { video: toLibraryVideo(next), previousKey: previous.storageKey };
}

export async function removeLibraryVideo(
  id: string,
): Promise<StoredVideo | null> {
  const library = await getStored();
  const index = library.findIndex((v) => v.id === id);
  if (index === -1) return null;
  const [removed] = library.splice(index, 1);
  await db().set(LIBRARY_KEY, library);
  return removed;
}

export async function updateLibraryVideo(
  id: string,
  updates: { title?: string; description?: string },
): Promise<LibraryVideo | null> {
  const library = await getStored();
  const video = library.find((v) => v.id === id);
  if (!video) return null;
  if (updates.title !== undefined) video.title = updates.title;
  if (updates.description !== undefined) video.description = updates.description;
  await db().set(LIBRARY_KEY, library);
  return toLibraryVideo(video);
}

export type ResolvedCard = {
  hlsUrl: string;
  posterUrl?: string;
  aspectRatio: string;
  title: string;
  description?: string;
};

// What the carousel actually needs: the playable library once each, in upload
// order. Lost entries are skipped — a card with nothing behind it would be a
// hole in the spiral. No padding — the spiral loops it on its own (see
// SpiralCarousel's assignMedia), which is the only way to guarantee a clip
// doesn't come back until every other one has been shown. Padding it here,
// and then having the phone cut the padded list short, is what put repeats
// four cards apart.
export async function resolveCards(): Promise<ResolvedCard[]> {
  const library = await getLibrary();
  return library.flatMap((video) =>
    video.hlsUrl
      ? [
          {
            hlsUrl: video.hlsUrl,
            posterUrl: video.posterUrl,
            aspectRatio: video.aspectRatio,
            title: video.title,
            description: video.description,
          },
        ]
      : [],
  );
}
