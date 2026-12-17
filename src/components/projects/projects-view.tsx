"use client";

import { FolderPlus, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { ProjectBoard } from "@/components/board/lazy";
import { FormDialog } from "@/components/form-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { Segments } from "@/components/layout/segments";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { BoardProjectDto } from "@/lib/board";

import { type PendingDealRow, PmSheetView, type SheetStaffOption } from "./pm-sheet-view";
import { ProjectForm } from "./project-form";
import { ProjectList } from "./project-list";

/** The projects as a list, board by stage, or editable PM sheet. */
export function ProjectsView({
  viewMode,
  mine,
  initialProjects,
  initialPendingDeals = [],
  staffList = [],
}: {
  viewMode: "list" | "board" | "sheet";
  mine: boolean;
  initialProjects: BoardProjectDto[];
  initialPendingDeals?: PendingDealRow[];
  staffList?: SheetStaffOption[];
}) {
  const searchParams = useSearchParams();
  const q = searchParams.get("q")?.trim() ?? "";

  const withQuery = (base: string, params: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) sp.set(k, v);
    }
    if (q) sp.set("q", q);
    const qs = sp.toString();
    return qs ? `${base}?${qs}` : base;
  };

  const boardHref = (whose: boolean) =>
    withQuery("/projects", { view: "board", whose: whose ? "mine" : undefined });
  const sheetHref = (whose: boolean) =>
    withQuery("/projects", { view: "sheet", whose: whose ? "mine" : undefined });
  const listHref = (whose: boolean) =>
    withQuery("/projects", { view: whose ? "mine" : undefined });
  const href =
    viewMode === "board" ? boardHref : viewMode === "sheet" ? sheetHref : listHref;

  return (
    <div
      data-wide={viewMode === "board" || viewMode === "sheet" ? true : undefined}
      className="flex min-w-0 flex-col gap-5"
    >
      <PageHeader
        title="Projects"
        actions={
          <FormDialog
            title="New project"
            icon={<Plus data-icon="inline-start" aria-hidden="true" />}
            side
          >
            {(close) => <ProjectForm onSaved={close} />}
          </FormDialog>
        }
      />
      <div className="flex flex-wrap gap-3">
        <Segments
          label="Filter projects"
          items={[
            { label: "All projects", href: href(false), selected: !mine },
            { label: "My projects", href: href(true), selected: mine },
          ]}
        />
        <Segments
          label="Layout"
          items={[
            { label: "List", href: listHref(mine), selected: viewMode === "list" },
            { label: "Board", href: boardHref(mine), selected: viewMode === "board" },
            { label: "Sheet", href: sheetHref(mine), selected: viewMode === "sheet" },
          ]}
        />
      </div>
      {initialPendingDeals.length > 0 && viewMode !== "sheet" && (
        <Alert>
          <FolderPlus aria-hidden="true" />
          <AlertTitle>
            {initialPendingDeals.length}{" "}
            {initialPendingDeals.length === 1 ? "deal is" : "deals are"} waiting for PM assignment
          </AlertTitle>
          <AlertDescription>
            Closed deals need a Project Manager assigned before they are provisioned into projects.
          </AlertDescription>
          <AlertAction>
            <Button asChild size="sm" variant="outline">
              <Link href={sheetHref(mine)}>Assign in Sheet</Link>
            </Button>
          </AlertAction>
        </Alert>
      )}
      <h2 className="sr-only">
        {viewMode === "board" ? "Board" : viewMode === "sheet" ? "Sheet" : "List"}
      </h2>
      {viewMode === "board" ? (
        <ProjectBoard mine={mine} initialCards={initialProjects} />
      ) : viewMode === "sheet" ? (
        <PmSheetView
          mine={mine}
          initialProjects={initialProjects}
          initialPendingDeals={initialPendingDeals}
          staffList={staffList}
        />
      ) : (
        <ProjectList mine={mine} initialProjects={initialProjects} />
      )}
    </div>
  );
}
