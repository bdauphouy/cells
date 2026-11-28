"use client";

import { useState, type ReactNode } from "react";
import { ExternalLink, Plus, Trash2, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  CURRENCIES,
  balanceCents,
  centsToInput,
  formatMoney,
  parseMoney,
  type Client,
  type Currency,
  type Project,
} from "@/lib/crm-model";
import {
  TAX_MODES,
  TAX_MODE_LABELS,
  addDays,
  invoiceTotals,
  type Invoice,
  type InvoiceInput,
  type InvoiceSettings,
  type TaxMode,
} from "@/lib/invoice-model";
import { cn } from "@/lib/utils";
import { NativeSelect, formatDue, todayIso } from "./fields";
import { InvoiceStatusPill, isOverdue } from "./invoice-fields";

export type InvoiceDraft =
  | { mode: "edit"; invoice: Invoice }
  | { mode: "new"; clientId?: string; project?: Project };

type Props = {
  readOnly?: boolean;
  draft: InvoiceDraft | null;
  clients: Client[];
  projects: Project[];
  settings: InvoiceSettings;
  defaultCurrency: Currency;
  onClose: () => void;
  // `project` is set when marking paid changed the project's "paid so far".
  onSaved: (invoice: Invoice, project?: Project | null) => void;
  onDeleted: (id: string) => void;
};

export const invoiceUrl = (id: string) => `/admin/invoices/${id}`;

export default function InvoiceDialog({ draft, onClose, ...rest }: Props) {
  const existing = draft?.mode === "edit" ? draft.invoice : null;
  // Keyed on the status too, so issuing a draft swaps the form for the
  // issued view in place.
  const key = existing ? `${existing.id}:${existing.status}` : draft ? "new" : "";
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        {draft &&
          (existing && existing.status !== "draft" ? (
            <IssuedInvoice key={key} invoice={existing} onClose={onClose} {...rest} />
          ) : (
            <DraftForm key={key} draft={draft} onClose={onClose} {...rest} />
          ))}
      </DialogContent>
    </Dialog>
  );
}

type LineDraft = { id: string; description: string; quantity: string; unitPrice: string };

const newLine = (description = "", unitPriceCents = 0): LineDraft => ({
  id: crypto.randomUUID(),
  description,
  quantity: "1",
  unitPrice: centsToInput(unitPriceCents),
});

// What a project bills by default: what's still owed on it, or its full
// price once nothing is.
const projectLine = (p: Project) => newLine(p.title, balanceCents(p) || p.priceCents);

const parseQuantity = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

