import { checkInvoiceRefs, deleteDraft, getInvoice, parseInvoice, updateDraft } from "@/lib/invoices";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const parsed = parseInvoice(await request.json().catch(() => null), true);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });

  // A project is checked against the client it will end up with, which may
  // be the one already on the draft.
  const current = await getInvoice(id);
  if (!current) return Response.json({ error: "Not found" }, { status: 404 });
  const refError = await checkInvoiceRefs(
    parsed.value.clientId ?? current.clientId,
    parsed.value.projectId === undefined ? current.projectId : parsed.value.projectId,
  );
  if (refError) return Response.json({ error: refError }, { status: 400 });

  const result = await updateDraft(id, parsed.value);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ invoice: result.value });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const result = await deleteDraft(id);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
