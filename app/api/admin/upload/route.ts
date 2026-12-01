import type { NextRequest } from "next/server";
import { MASTER_PLAYLIST, POSTER_FILE, deletePrefix, presignPut, videoPrefix } from "@/lib/r2";
import { isStorageId, isUploadPath } from "@/lib/upload-validation";

const MAX_FILES = 40;

/* The browser encodes the video to HLS itself (see lib/encode-video), then
 * asks here for one signed PUT URL per file it produced. The bytes go
 * straight from the browser to R2; this app only hands out the URLs, all
 * under a fresh folder nobody else writes to.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const paths: unknown = body?.paths;
  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    paths.length > MAX_FILES ||
    !paths.every(isUploadPath) ||
    new Set(paths).size !== paths.length ||
    !paths.includes(MASTER_PLAYLIST) ||
    !paths.includes(POSTER_FILE)
  ) {
    return Response.json({ error: "Invalid file list" }, { status: 400 });
  }

  const storageId = crypto.randomUUID();
  const prefix = videoPrefix(storageId);
  try {
    const urls = await Promise.all(
      (paths as string[]).map(async (path) => ({
        path,
        url: await presignPut(`${prefix}/${path}`),
      })),
    );
    return Response.json({ storageId, uploads: urls });
  } catch (err) {
    console.error("Failed to sign R2 uploads", err);
    return Response.json(
      { error: "Video storage isn't configured." },
      { status: 502 },
    );
  }
}

// A cancelled or failed upload: whatever part of it reached R2 goes.
export async function DELETE(request: NextRequest) {
  const storageId = request.nextUrl.searchParams.get("storageId");
  if (!isStorageId(storageId)) {
    return Response.json({ error: "storageId required" }, { status: 400 });
  }
  await deletePrefix(videoPrefix(storageId)).catch((err) =>
    console.error("Failed to clean up cancelled upload", err),
  );
  return Response.json({ ok: true });
}