function DraftForm({
  draft,
  readOnly = false,
  clients,
  projects,
  settings,
  defaultCurrency,
  onClose,
  onSaved,
  onDeleted,
}: Omit<Props, "draft"> & { draft: InvoiceDraft }) {
  const existing = draft.mode === "edit" ? draft.invoice : null;
  const preset = draft.mode === "new" ? draft.project : undefined;
  const today = todayIso();

  const [clientId, setClientId] = useState(
    existing?.clientId ??
      preset?.clientId ??
      (draft.mode === "new" ? draft.clientId : undefined) ??
      clients[0]?.id ??
      "",
  );
  const [projectId, setProjectId] = useState(existing?.projectId ?? preset?.id ?? "");
  const [issueDate, setIssueDate] = useState(existing?.issueDate ?? today);
  const [dueDate, setDueDate] = useState(
    existing ? (existing.dueDate ?? "") : addDays(today, settings.paymentTermsDays),
  );
  const [currency, setCurrency] = useState<Currency>(
    existing?.currency ?? preset?.currency ?? defaultCurrency,
  );
  const [tax, setTax] = useState<TaxMode>(existing?.tax ?? settings.defaultTax);
  const [lines, setLines] = useState<LineDraft[]>(
    existing
      ? existing.lines.map((l) => ({
          id: l.id,
          description: l.description,
          quantity: String(l.quantity),
          unitPrice: centsToInput(l.unitPriceCents),
        }))
      : [preset ? projectLine(preset) : newLine()],
  );
  const [discount, setDiscount] = useState(centsToInput(existing?.discountCents ?? 0));
  const [notes, setNotes] = useState(existing?.notes ?? "");
  // Set once a new invoice's first save created it, so a retry (say, after
  // issuing failed) updates that draft instead of creating another.
  const [savedId, setSavedId] = useState<string | null>(null);
  const draftId = existing?.id ?? savedId;
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"issue" | "delete" | null>(null);
  const [error, setError] = useState("");

  const theirProjects = projects.filter((p) => p.clientId === clientId);
  const parsedLines = lines.map((l) => ({
    id: l.id,
    description: l.description.trim(),
    quantity: parseQuantity(l.quantity),
    unitPriceCents: parseMoney(l.unitPrice),
  }));
  const discountCents = parseMoney(discount);
  const valid =
    !!clientId &&
    !!issueDate &&
    discountCents !== null &&
    parsedLines.every((l) => l.quantity !== null && l.unitPriceCents !== null) &&
    (!dueDate || dueDate >= issueDate);
  const totals = valid
    ? invoiceTotals({
        lines: parsedLines as Invoice["lines"],
        discountCents: discountCents!,
        tax,
      })
    : null;
  const canIssue =
    valid && !!totals && totals.total > 0 && parsedLines.some((l) => l.description);

  const pickProject = (id: string) => {
    setProjectId(id);
    const project = projects.find((p) => p.id === id);
    // Fill an untouched invoice from the project; never overwrite typed lines.
    if (project && lines.every((l) => !l.description.trim())) {
      setLines([projectLine(project)]);
      setCurrency(project.currency);
    }
  };

  const pickClient = (id: string) => {
    setClientId(id);
    if (!projects.some((p) => p.id === projectId && p.clientId === id)) setProjectId("");
  };

  const updateLine = (id: string, patch: Partial<LineDraft>) =>
    setLines((list) => list.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  // Saves the draft and returns it, or null with the error shown.
  const save = async (): Promise<Invoice | null> => {
    const body: InvoiceInput = {
      clientId,
      projectId: projectId || null,
      issueDate,
      dueDate: dueDate || null,
      currency,
      tax,
      lines: parsedLines
        .filter((l) => l.description || l.unitPriceCents)
        .map((l) => ({ ...l, quantity: l.quantity!, unitPriceCents: l.unitPriceCents! })),
      discountCents: discountCents!,
      notes,
    };
    const res = await fetch(
      draftId ? `/api/admin/crm/invoices/${draftId}` : "/api/admin/crm/invoices",
      {
        method: draftId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? `Request failed (${res.status})`);
      return null;
    }
    setSavedId(data.invoice.id);
    onSaved(data.invoice);
    return data.invoice;
  };

  const run = async (action: "save" | "issue" | "preview") => {
    if (!valid || busy) return;
    if (action === "issue" && confirm !== "issue") {
      setConfirm("issue");
      return;
    }
    // Opened before the request so the browser treats it as the click's
    // own pop-up rather than blocking it.
    const preview = action === "preview" ? window.open("", "_blank") : null;
    setBusy(true);
    setError("");
    try {
      const saved = await save();
      if (!saved) {
        preview?.close();
        return;
      }
      if (action === "preview") {
        // Blocked pop-up: open it here instead.
        (preview ?? window).location.assign(invoiceUrl(saved.id));
        onClose();
        return;
      }
      if (action === "save") {
        onClose();
        return;
      }
      const res = await fetch(`/api/admin/crm/invoices/${saved.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "issue" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? `Couldn't issue the invoice (${res.status})`);
        return;
      }
      // The parent reopens it as an issued invoice.
      onSaved(data.invoice);
    } catch (e) {
      preview?.close();
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const remove = async () => {
    if (!existing) return;
    if (confirm !== "delete") {
      setConfirm("delete");
      return;
    }
    setBusy(true);
    const res = await fetch(`/api/admin/crm/invoices/${existing.id}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? `Delete failed (${res.status})`);
      setBusy(false);
      setConfirm(null);
      return;
    }
    onDeleted(existing.id);
    onClose();
  };

  if (!clients.length) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>New invoice</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Add a client first: an invoice is always made out to one.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        run("save");
      }}
    >
      <DialogHeader>
        <DialogTitle>{existing ? "Draft invoice" : "New invoice"}</DialogTitle>
        <DialogDescription>
          A draft has no number yet and can still change. Issuing it gives it the next number and
          locks it.
        </DialogDescription>
      </DialogHeader>

      <fieldset disabled={readOnly} className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-client">Client</Label>
            <NativeSelect
              id="invoice-client"
              value={clientId}
              onChange={(e) => pickClient(e.target.value)}
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-project">Project</Label>
            <NativeSelect
              id="invoice-project"
              value={projectId}
              onChange={(e) => pickProject(e.target.value)}
            >
              <option value="">None</option>
              {theirProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        {(() => {
          const client = clients.find((c) => c.id === clientId);
          return client && !client.address && !client.taxId ? (
            <p className="-mt-1 text-xs text-muted-foreground">
              {client.name} has no RTN or billing address yet. Add them from the Clients view to
              print them on the invoice.
            </p>
          ) : null;
        })()}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-issue">Issue date</Label>
            <Input
              id="invoice-issue"
              type="date"
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-due">Due date</Label>
            <Input
              id="invoice-due"
              type="date"
              value={dueDate}
              min={issueDate}
              onChange={(e) => setDueDate(e.target.value)}
              aria-invalid={!!dueDate && dueDate < issueDate}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-currency">Currency</Label>
            <NativeSelect
              id="invoice-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as Currency)}
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-tax">Tax</Label>
            <NativeSelect
              id="invoice-tax"
              value={tax}
              onChange={(e) => setTax(e.target.value as TaxMode)}
            >
              {TAX_MODES.map((m) => (
                <option key={m} value={m}>
                  {TAX_MODE_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        <div className="grid gap-2">
          <div className="hidden grid-cols-[1fr_4.5rem_7rem_2rem] gap-2 text-xs text-muted-foreground sm:grid">
            <span>Description</span>
            <span>Qty</span>
            <span>Unit price</span>
            <span />
          </div>
          {lines.map((l, i) => {
            const parsed = parsedLines[i];
            return (
              <div
                key={l.id}
                className="grid grid-cols-[4.5rem_1fr_2rem] gap-2 rounded-lg bg-muted/40 p-2 sm:grid-cols-[1fr_4.5rem_7rem_2rem] sm:bg-transparent sm:p-0"
              >
                <Textarea
                  value={l.description}
                  onChange={(e) => updateLine(l.id, { description: e.target.value })}
                  placeholder="e.g. Editing of 3 reels (30 s)"
                  aria-label={`Line ${i + 1} description`}
                  className="col-span-3 min-h-8 py-1.5 sm:col-span-1"
                  rows={1}
                />
                <Input
                  inputMode="decimal"
                  value={l.quantity}
                  onChange={(e) => updateLine(l.id, { quantity: e.target.value })}
                  aria-label={`Line ${i + 1} quantity`}
                  aria-invalid={parsed.quantity === null}
                />
                <Input
                  inputMode="decimal"
                  value={l.unitPrice}
                  onChange={(e) => updateLine(l.id, { unitPrice: e.target.value })}
                  placeholder="0"
                  aria-label={`Line ${i + 1} unit price`}
                  aria-invalid={parsed.unitPriceCents === null}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove line ${i + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((list) => list.filter((x) => x.id !== l.id))}
                >
                  <X />
                </Button>
              </div>
            );
          })}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="justify-self-start"
            onClick={() => setLines((list) => [...list, newLine()])}
          >
            <Plus />
            Add a line
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_15rem]">
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-notes">Note on the invoice</Label>
            <Textarea
              id="invoice-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Printed under “Observaciones”: deliverables, deposit, PO number…"
              className="min-h-20"
            />
          </div>
          <div className="grid content-start gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="invoice-discount">Discount</Label>
              <Input
                id="invoice-discount"
                inputMode="decimal"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                placeholder="0"
                aria-invalid={discountCents === null}
              />
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm tabular-nums">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="text-right">{totals ? formatMoney(totals.subtotal, currency) : "—"}</dd>
              {!!totals?.discount && (
                <>
                  <dt className="text-muted-foreground">Discount</dt>
                  <dd className="text-right">−{formatMoney(totals.discount, currency)}</dd>
                </>
              )}
              {!!totals && (tax === "isv15" || tax === "isv18") && (
                <>
                  <dt className="text-muted-foreground">ISV</dt>
                  <dd className="text-right">
                    {formatMoney(totals.isv15 + totals.isv18, currency)}
                  </dd>
                </>
              )}
              <dt className="font-medium">Total</dt>
              <dd className="text-right font-medium">
                {totals ? formatMoney(totals.total, currency) : "—"}
              </dd>
            </dl>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </fieldset>

      {readOnly ? (
        <DialogFooter>
          {existing && (
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={invoiceUrl(existing.id)} target="_blank" rel="noreferrer" />}
            >
              <ExternalLink />
              Preview
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      ) : (
        <DialogFooter className="sm:justify-between">
          {existing ? (
            <Button
              type="button"
              variant="destructive"
              onClick={remove}
              disabled={busy}
              onBlur={() => setConfirm(null)}
            >
              <Trash2 />
              {confirm === "delete" ? "Click again to delete" : "Delete draft"}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              disabled={!valid || busy}
              onClick={() => run("preview")}
            >
              <ExternalLink />
              Preview
            </Button>
            <Button type="submit" variant="outline" disabled={!valid || busy}>
              Save draft
            </Button>
            <Button
              type="button"
              disabled={!canIssue || busy}
              onClick={() => run("issue")}
              onBlur={() => setConfirm((c) => (c === "issue" ? null : c))}
            >
              {busy ? "Saving…" : confirm === "issue" ? "Click again to issue" : "Issue invoice"}
            </Button>
          </div>
        </DialogFooter>
      )}
    </form>
  );
}

function IssuedInvoice({
  invoice,
  readOnly = false,
  clients,
  projects,
  onClose,
  onSaved,
}: Omit<Props, "draft"> & { invoice: Invoice }) {
  const [busy, setBusy] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [error, setError] = useState("");

  const total = invoiceTotals(invoice).total;
  const clientName =
    invoice.customer?.name ?? clients.find((c) => c.id === invoice.clientId)?.name ?? "—";
  const project = invoice.projectId ? projects.find((p) => p.id === invoice.projectId) : null;
  const overdue = isOverdue(invoice);
  // What marking it paid will add to the project, mirroring lib/invoices.ts.
  const willRecord = project ? Math.min(total, balanceCents(project)) : 0;

  const act = async (action: "mark_paid" | "mark_unpaid" | "void") => {
    if (action === "void" && !confirmVoid) {
      setConfirmVoid(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/crm/invoices/${invoice.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      onSaved(data.invoice, data.project);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setConfirmVoid(false);
    }
  };

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle className="tabular-nums">Factura {invoice.number}</DialogTitle>
        <DialogDescription>
          Issued invoices can&apos;t be edited. If something is wrong, void it and issue a new
          one.
        </DialogDescription>
      </DialogHeader>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg bg-muted/40 p-4 text-sm sm:grid-cols-3">
        <Item label="Client">{clientName}</Item>
        <Item label="Project">{project?.title ?? "—"}</Item>
        <Item label="Status">
          <InvoiceStatusPill status={invoice.status} overdue={overdue} />
        </Item>
        <Item label="Issued">{formatDue(invoice.issueDate)}</Item>
        <Item label="Due">
          <span className={cn(overdue && "text-destructive")}>
            {invoice.dueDate ? formatDue(invoice.dueDate) : "—"}
          </span>
        </Item>
        <Item label="Total">
          <span className="font-medium tabular-nums">{formatMoney(total, invoice.currency)}</span>
        </Item>
      </dl>

      {!readOnly && invoice.status === "issued" && project && (
        <p className="text-xs text-muted-foreground">
          {willRecord
            ? `Marking it paid also adds ${formatMoney(willRecord, invoice.currency)} to “${project.title}” as paid.`
            : `“${project.title}” is already fully paid, so marking this paid won't change it.`}
        </p>
      )}
      {invoice.status === "paid" && invoice.recordedCents > 0 && project && (
        <p className="text-xs text-muted-foreground">
          Counted as {formatMoney(invoice.recordedCents, invoice.currency)} paid on “{project.title}
          ”.
        </p>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <DialogFooter className="sm:justify-between">
        {!readOnly && invoice.status === "issued" ? (
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => act("void")}
            onBlur={() => setConfirmVoid(false)}
          >
            {confirmVoid ? "Click again to void" : "Void"}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button
            variant="outline"
            nativeButton={false}
            render={<a href={invoiceUrl(invoice.id)} target="_blank" rel="noreferrer" />}
          >
            <ExternalLink />
            Open invoice
          </Button>
          {!readOnly && invoice.status === "issued" && (
            <Button disabled={busy} onClick={() => act("mark_paid")}>
              Mark as paid
            </Button>
          )}
          {!readOnly && invoice.status === "paid" && (
            <Button variant="outline" disabled={busy} onClick={() => act("mark_unpaid")}>
              Mark as unpaid
            </Button>
          )}
          {(readOnly || invoice.status === "void") && (
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </DialogFooter>
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate">{children}</dd>
    </div>
  );
}
