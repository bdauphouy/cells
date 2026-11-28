import { db } from "@/lib/kv";
import { CURRENCIES, type Currency, type Project } from "@/lib/crm-model";
import { getClient, getProject, updateProject } from "@/lib/crm";
import {
  DEFAULT_INVOICE_SETTINGS,
  TAX_MODES,
  formatInvoiceNumber,
  invoiceTotals,
  type Invoice,
  type InvoiceInput,
  type InvoiceLine,
  type InvoiceSettings,
  type TaxMode,
} from "@/lib/invoice-model";

const INVOICES_KEY = "crm:invoices";
const SETTINGS_KEY = "crm:invoice-settings";
// One running counter rather than one per year: the SAR numbers invoices
// continuously within the range a CAI authorizes.
const SEQ_KEY = "crm:invoice-seq";
const issueLockKey = (id: string) => `crm:invoice-issue-lock:${id}`;

// ---- Settings ----

export async function getInvoiceSettings(): Promise<InvoiceSettings> {
  const stored = await db().get<Partial<InvoiceSettings>>(SETTINGS_KEY);
  // Spread over the defaults so fields added later backfill on their own.
  return { ...DEFAULT_INVOICE_SETTINGS, ...stored };
}

export async function saveInvoiceSettings(next: InvoiceSettings) {
  await db().set(SETTINGS_KEY, next);
  return next;
}

// ---- Invoices ----

export async function getInvoices(): Promise<Invoice[]> {
  const all = await db().hgetall<Record<string, Invoice>>(INVOICES_KEY);
  return Object.values(all ?? {}).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getInvoice(id: string) {
  return db().hget<Invoice>(INVOICES_KEY, id);
}

async function put(invoice: Invoice) {
  await db().hset(INVOICES_KEY, { [invoice.id]: invoice });
  return invoice;
}

export async function createInvoice(input: InvoiceInput): Promise<Invoice> {
  const now = Date.now();
  return put({
    ...input,
    id: crypto.randomUUID(),
    status: "draft",
    number: null,
    seq: null,
    issuer: null,
    customer: null,
    recordedCents: 0,
    issuedAt: null,
    paidAt: null,
    voidedAt: null,
    createdAt: now,
    updatedAt: now,
  });
}

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false, status, error }) as const;

// Only drafts change: once issued, what the client received is fixed.
export async function updateDraft(
  id: string,
  patch: Partial<InvoiceInput>,
): Promise<Result<Invoice>> {
  const current = await getInvoice(id);
  if (!current) return fail(404, "Not found");
  if (current.status !== "draft") return fail(409, "An issued invoice can't be edited.");
  return { ok: true, value: await put({ ...current, ...patch, updatedAt: Date.now() }) };
}

export async function deleteDraft(id: string): Promise<Result<null>> {
  const current = await getInvoice(id);
  if (!current) return fail(404, "Not found");
  if (current.status !== "draft") {
    return fail(409, "An issued invoice keeps its number. Void it instead.");
  }
  await db().hdel(INVOICES_KEY, id);
  return { ok: true, value: null };
}

export async function issueInvoice(id: string): Promise<Result<Invoice>> {
  // Two clicks in a row mustn't burn two numbers on one invoice.
  const locked = await db().set(issueLockKey(id), 1, { nx: true, ex: 15 });
  if (!locked) return fail(409, "This invoice is already being issued.");
  try {
    const current = await getInvoice(id);
    if (!current) return fail(404, "Not found");
    if (current.status !== "draft") return fail(409, "This invoice was already issued.");
    if (!current.lines.some((l) => l.description.trim())) {
      return fail(400, "Add at least one line before issuing.");
    }
    if (invoiceTotals(current).total <= 0) return fail(400, "The total must be above zero.");

    const client = await getClient(current.clientId);
    if (!client) return fail(400, "This invoice's client no longer exists.");

    const settings = await getInvoiceSettings();
    if (settings.cai && settings.caiDeadline && current.issueDate > settings.caiDeadline) {
      return fail(400, "The CAI's issuing deadline has passed. Update it in Invoice settings.");
    }

    let seq = await db().incr(SEQ_KEY);
    // The first number of a newly authorized range moves the counter up to it.
    if (settings.cai && settings.rangeStart && seq < settings.rangeStart) {
      seq = settings.rangeStart;
      await db().set(SEQ_KEY, seq);
    }
    if (settings.cai && settings.rangeEnd && seq > settings.rangeEnd) {
      await db().decr(SEQ_KEY);
      return fail(400, "The CAI's authorized range is used up. Enter the new one in Invoice settings.");
    }

    const now = Date.now();
    return {
      ok: true,
      value: await put({
        ...current,
        status: "issued",
        seq,
        number: formatInvoiceNumber(settings, seq),
        issuer: settings,
        customer: {
          name: client.name,
          taxId: client.taxId,
          address: client.address,
          email: client.email,
          phone: client.phone,
        },
        issuedAt: now,
        updatedAt: now,
      }),
    };
  } finally {
    await db().del(issueLockKey(id));
  }
}

