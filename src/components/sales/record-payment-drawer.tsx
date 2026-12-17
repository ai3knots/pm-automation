"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Info, Plus, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/form-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { allocateSplitCents } from "@/lib/billing";
import { parseDollars } from "@/lib/money";

import type { DealListRow, StaffMemberOption } from "./deal-drawer";

type SplitDraft = {
  id: string;
  staffId: string;
  roleAtSale: "front_seller" | "closer" | "upseller" | "pm" | "am" | "head_override";
  percent: string;
};

export function RecordPaymentDrawer({
  open,
  onOpenChange,
  deals,
  paymentModes,
  staffList,
  defaultDealId,
  defaultAmountCents,
  defaultFulfillsPaymentId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deals: DealListRow[];
  paymentModes: { id: string; name: string }[];
  staffList: StaffMemberOption[];
  defaultDealId?: string;
  defaultAmountCents?: number;
  defaultFulfillsPaymentId?: string;
}) {
  const queryClient = useQueryClient();
  const prevOpenRef = useRef(false);
  const isFulfilling = Boolean(defaultFulfillsPaymentId);

  const [dealId, setDealId] = useState(defaultDealId ?? deals[0]?.id ?? "");
  const [kind, setKind] = useState<
    "front_sale" | "upsell" | "installment_scheduled" | "refund" | "chargeback" | "expense"
  >("front_sale");
  const [amountDollars, setAmountDollars] = useState(
    defaultAmountCents ? (defaultAmountCents / 100).toFixed(2) : "",
  );
  const [modeId, setModeId] = useState(paymentModes[0]?.id ?? "");
  const [dueDate, setDueDate] = useState("");
  const [externalRef, setExternalRef] = useState("");
  const [notes, setNotes] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);

  const selectedDeal = deals.find((d) => d.id === dealId);
  const [splits, setSplits] = useState<SplitDraft[]>([
    {
      id: "s-1",
      staffId: selectedDeal?.primarySellerId ?? staffList[0]?.id ?? "",
      roleAtSale: "front_seller",
      percent: "100",
    },
  ]);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      const nextDealId = defaultDealId ?? deals[0]?.id ?? "";
      const nextDeal = deals.find((d) => d.id === nextDealId);
      setDealId(nextDealId);
      setKind("front_sale");
      setAmountDollars(defaultAmountCents ? (defaultAmountCents / 100).toFixed(2) : "");
      setModeId(paymentModes[0]?.id ?? "");
      setDueDate("");
      setExternalRef("");
      setNotes("");
      setDocFile(null);
      setSplits([
        {
          id: "s-1",
          staffId: nextDeal?.primarySellerId ?? staffList[0]?.id ?? "",
          roleAtSale: "front_seller",
          percent: "100",
        },
      ]);
    }
  }, [open, defaultDealId, defaultAmountCents, deals, paymentModes, staffList]);

  const handleDealChange = (nextDealId: string) => {
    setDealId(nextDealId);
    const nextDeal = deals.find((d) => d.id === nextDealId);
    if (nextDeal) {
      setSplits((prev) =>
        prev.map((sp, idx) =>
          idx === 0 ? { ...sp, staffId: nextDeal.primarySellerId ?? staffList[0]?.id ?? "" } : sp,
        ),
      );
    }
  };

  const splitTotalPercent = useMemo(
    () => splits.reduce((acc, s) => acc + (Number(s.percent) || 0), 0),
    [splits],
  );

  const isScheduled = kind === "installment_scheduled";
  const needsSplits =
    kind === "front_sale" || kind === "upsell" || kind === "refund" || kind === "chargeback";

  const mutation = useMutation({
    mutationFn: async () => {
      if (!dealId) throw new Error("Choose a deal");
      const amountCents = parseDollars(amountDollars);
      if (!amountCents || amountCents <= 0) throw new Error("Enter a valid positive amount");
      if (isScheduled && !dueDate) throw new Error("Scheduled installments require a due date");
      if (!isScheduled && !modeId) throw new Error("Choose a payment mode");

      let splitInputs:
        | {
            staffId: string;
            roleAtSale: SplitDraft["roleAtSale"];
            shareBps: number;
          }[]
        | undefined;
      if (needsSplits) {
        if (Math.abs(splitTotalPercent - 100) > 0.01) {
          throw new Error("Seller splits must sum to 100%");
        }
        splitInputs = splits.map((s) => ({
          staffId: s.staffId,
          roleAtSale: s.roleAtSale,
          shareBps: Math.round((Number(s.percent) || 0) * 100),
        }));
        allocateSplitCents(amountCents, splitInputs);
      }

      const payment = await api<{ id: string }>("/payments", {
        method: "POST",
        body: {
          dealId,
          kind,
          amountCents,
          paymentModeId: isScheduled ? null : modeId,
          dueDate: isScheduled ? dueDate : undefined,
          fulfillsPaymentId: defaultFulfillsPaymentId || undefined,
          externalRef: externalRef.trim() || null,
          notes: notes.trim() || null,
          splits: splitInputs,
        },
      });

      if (docFile) {
        const form = new FormData();
        form.append("file", docFile);
        form.append("docType", "receipt");
        await api(`/payments/${payment.id}/documents`, { method: "POST", body: form });
      }
    },
    onSuccess: () => {
      toast.success("Payment recorded");
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["installments"] });
      queryClient.invalidateQueries({ queryKey: ["deals"] });
      onOpenChange(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-xl">
        <DialogHeader className="pr-8">
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            Record a collected payment, scheduled installment, or reversal with Hamilton splits.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
        >
          {isFulfilling && (
            <Alert>
              <Info className="size-4" aria-hidden="true" />
              <AlertDescription>
                Recording receipt for a scheduled installment. Deal selection is locked and
                scheduled installment kind is disabled.
              </AlertDescription>
            </Alert>
          )}

          <FieldGroup>
            <Field>
              <FieldLabel>Deal</FieldLabel>
              <Select value={dealId} onValueChange={handleDealChange} disabled={isFulfilling}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose deal…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {deals.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.dealNumber} — {d.clientName}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>Kind</FieldLabel>
                <Select
                  value={kind}
                  onValueChange={(v) => setKind(v as typeof kind)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="front_sale">Front sale</SelectItem>
                      <SelectItem value="upsell">Upsell</SelectItem>
                      <SelectItem value="installment_scheduled" disabled={isFulfilling}>
                        Scheduled installment
                      </SelectItem>
                      <SelectItem value="refund">Refund</SelectItem>
                      <SelectItem value="chargeback">Chargeback</SelectItem>
                      <SelectItem value="expense">Expense</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>Amount ($)</FieldLabel>
                <Input
                  inputMode="decimal"
                  className="tabular-nums"
                  placeholder="1500.00"
                  value={amountDollars}
                  onChange={(e) => setAmountDollars(e.target.value)}
                  required
                />
              </Field>
            </div>

            {isScheduled ? (
              <Field>
                <FieldLabel>Due date</FieldLabel>
                <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Payment mode</FieldLabel>
                  <Select value={modeId} onValueChange={setModeId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose mode…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {paymentModes.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>External ref</FieldLabel>
                  <Input
                    placeholder="Charge / wire ref…"
                    value={externalRef}
                    onChange={(e) => setExternalRef(e.target.value)}
                  />
                </Field>
              </div>
            )}
          </FieldGroup>

          {needsSplits && (
            <div className="flex flex-col gap-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium">Seller splits</span>
                  <Badge
                    variant={Math.abs(splitTotalPercent - 100) <= 0.01 ? "secondary" : "destructive"}
                    className="text-[11px] tabular-nums"
                  >
                    {splitTotalPercent}%
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5">
                  {splits.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => {
                        const count = splits.length;
                        const base = Math.floor(10000 / count) / 100;
                        const remainder = Number((100 - base * count).toFixed(2));
                        setSplits((prev) =>
                          prev.map((sp, i) => ({
                            ...sp,
                            percent: String(i === 0 ? Number((base + remainder).toFixed(2)) : base),
                          })),
                        );
                      }}
                    >
                      Split evenly
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      setSplits((prev) => [
                        ...prev,
                        {
                          id: `s-${Date.now()}`,
                          staffId: staffList[0]?.id ?? "",
                          roleAtSale: "closer",
                          percent: "0",
                        },
                      ])
                    }
                  >
                    <Plus className="size-3" data-icon="inline-start" aria-hidden="true" />
                    Add split
                  </Button>
                </div>
              </div>
              {splits.map((s) => (
                <div key={s.id} className="grid items-center gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <Select
                      value={s.staffId}
                      onValueChange={(v) =>
                        setSplits((prev) =>
                          prev.map((sp) => (sp.id === s.id ? { ...sp, staffId: v } : sp)),
                        )
                      }
                    >
                      <SelectTrigger className="h-8 text-xs" aria-label="Seller staff">
                        <SelectValue placeholder="Staff…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {staffList.map((st) => (
                            <SelectItem key={st.id} value={st.id}>
                              {st.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="sm:col-span-4">
                    <Select
                      value={s.roleAtSale}
                      onValueChange={(v) =>
                        setSplits((prev) =>
                          prev.map((sp) =>
                            sp.id === s.id
                              ? { ...sp, roleAtSale: v as SplitDraft["roleAtSale"] }
                              : sp,
                          ),
                        )
                      }
                    >
                      <SelectTrigger className="h-8 text-xs" aria-label="Seller role">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="front_seller">Front seller</SelectItem>
                          <SelectItem value="closer">Closer</SelectItem>
                          <SelectItem value="upseller">Upseller</SelectItem>
                          <SelectItem value="pm">PM</SelectItem>
                          <SelectItem value="am">AM</SelectItem>
                          <SelectItem value="head_override">Head override</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      inputMode="decimal"
                      aria-label="Split percentage"
                      className="h-8 text-xs tabular-nums"
                      value={s.percent}
                      onChange={(e) =>
                        setSplits((prev) =>
                          prev.map((sp) =>
                            sp.id === s.id ? { ...sp, percent: e.target.value } : sp,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground hover:text-destructive"
                      aria-label="Remove split"
                      disabled={splits.length <= 1}
                      onClick={() => setSplits((prev) => prev.filter((sp) => sp.id !== s.id))}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <Field>
            <FieldLabel className="text-xs">Receipt / Proof PDF (optional)</FieldLabel>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs hover:bg-muted/50">
              <Upload className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{docFile ? docFile.name : "Choose file…"}</span>
              <input
                type="file"
                accept="application/pdf,image/*"
                className="sr-only"
                onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </Field>

          <Field>
            <FieldLabel className="text-xs">Notes</FieldLabel>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>

          <FormError error={mutation.error} />

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Spinner data-icon="inline-start" />}
              Save payment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
