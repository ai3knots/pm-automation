"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/form-fields";
import { HandoffFields, type HandoffValues, missingFrom, toBody, toValues } from "@/components/handoff/handoff-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { PLAN_CATALOG, PLAN_CODES, type PlanCode } from "@/lib/catalog";
import { formatMoney, parseDollars } from "@/lib/money";

export type BrandOption = { id: string; name: string };
export type PaymentModeOption = { id: string; name: string; processorType: string };
export type StaffOption = { id: string; name: string; role?: string };

type LineItemDraft = {
  id: string;
  planCode: PlanCode | "";
  name: string;
  priceDollars: string;
  quantity: number;
};

type SplitDraft = {
  id: string;
  staffId: string;
  roleAtSale: "front_seller" | "closer" | "upseller" | "pm" | "am" | "head_override";
  percent: string;
};

export function CloseDealDrawer({
  open,
  onOpenChange,
  leadId,
  leadName,
  defaultBrandId,
  defaultSellerId,
  owners,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  leadName: string;
  defaultBrandId?: string | null;
  defaultSellerId?: string | null;
  owners: StaffOption[];
  onClosed?: () => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const createdDealIdRef = useRef<{ id: string; dealNumber: string } | null>(null);
  const paymentManuallyEditedRef = useRef(false);
  const prevOpenRef = useRef(false);

  const brandsQuery = useQuery({
    queryKey: ["brands"],
    queryFn: () => api<BrandOption[]>("/brands"),
    enabled: open,
  });
  const modesQuery = useQuery({
    queryKey: ["payment-modes"],
    queryFn: () => api<PaymentModeOption[]>("/payment-modes"),
    enabled: open,
  });

  const [title, setTitle] = useState(`${leadName} — Publishing Deal`);
  const [brandId, setBrandId] = useState(defaultBrandId ?? "");
  const [bookTitle, setBookTitle] = useState("");
  const [discountDollars, setDiscountDollars] = useState("0");
  const [discountReason, setDiscountReason] = useState("");
  const [notes, setNotes] = useState("");
  const [showHandoff, setShowHandoff] = useState(false);
  const [handoff, setHandoff] = useState<HandoffValues>(() => toValues(null));

  const [items, setItems] = useState<LineItemDraft[]>([
    {
      id: "item-1",
      planCode: "publishing_global",
      name: PLAN_CATALOG.publishing_global.name,
      priceDollars: String(PLAN_CATALOG.publishing_global.listPrice.minCents / 100),
      quantity: 1,
    },
  ]);

  const [recordInitialPayment, setRecordInitialPayment] = useState(true);
  const [paymentDollars, setPaymentDollars] = useState(
    String(PLAN_CATALOG.publishing_global.listPrice.minCents / 100),
  );
  const [paymentModeId, setPaymentModeId] = useState("");
  const [externalRef, setExternalRef] = useState("");
  const [docType, setDocType] = useState<"invoice" | "contract">("invoice");
  const [docFile, setDocFile] = useState<File | null>(null);

  const [splits, setSplits] = useState<SplitDraft[]>([
    {
      id: "split-1",
      staffId: defaultSellerId ?? owners[0]?.id ?? "",
      roleAtSale: "front_seller",
      percent: "100",
    },
  ]);

  const activeBrandId = brandId || defaultBrandId || brandsQuery.data?.[0]?.id || "";
  const activeModeId = paymentModeId || modesQuery.data?.[0]?.id || "";

  const { subtotalCents, discountCents, grossCents } = useMemo(() => {
    let sub = 0;
    for (const item of items) {
      let unit = 0;
      try {
        unit = parseDollars(item.priceDollars) ?? 0;
      } catch {
        unit = 0;
      }
      sub += unit * Math.max(1, item.quantity);
    }
    let disc = 0;
    try {
      disc = parseDollars(discountDollars) ?? 0;
    } catch {
      disc = 0;
    }
    return {
      subtotalCents: sub,
      discountCents: disc,
      grossCents: Math.max(0, sub - disc),
    };
  }, [items, discountDollars]);

  const planLines = useMemo(
    () => [
      ...new Set(
        items.flatMap((item) => (item.planCode ? [...PLAN_CATALOG[item.planCode].inclusions] : [])),
      ),
    ],
    [items],
  );
  const handoffMissing = useMemo(() => missingFrom(handoff), [handoff]);
  const handoffStarted = useMemo(
    () => JSON.stringify(handoff) !== JSON.stringify(toValues(null)),
    [handoff],
  );

  const splitTotalPercent = useMemo(
    () => splits.reduce((acc, s) => acc + (Number(s.percent) || 0), 0),
    [splits],
  );

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      createdDealIdRef.current = null;
      paymentManuallyEditedRef.current = false;
      setTitle(`${leadName} — Publishing Deal`);
      setBrandId(defaultBrandId ?? "");
      setBookTitle("");
      setDiscountDollars("0");
      setDiscountReason("");
      setNotes("");
      setShowHandoff(false);
      setHandoff(toValues(null));
      setItems([
        {
          id: "item-1",
          planCode: "publishing_global",
          name: PLAN_CATALOG.publishing_global.name,
          priceDollars: String(PLAN_CATALOG.publishing_global.listPrice.minCents / 100),
          quantity: 1,
        },
      ]);
      setRecordInitialPayment(true);
      setPaymentDollars(String(PLAN_CATALOG.publishing_global.listPrice.minCents / 100));
      setPaymentModeId("");
      setExternalRef("");
      setDocType("invoice");
      setDocFile(null);
      setSplits([
        {
          id: "split-1",
          staffId: defaultSellerId ?? owners[0]?.id ?? "",
          roleAtSale: "front_seller",
          percent: "100",
        },
      ]);
    }
  }, [open, leadName, defaultBrandId, defaultSellerId, owners]);

  useEffect(() => {
    if (!paymentManuallyEditedRef.current) {
      setPaymentDollars(String(grossCents / 100));
    }
  }, [grossCents]);

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!activeBrandId) throw new Error("Choose a brand");
      if (!title.trim()) throw new Error("Deal title is required");
      if (items.length === 0) throw new Error("Add at least one line item");

      const parsedItems = items.map((item) => {
        const unitPriceCents = parseDollars(item.priceDollars);
        if (unitPriceCents === null) throw new Error(`Enter a valid price for "${item.name}"`);
        return {
          planCode: item.planCode || null,
          name: item.name.trim() || "Custom service",
          category: item.planCode ? PLAN_CATALOG[item.planCode].category : ("other" as const),
          unitPriceCents,
          quantity: Math.max(1, item.quantity),
        };
      });

      const parsedDiscount = parseDollars(discountDollars) ?? 0;
      if (parsedDiscount > subtotalCents) {
        throw new Error("Discount cannot exceed subtotal");
      }

      let initialPaymentCents = 0;
      if (recordInitialPayment) {
        initialPaymentCents = parseDollars(paymentDollars) ?? 0;
        if (initialPaymentCents <= 0) {
          throw new Error("Initial payment must be greater than $0.00");
        }
        if (!activeModeId) {
          throw new Error("Choose a payment mode");
        }
        if (Math.abs(splitTotalPercent - 100) > 0.01) {
          throw new Error("Seller splits must sum to 100%");
        }
      }

      let deal = createdDealIdRef.current;
      if (!deal) {
        deal = await api<{ id: string; dealNumber: string }>("/deals", {
          method: "POST",
          body: {
            clientId: leadId,
            brandId: activeBrandId,
            kind: "front_sale",
            title: title.trim(),
            discountCents: parsedDiscount,
            discountReason: discountReason.trim() || null,
            primarySellerId: splits[0]?.staffId || undefined,
            onboardingDraft:
              bookTitle.trim() || handoffStarted
                ? {
                    ...(bookTitle.trim() && { bookTitle: bookTitle.trim() }),
                    ...(handoffStarted && { handoff: toBody(handoff) }),
                  }
                : null,
            notes: notes.trim() || null,
            items: parsedItems,
          },
        });
        createdDealIdRef.current = deal;
      }

      if (recordInitialPayment && initialPaymentCents > 0) {
        const splitInputs = splits.map((s) => ({
          staffId: s.staffId,
          roleAtSale: s.roleAtSale,
          shareBps: Math.round((Number(s.percent) || 0) * 100),
        }));
        // Validate Hamilton math client-side before sending
        allocateSplitCents(initialPaymentCents, splitInputs);

        const payment = await api<{ id: string }>("/payments", {
          method: "POST",
          body: {
            dealId: deal.id,
            kind: "front_sale",
            amountCents: initialPaymentCents,
            paymentModeId: activeModeId,
            externalRef: externalRef.trim() || null,
            splits: splitInputs,
          },
        });

        if (docFile) {
          const form = new FormData();
          form.append("file", docFile);
          form.append("docType", docType);
          await api(`/payments/${payment.id}/documents`, {
            method: "POST",
            body: form,
          });
        }
      }

      return deal;
    },
    onSuccess: (deal) => {
      toast.success(`Closed deal ${deal.dealNumber}`, {
        action: {
          label: "View deal",
          onClick: () => router.push("/sales?tab=deals"),
        },
      });
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      queryClient.invalidateQueries({ queryKey: ["deals"] });
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      onOpenChange(false);
      onClosed?.();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function handlePlanSelect(itemId: string, code: string) {
    if (code === "__custom__") {
      setItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, planCode: "", name: "" } : it)),
      );
      return;
    }
    const plan = PLAN_CATALOG[code as PlanCode];
    if (!plan) return;
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              planCode: plan.code,
              name: plan.name,
              priceDollars: String(plan.listPrice.minCents / 100),
            }
          : it,
      ),
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-2xl">
        <DialogHeader className="pr-8">
          <DialogTitle>Close deal for {leadName}</DialogTitle>
          <DialogDescription>
            Create the commercial deal, record initial payment & seller splits, and upload an
            invoice or contract PDF.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            submitMutation.mutate();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel>Deal title</FieldLabel>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>Brand</FieldLabel>
                <Select value={activeBrandId} onValueChange={setBrandId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose brand…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {brandsQuery.data?.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>Book title (optional)</FieldLabel>
                <Input
                  value={bookTitle}
                  onChange={(e) => setBookTitle(e.target.value)}
                  placeholder="For PM provisioning…"
                />
              </Field>
            </div>
          </FieldGroup>

          <div className="flex flex-col gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Packages & line items</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    {
                      id: `item-${Date.now()}`,
                      planCode: "",
                      name: "",
                      priceDollars: "0",
                      quantity: 1,
                    },
                  ])
                }
              >
                <Plus className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                Add item
              </Button>
            </div>

            <div className="hidden gap-2 border-t pt-2 text-[11px] font-medium text-muted-foreground sm:grid sm:grid-cols-12">
              <span className="sm:col-span-5">Package / item</span>
              <span className="sm:col-span-3">Price ($)</span>
              <span className="sm:col-span-2">Qty</span>
              <span className="sm:col-span-2" />
            </div>

            {items.map((item) => (
              <div key={item.id} className="grid items-end gap-2 border-t pt-2 sm:grid-cols-12 sm:border-t-0 sm:pt-0">
                <div className="sm:col-span-5">
                  <Select
                    value={item.planCode || "__custom__"}
                    onValueChange={(v) => handlePlanSelect(item.id, v)}
                  >
                    <SelectTrigger className="h-8 text-xs" aria-label="Package or plan">
                      <SelectValue placeholder="Select plan…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="__custom__">Custom item</SelectItem>
                        {PLAN_CODES.map((code) => (
                          <SelectItem key={code} value={code}>
                            {PLAN_CATALOG[code].name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {!item.planCode && (
                    <Input
                      className="mt-1 h-8 text-xs"
                      placeholder="Custom item name…"
                      aria-label="Custom item name"
                      value={item.name}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it) => (it.id === item.id ? { ...it, name: e.target.value } : it)),
                        )
                      }
                    />
                  )}
                </div>
                <div className="sm:col-span-3">
                  <Input
                    inputMode="decimal"
                    className="h-8 text-xs tabular-nums"
                    placeholder="Price ($)"
                    aria-label="Unit price in dollars"
                    value={item.priceDollars}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === item.id ? { ...it, priceDollars: e.target.value } : it,
                        ),
                      )
                    }
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    type="number"
                    min={1}
                    aria-label="Quantity"
                    className="h-8 text-xs tabular-nums"
                    value={item.quantity}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === item.id
                            ? { ...it, quantity: Math.max(1, Number(e.target.value) || 1) }
                            : it,
                        ),
                      )
                    }
                  />
                </div>
                <div className="flex justify-end sm:col-span-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:text-destructive"
                    aria-label="Remove item"
                    disabled={items.length <= 1}
                    onClick={() => setItems((prev) => prev.filter((it) => it.id !== item.id))}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}

            <div className="grid gap-2 border-t pt-2 sm:grid-cols-2">
              <Field>
                <FieldLabel className="text-xs">Discount ($)</FieldLabel>
                <Input
                  inputMode="decimal"
                  className="h-8 text-xs tabular-nums"
                  value={discountDollars}
                  onChange={(e) => setDiscountDollars(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel className="text-xs">Discount reason</FieldLabel>
                <Input
                  className="h-8 text-xs"
                  placeholder="Optional…"
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                />
              </Field>
            </div>

            <div className="flex items-center justify-between rounded bg-muted/50 px-3 py-2 text-sm">
              <span className="text-muted-foreground">
                Subtotal {formatMoney(subtotalCents)} − Discount {formatMoney(discountCents)}
              </span>
              <span className="font-semibold tabular-nums">Gross {formatMoney(grossCents)}</span>
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-lg border p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={recordInitialPayment}
                onCheckedChange={(checked) => setRecordInitialPayment(checked === true)}
              />
              Record initial payment now
            </label>

            {recordInitialPayment && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel className="text-xs">Payment amount ($)</FieldLabel>
                    <Input
                      inputMode="decimal"
                      className="h-8 text-xs tabular-nums"
                      value={paymentDollars}
                      onChange={(e) => {
                        paymentManuallyEditedRef.current = true;
                        setPaymentDollars(e.target.value);
                      }}
                    />
                  </Field>
                  <Field>
                    <FieldLabel className="text-xs">Payment mode</FieldLabel>
                    <Select value={activeModeId} onValueChange={setPaymentModeId}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Choose mode…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {modesQuery.data?.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                <Field>
                  <FieldLabel className="text-xs">External ref / receipt ID</FieldLabel>
                  <Input
                    className="h-8 text-xs"
                    placeholder="Stripe charge ID, wire ref…"
                    value={externalRef}
                    onChange={(e) => setExternalRef(e.target.value)}
                  />
                </Field>

                <div className="flex flex-col gap-2 border-t pt-2">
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
                            const base = Math.floor((10000 / count)) / 100;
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
                              id: `split-${Date.now()}`,
                              staffId: owners[0]?.id ?? "",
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
                  <div className="hidden gap-2 text-[11px] font-medium text-muted-foreground sm:grid sm:grid-cols-12">
                    <span className="sm:col-span-5">Seller</span>
                    <span className="sm:col-span-4">Role</span>
                    <span className="sm:col-span-2">Share %</span>
                    <span className="sm:col-span-1" />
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
                              {owners.map((o) => (
                                <SelectItem key={o.id} value={o.id}>
                                  {o.name}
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
                          onClick={() =>
                            setSplits((prev) => prev.filter((sp) => sp.id !== s.id))
                          }
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid gap-2 border-t pt-2 sm:grid-cols-2">
                  <Field>
                    <FieldLabel className="text-xs">Document type</FieldLabel>
                    <Select
                      value={docType}
                      onValueChange={(v) => setDocType(v as "invoice" | "contract")}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="invoice">Invoice PDF</SelectItem>
                          <SelectItem value="contract">Contract PDF</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field>
                    <FieldLabel className="text-xs">Upload PDF / Proof</FieldLabel>
                    <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-xs hover:bg-muted/50">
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
                </div>
              </>
            )}
          </div>

          <Field>
            <FieldLabel className="text-xs">Deal notes</FieldLabel>
            <Textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Handoff context, spoken promises, payment schedule…"
            />
          </Field>

          <div className="flex flex-col gap-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <p className="text-sm font-semibold">Handoff to the delivery team</p>
                <p className="text-xs text-muted-foreground">
                  {handoffMissing.length === 0
                    ? "Complete. It goes to the PM when the project is set up."
                    : `${handoffMissing.length} items still to answer. The PM cannot accept it until they are.`}
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setShowHandoff((v) => !v)}>
                {showHandoff ? "Hide" : handoffStarted ? "Continue" : "Fill in"}
              </Button>
            </div>
            {showHandoff && (
              <HandoffFields
                values={handoff}
                set={(key, value) => setHandoff((current) => ({ ...current, [key]: value }))}
                planLines={planLines}
              />
            )}
          </div>

          <FormError error={submitMutation.error} />

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitMutation.isPending}>
              {submitMutation.isPending && <Spinner data-icon="inline-start" />}
              Close deal
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
