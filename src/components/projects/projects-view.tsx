"use client";

import { useSearchParams } from "next/navigation";

import { ProjectBoard } from "@/components/board/lazy";
import { PageHeader } from "@/components/layout/page-header";
import { Segments } from "@/components/layout/segments";
import type { BoardProjectDto } from "@/lib/board";

import { PmSheetView, type SheetStaffOption } from "./pm-sheet-view";
import { ProjectList } from "./project-list";

/** The projects as a list, board by stage, or editable PM sheet. */
export function ProjectsView({
  selfId,
  full,
  canMove,
  viewMode,
  mine,
  initialProjects,
  staffList = [],
}: {
  selfId: string;
  /** Whether they see clients and health. Without it the sheet is not offered. */
  full: boolean;
  /** Whether they may change a project's stage. */
  canMove: boolean;
  viewMode: "list" | "board" | "sheet";
  mine: boolean;
  initialProjects: BoardProjectDto[];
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
      <PageHeader title="Projects" />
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
            ...(full ? [{ label: "Sheet", href: sheetHref(mine), selected: viewMode === "sheet" }] : []),
          ]}
        />
      </div>
      <h2 className="sr-only">
        {viewMode === "board" ? "Board" : viewMode === "sheet" ? "Sheet" : "List"}
      </h2>
      {viewMode === "board" ? (
        <ProjectBoard mine={mine} canMove={canMove} initialCards={initialProjects} />
      ) : viewMode === "sheet" ? (
        <PmSheetView
          mine={mine}
          initialProjects={initialProjects}
          staffList={staffList}
        />
      ) : (
        <ProjectList mine={mine} selfId={selfId} full={full} initialProjects={initialProjects} />
      )}
    </div>
  );
}
