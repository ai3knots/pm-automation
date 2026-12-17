"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { flexRender, type RowData, type SortingState } from "@tanstack/react-table";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  type LegacyColumnDef,
  useLegacyTable,
} from "@tanstack/react-table/legacy";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  BookmarkPlus,
  Lock,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/layout/empty-state";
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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
import { cn } from "@/lib/utils";

export type GridName = "leads" | "deals" | "payments" | "projects";

export type GridFilterOption = {
  value: string;
  label: string;
};

export type GridDatePreset = "all" | "today" | "7d" | "30d" | "this_month";

export type SavedGridViewDto = {
  id: string;
  grid: GridName;
  name: string;
  ownerId: string;
  isShared: boolean;
  filters: Record<string, unknown>;
  columns: string[] | null;
};

export type CommercialCellEditor<TData> = {
  type: "text" | "select" | "date" | "datetime";
  options?: GridFilterOption[];
  placeholder?: string;
  getValue: (row: TData) => string;
  /** Must throw on failure (e.g. 409 expectedUpdatedAt conflict) so the grid rolls back & toasts. */
  onCommit: (row: TData, nextValue: string) => Promise<void>;
};

export type CommercialColumnMeta<TData> = {
  align?: "left" | "right" | "center";
  width?: number;
  editable?: (row: TData) => boolean;
  editor?: CommercialCellEditor<TData>;
  footer?: React.ReactNode | ((rows: TData[]) => React.ReactNode);
  numeric?: boolean;
};

export type CommercialColumnDef<TData extends RowData> = LegacyColumnDef<TData, unknown> & {
  meta?: CommercialColumnMeta<TData>;
};

export interface CommercialGridProps<TData extends RowData & { id: string }> {
  gridName?: GridName;
  data: TData[];
  columns: CommercialColumnDef<TData>[];
  getRowId?: (row: TData) => string;
  onRowClick?: (row: TData) => void;
  emptyState?: React.ReactNode;
  maxHeight?: number;
  rowHeight?: number;
  /** Filter bar props (URL-synced when omitted or using callbacks). */
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  datePreset?: GridDatePreset;
  onDatePresetChange?: (preset: GridDatePreset) => void;
  brandOptions?: GridFilterOption[];
  brandValue?: string;
  onBrandChange?: (brandId: string) => void;
  ownerOptions?: GridFilterOption[];
  ownerValue?: string;
  onOwnerChange?: (ownerId: string) => void;
  currentFilters?: Record<string, string>;
  onApplySavedFilters?: (filters: Record<string, unknown>) => void;
  extraFilters?: React.ReactNode;
  toolbarActions?: React.ReactNode;
  /** SQL-computed or pre-computed totals keyed by column id. */
  totals?: Record<string, React.ReactNode>;
  totalsLabel?: string;
}

const DATE_PRESET_LABELS: Record<GridDatePreset, string> = {
  all: "All dates",
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  this_month: "This month",
};

export function matchesDatePreset(isoDate: string | null | undefined, preset: GridDatePreset): boolean {
  if (preset === "all") return true;
  if (!isoDate) return false;
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === "today") return d >= startOfToday;
  if (preset === "7d") {
    const cutoff = new Date(startOfToday);
    cutoff.setDate(cutoff.getDate() - 6);
    return d >= cutoff;
  }
  if (preset === "30d") {
    const cutoff = new Date(startOfToday);
    cutoff.setDate(cutoff.getDate() - 29);
    return d >= cutoff;
  }
  if (preset === "this_month") {
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }
  return true;
}

