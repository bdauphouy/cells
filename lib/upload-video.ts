import { contentTypeFor, type EncodedFile } from "@/lib/encode-video";
import { MASTER_PLAYLIST } from "@/lib/upload-validation";

/* Browser-only. Sends an encoded video's files straight to R2 through signed
 * PUT URLs minted by /api/admin/upload — the bytes never pass through this
 * app. Returns the storage id the library entry is then created against.
 *
 * The master playlist goes last: the library route checks for it before
 * accepting the video, so an upload that died halfway can't be saved as one
 * that plays.
 */

const PARALLEL_PUTS = 3;

export class UploadError extends Error {
  constructor(
    message: string,
    // Set once R2 has a folder for this upload, so a failure or cancel can
    // clean up what already reached it.
    readonly storageId?: string,
  ) {
    super(message);
  }
}

function put(
  url: string,
  file: EncodedFile,
  onBytes: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // XHR rather than fetch: fetch still has no upload progress.
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentTypeFor(file.path));
    xhr.upload.onprogress = (e) => onBytes(e.loaded);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Storage refused ${file.path} (${xhr.status}).`));
    xhr.onerror = () => reject(new Error("Network error while uploading."));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file.blob);
  });
}

export async function uploadVideoFiles(
  files: EncodedFile[],
  { onProgress, signal }: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const res = await fetch("/api/admin/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paths: files.map((f) => f.path) }),
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new UploadError(body?.error ?? "Couldn't start the upload.");
  }
  const { storageId, uploads } = (await res.json()) as {
    storageId: string;
    uploads: { path: string; url: string }[];
  };
  const urlFor = new Map(uploads.map((u) => [u.path, u.url]));

  const total = files.reduce((sum, f) => sum + f.blob.size, 0) || 1;
  const loaded = new Map<string, number>();
  const report = () =>
    onProgress?.([...loaded.values()].reduce((a, b) => a + b, 0) / total);
  const send = (file: EncodedFile) =>
    put(
      urlFor.get(file.path)!,
      file,
      (bytes) => {
        loaded.set(file.path, bytes);
        report();
      },
      signal,
    ).then(() => {
      loaded.set(file.path, file.blob.size);
      report();
    });

  try {
    const queue = files.filter((f) => f.path !== MASTER_PLAYLIST);
    const workers = Array.from({ length: Math.min(PARALLEL_PUTS, queue.length) }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) await send(file);
    });
    await Promise.all(workers);
    await send(files.find((f) => f.path === MASTER_PLAYLIST)!);
  } catch (err) {
    throw new UploadError(
      err instanceof Error ? err.message : "Upload failed.",
      storageId,
    );
  }
  return storageId;
}
