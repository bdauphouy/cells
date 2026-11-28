"use client";

import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { InvoiceStatus } from "@/lib/invoice-model";

export default function InvoiceToolbar({ status }: { status: InvoiceStatus }) {
  return (
    <div className="sticky top-0 z-10 mb-8 border-b border-neutral-300 bg-neutral-100/95 backdrop-blur print:hidden">
      <div className="mx-auto flex w-full max-w-[210mm] items-center justify-between gap-3 px-4 py-2.5 text-neutral-900 sm:px-0">
        <Button
          variant="ghost"
          size="sm"
          className="text-neutral-700 hover:bg-neutral-200 hover:text-neutral-900"
          nativeButton={false}
          render={<Link href="/admin#clients" />}
        >
          <ArrowLeft />
          Back to admin
        </Button>
        <div className="flex items-center gap-3">
          {status === "draft" && (
            <span className="hidden text-xs text-neutral-600 sm:inline">
              Draft preview. Issue it to give it a number.
            </span>
          )}
          <Button size="sm" onClick={() => window.print()}>
            <Printer />
            Print or save as PDF
          </Button>
        </div>
      </div>
    </div>
  );
}
