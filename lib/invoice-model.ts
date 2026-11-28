// Invoices: types, totals and the formatting the printed invoice needs.
// Shared by the API routes, the admin UI and the print page, so it's kept free
// of server imports.
//
// The layout follows the Honduran SAR invoicing rules (Acuerdo 481-2017):
// issuer RTN, CAI and its authorized range, the 000-001-01-00000001 number,
// buyer RTN, the exempt/exonerated/taxed breakdown with ISV 15% and 18%, and
// the total in words. The fiscal fields are optional: without a CAI the
// document still reads as a proper invoice, it just carries no SAR block.

import type { Currency } from "@/lib/crm-model";

export const INVOICE_STATUSES = ["draft", "issued", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: "Draft",
  issued: "Issued",
  paid: "Paid",
  void: "Void",
};

// One tax treatment per invoice. "exempt" is the default for an issuer that
// isn't registered for ISV.
export const TAX_MODES = ["exempt", "exonerated", "isv15", "isv18"] as const;
export type TaxMode = (typeof TAX_MODES)[number];

export const TAX_MODE_LABELS: Record<TaxMode, string> = {
  exempt: "Exempt (no ISV)",
  exonerated: "Exonerated client",
  isv15: "ISV 15%",
  isv18: "ISV 18%",
};

const TAX_RATES: Record<TaxMode, number> = {
  exempt: 0,
  exonerated: 0,
  isv15: 0.15,
  isv18: 0.18,
};

export type InvoiceLine = {
  id: string;
  description: string;
  // Hours or units; up to two decimals so "1.5 h" works.
  quantity: number;
  unitPriceCents: number;
};

export type InvoiceLogo = { url: string; filename: string };

// The issuer's details, set once from Invoice settings. A copy is frozen into
// each invoice when it's issued, so changing an address later never rewrites
// an invoice the client already has.
export type InvoiceSettings = {
  tradeName: string; // nombre comercial
  legalName: string; // nombre o razón social
  taxId: string; // RTN
  address: string;
  phone: string;
  email: string;
  website: string;
  logo: InvoiceLogo | null;
  // SAR fiscal data, all optional until the issuer is registered.
  cai: string;
  establishment: string; // 3 digits
  emissionPoint: string; // 3 digits
  rangeStart: number | null;
  rangeEnd: number | null;
  caiDeadline: string | null; // "YYYY-MM-DD", fecha límite de emisión
  // Defaults for new invoices and text printed on every one.
  paymentTermsDays: number;
  defaultTax: TaxMode;
  paymentDetails: string;
  footer: string;
};

export const DEFAULT_INVOICE_SETTINGS: InvoiceSettings = {
  tradeName: "Cells Edition",
  legalName: "Celeste Cuestas",
  taxId: "",
  address: "Honduras",
  phone: "",
  email: "contact@cellsedition.com",
  website: "www.cellsedition.com",
  logo: null,
  cai: "",
  establishment: "000",
  emissionPoint: "001",
  rangeStart: null,
  rangeEnd: null,
  caiDeadline: null,
  paymentTermsDays: 15,
  defaultTax: "exempt",
  paymentDetails: "",
  footer: "¡Gracias por su confianza!",
};

// The buyer as printed: copied from the client record when issued.
export type InvoiceCustomer = {
  name: string;
  taxId: string;
  address: string;
  email: string;
  phone: string;
};

