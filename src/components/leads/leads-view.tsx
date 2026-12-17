"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Handshake, Plus, SearchX, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import {
  type CommercialColumnDef,
  CommercialGrid,
  type GridDatePreset,
  matchesDatePreset,
} from "@/components/grid/commercial-grid";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import type { ProjectDto } from "@/lib/domain";
import {
  canEditLead,
  LEAD_STAGE_LABELS,
  LEAD_STAGES,
  type LeadStage,
} from "@/lib/leads";
import type { StaffRole } from "@/lib/roles";
import type { CommercialLeadDto } from "@/server/leads";

import { CloseDealDrawer } from "./close-deal-drawer";
import { LeadStatusBadge } from "./lead-badge";
import { LeadForm, type OwnerChoice } from "./lead-form";

type LeadTab = "my" | "pool" | "all" | "closed";

const STAGE_OPTIONS = LEAD_STAGES.map((s) => ({ value: s, label: LEAD_STAGE_LABELS[s] }));

function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LeadsView({
  initialLeads,
  initialProjects,
  owners,
  brands,
  sources,
  accounts,
  currentUserId,
  role,
}: {
  initialLeads: CommercialLeadDto[];
  initialProjects: ProjectDto[] | null;
  owners: OwnerChoice[];
  brands: { id: string; name: string }[];
  sources: { id: string; name: string }[];
  accounts: boolean;
  currentUserId: string;
  role: StaffRole;
}) {
  const queryClient = useQueryClient();
  const search = useSearchParams();

  const [tab, setTab] = useState<LeadTab>(
    () => (search.get("tab") as LeadTab) || "all",
  );
  const [q, setQ] = useState(() => search.get("q") ?? "");
  const [datePreset, setDatePreset] = useState<GridDatePreset>(
    () => (search.get("date") as GridDatePreset) || "all",
  );
  const [brandId, setBrandId] = useState(() => search.get("brandId") ?? "");
  const [ownerId, setOwnerId] = useState(() => search.get("ownerId") ?? "");
  const [closingLead, setClosingLead] = useState<CommercialLeadDto | null>(null);

  const leadsQuery = useQuery({
    queryKey: ["leads"],
    queryFn: () => api<CommercialLeadDto[]>("/leads"),
    initialData: initialLeads,
  });

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<ProjectDto[]>("/projects"),
    initialData: initialProjects ?? [],
    enabled: initialProjects !== null,
  });

  const claimMutation = useMutation({
    mutationFn: (leadId: string) =>
      api<CommercialLeadDto>(`/leads/${leadId}/claim`, { method: "POST", body: {} }),
    onSuccess: (updated) => {
      toast.success(`Claimed ${updated.name}`);
      queryClient.invalidateQueries({ queryKey: ["leads"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const projectCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of projectsQuery.data) {
      map.set(p.clientId, (map.get(p.clientId) ?? 0) + 1);
    }
    return map;
  }, [projectsQuery.data]);

  const tabCounts = useMemo(() => {
    let my = 0;
    let pool = 0;
    let closed = 0;
    for (const lead of leadsQuery.data) {
      if (lead.ownerId === currentUserId && lead.status === "open") my += 1;
      if (
        lead.status === "open" &&
        lead.ownerId === null &&
        lead.leadStage !== "lost" &&
        lead.leadStage !== "unqualified"
      ) {
        pool += 1;
      }
      if (lead.status === "closed") closed += 1;
    }
    return { my, pool, all: leadsQuery.data.length, closed };
  }, [leadsQuery.data, currentUserId]);

  const filteredLeads = useMemo(() => {
    const wanted = q.trim().toLowerCase();
    return leadsQuery.data.filter((lead) => {
      if (tab === "my" && (lead.ownerId !== currentUserId || lead.status !== "open")) {
        return false;
      }
      if (
        tab === "pool" &&
        (lead.status !== "open" ||
          lead.ownerId !== null ||
          lead.leadStage === "lost" ||
          lead.leadStage === "unqualified")
      ) {
        return false;
      }
      if (tab === "closed" && lead.status !== "closed") {
        return false;
      }
      if (brandId && lead.brandId !== brandId) return false;
      if (ownerId && lead.ownerId !== ownerId) return false;
      if (!matchesDatePreset(lead.nextFollowUpAt ?? lead.updatedAt, datePreset)) return false;
      if (wanted) {
        const hay = `${lead.name} ${lead.email ?? ""} ${lead.phone ?? ""} ${lead.ownerName ?? ""} ${lead.brandName ?? ""} ${lead.sourceName ?? ""}`.toLowerCase();
        if (!hay.includes(wanted)) return false;
      }
      return true;
    });
  }, [leadsQuery.data, tab, currentUserId, brandId, ownerId, datePreset, q]);

  const patchLead = useCallback(
    async (leadId: string, patch: Record<string, unknown>) => {
      await api<CommercialLeadDto>(`/leads/${leadId}`, {
        method: "PATCH",
        body: patch,
      });
      await queryClient.invalidateQueries({ queryKey: ["leads"] });
      toast.success("Lead updated");
    },
    [queryClient],
  );

  const { mutate: claimLead, isPending: isClaiming } = claimMutation;

  const brandOptions = useMemo(
    () => brands.map((b) => ({ value: b.id, label: b.name })),
    [brands],
  );
  const sourceOptions = useMemo(
    () => sources.map((s) => ({ value: s.id, label: s.name })),
    [sources],
  );
  const ownerOptions = useMemo(
    () => owners.map((o) => ({ value: o.id, label: o.name })),
    [owners],
  );

  const columns = useMemo<CommercialColumnDef<CommercialLeadDto>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: "Lead",
        cell: ({ row }) => {
          const lead = row.original;
          const pCount = projectCounts.get(lead.id) ?? 0;
          return (
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <Link
                  href={`/leads/${lead.id}`}
                  className="font-medium text-foreground hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  {lead.name}
                </Link>
                {pCount > 0 && (
                  <Badge variant="secondary" className="text-[11px] tabular-nums">
                    {pCount} proj
                  </Badge>
                )}
              </div>
              <span className="text-xs text-muted-foreground">
                {lead.email || lead.phone || "No contact"}
              </span>
            </div>
          );
        },
        meta: {
          footer: () => <span className="tabular-nums">{filteredLeads.length} leads</span>,
        },
      },
      {
        id: "leadStage",
        accessorKey: "leadStage",
        header: "Stage",
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="text-xs">
              {LEAD_STAGE_LABELS[row.original.leadStage] ?? row.original.leadStage}
            </Badge>
            <LeadStatusBadge status={row.original.status} />
          </div>
        ),
        meta: {
          editable: (lead) => canEditLead(role, lead.status),
          editor: {
            type: "select",
            options: STAGE_OPTIONS,
            getValue: (lead) => lead.leadStage,
            onCommit: async (lead, next) => {
              await patchLead(lead.id, { leadStage: next as LeadStage });
            },
          },
        },
      },
      {
        id: "brandId",
        accessorFn: (row) => row.brandName ?? "—",
        header: "Brand",
        cell: ({ row }) => (
          <span className="text-xs">{row.original.brandName ?? "—"}</span>
        ),
        meta: {
          editable: (lead) => canEditLead(role, lead.status),
          editor: {
            type: "select",
            options: [{ value: "", label: "None" }, ...brandOptions],
            getValue: (lead) => lead.brandId ?? "",
            onCommit: async (lead, next) => {
              await patchLead(lead.id, { brandId: next || null });
            },
          },
        },
      },
      {
        id: "sourceId",
        accessorFn: (row) => row.sourceName ?? "—",
        header: "Source",
        cell: ({ row }) => (
          <span className="text-xs">{row.original.sourceName ?? "—"}</span>
        ),
        meta: {
          editable: (lead) => canEditLead(role, lead.status),
          editor: {
            type: "select",
            options: [{ value: "", label: "None" }, ...sourceOptions],
            getValue: (lead) => lead.sourceId ?? "",
            onCommit: async (lead, next) => {
              await patchLead(lead.id, { sourceId: next || null });
            },
          },
        },
      },
      {
        id: "ownerName",
        accessorFn: (row) => row.ownerName ?? "Open Pool",
        header: "Owner",
        cell: ({ row }) => (
          <span className="text-xs">
            {row.original.ownerName ?? (
              <span className="font-medium text-theirs">Open Pool</span>
            )}
          </span>
        ),
      },
      {
        id: "nextFollowUpAt",
        accessorKey: "nextFollowUpAt",
        header: "Next follow-up",
        cell: ({ row }) => {
          const v = row.original.nextFollowUpAt;
          if (!v) return <span className="text-xs text-muted-foreground">—</span>;
          return (
            <span className="text-xs tabular-nums">
              {new Intl.DateTimeFormat("en-US", {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              }).format(new Date(v))}
            </span>
          );
        },
        meta: {
          editable: (lead) => canEditLead(role, lead.status),
          editor: {
            type: "datetime",
            getValue: (lead) => toLocalDateTimeInput(lead.nextFollowUpAt),
            onCommit: async (lead, next) => {
              await patchLead(lead.id, {
                nextFollowUpAt: next ? new Date(next).toISOString() : null,
              });
            },
          },
        },
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const lead = row.original;
          const isPool =
            lead.status === "open" &&
            lead.ownerId === null &&
            lead.leadStage !== "lost" &&
            lead.leadStage !== "unqualified";
          return (
            <div className="flex items-center justify-end gap-1.5">
              {isPool && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-xs"
                  disabled={isClaiming}
                  onClick={(e) => {
                    e.stopPropagation();
                    claimLead(lead.id);
                  }}
                >
                  <UserPlus className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                  Claim
                </Button>
              )}
              {lead.status === "open" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    setClosingLead(lead);
                  }}
                >
                  <Handshake className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                  Close deal
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [projectCounts, filteredLeads.length, role, brandOptions, sourceOptions, claimLead, isClaiming, patchLead],
  );

  const exportUrl = (format: "csv" | "xlsx") => {
    const params = new URLSearchParams({ format });
    if (tab === "closed") params.set("status", "closed");
    if (tab === "pool") params.set("openPool", "true");
    if (tab === "my") params.set("ownerId", currentUserId);
    if (brandId) params.set("brandId", brandId);
    if (ownerId) params.set("ownerId", ownerId);
    if (q.trim()) params.set("search", q.trim());
    return `/api/exports/leads?${params.toString()}`;
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Leads"
        description="Work your pipeline, claim from the Open Pool, or close a commercial deal."
        actions={
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <Download data-icon="inline-start" aria-hidden="true" />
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
            <FormDialog
              title="New lead"
              icon={<Plus data-icon="inline-start" aria-hidden="true" />}
            >
              {(close) => (
                <LeadForm
                  owners={owners}
                  brands={brands}
                  sources={sources}
                  accounts={accounts}
                  onSaved={close}
                />
              )}
            </FormDialog>
          </div>
        }
      />

      <FormError error={leadsQuery.error ?? projectsQuery.error} />

      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = v as LeadTab;
          setTab(next);
          setAddress({ tab: next === "all" ? "" : next });
        }}
      >
        <TabsList>
          <TabsTrigger value="my">
            My Leads
            <Badge variant="secondary" className="ml-1.5 text-[11px] tabular-nums">
              {tabCounts.my}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="pool">
            Open Pool
            <Badge variant="secondary" className="ml-1.5 text-[11px] tabular-nums">
              {tabCounts.pool}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="all">
            All Leads
            <Badge variant="secondary" className="ml-1.5 text-[11px] tabular-nums">
              {tabCounts.all}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="closed">
            Closed
            <Badge variant="secondary" className="ml-1.5 text-[11px] tabular-nums">
              {tabCounts.closed}
            </Badge>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {leadsQuery.data.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No leads yet."
          description="Add the people the company is talking to. Close a deal once they pay."
        />
      ) : (
        <CommercialGrid
          gridName="leads"
          data={filteredLeads}
          columns={columns}
          searchPlaceholder="Search name, email, phone, brand…"
          searchValue={q}
          onSearchChange={setQ}
          datePreset={datePreset}
          onDatePresetChange={setDatePreset}
          brandOptions={brandOptions}
          brandValue={brandId}
          onBrandChange={setBrandId}
          ownerOptions={ownerOptions}
          ownerValue={ownerId}
          onOwnerChange={setOwnerId}
          currentFilters={{ tab, q, date: datePreset, brandId, ownerId }}
          onApplySavedFilters={(filters) => {
            const nextTab = typeof filters.tab === "string" ? (filters.tab as LeadTab) : "all";
            const nextQ = typeof filters.q === "string" ? filters.q : "";
            const nextDate =
              typeof filters.date === "string" ? (filters.date as GridDatePreset) : "all";
            const nextBrandId = typeof filters.brandId === "string" ? filters.brandId : "";
            const nextOwnerId = typeof filters.ownerId === "string" ? filters.ownerId : "";
            setTab(nextTab);
            setQ(nextQ);
            setDatePreset(nextDate);
            setBrandId(nextBrandId);
            setOwnerId(nextOwnerId);
            setAddress({
              tab: nextTab === "all" ? "" : nextTab,
              q: nextQ,
              date: nextDate === "all" ? "" : nextDate,
              brandId: nextBrandId,
              ownerId: nextOwnerId,
            });
          }}
          emptyState={
            <EmptyState icon={SearchX} title="No lead matches those filters.">
              <Button
                variant="outline"
                onClick={() => {
                  setQ("");
                  setBrandId("");
                  setOwnerId("");
                  setDatePreset("all");
                  setAddress({ q: "", brandId: "", ownerId: "", date: "" });
                }}
              >
                Clear filters
              </Button>
            </EmptyState>
          }
          totalsLabel="Summary"
        />
      )}

      {closingLead && (
        <CloseDealDrawer
          open={Boolean(closingLead)}
          onOpenChange={(open) => {
            if (!open) setClosingLead(null);
          }}
          leadId={closingLead.id}
          leadName={closingLead.name}
          defaultBrandId={closingLead.brandId}
          defaultSellerId={closingLead.ownerId ?? currentUserId}
          owners={owners}
        />
      )}
    </div>
  );
}
