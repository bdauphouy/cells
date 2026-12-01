import {
  removeLibraryVideo,
  replaceLibraryMedia,
  updateLibraryVideo,
} from "@/lib/library";
import { MASTER_PLAYLIST, deletePrefix, objectExists, videoPrefix } from "@/lib/r2";
import { isAspectRatio, isStorageId } from "@/lib/upload-validation";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const { title, description } = body ?? {};
  if (
    (title !== undefined && (typeof title !== "string" || !title.trim())) ||
    (description !== undefined && typeof description !== "string")
  ) {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }

  const video = await updateLibraryVideo(id, {
    title: typeof title === "string" ? title.trim() : undefined,
    description: typeof description === "string" ? description.trim() : undefined,
  });
  if (!video) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  return Response.json({ video });
}

// New media for an existing entry (a re-upload), keeping its title,
// description and place in the order.
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const { aspectRatio, storageId } = body ?? {};
  if (!isAspectRatio(aspectRatio) || !isStorageId(storageId)) {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  if (!(await objectExists(`${videoPrefix(storageId)}/${MASTER_PLAYLIST}`))) {
    return Response.json({ error: "Upload incomplete" }, { status: 409 });
  }

  const result = await replaceLibraryMedia(id, { aspectRatio, storageId });
  if (!result) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  if (result.previousKey) {
    await deletePrefix(result.previousKey).catch((err) =>
      console.error("Failed to delete replaced video files", err),
    );
  }
  return Response.json({ video: result.video });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const removed = await removeLibraryVideo(id);
  if (!removed) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  // Best-effort: the library entry is already gone either way, so a storage
  // hiccup here shouldn't block the admin from seeing it disappear.
  if (removed.storageKey) {
    await deletePrefix(removed.storageKey).catch((err) =>
      console.error("Failed to delete video files", err),
    );
  }

  return Response.json({ ok: true });
}
