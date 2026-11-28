import { issueInvoice, markPaid, markUnpaid, voidInvoice } from "@/lib/invoices";

// Moves an invoice along draft → issued → paid, or to void. Each step has its
// own rules in lib/invoices.ts; the response carries the project too when its
// "paid so far" changed.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json().catch(() => null);

  const run = async () => {
    switch (body?.action) {
      case "issue": {
        const r = await issueInvoice(id);
        return r.ok ? { ...r, value: { invoice: r.value, project: null } } : r;
      }
      case "void": {
        const r = await voidInvoice(id);
        return r.ok ? { ...r, value: { invoice: r.value, project: null } } : r;
      }
      case "mark_paid":
        return markPaid(id);
      case "mark_unpaid":
        return markUnpaid(id);
      default:
        return null;
    }
  };

  const result = await run();
  if (!result) return Response.json({ error: "Unknown action" }, { status: 400 });
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json(result.value);
}