type WithProject = { invoice: Invoice; project: Project | null };

// Marking an invoice paid also counts it in the project's "paid so far", up to
// the project's price, so the board's "still owed" stays right on its own.
export async function markPaid(id: string): Promise<Result<WithProject>> {
  const current = await getInvoice(id);
  if (!current) return fail(404, "Not found");
  if (current.status !== "issued") return fail(409, "Only an issued invoice can be marked paid.");

  let project: Project | null = null;
  let recorded = 0;
  const linked = current.projectId ? await getProject(current.projectId) : null;
  if (linked) {
    recorded = Math.min(
      invoiceTotals(current).total,
      Math.max(0, linked.priceCents - linked.paidCents),
    );
    if (recorded) project = await updateProject(linked.id, { paidCents: linked.paidCents + recorded });
  }

  const now = Date.now();
  const invoice = await put({
    ...current,
    status: "paid",
    paidAt: now,
    recordedCents: recorded,
    updatedAt: now,
  });
  return { ok: true, value: { invoice, project } };
}

export async function markUnpaid(id: string): Promise<Result<WithProject>> {
  const current = await getInvoice(id);
  if (!current) return fail(404, "Not found");
  if (current.status !== "paid") return fail(409, "This invoice isn't marked paid.");

  let project: Project | null = null;
  const linked = current.projectId ? await getProject(current.projectId) : null;
  if (linked && current.recordedCents) {
    project = await updateProject(linked.id, {
      paidCents: Math.max(0, linked.paidCents - current.recordedCents),
    });
  }

  const invoice = await put({
    ...current,
    status: "issued",
    paidAt: null,
    recordedCents: 0,
    updatedAt: Date.now(),
  });
  return { ok: true, value: { invoice, project } };
}

// A voided invoice keeps its number and stays on file, stamped ANULADA.
export async function voidInvoice(id: string): Promise<Result<Invoice>> {
  const current = await getInvoice(id);
  if (!current) return fail(404, "Not found");
  if (current.status === "paid") return fail(409, "Mark it unpaid before voiding it.");
  if (current.status !== "issued") return fail(409, "Only an issued invoice can be voided.");
  const now = Date.now();
  return { ok: true, value: await put({ ...current, status: "void", voidedAt: now, updatedAt: now }) };
}

// ---------------------------------------------------------------------------
// Request validation. Like lib/crm.ts, each parser keeps only known fields.

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const MAX_TEXT = 5000;
const MAX_LINES = 50;

const str = (v: unknown, max = 200) =>
  typeof v === "string" && v.length <= max ? v.trim() : undefined;
const cents = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e12 ? v : undefined;
const isDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

function parseLines(v: unknown): InvoiceLine[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_LINES) return undefined;
  const out: InvoiceLine[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") return undefined;
    const l = raw as Record<string, unknown>;
    const description = str(l.description, 1000);
    const unitPriceCents = cents(l.unitPriceCents);
    const quantity =
      typeof l.quantity === "number" && Number.isFinite(l.quantity) && l.quantity > 0 && l.quantity < 1e6
        ? Math.round(l.quantity * 100) / 100
        : undefined;
    if (description === undefined || unitPriceCents === undefined || quantity === undefined) {
      return undefined;
    }
    const id = typeof l.id === "string" && l.id.length <= 64 && l.id ? l.id : crypto.randomUUID();
    out.push({ id, description, quantity, unitPriceCents });
  }
  return out;
}

export function parseInvoice(body: unknown, partial: boolean): Parsed<Partial<InvoiceInput>> {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid body" };
  const b = body as Record<string, unknown>;
  const out: Partial<InvoiceInput> = {};

  if (b.clientId !== undefined) {
    if (typeof b.clientId !== "string" || !b.clientId) return { ok: false, error: "Invalid client" };
    out.clientId = b.clientId;
  }
  if (b.projectId !== undefined) {
    if (b.projectId !== null && (typeof b.projectId !== "string" || !b.projectId)) {
      return { ok: false, error: "Invalid project" };
    }
    out.projectId = b.projectId;
  }
  if (b.issueDate !== undefined) {
    if (!isDate(b.issueDate)) return { ok: false, error: "Invalid issue date" };
    out.issueDate = b.issueDate;
  }
  if (b.dueDate !== undefined) {
    if (b.dueDate !== null && !isDate(b.dueDate)) return { ok: false, error: "Invalid due date" };
    out.dueDate = b.dueDate;
  }
  if (b.currency !== undefined) {
    if (!CURRENCIES.includes(b.currency as Currency)) return { ok: false, error: "Invalid currency" };
    out.currency = b.currency as Currency;
  }
  if (b.tax !== undefined) {
    if (!TAX_MODES.includes(b.tax as TaxMode)) return { ok: false, error: "Invalid tax" };
    out.tax = b.tax as TaxMode;
  }
  if (b.lines !== undefined) {
    const lines = parseLines(b.lines);
    if (!lines) return { ok: false, error: "Invalid invoice lines" };
    out.lines = lines;
  }
  if (b.discountCents !== undefined) {
    const value = cents(b.discountCents);
    if (value === undefined) return { ok: false, error: "Invalid discount" };
    out.discountCents = value;
  }
  if (b.notes !== undefined) {
    const notes = str(b.notes, MAX_TEXT);
    if (notes === undefined) return { ok: false, error: "Invalid notes" };
    out.notes = notes;
  }
  if (out.dueDate && out.issueDate && out.dueDate < out.issueDate) {
    return { ok: false, error: "The due date is before the issue date" };
  }

  if (!partial) {
    if (!out.clientId) return { ok: false, error: "An invoice needs a client" };
    if (!out.issueDate) return { ok: false, error: "An invoice needs an issue date" };
    out.projectId ??= null;
    out.dueDate ??= null;
    out.currency ??= "HNL";
    out.tax ??= "exempt";
    out.lines ??= [];
    out.discountCents ??= 0;
    out.notes ??= "";
  }
  return { ok: true, value: out };
}

