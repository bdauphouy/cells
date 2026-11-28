import { put } from "@vercel/blob";
import { getInvoiceSettings, saveInvoiceSettings } from "@/lib/invoices";

const MAX_BYTES = 2 * 1024 * 1024;
// SVG is left out, as for the watermark: it's a script-capable format on a
// public URL.
const ACCEPTED_TYPES = new Set(["image/png", "image/webp", "image/jpeg"]);

// Like the watermark logo, an upload replaces the stored one immediately.
// Unlike it, the old blob is never deleted: issued invoices froze its URL into
// their copy of the settings and must keep printing it.
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return Response.json({ error: "No file received." }, { status: 400 });
  }
  if (!ACCEPTED_TYPES.has(file.type)) {
    return Response.json({ error: "The logo must be a PNG, JPEG or WebP." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return Response.json({ error: "The logo must be under 2MB." }, { status: 400 });
  }

  const basename = file.name.split(/[\\/]/).pop()?.replace(/[^\w.\- ]+/g, "") || "logo.png";
  let blob;
  try {
    blob = await put(`invoices/logo/${crypto.randomUUID()}/${basename}`, file, {
      access: "public",
    });
  } catch (err) {
    console.error("Failed to upload invoice logo to blob storage", err);
    return Response.json({ error: "Couldn't upload the logo." }, { status: 502 });
  }

  const logo = { url: blob.url, filename: file.name };
  const settings = await getInvoiceSettings();
  await saveInvoiceSettings({ ...settings, logo });
  return Response.json({ logo });
}

export async function DELETE() {
  const settings = await getInvoiceSettings();
  await saveInvoiceSettings({ ...settings, logo: null });
  return Response.json({ logo: null });
}
