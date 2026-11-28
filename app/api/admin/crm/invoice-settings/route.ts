import { getInvoiceSettings, parseInvoiceSettings, saveInvoiceSettings } from "@/lib/invoices";

export async function GET() {
  return Response.json({ settings: await getInvoiceSettings() });
}

export async function PUT(request: Request) {
  const parsed = parseInvoiceSettings(await request.json().catch(() => null));
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  // The stored logo wins: it's written by the logo route alone.
  const current = await getInvoiceSettings();
  const settings = await saveInvoiceSettings({ ...parsed.value, logo: current.logo });
  return Response.json({ settings });
}
