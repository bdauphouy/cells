import { getCrm } from "@/lib/crm";
import { getInvoiceSettings, getInvoices } from "@/lib/invoices";

export async function GET() {
  const [crm, invoices, invoiceSettings] = await Promise.all([
    getCrm(),
    getInvoices(),
    getInvoiceSettings(),
  ]);
  return Response.json({ ...crm, invoices, invoiceSettings });
}
