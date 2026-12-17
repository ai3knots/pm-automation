"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, FolderPlus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmButton } from "@/components/form-dialog";
import {
  type CommercialColumnDef,
  CommercialGrid,
} from "@/components/grid/commercial-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import type { BoardProjectDto } from "@/lib/board";
import { formatDate } from "@/lib/dates";
import {
  PROJECT_STAGES,
  PROJECT_STATES,
  type ProjectStage,
  type ProjectState,
  STAGE_LABELS,
  STATE_LABELS,
} from "@/lib/domain";
import { formatMoney } from "@/lib/money";

export type SheetProjectRow = BoardProjectDto & { id: string };

export type PendingDealRow = {
  id: string;
  dealNumber: string;
  title: string;
  clientName: string;
  brandName: string;
  grossAmountCents: number;
};

export type SheetStaffOption = {
  id: string;
  name: string;
  canBePm?: boolean;
  canBeAm?: boolean;
};

const STAGE_OPTIONS = PROJECT_STAGES.map((s) => ({
  value: s,
  label: STAGE_LABELS[s],
}));

const STATE_OPTIONS = PROJECT_STATES.map((s) => ({
  value: s,
  label: STATE_LABELS[s],
}));

export function PmSheetView({
  mine,
  initialProjects,
  initialPendingDeals,
  staffList,
}: {
  mine: boolean;
  initialProjects: BoardProjectDto[];
  initialPendingDeals: PendingDealRow[];
  staffList: SheetStaffOption[];
}) {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  const [trayOpen, setTrayOpen] = useState(initialPendingDeals.length > 0);
  const [assignments, setAssignments] = useState<
    Record<string, { pmId: string; amId: string }>
  >({});

  const projectsQuery = useQuery({
    queryKey: ["projects", "board", mine],
    queryFn: () => api<BoardProjectDto[]>(`/board/projects${mine ? "?mine=true" : ""}`),
    initialData: initialProjects,
  });

  const pendingDealsQuery = useQuery({
    queryKey: ["deals", "pending_pm"],
    queryFn: () => api<PendingDealRow[]>("/deals?handoffStatus=pending_pm"),
    initialData: initialPendingDeals,
  });

  const provisionMutation = useMutation({
    mutationFn: ({ dealId, pmId, amId }: { dealId: string; pmId: string; amId: string }) =>
      api(`/deals/${dealId}/provision`, {
        method: "POST",
        body: {
          pmId: pmId || null,
          amId: amId || null,
          standardWork: true,
        },
      }),
    onSuccess: () => {
      toast.success("Project provisioned");
      queryClient.invalidateQueries({ queryKey: ["deals"] });
      queryClient.invalidateQueries({ queryKey: ["projects", "board"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const patchProject = async (projectId: string, patch: Record<string, unknown>) => {
    await api(`/projects/${projectId}`, { method: "PATCH", body: patch });
    await queryClient.invalidateQueries({ queryKey: ["projects", "board"] });
    toast.success("Project updated");
  };

  const rows = useMemo<SheetProjectRow[]>(() => {
    const q = search.trim().toLowerCase();
    return projectsQuery.data
      .filter((item) => {
        if (!q) return true;
        const p = item.project;
        return `${p.bookTitle} ${p.clientName} ${p.pmName ?? ""} ${p.amName ?? ""}`
          .toLowerCase()
          .includes(q);
      })
      .map((item) => ({ ...item, id: item.project.id }));
  }, [projectsQuery.data, search]);

  const pmStaff = useMemo(() => staffList.filter((s) => s.canBePm), [staffList]);
  const amStaff = useMemo(() => staffList.filter((s) => s.canBeAm), [staffList]);

  const pmOptions = useMemo(
    () => [{ value: "", label: "Unassigned" }, ...pmStaff.map((s) => ({ value: s.id, label: s.name }))],
    [pmStaff],
  );
  const amOptions = useMemo(
    () => [{ value: "", label: "Unassigned" }, ...amStaff.map((s) => ({ value: s.id, label: s.name }))],
    [amStaff],
  );

  const columns = useMemo<CommercialColumnDef<SheetProjectRow>[]>(
    () => [
      {
        id: "bookTitle",
        accessorFn: (r) => r.project.bookTitle,
        header: "Book / Client",
        cell: ({ row }) => {
          const p = row.original.project;
          return (
            <div className="flex flex-col">
              <Link
                href={`/projects/${p.id}`}
                className="font-medium text-foreground hover:underline"
              >
                {p.bookTitle}
              </Link>
              <span className="text-xs text-muted-foreground">{p.clientName}</span>
            </div>
          );
        },
        meta: {
          footer: () => <span className="tabular-nums">{rows.length} projects</span>,
        },
      },
      {
        id: "pmId",
        accessorFn: (r) => r.project.pmName ?? "Unassigned",
        header: "PM",
        cell: ({ row }) => (
          <span className="text-xs">{row.original.project.pmName ?? "—"}</span>
        ),
        meta: {
          editor: {
            type: "select",
            options: pmOptions,
            getValue: (r) => r.project.pmId ?? "",
            onCommit: async (r, next) => {
              await patchProject(r.project.id, { pmId: next || null });
            },
          },
        },
      },
      {
        id: "amId",
        accessorFn: (r) => r.project.amName ?? "Unassigned",
        header: "AM",
        cell: ({ row }) => (
          <span className="text-xs">{row.original.project.amName ?? "—"}</span>
        ),
        meta: {
          editor: {
            type: "select",
            options: amOptions,
            getValue: (r) => r.project.amId ?? "",
            onCommit: async (r, next) => {
              await patchProject(r.project.id, { amId: next || null });
            },
          },
        },
      },
      {
        id: "stage",
        accessorFn: (r) => r.project.stage,
        header: "Stage",
        cell: ({ row }) => (
          <Badge variant="outline" className="text-xs">
            {STAGE_LABELS[row.original.project.stage]}
          </Badge>
        ),
        meta: {
          editor: {
            type: "select",
            options: STAGE_OPTIONS,
            getValue: (r) => r.project.stage,
            onCommit: async (r, next) => {
              await patchProject(r.project.id, { stage: next as ProjectStage });
            },
          },
        },
      },
      {
        id: "state",
        accessorFn: (r) => r.project.state,
        header: "State",
        cell: ({ row }) => (
          <Badge variant="secondary" className="text-xs">
            {STATE_LABELS[row.original.project.state]}
          </Badge>
        ),
        meta: {
          editor: {
            type: "select",
            options: STATE_OPTIONS,
            getValue: (r) => r.project.state,
            onCommit: async (r, next) => {
              await patchProject(r.project.id, { state: next as ProjectState });
            },
          },
        },
      },
      {
        id: "clientTargetDate",
        accessorFn: (r) => r.project.clientTargetDate ?? "",
        header: "Target date",
        cell: ({ row }) => (
          <span className="text-xs tabular-nums">
            {row.original.project.clientTargetDate
              ? formatDate(row.original.project.clientTargetDate)
              : "—"}
          </span>
        ),
        meta: {
          editor: {
            type: "date",
            getValue: (r) => r.project.clientTargetDate ?? "",
            onCommit: async (r, next) => {
              await patchProject(r.project.id, { clientTargetDate: next || null });
            },
          },
        },
      },
      {
        id: "waiting",
        accessorKey: "waiting",
        header: "Waiting",
        cell: ({ row }) => (
          <span className="text-xs tabular-nums">
            {row.original.waiting}
            {row.original.overdue > 0 && (
              <span className="ml-1 text-destructive">({row.original.overdue} late)</span>
            )}
          </span>
        ),
        meta: { align: "right", numeric: true },
      },
    ],
    [rows.length, pmOptions, amOptions],
  );

  const pendingDeals = pendingDealsQuery.data ?? [];
  const provisioningDealId = provisionMutation.isPending ? provisionMutation.variables?.dealId : undefined;

  return (
    <div className="flex flex-col gap-4">
      {pendingDeals.length > 0 && (
        <div className="rounded-xl border bg-card">
          <button
            type="button"
            aria-expanded={trayOpen}
            onClick={() => setTrayOpen((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium"
          >
            <div className="flex items-center gap-2">
              {trayOpen ? (
                <ChevronDown className="size-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-4" aria-hidden="true" />
              )}
              <span>Pending PM Assignment</span>
              <Badge variant="secondary" className="tabular-nums">
                {pendingDeals.length}
              </Badge>
            </div>
            <span className="text-xs text-muted-foreground">
              Closed deals waiting to be provisioned into projects
            </span>
          </button>

          {trayOpen && (
            <div className="divide-y border-t">
              {pendingDeals.map((deal) => {
                const pick = assignments[deal.id] ?? { pmId: "", amId: "" };
                return (
                  <div
                    key={deal.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="flex flex-col">
                      <div className="flex items-center gap-2">
                        <span className="font-medium tabular-nums">{deal.dealNumber}</span>
                        <span>{deal.clientName}</span>
                        <Badge variant="outline" className="text-xs">
                          {deal.brandName}
                        </Badge>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {deal.title} ·{" "}
                        <span className="tabular-nums">{formatMoney(deal.grossAmountCents)}</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={pick.pmId || "__none__"}
                        onValueChange={(v) =>
                          setAssignments((prev) => ({
                            ...prev,
                            [deal.id]: { ...pick, pmId: v === "__none__" ? "" : v },
                          }))
                        }
                      >
                        <SelectTrigger className="h-8 w-36 text-xs" aria-label="Assign PM">
                          <SelectValue placeholder="PM…" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="__none__">No PM</SelectItem>
                            {pmStaff.map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>

                      <Select
                        value={pick.amId || "__none__"}
                        onValueChange={(v) =>
                          setAssignments((prev) => ({
                            ...prev,
                            [deal.id]: { ...pick, amId: v === "__none__" ? "" : v },
                          }))
                        }
                      >
                        <SelectTrigger className="h-8 w-36 text-xs" aria-label="Assign AM">
                          <SelectValue placeholder="AM…" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="__none__">No AM</SelectItem>
                            {amStaff.map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>

                      {pick.pmId ? (
                        <Button
                          size="sm"
                          disabled={provisionMutation.isPending}
                          onClick={() =>
                            provisionMutation.mutate({
                              dealId: deal.id,
                              pmId: pick.pmId,
                              amId: pick.amId,
                            })
                          }
                        >
                          {provisioningDealId === deal.id ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <FolderPlus data-icon="inline-start" aria-hidden="true" />
                          )}
                          Provision
                        </Button>
                      ) : (
                        <ConfirmButton
                          size="sm"
                          title="Provision without a PM?"
                          description="No Project Manager is selected for this deal. You can assign one later from the sheet or project settings."
                          confirm="Provision anyway"
                          confirmVariant="default"
                          disabled={provisionMutation.isPending}
                          onConfirm={() =>
                            provisionMutation.mutate({
                              dealId: deal.id,
                              pmId: pick.pmId,
                              amId: pick.amId,
                            })
                          }
                        >
                          {provisioningDealId === deal.id ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <FolderPlus data-icon="inline-start" aria-hidden="true" />
                          )}
                          Provision
                        </ConfirmButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <CommercialGrid
        gridName="projects"
        data={rows}
        columns={columns}
        searchPlaceholder="Search book, client, PM, AM…"
        searchValue={search}
        onSearchChange={(value) => {
          setSearch(value);
          setAddress({ q: value });
        }}
        currentFilters={{ q: search }}
        onApplySavedFilters={(filters) => {
          const nextQ = typeof filters.q === "string" ? filters.q : "";
          setSearch(nextQ);
          setAddress({ q: nextQ });
        }}
        toolbarActions={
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
                  <a href="/api/exports/projects-sheet?format=csv">Export CSV</a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href="/api/exports/projects-sheet?format=xlsx">Export XLSX</a>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
    </div>
  );
}
