import { checkInvoiceRefs, createInvoice, parseInvoice } from "@/lib/invoices";
import type { InvoiceInput } from "@/lib/invoice-model";

export async function POST(request: Request) {
  const parsed = parseInvoice(await request.json().catch(() => null), false);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  const refError = await checkInvoiceRefs(parsed.value.clientId, parsed.value.projectId);
  if (refError) return Response.json({ error: refError }, { status: 400 });
  const invoice = await createInvoice(parsed.value as InvoiceInput);
  return Response.json({ invoice });
}
