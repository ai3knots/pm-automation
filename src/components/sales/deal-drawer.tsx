"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import type { DealBalanceDto } from "@/lib/billing";
import { formatMoney } from "@/lib/money";

export type DealListRow = {
  id: string;
  dealNumber: string;
  title: string;
  kind: "front_sale" | "upsell" | "renewal";
  status: "draft" | "closed_won" | "cancelled" | "void";
  handoffStatus: "not_required" | "pending_pm" | "assigned" | "provisioned";
  clientId: string;
  clientName: string;
  brandId: string;
  brandName: string;
  primarySellerId: string;
  sellerName: string;
  projectId: string | null;
  grossAmountCents: number;
  approvedCollectedCents: number;
  approvedPaidCents: number;
  owedCents: number;
  balanceState: DealBalanceDto["balanceState"];
  closedAt: string;
  updatedAt: string;
};

type DealDetailDto = DealListRow & {
  subtotalCents: number;
  discountCents: number;
  discountReason: string | null;
  pmName: string | null;
  amName: string | null;
  notes: string | null;
  balance: DealBalanceDto;
  items: {
    id: string;
    name: string;
    category: string;
    unitPriceCents: number;
    quantity: number;
    lineTotalCents: number;
  }[];
  events: {
    id: string;
    kind: string;
    summary: string;
    actorName: string;
    createdAt: string;
  }[];
};

export type StaffMemberOption = { id: string; name: string; role: string };

const HANDOFF_STATUS_LABELS: Record<DealListRow["handoffStatus"], string> = {
  not_required: "Not required",
  pending_pm: "Pending PM",
  assigned: "Assigned",
  provisioned: "Provisioned",
};

export function DealDrawer({
  dealId,
  open,
  onOpenChange,
  staffList,
}: {
  dealId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  staffList: StaffMemberOption[];
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [bookTitle, setBookTitle] = useState("");
  const [pmId, setPmId] = useState("");
  const [amId, setAmId] = useState("");

  const dealQuery = useQuery({
    queryKey: ["deals", dealId],
    queryFn: () => api<DealDetailDto>(`/deals/${dealId}`),
    enabled: Boolean(dealId) && open,
  });

  const provisionMutation = useMutation({
    mutationFn: () =>
      api<{ project?: { id: string }; projectId?: string }>(`/deals/${dealId}/provision`, {
        method: "POST",
        body: {
          bookTitle: bookTitle.trim() || undefined,
          pmId: pmId || null,
          amId: amId || null,
          standardWork: true,
        },
      }),
    onSuccess: (res) => {
      const createdProjectId = res?.projectId ?? res?.project?.id;
      toast.success("Project provisioned from deal", {
        ...(createdProjectId
          ? {
              action: {
                label: "Open project",
                onClick: () => router.push(`/projects/${createdProjectId}`),
              },
            }
          : {}),
      });
      queryClient.invalidateQueries({ queryKey: ["deals"] });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      onOpenChange(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deal = dealQuery.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-2xl">
        <DialogHeader className="pr-8">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <DialogTitle>{deal ? `${deal.dealNumber} — ${deal.title}` : "Deal details"}</DialogTitle>
              <DialogDescription>
                {deal ? `${deal.clientName} · ${deal.brandName}` : "Loading deal…"}
              </DialogDescription>
            </div>
            {deal && (
              <div className="flex items-center gap-2">
                {deal.projectId && (
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/projects/${deal.projectId}`}>Open project</Link>
                  </Button>
                )}
                <Button asChild variant="outline" size="sm">
                  <Link href={`/clients/${deal.clientId}/audit`}>Client Audit</Link>
                </Button>
              </div>
            )}
          </div>
        </DialogHeader>

        {dealQuery.isLoading ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : deal ? (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3 text-sm sm:grid-cols-4">
              <div>
                <div className="text-xs text-muted-foreground">Gross</div>
                <div className="font-semibold tabular-nums">
                  {formatMoney(deal.balance.grossAmountCents)}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Approved paid</div>
                <div className="font-semibold tabular-nums">
                  {formatMoney(deal.balance.approvedPaidCents)}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Pending</div>
                <div className="font-semibold tabular-nums">
                  {formatMoney(deal.balance.pendingNetCents)}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Remaining</div>
                <div className="font-semibold tabular-nums">
                  {formatMoney(deal.balance.owedCents)}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Line items</h3>
              <div className="divide-y rounded-lg border text-sm">
                {deal.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between px-3 py-2">
                    <div>
                      <div className="font-medium">{item.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {item.category} · qty {item.quantity}
                      </div>
                    </div>
                    <div className="font-medium tabular-nums">
                      {formatMoney(item.lineTotalCents)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {deal.status === "closed_won" && deal.handoffStatus !== "provisioned" && (
              <div className="flex flex-col gap-3 rounded-lg border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Provision delivery project</span>
                  <Badge variant="outline">
                    {HANDOFF_STATUS_LABELS[deal.handoffStatus] ?? deal.handoffStatus}
                  </Badge>
                </div>
                <FieldGroup>
                  <Field>
                    <FieldLabel className="text-xs">Book / project title</FieldLabel>
                    <Input
                      className="h-8 text-xs"
                      placeholder={deal.title}
                      value={bookTitle}
                      onChange={(e) => setBookTitle(e.target.value)}
                    />
                  </Field>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field>
                      <FieldLabel className="text-xs">Assign PM</FieldLabel>
                      <Select value={pmId || "__none__"} onValueChange={(v) => setPmId(v === "__none__" ? "" : v)}>
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Choose PM…" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="__none__">Unassigned</SelectItem>
                            {staffList.map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel className="text-xs">Assign AM</FieldLabel>
                      <Select value={amId || "__none__"} onValueChange={(v) => setAmId(v === "__none__" ? "" : v)}>
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Choose AM…" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="__none__">Unassigned</SelectItem>
                            {staffList.map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                </FieldGroup>
                <Button
                  size="sm"
                  disabled={provisionMutation.isPending}
                  onClick={() => provisionMutation.mutate()}
                >
                  {provisionMutation.isPending ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <FolderPlus data-icon="inline-start" aria-hidden="true" />
                  )}
                  Provision project
                </Button>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Deal activity</h3>
              <ol className="divide-y rounded-lg border text-xs">
                {deal.events.map((ev) => (
                  <li key={ev.id} className="flex flex-col gap-0.5 px-3 py-2">
                    <span className="text-muted-foreground">
                      {ev.actorName} ·{" "}
                      {new Intl.DateTimeFormat("en-US", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(ev.createdAt))}
                    </span>
                    <span>{ev.summary}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
