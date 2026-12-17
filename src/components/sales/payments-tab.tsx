"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, Plus, Upload, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  type CommercialColumnDef,
  CommercialGrid,
  type GridDatePreset,
  matchesDatePreset,
} from "@/components/grid/commercial-grid";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";

import type { DealListRow, StaffMemberOption } from "./deal-drawer";
import { RecordPaymentDrawer } from "./record-payment-drawer";

export type PaymentListRow = {
  id: string;
  dealId: string;
  dealNumber: string;
  dealTitle: string;
  clientId: string;
  clientName: string;
  kind: string;
  amountCents: number;
  approvalStatus: "pending" | "approved" | "rejected";
  modeName: string | null;
  recorderName: string;
  deciderName: string | null;
  occurredAt: string;
  dueDate: string | null;
  externalRef: string | null;
};

export function PaymentsTab({
  initialPayments,
  deals,
  paymentModes,
  staffList,
}: {
  initialPayments: PaymentListRow[];
  deals: DealListRow[];
  paymentModes: { id: string; name: string }[];
  staffList: StaffMemberOption[];
}) {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  const [datePreset, setDatePreset] = useState<GridDatePreset>(
    () => (searchParams.get("date") as GridDatePreset) || "all",
  );
  const [approvalFilter, setApprovalFilter] = useState<string>(
    () => searchParams.get("status") ?? "all",
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<PaymentListRow | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [pendingDecisionId, setPendingDecisionId] = useState<string | null>(null);
  const [uploadingPaymentId, setUploadingPaymentId] = useState<string | null>(null);

  const paymentsQuery = useQuery({
    queryKey: ["payments"],
    queryFn: () => api<PaymentListRow[]>("/payments"),
    initialData: initialPayments,
  });

  const dealsQuery = useQuery({
    queryKey: ["deals"],
    queryFn: () => api<DealListRow[]>("/deals"),
    initialData: deals,
  });

  const decideMutation = useMutation({
    mutationFn: ({
      id,
      decision,
      decisionNote: note,
    }: {
      id: string;
      decision: "approved" | "rejected";
      decisionNote?: string;
    }) => {
      setPendingDecisionId(id);
      return api(`/payments/${id}/decide`, {
        method: "POST",
        body: { decision, ...(note?.trim() ? { decisionNote: note.trim() } : {}) },
      });
    },
    onSuccess: (_data, vars) => {
      toast.success(`Payment ${vars.decision}`);
      setRejectTarget(null);
      setDecisionNote("");
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["installments"] });
      queryClient.invalidateQueries({ queryKey: ["deals"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => setPendingDecisionId(null),
  });

  const uploadDocMutation = useMutation({
    mutationFn: async ({ paymentId, file }: { paymentId: string; file: File }) => {
      setUploadingPaymentId(paymentId);
      const form = new FormData();
      form.append("file", file);
      form.append("docType", "receipt");
      return api(`/payments/${paymentId}/documents`, { method: "POST", body: form });
    },
    onSuccess: () => toast.success("Document uploaded"),
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => setUploadingPaymentId(null),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return paymentsQuery.data.filter((p) => {
      if (approvalFilter !== "all" && p.approvalStatus !== approvalFilter) return false;
      if (!matchesDatePreset(p.occurredAt, datePreset)) return false;
      if (q) {
        const hay = `${p.dealNumber} ${p.clientName} ${p.recorderName} ${p.modeName ?? ""} ${p.externalRef ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [paymentsQuery.data, approvalFilter, datePreset, search]);

  const totalAmount = useMemo(
    () => filtered.reduce((sum, p) => sum + p.amountCents, 0),
    [filtered],
  );

  const columns = useMemo<CommercialColumnDef<PaymentListRow>[]>(
    () => [
      {
        id: "dealNumber",
        accessorKey: "dealNumber",
        header: "Deal / Client",
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium tabular-nums">{row.original.dealNumber}</span>
            <span className="text-xs text-muted-foreground">{row.original.clientName}</span>
          </div>
        ),
        meta: {
          footer: () => <span className="tabular-nums">{filtered.length} payments</span>,
        },
      },
      {
        id: "kind",
        accessorKey: "kind",
        header: "Kind",
        cell: ({ row }) => (
          <Badge variant="outline" className="text-xs">
            {row.original.kind.replace("_", " ")}
          </Badge>
        ),
      },
      {
        id: "amountCents",
        accessorKey: "amountCents",
        header: "Amount",
        cell: ({ row }) => formatMoney(row.original.amountCents),
        meta: {
          align: "right",
          numeric: true,
          footer: () => formatMoney(totalAmount),
        },
      },
      {
        id: "modeName",
        accessorKey: "modeName",
        header: "Mode",
        cell: ({ row }) => <span className="text-xs">{row.original.modeName ?? "—"}</span>,
      },
      {
        id: "approvalStatus",
        accessorKey: "approvalStatus",
        header: "Status",
        cell: ({ row }) => {
          const st = row.original.approvalStatus;
          return (
            <Badge
              variant={
                st === "approved" ? "secondary" : st === "rejected" ? "destructive" : "outline"
              }
              className="text-xs capitalize"
            >
              {st}
            </Badge>
          );
        },
      },
      {
        id: "occurredAt",
        accessorKey: "occurredAt",
        header: "Date",
        cell: ({ row }) => (
          <span className="text-xs tabular-nums">
            {new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(
              new Date(row.original.occurredAt),
            )}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const p = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {p.approvalStatus === "pending" && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2 text-xs"
                    disabled={pendingDecisionId === p.id}
                    onClick={() => decideMutation.mutate({ id: p.id, decision: "approved" })}
                  >
                    {pendingDecisionId === p.id ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <Check className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                    )}
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-destructive"
                    disabled={pendingDecisionId === p.id}
                    onClick={() => {
                      setDecisionNote("");
                      setRejectTarget(p);
                    }}
                  >
                    <X className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                    Reject
                  </Button>
                </>
              )}
              <label
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs focus-within:ring-2 focus-within:ring-ring hover:bg-muted/50"
                title="Upload proof PDF"
              >
                {uploadingPaymentId === p.id ? (
                  <Spinner className="size-3" />
                ) : (
                  <Upload className="size-3" aria-hidden="true" />
                )}
                PDF
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  className="sr-only"
                  disabled={uploadingPaymentId === p.id}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) uploadDocMutation.mutate({ paymentId: p.id, file });
                  }}
                />
              </label>
            </div>
          );
        },
      },
    ],
    [filtered.length, totalAmount, pendingDecisionId, uploadingPaymentId, decideMutation, uploadDocMutation],
  );

  const exportUrl = (format: "csv" | "xlsx") => {
    const params = new URLSearchParams({ format });
    if (approvalFilter !== "all") params.set("approvalStatus", approvalFilter);
    return `/api/exports/payments?${params.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <CommercialGrid
        gridName="payments"
        data={filtered}
        columns={columns}
        searchPlaceholder="Search deal #, client, ref…"
        searchValue={search}
        onSearchChange={setSearch}
        datePreset={datePreset}
        onDatePresetChange={setDatePreset}
        currentFilters={{ q: search, date: datePreset, status: approvalFilter }}
        onApplySavedFilters={(filters) => {
          const nextQ = typeof filters.q === "string" ? filters.q : "";
          const nextDate =
            typeof filters.date === "string" ? (filters.date as GridDatePreset) : "all";
          const nextStatus = typeof filters.status === "string" ? filters.status : "all";
          setSearch(nextQ);
          setDatePreset(nextDate);
          setApprovalFilter(nextStatus);
          setAddress({
            q: nextQ,
            date: nextDate === "all" ? "" : nextDate,
            status: nextStatus === "all" ? "" : nextStatus,
          });
        }}
        extraFilters={
          <Select
            value={approvalFilter}
            onValueChange={(v) => {
              setApprovalFilter(v);
              setAddress({ status: v === "all" ? "" : v });
            }}
          >
            <SelectTrigger className="h-8 w-36 text-xs" aria-label="Approval status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        }
        toolbarActions={
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 text-xs">
                  <Download className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                  Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem asChild>
                    <a href={exportUrl("csv")}>Export CSV</a>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <a href={exportUrl("xlsx")}>Export XLSX</a>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" className="h-8 text-xs" onClick={() => setDrawerOpen(true)}>
              <Plus className="size-3.5" data-icon="inline-start" aria-hidden="true" />
              Record payment
            </Button>
          </div>
        }
      />

      <AlertDialog
        open={Boolean(rejectTarget)}
        onOpenChange={(o) => {
          if (!o) {
            setRejectTarget(null);
            setDecisionNote("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject payment?</AlertDialogTitle>
            <AlertDialogDescription>
              {rejectTarget
                ? `Reject ${formatMoney(rejectTarget.amountCents)} on ${rejectTarget.dealNumber} (${rejectTarget.clientName}).`
                : "Provide an optional reason for rejection."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1.5 py-2">
            <Label htmlFor="reject-decision-note" className="text-xs">
              Rejection reason (optional)
            </Label>
            <Textarea
              id="reject-decision-note"
              rows={3}
              placeholder="Explain why this payment was rejected…"
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={decideMutation.isPending}
              onClick={() => {
                if (rejectTarget) {
                  decideMutation.mutate({
                    id: rejectTarget.id,
                    decision: "rejected",
                    decisionNote,
                  });
                }
              }}
            >
              {decideMutation.isPending && <Spinner data-icon="inline-start" />}
              Reject payment
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <RecordPaymentDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        deals={dealsQuery.data}
        paymentModes={paymentModes}
        staffList={staffList}
      />
    </div>
  );
}
