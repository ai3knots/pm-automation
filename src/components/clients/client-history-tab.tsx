"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { HISTORY_KINDS, HISTORY_LABELS, type HistoryKind, type HistoryPage } from "@/lib/client-history";
import type { WorkspaceDto } from "@/lib/workspace";

import { HistoryRow } from "./history-item";

const ALL = "all";

/** Everything on record about the client, newest first. The address holds the filters, so a link can open one item. */
export function ClientHistoryTab({
  clientId,
  books,
  canUndo,
  timeZone,
}: {
  clientId: string;
  books: WorkspaceDto["books"];
  canUndo: boolean;
  timeZone: string;
}) {
  const params = useSearchParams();
  const show = params.get("show");
  const kind = HISTORY_KINDS.find((k) => k === show) ?? null;
  const book = books.find((b) => b.id === params.get("book"))?.id ?? null;
  const wanted = params.get("item");

  const filter = (next: { kind?: HistoryKind | null; book?: string | null }) => {
    const query = new URLSearchParams({ tab: "history" });
    const nextKind = next.kind === undefined ? kind : next.kind;
    const nextBook = next.book === undefined ? book : next.book;
    if (nextKind) query.set("show", nextKind);
    if (nextBook) query.set("book", nextBook);
    window.history.replaceState(null, "", `?${query}`);
  };

  const history = useInfiniteQuery({
    queryKey: ["clients", clientId, "history", kind, book],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams();
      if (kind) query.set("kind", kind);
      if (book) query.set("book", book);
      if (pageParam) query.set("before", pageParam);
      return api<HistoryPage>(`/clients/${clientId}/history?${query}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } = history;
  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const titles = new Map(books.map((b) => [b.id, b.bookTitle]));

  // A link may point at something further back than the first page.
  const missing = !!wanted && !!data && !items.some((item) => item.id === wanted);
  useEffect(() => {
    if (missing && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [missing, hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          className="flex-wrap"
          aria-label="Show"
          value={kind ?? ALL}
          onValueChange={(next) => next && filter({ kind: next === ALL ? null : (next as HistoryKind) })}
        >
          <ToggleGroupItem value={ALL}>All</ToggleGroupItem>
          {HISTORY_KINDS.map((k) => (
            <ToggleGroupItem key={k} value={k}>
              {HISTORY_LABELS[k]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {books.length > 1 && (
          <Select value={book ?? ALL} onValueChange={(next) => filter({ book: next === ALL ? null : next })}>
            <SelectTrigger size="sm" className="max-w-64" aria-label="Book">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={ALL}>All books</SelectItem>
                {books.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.bookTitle}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
      </div>

      <FormError error={error} />
      {!data && !error && <Spinner className="mx-auto my-10" />}
      {data && items.length === 0 && <EmptyState icon={History} title="Nothing here yet." />}
      {items.length > 0 && (
        <ol className="divide-y rounded-xl border bg-card px-4">
          {items.map((item) => (
            <HistoryRow
              key={`${item.kind}-${item.id}`}
              clientId={clientId}
              item={item}
              bookTitle={item.bookId ? titles.get(item.bookId) : undefined}
              timeZone={timeZone}
              canUndo={canUndo}
              highlighted={item.id === wanted}
            />
          ))}
        </ol>
      )}
      {hasNextPage && (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage && <Spinner data-icon="inline-start" aria-hidden="true" />}
          Show older
        </Button>
      )}
    </div>
  );
}
