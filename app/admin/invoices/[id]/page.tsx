import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import InvoiceDocument from "@/components/admin/crm/InvoiceDocument";
import InvoiceToolbar from "@/components/admin/crm/InvoiceToolbar";
import { canView } from "@/lib/admin-access";
import { getRequestViewer } from "@/lib/admin-auth";
import { getClient, getProject } from "@/lib/crm";
import { getInvoice, getInvoiceSettings } from "@/lib/invoices";

// The printable invoice, opened from the Clients section. "Save as PDF" in the
// browser's print dialog is what turns it into the file sent to the client.

async function load(id: string) {
  const viewer = await getRequestViewer();
  if (!viewer) redirect("/admin/login");
  if (!canView(viewer, "clients")) notFound();

  const invoice = await getInvoice(id);
  if (!invoice) notFound();
  const [client, project] = await Promise.all([
    getClient(invoice.clientId),
    invoice.projectId ? getProject(invoice.projectId) : null,
  ]);
  // An issued invoice prints what was frozen into it; a draft previews the
  // current settings and client record.
  const issuer = invoice.issuer ?? (await getInvoiceSettings());
  const customer = invoice.customer ??
    (client && {
      name: client.name,
      taxId: client.taxId,
      address: client.address,
      email: client.email,
      phone: client.phone,
    });
  if (!customer) notFound();
  return { invoice, issuer, customer, projectTitle: project?.title ?? null };
}

export async function generateMetadata(props: PageProps<"/admin/invoices/[id]">): Promise<Metadata> {
  const { id } = await props.params;
  const { invoice, customer } = await load(id);
  // Browsers name the saved PDF after the page title.
  return {
    title: { absolute: `Factura ${invoice.number ?? "borrador"} - ${customer.name}` },
  };
}

export default async function InvoicePage(props: PageProps<"/admin/invoices/[id]">) {
  const { id } = await props.params;
  const data = await load(id);
  return (
    <div data-invoice-page className="min-h-dvh bg-neutral-200 pb-12 print:bg-white print:pb-0">
      <InvoiceToolbar status={data.invoice.status} />
      {/* The sheet keeps its A4 width, so a phone scrolls it sideways
          rather than reflowing what will be printed. */}
      <div className="overflow-x-auto px-4 print:overflow-visible print:px-0">
        <InvoiceDocument {...data} />
      </div>
    </div>
  );
}
