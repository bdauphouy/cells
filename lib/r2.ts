import { AwsClient } from "aws4fetch";

/* Cloudflare R2, through its S3-compatible API. Videos are stored as plain
 * HLS (playlists + segments + a poster) under one prefix per video, and the
 * site reads them straight from the bucket's public URL. Nothing here is on
 * the hot path for visitors: this module only signs uploads and cleans up.
 *
 * R2_PUBLIC_URL is the bucket's public origin — the r2.dev address, or a
 * custom domain once one is attached. The library stores keys, not URLs, so
 * switching between the two is a matter of changing this variable.
 */

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

let _client: AwsClient | null = null;
function client(): AwsClient {
  if (!_client) {
    _client = new AwsClient({
      accessKeyId: env("R2_ACCESS_KEY_ID"),
      secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
      service: "s3",
      region: "auto",
    });
  }
  return _client;
}

function bucketUrl(): string {
  return `https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com/${env("R2_BUCKET")}`;
}

export function publicUrl(key: string): string {
  return `${env("R2_PUBLIC_URL").replace(/\/+$/, "")}/${key}`;
}

// Where every file of one video lives. The id is a fresh UUID minted by the
// upload route, so a prefix is never shared between two videos.
export function videoPrefix(videoId: string): string {
  return `videos/${videoId}`;
}

export { MASTER_PLAYLIST, POSTER_FILE } from "@/lib/upload-validation";

/* A PUT URL the browser can send one file to directly, without the bytes
 * going through this app. Only the URL is signed (no headers), so the browser
 * is free to set Content-Type on its request and R2 stores it as given.
 */
export async function presignPut(key: string, expiresInS = 3600): Promise<string> {
  const url = new URL(`${bucketUrl()}/${key}`);
  url.searchParams.set("X-Amz-Expires", String(expiresInS));
  const signed = await client().sign(new Request(url, { method: "PUT" }), {
    aws: { signQuery: true },
  });
  return signed.url;
}

export async function objectExists(key: string): Promise<boolean> {
  const res = await client().fetch(`${bucketUrl()}/${key}`, { method: "HEAD" });
  return res.ok;
}

// Deletes everything under a prefix. Best-effort by design: callers use it to
// clean up after a delete or a cancelled upload, where a leftover object only
// costs a little storage and must not block the admin.
export async function deletePrefix(prefix: string): Promise<void> {
  const base = bucketUrl();
  const normalized = prefix.endsWith("/") ? prefix : `${prefix}/`;
  let token: string | undefined;
  do {
    const list = new URL(base);
    list.searchParams.set("list-type", "2");
    list.searchParams.set("prefix", normalized);
    if (token) list.searchParams.set("continuation-token", token);
    const res = await client().fetch(list.toString());
    if (!res.ok) throw new Error(`R2 list failed: ${res.status}`);
    const xml = await res.text();
    const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => decodeXml(m[1]));
    await Promise.all(
      keys.map((key) =>
        client().fetch(`${base}/${key.split("/").map(encodeURIComponent).join("/")}`, {
          method: "DELETE",
        }),
      ),
    );
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
      ? xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1]
      : undefined;
    if (token) token = decodeXml(token);
  } while (token);
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
