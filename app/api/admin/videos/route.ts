import { addLibraryVideo, getLibrary } from "@/lib/library";
import { MASTER_PLAYLIST, objectExists, videoPrefix } from "@/lib/r2";
import { isAspectRatio, isStorageId } from "@/lib/upload-validation";

export async function GET() {
  const library = await getLibrary();
  return Response.json({ library });
}

// Called once every file of an upload has reached R2 — this is what actually
// adds the video to the library.
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const { title, description, aspectRatio, storageId } = body ?? {};
  if (
    typeof title !== "string" ||
    !title.trim() ||
    !isAspectRatio(aspectRatio) ||
    !isStorageId(storageId) ||
    (description !== undefined && typeof description !== "string")
  ) {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }

  // The playlist is the last file the client sends, so its presence means
  // the upload went through rather than just that one was started.
  if (!(await objectExists(`${videoPrefix(storageId)}/${MASTER_PLAYLIST}`))) {
    return Response.json({ error: "Upload incomplete" }, { status: 409 });
  }

  const video = await addLibraryVideo({
    title: title.trim(),
    description: description?.trim() || undefined,
    aspectRatio,
    storageId,
  });
  return Response.json({ video });
}
