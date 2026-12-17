"use client";

import { BookOpen, Search, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import type { AppCapabilities } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { api } from "@/lib/api";
import { confirmLeaving } from "@/lib/unsaved";
import { cn } from "@/lib/utils";

type PaletteItem = {
  id: string;
  label: string;
  sublabel?: string;
  href: string;
  group: "Pages" | "Projects" | "Leads";
};

const NAV_DESTINATIONS: {
  label: string;
  href: string;
  capability?: keyof AppCapabilities;
}[] = [
  { label: "My work", href: "/my-work" },
  { label: "Client work", href: "/client-work", capability: "canClientWork" },
  { label: "Projects", href: "/projects", capability: "canProjects" },
  { label: "PM Sheet", href: "/projects?view=sheet", capability: "canProjects" },
  { label: "Leads", href: "/leads", capability: "canLeads" },
  { label: "Sales & Billing", href: "/sales", capability: "canSales" },
  { label: "Revenue Analytics", href: "/analytics", capability: "canAnalytics" },
  { label: "Agent inbox", href: "/agent-inbox", capability: "canAgentInbox" },
  { label: "Notifications", href: "/notifications" },
  { label: "Staff & Access", href: "/staff", capability: "canStaff" },
  { label: "Settings", href: "/settings", capability: "canSettings" },
  { label: "Account", href: "/account" },
];

export function CommandPalette({ capabilities }: { capabilities: AppCapabilities }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteItems, setRemoteItems] = useState<PaletteItem[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      setSearching(true);
      void (async () => {
        try {
          const results: PaletteItem[] = [];
          const requests: Promise<void>[] = [];

          if (capabilities.canProjects) {
            requests.push(
              api<{ id: string; bookTitle: string; clientName: string }[]>(
                `/board/projects?q=${encodeURIComponent(q)}`,
              )
                .then((projects) => {
                  for (const p of projects.slice(0, 5)) {
                    results.push({
                      id: `proj-${p.id}`,
                      label: p.bookTitle,
                      sublabel: p.clientName,
                      href: `/projects/${p.id}`,
                      group: "Projects",
                    });
                  }
                })
                .catch(() => {}),
            );
          }

          if (capabilities.canLeads) {
            requests.push(
              api<{ id: string; name: string; email: string | null }[]>(
                `/leads?q=${encodeURIComponent(q)}`,
              )
                .then((leads) => {
                  for (const l of leads.slice(0, 5)) {
                    results.push({
                      id: `lead-${l.id}`,
                      label: l.name,
                      sublabel: l.email ?? "Lead",
                      href: `/leads/${l.id}`,
                      group: "Leads",
                    });
                  }
                })
                .catch(() => {}),
            );
          }

          await Promise.all(requests);
          if (!cancelled) {
            setRemoteItems(results);
            setActiveIndex(0);
          }
        } finally {
          if (!cancelled) setSearching(false);
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [capabilities.canLeads, capabilities.canProjects, open, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const pages: PaletteItem[] = NAV_DESTINATIONS.filter(
      (d) => !d.capability || capabilities[d.capability],
    )
      .filter((d) => !q || d.label.toLowerCase().includes(q))
      .map((d) => ({
        id: `nav-${d.href}`,
        label: d.label,
        href: d.href,
        group: "Pages",
      }));
    const remote = q.length < 2 ? [] : remoteItems;
    return [...remote, ...pages];
  }, [capabilities, query, remoteItems]);

  const effectiveSearching = query.trim().length >= 2 && searching;

  const go = (href: string) => {
    if (!confirmLeaving()) return;
    setOpen(false);
    setQuery("");
    router.push(href);
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 gap-2 px-2.5 text-xs text-muted-foreground"
        onClick={() => setOpen(true)}
        aria-label="Quick search (Ctrl+K)"
      >
        <Search data-icon="inline-start" aria-hidden="true" />
        <span className="hidden sm:inline">Quick jump…</span>
        <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground sm:inline">
          ⌘K
        </kbd>
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setQuery("");
            setActiveIndex(0);
          }
        }}
      >
        <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="sr-only">
            <DialogTitle>Quick jump</DialogTitle>
            <DialogDescription>Search pages, books, and leads.</DialogDescription>
          </DialogHeader>
          <div className="flex items-center border-b px-3">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIndex((i) => Math.min(i + 1, Math.max(0, items.length - 1)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIndex((i) => Math.max(0, i - 1));
                } else if (e.key === "Enter" && items[activeIndex]) {
                  e.preventDefault();
                  go(items[activeIndex].href);
                }
              }}
              placeholder="Jump to a page, book, or lead…"
              aria-label="Search pages, books, and leads"
              className="border-0 shadow-none focus-visible:ring-0"
            />
          </div>
          <ScrollArea className="max-h-80 p-2">
            {items.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {effectiveSearching ? "Searching…" : "No matching destinations."}
              </p>
            ) : (
              <ul className="flex flex-col gap-0.5" role="listbox">
                {items.map((item, idx) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={idx === activeIndex}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => go(item.href)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                        idx === activeIndex
                          ? "bg-accent text-accent-foreground"
                          : "hover:bg-muted",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {item.group === "Projects" ? (
                          <BookOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : item.group === "Leads" ? (
                          <Users className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : null}
                        <span className="truncate font-medium">{item.label}</span>
                      </span>
                      {item.sublabel ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {item.sublabel}
                        </span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">{item.group}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </>
  );
}
