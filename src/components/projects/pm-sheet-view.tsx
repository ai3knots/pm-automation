"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  type CommercialColumnDef,
  CommercialGrid,
} from "@/components/grid/commercial-grid";
import { Badge } from "@/components/ui/badge";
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

export type SheetProjectRow = BoardProjectDto & { id: string };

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
  staffList,
}: {
  mine: boolean;
  initialProjects: BoardProjectDto[];
  staffList: SheetStaffOption[];
}) {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  const projectsQuery = useQuery({
    queryKey: ["projects", "board", mine],
    queryFn: () => api<BoardProjectDto[]>(`/board/projects${mine ? "?mine=true" : ""}`),
    initialData: initialProjects,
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

  return (
    <div className="flex flex-col gap-4">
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
      />
    </div>
  );
}
