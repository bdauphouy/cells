/* eslint-disable @next/next/no-img-element -- the logo is a Blob URL or the
   site's SVG, printed as-is; next/image would only add a loader in between. */
import type { ReactNode } from "react";
import {
  amountInWords,
  formatInvoiceDate,
  formatInvoiceMoney,
  formatInvoiceNumber,
  invoiceTotals,
  lineTotalCents,
  type Invoice,
  type InvoiceCustomer,
  type InvoiceSettings,
} from "@/lib/invoice-model";
import { cn } from "@/lib/utils";

// The invoice as the client receives it: one A4 page in Spanish, laid out the
// way Honduran invoices are (see lib/invoice-model.ts). Plain markup with
// fixed light colours, so it prints the same whatever theme is around it.
export default function InvoiceDocument({
  invoice,
  issuer,
  customer,
  projectTitle,
}: {
  invoice: Invoice;
  issuer: InvoiceSettings;
  customer: InvoiceCustomer;
  projectTitle: string | null;
}) {
  const t = invoiceTotals(invoice);
  const money = (cents: number) => formatInvoiceMoney(cents, invoice.currency);
  const fiscal = !!issuer.cai;
  const stamp =
    invoice.status === "draft"
      ? "BORRADOR"
      : invoice.status === "void"
        ? "ANULADA"
        : invoice.status === "paid"
          ? "PAGADA"
          : null;

  return (
    <article className="invoice-sheet relative mx-auto flex w-[210mm] min-h-[297mm] flex-col bg-white px-[16mm] py-[14mm] text-[9.5pt] leading-snug text-neutral-900 shadow-xl print:shadow-none">
      {stamp && (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-[42%] left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[24deg] rounded-xl border-[3px] px-8 py-2 text-[44pt] font-bold tracking-[0.15em] opacity-[0.13]",
            invoice.status === "paid" ? "border-emerald-700 text-emerald-700" : "border-red-700 text-red-700",
          )}
        >
          {stamp}
        </div>
      )}

      {/* Issuer and invoice identity */}
      <header className="flex items-start justify-between gap-8">
        <div className="grid max-w-[95mm] gap-2">
          {issuer.logo ? (
            <img src={issuer.logo.url} alt="" className="h-[18mm] w-auto max-w-[60mm] object-contain object-left" />
          ) : (
            // The site's logo is white on black; inverted it prints in black.
            <img src="/logo.svg" alt="" className="h-[14mm] w-auto self-start invert" />
          )}
          <div className="grid gap-0.5">
            <p className="text-[12pt] font-semibold">{issuer.tradeName || issuer.legalName}</p>
            {issuer.tradeName && issuer.legalName && <p>{issuer.legalName}</p>}
            {issuer.taxId && <p>RTN: {issuer.taxId}</p>}
            {issuer.address && <p className="whitespace-pre-line">{issuer.address}</p>}
            <p className="text-neutral-600">
              {[issuer.phone && `Tel.: ${issuer.phone}`, issuer.email, issuer.website]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>

        <div className="grid min-w-[70mm] gap-2 text-right">
          <h1 className="text-[22pt] leading-none font-bold tracking-[0.08em]">FACTURA</h1>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-left">
            <Term>N.º</Term>
            <dd className="text-right font-semibold tabular-nums">
              {invoice.number ?? "— (borrador)"}
            </dd>
            <Term>Fecha de emisión</Term>
            <dd className="text-right tabular-nums">{formatInvoiceDate(invoice.issueDate)}</dd>
            {invoice.dueDate && (
              <>
                <Term>Fecha de vencimiento</Term>
                <dd className="text-right tabular-nums">{formatInvoiceDate(invoice.dueDate)}</dd>
              </>
            )}
            <Term>Moneda</Term>
            <dd className="text-right">{invoice.currency}</dd>
          </dl>
          {fiscal && (
            <p className="text-[8pt] whitespace-nowrap tabular-nums">
              <span className="text-neutral-600">CAI </span>
              {issuer.cai}
            </p>
          )}
        </div>
      </header>

      {/* Buyer */}
      <section className="mt-7 grid grid-cols-2 gap-6 rounded-md border border-neutral-300 p-4">
        <div className="grid gap-0.5">
          <SectionLabel>Cliente</SectionLabel>
          <p className="font-semibold">{customer.name}</p>
          <p>RTN: {customer.taxId || "—"}</p>
          {customer.address && <p className="whitespace-pre-line">{customer.address}</p>}
        </div>
        <div className="grid content-start gap-0.5">
          {(customer.email || customer.phone) && (
            <>
              <SectionLabel>Contacto</SectionLabel>
              {customer.email && <p>{customer.email}</p>}
              {customer.phone && <p>{customer.phone}</p>}
            </>
          )}
          {projectTitle && (
            <>
              <SectionLabel className={customer.email || customer.phone ? "mt-2" : ""}>
                Proyecto
              </SectionLabel>
              <p>{projectTitle}</p>
            </>
          )}
        </div>
      </section>

      {/* Lines */}
      <table className="mt-6 w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-neutral-900 text-left text-[8pt] tracking-wide uppercase">
            <th className="w-[16mm] py-2 pr-2 font-semibold">Cant.</th>
            <th className="py-2 pr-2 font-semibold">Descripción</th>
            <th className="w-[32mm] py-2 pr-2 text-right font-semibold">Precio unitario</th>
            <th className="w-[32mm] py-2 text-right font-semibold">Total</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l) => (
            <tr key={l.id} className="border-b border-neutral-200 align-top">
              <td className="py-2 pr-2 tabular-nums">{l.quantity.toLocaleString("es-HN")}</td>
              <td className="py-2 pr-2 whitespace-pre-line">{l.description}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(l.unitPriceCents)}</td>
              <td className="py-2 text-right tabular-nums">{money(lineTotalCents(l))}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals, in the SAR's order */}
      <section className="mt-4 flex items-start justify-between gap-8">
        <div className="grid max-w-[85mm] gap-3 pt-1">
          <div>
            <SectionLabel>Valor en letras</SectionLabel>
            <p className="font-medium">{amountInWords(t.total, invoice.currency)}</p>
          </div>
          {invoice.notes && (
            <div>
              <SectionLabel>Observaciones</SectionLabel>
              <p className="whitespace-pre-line">{invoice.notes}</p>
            </div>
          )}
        </div>

        <dl className="grid w-[78mm] shrink-0 grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
          <TotalRow label="Subtotal" value={money(t.subtotal)} />
          <TotalRow label="Descuentos y rebajas" value={money(t.discount)} />
          <TotalRow label="Importe exonerado" value={money(t.exonerated)} />
          <TotalRow label="Importe exento" value={money(t.exempt)} />
          <TotalRow label="Importe gravado 15%" value={money(t.taxed15)} />
          <TotalRow label="Importe gravado 18%" value={money(t.taxed18)} />
          <TotalRow label="ISV 15%" value={money(t.isv15)} />
          <TotalRow label="ISV 18%" value={money(t.isv18)} />
          <div className="col-span-2 mt-1 flex justify-between gap-4 border-t-2 border-neutral-900 pt-2 text-[11pt] font-bold">
            <dt>Total a pagar</dt>
            <dd>{money(t.total)}</dd>
          </div>
        </dl>
      </section>

      {issuer.paymentDetails && (
        <section className="mt-6 rounded-md bg-neutral-100 p-4">
          <SectionLabel>Forma de pago</SectionLabel>
          <p className="whitespace-pre-line">{issuer.paymentDetails}</p>
        </section>
      )}

      {/* Pushed to the bottom of the page. */}
      <footer className="mt-auto grid gap-1 border-t border-neutral-300 pt-4 text-[8pt] text-neutral-600">
        {fiscal && (
          <>
            {issuer.rangeStart && issuer.rangeEnd && (
              <p>
                Rango autorizado: {formatInvoiceNumber(issuer, issuer.rangeStart)} al{" "}
                {formatInvoiceNumber(issuer, issuer.rangeEnd)}
              </p>
            )}
            {issuer.caiDeadline && (
              <p>Fecha límite de emisión: {formatInvoiceDate(issuer.caiDeadline)}</p>
            )}
          </>
        )}
        <p>Original: Cliente · Copia: Emisor</p>
        {fiscal && <p className="font-semibold text-neutral-800">La factura es beneficio de todos. ¡Exíjala!</p>}
        {issuer.footer && <p className="mt-1 whitespace-pre-line text-neutral-800">{issuer.footer}</p>}
      </footer>
    </article>
  );
}

function Term({ children }: { children: ReactNode }) {
  return <dt className="text-neutral-600">{children}</dt>;
}

function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("mb-1 text-[7.5pt] font-semibold tracking-wider text-neutral-500 uppercase", className)}>
      {children}
    </p>
  );
}

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-neutral-600">{label}</dt>
      <dd className="text-right">{value}</dd>
    </>
  );
}
