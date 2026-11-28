import { INVOICE_STATUS_LABELS, type Invoice, type InvoiceStatus } from "@/lib/invoice-model";
import { cn } from "@/lib/utils";
import { todayIso } from "./fields";

export const isOverdue = (i: Pick<Invoice, "status" | "dueDate">) =>
  i.status === "issued" && !!i.dueDate && i.dueDate < todayIso();

const PILL: Record<InvoiceStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  issued: "bg-sky-500/10 text-sky-400",
  paid: "bg-emerald-500/10 text-emerald-400",
  void: "bg-muted text-muted-foreground line-through",
};

export function InvoiceStatusPill({
  status,
  overdue = false,
}: {
  status: InvoiceStatus;
  overdue?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex rounded-md px-1.5 py-0.5 text-xs font-medium",
        overdue ? "bg-destructive/10 text-destructive" : PILL[status],
      )}
    >
      {overdue ? "Overdue" : INVOICE_STATUS_LABELS[status]}
    </span>
  );
}