// Checks the client and project exist and belong together.
export async function checkInvoiceRefs(
  clientId: string | undefined,
  projectId: string | null | undefined,
): Promise<string | null> {
  if (clientId !== undefined && !(await getClient(clientId))) return "Unknown client";
  if (projectId) {
    const project = await getProject(projectId);
    if (!project) return "Unknown project";
    if (clientId !== undefined && project.clientId !== clientId) {
      return "That project belongs to another client";
    }
  }
  return null;
}

const digits3 = (v: unknown) => (typeof v === "string" && /^\d{1,3}$/.test(v) ? v : undefined);
const rangeNumber = (v: unknown) =>
  v === null || v === "" ? null : typeof v === "number" && Number.isInteger(v) && v > 0 && v < 1e8 ? v : undefined;

// The logo is owned by its upload route, so it's never read from the body.
export function parseInvoiceSettings(
  body: unknown,
): Parsed<Omit<InvoiceSettings, "logo">> {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid body" };
  const b = body as Record<string, unknown>;

  const text: Partial<Record<keyof InvoiceSettings, string>> = {};
  const fields = [
    ["tradeName", 200],
    ["legalName", 200],
    ["taxId", 50],
    ["address", 500],
    ["phone", 100],
    ["email", 200],
    ["website", 200],
    ["cai", 100],
    ["paymentDetails", 2000],
    ["footer", 2000],
  ] as const;
  for (const [key, max] of fields) {
    const value = str(b[key] ?? "", max);
    if (value === undefined) return { ok: false, error: `Invalid ${key}` };
    text[key] = value;
  }
  if (!text.tradeName && !text.legalName) {
    return { ok: false, error: "Enter at least a name for the invoice header" };
  }

  const establishment = digits3(b.establishment);
  const emissionPoint = digits3(b.emissionPoint);
  if (!establishment || !emissionPoint) {
    return { ok: false, error: "Establishment and emission point are up to 3 digits" };
  }
  const rangeStart = rangeNumber(b.rangeStart);
  const rangeEnd = rangeNumber(b.rangeEnd);
  if (rangeStart === undefined || rangeEnd === undefined) {
    return { ok: false, error: "Invalid authorized range" };
  }
  if (rangeStart && rangeEnd && rangeEnd < rangeStart) {
    return { ok: false, error: "The authorized range ends before it starts" };
  }
  const caiDeadline = b.caiDeadline === null || b.caiDeadline === "" ? null : b.caiDeadline;
  if (caiDeadline !== null && !isDate(caiDeadline)) {
    return { ok: false, error: "Invalid issuing deadline" };
  }
  const paymentTermsDays = b.paymentTermsDays;
  if (
    typeof paymentTermsDays !== "number" ||
    !Number.isInteger(paymentTermsDays) ||
    paymentTermsDays < 0 ||
    paymentTermsDays > 365
  ) {
    return { ok: false, error: "Payment terms are 0 to 365 days" };
  }
  if (!TAX_MODES.includes(b.defaultTax as TaxMode)) return { ok: false, error: "Invalid tax" };

  return {
    ok: true,
    value: {
      tradeName: text.tradeName!,
      legalName: text.legalName!,
      taxId: text.taxId!,
      address: text.address!,
      phone: text.phone!,
      email: text.email!,
      website: text.website!,
      cai: text.cai!,
      paymentDetails: text.paymentDetails!,
      footer: text.footer!,
      establishment: establishment.padStart(3, "0"),
      emissionPoint: emissionPoint.padStart(3, "0"),
      rangeStart,
      rangeEnd,
      caiDeadline,
      paymentTermsDays,
      defaultTax: b.defaultTax as TaxMode,
    },
  };
}