export type Invoice = {
  id: string;
  status: InvoiceStatus;
  // Assigned when issued, never before, so drafts can be thrown away without
  // leaving a gap in the sequence.
  number: string | null;
  seq: number | null;
  clientId: string;
  projectId: string | null;
  issueDate: string; // "YYYY-MM-DD"
  dueDate: string | null;
  currency: Currency;
  lines: InvoiceLine[];
  discountCents: number;
  tax: TaxMode;
  // Printed on the invoice, unlike the project's private notes.
  notes: string;
  issuer: InvoiceSettings | null;
  customer: InvoiceCustomer | null;
  // What marking it paid added to the project's "paid so far", so marking it
  // unpaid again takes back exactly that.
  recordedCents: number;
  issuedAt: number | null;
  paidAt: number | null;
  voidedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type InvoiceInput = Pick<
  Invoice,
  | "clientId"
  | "projectId"
  | "issueDate"
  | "dueDate"
  | "currency"
  | "lines"
  | "discountCents"
  | "tax"
  | "notes"
>;

export const DOC_TYPE_INVOICE = "01";

export const formatInvoiceNumber = (
  s: Pick<InvoiceSettings, "establishment" | "emissionPoint">,
  seq: number,
) =>
  `${s.establishment.padStart(3, "0")}-${s.emissionPoint.padStart(3, "0")}-${DOC_TYPE_INVOICE}-${String(seq).padStart(8, "0")}`;

export const lineTotalCents = (l: Pick<InvoiceLine, "quantity" | "unitPriceCents">) =>
  Math.round(l.quantity * l.unitPriceCents);

export function invoiceTotals(inv: Pick<Invoice, "lines" | "discountCents" | "tax">) {
  const subtotal = inv.lines.reduce((sum, l) => sum + lineTotalCents(l), 0);
  const discount = Math.min(inv.discountCents, subtotal);
  const net = subtotal - discount;
  const isv = Math.round(net * TAX_RATES[inv.tax]);
  return {
    subtotal,
    discount,
    exonerated: inv.tax === "exonerated" ? net : 0,
    exempt: inv.tax === "exempt" ? net : 0,
    taxed15: inv.tax === "isv15" ? net : 0,
    taxed18: inv.tax === "isv18" ? net : 0,
    isv15: inv.tax === "isv15" ? isv : 0,
    isv18: inv.tax === "isv18" ? isv : 0,
    total: net + isv,
  };
}

// Invoices always show cents, unlike the board's cards.
export const formatInvoiceMoney = (cents: number, currency: Currency) =>
  new Intl.NumberFormat("es-HN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);

const invoiceDate = new Intl.DateTimeFormat("es-HN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});
export const formatInvoiceDate = (iso: string) => invoiceDate.format(new Date(iso));

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Amount in words ("valor en letras"), as Honduran invoices print it:
// "MIL DOSCIENTOS LEMPIRAS CON 50/100".

const CURRENCY_WORDS: Record<Currency, [singular: string, plural: string]> = {
  HNL: ["lempira", "lempiras"],
  USD: ["dólar estadounidense", "dólares estadounidenses"],
  EUR: ["euro", "euros"],
  GBP: ["libra esterlina", "libras esterlinas"],
  CAD: ["dólar canadiense", "dólares canadienses"],
  CHF: ["franco suizo", "francos suizos"],
};

const UNITS = [
  "", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
  "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete",
  "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés",
  "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve",
];
const TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const HUNDREDS = [
  "", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos",
  "seiscientos", "setecientos", "ochocientos", "novecientos",
];

function below1000(n: number): string {
  if (n === 100) return "cien";
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(HUNDREDS[h]);
  if (r) {
    parts.push(r < 30 ? UNITS[r] : TENS[Math.floor(r / 10)] + (r % 10 ? ` y ${UNITS[r % 10]}` : ""));
  }
  return parts.join(" ");
}

// "uno" shortens before a noun: "un mil", "veintiún lempiras".
const apocope = (words: string) => words.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un");

export function numberToSpanish(n: number): string {
  if (n === 0) return "cero";
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  const parts: string[] = [];
  if (millions) {
    parts.push(millions === 1 ? "un millón" : `${apocope(numberToSpanish(millions))} millones`);
  }
  if (thousands) parts.push(thousands === 1 ? "mil" : `${apocope(below1000(thousands))} mil`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}

export function amountInWords(cents: number, currency: Currency) {
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, "0");
  const [singular, plural] = CURRENCY_WORDS[currency];
  let words = apocope(numberToSpanish(whole));
  // "un millón de lempiras", but "un millón cien lempiras".
  if (whole >= 1_000_000 && whole % 1_000_000 === 0) words += " de";
  return `${words} ${whole === 1 ? singular : plural} con ${fraction}/100`.toUpperCase();
}