export function CommercialGrid<TData extends RowData & { id: string }>({
  gridName,
  data,
  columns,
  getRowId = (row) => row.id,
  onRowClick,
  emptyState,
  maxHeight = 560,
  rowHeight = 46,
  searchPlaceholder = "Search…",
  searchValue,
  onSearchChange,
  datePreset,
  onDatePresetChange,
  brandOptions,
  brandValue,
  onBrandChange,
  ownerOptions,
  ownerValue,
  onOwnerChange,
  currentFilters,
  onApplySavedFilters,
  extraFilters,
  toolbarActions,
  totals,
  totalsLabel = "Totals",
}: CommercialGridProps<TData>) {
  const queryClient = useQueryClient();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number } | null>(null);
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    colId: string;
    value: string;
  } | null>(null);
  const [optimisticOverrides, setOptimisticOverrides] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Saved Grid Views
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [viewName, setViewName] = useState("");
  const [shareView, setShareView] = useState(false);
  const [viewToDelete, setViewToDelete] = useState<SavedGridViewDto | null>(null);

  const savedViews = useQuery({
    queryKey: ["grid-views", gridName],
    queryFn: () => api<SavedGridViewDto[]>(`/grid-views?grid=${gridName}`),
    enabled: Boolean(gridName),
  });

  const createView = useMutation({
    mutationFn: () =>
      api<SavedGridViewDto>("/grid-views", {
        method: "POST",
        body: {
          grid: gridName,
          name: viewName.trim(),
          isShared: shareView,
          filters: currentFilters ?? {},
        },
      }),
    onSuccess: () => {
      toast.success("Saved view created");
      setViewName("");
      setShareView(false);
      setSaveDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["grid-views", gridName] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteView = useMutation({
    mutationFn: (id: string) => api(`/grid-views/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Saved view deleted");
      setViewToDelete(null);
      queryClient.invalidateQueries({ queryKey: ["grid-views", gridName] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const table = useLegacyTable({
    data,
    columns,
    getRowId,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  const rows = table.getRowModel().rows;
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0 ? totalSize - virtualItems[virtualItems.length - 1].end : 0;

  const focusCellElement = useCallback((rowIdx: number, colIdx: number) => {
    setFocusedCell({ row: rowIdx, col: colIdx });
    virtualizer.scrollToIndex(rowIdx, { align: "auto" });
    requestAnimationFrame(() => {
      const el = scrollContainerRef.current?.querySelector<HTMLElement>(
        `[data-grid-cell="${rowIdx}:${colIdx}"]`,
      );
      el?.focus();
    });
  }, [virtualizer]);

  const startEdit = useCallback(
    (rowIdx: number, colIdx: number) => {
      const row = rows[rowIdx];
      const cell = row?.getVisibleCells()[colIdx];
      if (!row || !cell) return;
      const meta = cell.column.columnDef.meta as CommercialColumnMeta<TData> | undefined;
      if (!meta?.editor) return;
      if (meta.editable && !meta.editable(row.original)) {
        toast.error("You do not have permission to edit this cell");
        return;
      }
      const val = meta.editor.getValue(row.original);
      setEditingCell({ rowId: row.id, colId: cell.column.id, value: val });
    },
    [rows],
  );

  const commitEdit = useCallback(
    async (rowIdx: number, colIdx: number, nextValue: string) => {
      const row = rows[rowIdx];
      const cell = row?.getVisibleCells()[colIdx];
      if (!row || !cell) {
        setEditingCell(null);
        return;
      }
      const meta = cell.column.columnDef.meta as CommercialColumnMeta<TData> | undefined;
      if (!meta?.editor) {
        setEditingCell(null);
        return;
      }
      const prevValue = meta.editor.getValue(row.original);
      setEditingCell(null);
      if (nextValue === prevValue) {
        focusCellElement(rowIdx, colIdx);
        return;
      }

      const key = `${row.id}:${cell.column.id}`;
      setOptimisticOverrides((prev) => ({ ...prev, [key]: nextValue }));
      setSavingKey(key);
      try {
        await meta.editor.onCommit(row.original, nextValue);
        setOptimisticOverrides((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      } catch (err) {
        setOptimisticOverrides((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        toast.error(err instanceof Error ? err.message : "Could not save change");
      } finally {
        setSavingKey(null);
        focusCellElement(rowIdx, colIdx);
      }
    },
    [rows, focusCellElement],
  );

  const handleCellKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTableCellElement>, rowIdx: number, colIdx: number) => {
      const colCount = table.getVisibleLeafColumns().length;
      const row = rows[rowIdx];
      const cell = row?.getVisibleCells()[colIdx];
      const isEditing =
        editingCell?.rowId === row?.id && editingCell?.colId === cell?.column.id;

      if (isEditing) {
        if (e.key === "Escape") {
          e.preventDefault();
          setEditingCell(null);
          focusCellElement(rowIdx, colIdx);
        } else if (e.key === "Enter") {
          e.preventDefault();
          void commitEdit(rowIdx, colIdx, editingCell.value);
        }
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (rowIdx + 1 < rows.length) focusCellElement(rowIdx + 1, colIdx);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (rowIdx > 0) focusCellElement(rowIdx - 1, colIdx);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (colIdx + 1 < colCount) focusCellElement(rowIdx, colIdx + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (colIdx > 0) focusCellElement(rowIdx, colIdx - 1);
      } else if (e.key === "Enter" || e.key === "F2") {
        const meta = cell?.column.columnDef.meta as CommercialColumnMeta<TData> | undefined;
        if (meta?.editor) {
          e.preventDefault();
          startEdit(rowIdx, colIdx);
        } else if (e.key === "Enter" && onRowClick && row) {
          e.preventDefault();
          onRowClick(row.original);
        }
      }
    },
    [table, rows, editingCell, focusCellElement, commitEdit, startEdit, onRowClick],
  );

  const visibleColumns = table.getVisibleLeafColumns();
  const footerRows = useMemo(() => rows.map((r) => r.original), [rows]);
  const hasFooter = useMemo(
    () =>
      Boolean(totals) ||
      visibleColumns.some(
        (col) => Boolean((col.columnDef.meta as CommercialColumnMeta<TData> | undefined)?.footer),
      ),
    [totals, visibleColumns],
  );

  const showToolbar =
    Boolean(onSearchChange) ||
    Boolean(onDatePresetChange) ||
    Boolean(brandOptions) ||
    Boolean(ownerOptions) ||
    Boolean(extraFilters) ||
    Boolean(gridName) ||
    Boolean(toolbarActions);

  return (
    <div className="flex flex-col gap-3">
      {showToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            {onSearchChange && (
              <div className="relative w-60">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={searchValue ?? ""}
                  onChange={(e) => {
                    onSearchChange(e.target.value);
                    setAddress({ q: e.target.value });
                  }}
                  placeholder={searchPlaceholder}
                  className="h-8 pl-8 text-sm"
                  aria-label={searchPlaceholder}
                />
              </div>
            )}

            {onDatePresetChange && (
              <Select
                value={datePreset ?? "all"}
                onValueChange={(v) => {
                  const next = v as GridDatePreset;
                  onDatePresetChange(next);
                  setAddress({ date: next === "all" ? "" : next });
                }}
              >
                <SelectTrigger className="h-8 w-36 text-xs" aria-label="Date preset">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {Object.entries(DATE_PRESET_LABELS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}

            {brandOptions && onBrandChange && (
              <Select
                value={brandValue || "__all__"}
                onValueChange={(v) => {
                  const next = v === "__all__" ? "" : v;
                  onBrandChange(next);
                  setAddress({ brandId: next });
                }}
              >
                <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter by brand">
                  <SelectValue placeholder="All brands" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="__all__">All brands</SelectItem>
                    {brandOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}

            {ownerOptions && onOwnerChange && (
              <Select
                value={ownerValue || "__all__"}
                onValueChange={(v) => {
                  const next = v === "__all__" ? "" : v;
                  onOwnerChange(next);
                  setAddress({ ownerId: next });
                }}
              >
                <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter by owner">
                  <SelectValue placeholder="All owners" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="__all__">All owners</SelectItem>
                    {ownerOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}

            {extraFilters}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {gridName && (
              <div className="flex items-center gap-1">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="h-8 text-xs">
                      <Bookmark className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                      Views
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    {savedViews.data && savedViews.data.length > 0 ? (
                      <DropdownMenuGroup>
                        {savedViews.data.map((view) => (
                          <div key={view.id} className="flex items-center gap-1 pr-1">
                            <DropdownMenuItem
                              className="min-w-0 flex-1"
                              onSelect={() => {
                                onApplySavedFilters?.(view.filters ?? {});
                                toast.success(`Applied view "${view.name}"`);
                              }}
                            >
                              <span className="truncate">{view.name}</span>
                            </DropdownMenuItem>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Delete view ${view.name}`}
                              className="shrink-0 text-muted-foreground hover:text-destructive"
                              onClick={(e) => {
                                e.stopPropagation();
                                setViewToDelete(view);
                              }}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        ))}
                      </DropdownMenuGroup>
                    ) : (
                      <div className="px-2 py-1.5 text-xs text-muted-foreground">
                        No saved views yet
                      </div>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem onSelect={() => setSaveDialogOpen(true)}>
                        <BookmarkPlus className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                        Save current view…
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>

                <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Save grid view</DialogTitle>
                      <DialogDescription>
                        Save your current filters so you can jump back to them in one click.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="flex flex-col gap-3 py-2">
                      <Input
                        placeholder="e.g. Hot Google Ads leads"
                        aria-label="View name"
                        value={viewName}
                        onChange={(e) => setViewName(e.target.value)}
                      />
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={shareView}
                          onCheckedChange={(checked) => setShareView(checked === true)}
                        />
                        Share with team
                      </label>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setSaveDialogOpen(false)}>
                        Cancel
                      </Button>
                      <Button
                        disabled={!viewName.trim() || createView.isPending}
                        onClick={() => createView.mutate()}
                      >
                        {createView.isPending && <Spinner data-icon="inline-start" />}
                        Save view
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>

                <AlertDialog
                  open={Boolean(viewToDelete)}
                  onOpenChange={(open) => {
                    if (!open) setViewToDelete(null);
                  }}
                >
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete saved view?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This will permanently remove &ldquo;{viewToDelete?.name}&rdquo;.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => {
                          if (viewToDelete) deleteView.mutate(viewToDelete.id);
                        }}
                        disabled={deleteView.isPending}
                      >
                        {deleteView.isPending && <Spinner data-icon="inline-start" />}
                        Delete
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            )}

            {toolbarActions}
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        emptyState ?? (
          <EmptyState title="No matching records." />
        )
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <div
            ref={scrollContainerRef}
            style={{ maxHeight }}
            className="relative overflow-auto"
          >
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 border-b bg-muted/90 backdrop-blur">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const meta = header.column.columnDef.meta as
                        | CommercialColumnMeta<TData>
                        | undefined;
                      const sorted = header.column.getIsSorted();
                      const canSort = header.column.getCanSort();
                      return (
                        <th
                          key={header.id}
                          style={meta?.width ? { width: meta.width } : undefined}
                          className={cn(
                            "px-3 py-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase select-none",
                            meta?.align === "right" && "text-right",
                            meta?.align === "center" && "text-center",
                          )}
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className={cn(
                                "inline-flex items-center gap-1 hover:text-foreground",
                                meta?.align === "right" && "flex-row-reverse",
                              )}
                            >
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {sorted === "asc" ? (
                                <ArrowUp className="size-3.5" aria-hidden="true" />
                              ) : sorted === "desc" ? (
                                <ArrowDown className="size-3.5" aria-hidden="true" />
                              ) : (
                                <ArrowUpDown className="size-3 opacity-40" aria-hidden="true" />
                              )}
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>

              <tbody className="divide-y">
                {paddingTop > 0 && (
                  <tr>
                    <td colSpan={visibleColumns.length} style={{ height: paddingTop }} />
                  </tr>
                )}

                {virtualItems.map((virtualRow) => {
                  const row = rows[virtualRow.index];
                  return (
                    <tr
                      key={row.id}
                      data-index={virtualRow.index}
                      onClick={() => {
                        if (!editingCell && onRowClick) onRowClick(row.original);
                      }}
                      className={cn(
                        "transition-colors hover:bg-muted/40",
                        onRowClick && "cursor-pointer",
                      )}
                    >
                      {row.getVisibleCells().map((cell, colIdx) => {
                        const meta = cell.column.columnDef.meta as
                          | CommercialColumnMeta<TData>
                          | undefined;
                        const key = `${row.id}:${cell.column.id}`;
                        const isEditing =
                          editingCell?.rowId === row.id && editingCell?.colId === cell.column.id;
                        const isFocused =
                          focusedCell?.row === virtualRow.index && focusedCell?.col === colIdx;
                        const hasEditor = Boolean(meta?.editor);
                        const canEdit =
                          hasEditor && (!meta?.editable || meta.editable(row.original));
                        const optimisticVal = optimisticOverrides[key];
                        const resolvedOptimistic =
                          optimisticVal !== undefined
                            ? (meta?.editor?.options?.find((opt) => opt.value === optimisticVal)
                                ?.label ?? optimisticVal)
                            : undefined;
                        const colLabel =
                          typeof cell.column.columnDef.header === "string"
                            ? cell.column.columnDef.header
                            : cell.column.id;
                        const cellTabIndex =
                          isFocused || (!focusedCell && virtualRow.index === 0 && colIdx === 0)
                            ? 0
                            : -1;

                        return (
                          <td
                            key={cell.id}
                            tabIndex={cellTabIndex}
                            data-grid-cell={`${virtualRow.index}:${colIdx}`}
                            aria-readonly={hasEditor && !canEdit ? true : undefined}
                            onFocus={() => setFocusedCell({ row: virtualRow.index, col: colIdx })}
                            onClick={(e) => {
                              if (hasEditor) e.stopPropagation();
                            }}
                            onDoubleClick={(e) => {
                              if (hasEditor) {
                                e.stopPropagation();
                                startEdit(virtualRow.index, colIdx);
                              }
                            }}
                            onKeyDown={(e) => handleCellKeyDown(e, virtualRow.index, colIdx)}
                            className={cn(
                              "group/cell px-3 py-2 align-middle outline-none",
                              meta?.align === "right" && "text-right",
                              meta?.align === "center" && "text-center",
                              meta?.numeric && "tabular-nums",
                              isFocused && "ring-2 ring-ring ring-inset",
                              hasEditor && canEdit && "cursor-text",
                            )}
                          >
                            {isEditing && meta?.editor ? (
                              <div onClick={(e) => e.stopPropagation()}>
                                {meta.editor.type === "select" ? (
                                  <select
                                    autoFocus
                                    aria-label={colLabel}
                                    value={editingCell.value}
                                    onChange={(e) => {
                                      void commitEdit(virtualRow.index, colIdx, e.target.value);
                                    }}
                                    onBlur={() => setEditingCell(null)}
                                    className="h-7 w-full rounded border bg-background px-1.5 text-xs text-foreground"
                                  >
                                    {meta.editor.options?.map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    autoFocus
                                    aria-label={colLabel}
                                    type={
                                      meta.editor.type === "datetime"
                                        ? "datetime-local"
                                        : meta.editor.type
                                    }
                                    value={editingCell.value}
                                    placeholder={meta.editor.placeholder}
                                    onChange={(e) =>
                                      setEditingCell((prev) =>
                                        prev ? { ...prev, value: e.target.value } : null,
                                      )
                                    }
                                    onBlur={() =>
                                      void commitEdit(virtualRow.index, colIdx, editingCell.value)
                                    }
                                    className="h-7 w-full rounded border bg-background px-2 text-xs text-foreground"
                                  />
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    "min-w-0 flex-1",
                                    savingKey === key && "opacity-60",
                                  )}
                                >
                                  {resolvedOptimistic !== undefined
                                    ? resolvedOptimistic
                                    : flexRender(cell.column.columnDef.cell, cell.getContext())}
                                </span>
                                {savingKey === key && <Spinner className="size-3 shrink-0" />}
                                {hasEditor && canEdit && savingKey !== key && (
                                  <Pencil
                                    className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/cell:opacity-60"
                                    aria-hidden="true"
                                  />
                                )}
                                {hasEditor && !canEdit && (
                                  <Lock
                                    className="size-3 shrink-0 text-muted-foreground/50"
                                    aria-label="Read-only"
                                  />
                                )}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}

                {paddingBottom > 0 && (
                  <tr>
                    <td colSpan={visibleColumns.length} style={{ height: paddingBottom }} />
                  </tr>
                )}
              </tbody>

              {hasFooter && (
                <tfoot className="sticky bottom-0 z-10 border-t bg-muted/95 font-medium backdrop-blur">
                  <tr>
                    {visibleColumns.map((col, idx) => {
                      const meta = col.columnDef.meta as
                        | CommercialColumnMeta<TData>
                        | undefined;
                      const footerVal = totals?.[col.id] ?? (
                        typeof meta?.footer === "function"
                          ? meta.footer(footerRows)
                          : meta?.footer
                      );
                      return (
                        <td
                          key={col.id}
                          className={cn(
                            "px-3 py-2 text-xs tabular-nums",
                            meta?.align === "right" && "text-right",
                            meta?.align === "center" && "text-center",
                          )}
                        >
                          {idx === 0 && !footerVal ? totalsLabel : footerVal}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
