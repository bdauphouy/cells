/* eslint-disable @next/next/no-img-element -- a preview of a Blob URL. */
"use client";

import { useRef, useState, type ReactNode } from "react";
import { ImageUp, Trash2 } from "lucide-react";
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
  TAX_MODES,
  TAX_MODE_LABELS,
  formatInvoiceNumber,
  type InvoiceSettings,
  type TaxMode,
} from "@/lib/invoice-model";
import { NativeSelect } from "./fields";

type Props = {
  open: boolean;
  readOnly?: boolean;
  settings: InvoiceSettings;
  onClose: () => void;
  onSaved: (settings: InvoiceSettings) => void;
};

export default function InvoiceSettingsDialog({ open, onClose, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        {open && <SettingsForm onClose={onClose} {...rest} />}
      </DialogContent>
    </Dialog>
  );
}

const toInput = (n: number | null) => (n === null ? "" : String(n));
const toRange = (s: string) => (s.trim() ? Number(s.trim()) : null);

function SettingsForm({ readOnly = false, settings, onClose, onSaved }: Omit<Props, "open">) {
  const [v, setV] = useState({
    ...settings,
    rangeStart: toInput(settings.rangeStart),
    rangeEnd: toInput(settings.rangeEnd),
    caiDeadline: settings.caiDeadline ?? "",
    paymentTermsDays: String(settings.paymentTermsDays),
  });
  const [logo, setLogo] = useState(settings.logo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof typeof v>(key: K, value: (typeof v)[K]) =>
    setV((current) => ({ ...current, [key]: value }));

  const text = (key: keyof typeof v, label: string, placeholder = "", hint?: ReactNode) => (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={`invoice-settings-${key}`}>{label}</Label>
      <Input
        id={`invoice-settings-${key}`}
        value={v[key] as string}
        onChange={(e) => set(key, e.target.value as never)}
        placeholder={placeholder}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  const uploadLogo = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/admin/crm/invoice-settings/logo", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Couldn't upload the logo.");
      setLogo(data.logo);
      onSaved({ ...settings, logo: data.logo });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const removeLogo = async () => {
    setBusy(true);
    const res = await fetch("/api/admin/crm/invoice-settings/logo", { method: "DELETE" });
    setBusy(false);
    if (!res.ok) return setError("Couldn't remove the logo.");
    setLogo(null);
    onSaved({ ...settings, logo: null });
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/crm/invoice-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...v,
          rangeStart: toRange(v.rangeStart),
          rangeEnd: toRange(v.rangeEnd),
          caiDeadline: v.caiDeadline || null,
          paymentTermsDays: Number(v.paymentTermsDays),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      onSaved(data.settings);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const establishment = /^\d{1,3}$/.test(v.establishment) ? v.establishment : "000";
  const emissionPoint = /^\d{1,3}$/.test(v.emissionPoint) ? v.emissionPoint : "001";
  const sample = formatInvoiceNumber({ establishment, emissionPoint }, Number(v.rangeStart) || 1);

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Invoice settings</DialogTitle>
        <DialogDescription>
          What every invoice prints about you. Invoices already issued keep the details they were
          issued with.
        </DialogDescription>
      </DialogHeader>

      <fieldset disabled={readOnly} className="m-0 grid min-w-0 gap-5 border-0 p-0">
        <Group title="Logo">
          <div className="flex flex-wrap items-center gap-4">
            {/* White, like the paper it prints on. */}
            <div className="flex h-16 w-40 items-center justify-center rounded-lg bg-white p-2 ring-1 ring-foreground/10">
              <img
                src={logo?.url ?? "/logo.svg"}
                alt=""
                className={logo ? "max-h-full max-w-full object-contain" : "max-h-full invert"}
              />
            </div>
            <div className="grid gap-1.5">
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                >
                  <ImageUp />
                  {logo ? "Replace" : "Upload a logo"}
                </Button>
                {logo && (
                  <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={removeLogo}>
                    <Trash2 />
                    Remove
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {logo ? logo.filename : "Using the site's logo, in black."} PNG, JPEG or WebP, under
                2MB.
              </p>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])}
              />
            </div>
          </div>
        </Group>

        <Group title="You">
          <div className="grid gap-3 sm:grid-cols-2">
            {text("tradeName", "Trade name", "Cells Edition")}
            {text("legalName", "Full legal name", "Celeste Cuestas")}
            {text("taxId", "RTN", "0801-1990-123456", "Leave empty while you aren't registered.")}
            {text("phone", "Phone", "+504 9999-9999")}
            {text("email", "Email", "contact@cellsedition.com")}
            {text("website", "Website", "www.cellsedition.com")}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-settings-address">Address</Label>
            <Textarea
              id="invoice-settings-address"
              value={v.address}
              onChange={(e) => set("address", e.target.value)}
              placeholder={"Colonia, calle, casa\nTegucigalpa, Francisco Morazán, Honduras"}
              className="min-h-16"
            />
          </div>
        </Group>

        <Group
          title="SAR fiscal data"
          description="Only once you're registered with the SAR. With a CAI filled in, invoices also print its authorized range, the issuing deadline and the SAR notice, and issuing stops outside that range or after the deadline."
        >
          {text("cai", "CAI", "XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XX")}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {text("establishment", "Establishment", "000")}
            {text("emissionPoint", "Emission point", "001")}
            {text("rangeStart", "Range from", "1")}
            {text("rangeEnd", "Range to", "100")}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="invoice-settings-deadline">Issuing deadline</Label>
              <Input
                id="invoice-settings-deadline"
                type="date"
                value={v.caiDeadline}
                onChange={(e) => set("caiDeadline", e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Number format</span>
              <span className="flex h-8 items-center text-sm text-muted-foreground tabular-nums">
                {sample}
              </span>
            </div>
          </div>
        </Group>

        <Group title="On every invoice">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="invoice-settings-terms">Payment terms (days)</Label>
              <Input
                id="invoice-settings-terms"
                inputMode="numeric"
                value={v.paymentTermsDays}
                onChange={(e) => set("paymentTermsDays", e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="invoice-settings-tax">Default tax</Label>
              <NativeSelect
                id="invoice-settings-tax"
                value={v.defaultTax}
                onChange={(e) => set("defaultTax", e.target.value as TaxMode)}
              >
                {TAX_MODES.map((m) => (
                  <option key={m} value={m}>
                    {TAX_MODE_LABELS[m]}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-settings-payment">How to pay you</Label>
            <Textarea
              id="invoice-settings-payment"
              value={v.paymentDetails}
              onChange={(e) => set("paymentDetails", e.target.value)}
              placeholder={"Banco Atlántida · Cuenta de ahorro 0000000000\nA nombre de Celeste Cuestas\nPayPal: …"}
              className="min-h-20"
            />
            <p className="text-xs text-muted-foreground">Printed under “Forma de pago”.</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-settings-footer">Footer</Label>
            <Textarea
              id="invoice-settings-footer"
              value={v.footer}
              onChange={(e) => set("footer", e.target.value)}
              placeholder="¡Gracias por su confianza!"
              className="min-h-14"
            />
          </div>
        </Group>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </fieldset>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {readOnly ? "Close" : "Cancel"}
        </Button>
        {!readOnly && (
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save settings"}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

function Group({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-3">
      <div className="grid gap-0.5">
        <h3 className="text-sm font-medium">{title}</h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}
