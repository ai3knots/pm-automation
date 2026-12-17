"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trophy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/layout/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { dateIn } from "@/lib/dates";
import { formatMoney, parseDollars } from "@/lib/money";
import type { LeaderboardEntry } from "@/server/targets";

import type { StaffMemberOption } from "./deal-drawer";

type LeaderboardResponse = {
  periodStart: string;
  periodEnd: string;
  elapsedRatio: number;
  entries: LeaderboardEntry[];
};

export function LeaderboardTab({
  brands,
  staffList,
  timeZone,
}: {
  brands: { id: string; name: string }[];
  staffList: StaffMemberOption[];
  timeZone?: string;
}) {
  const queryClient = useQueryClient();
  const resolvedTimeZone =
    timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const todayStr = dateIn(resolvedTimeZone, new Date());
  const [yr, mo] = todayStr.split("-").map(Number);
  const defaultStart = `${yr}-${String(mo).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const defaultEnd = `${yr}-${String(mo).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  const [team, setTeam] = useState<"all" | "front_sales" | "upsales">("all");
  const [periodStart, setPeriodStart] = useState(defaultStart);
  const [periodEnd, setPeriodEnd] = useState(defaultEnd);
  const [brandId, setBrandId] = useState("");

  // Set Target dialog state
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetStaffId, setTargetStaffId] = useState(staffList[0]?.id ?? "");
  const [targetDollars, setTargetDollars] = useState("25000");

  const query = useQuery({
    queryKey: ["leaderboard", team, periodStart, periodEnd, brandId],
    queryFn: () => {
      const params = new URLSearchParams({ periodStart, periodEnd });
      if (team !== "all") params.set("team", team);
      if (brandId) params.set("brandId", brandId);
      return api<LeaderboardResponse>(`/targets/leaderboard?${params.toString()}`);
    },
  });

  const createTarget = useMutation({
    mutationFn: async () => {
      const cents = parseDollars(targetDollars);
      if (!cents || cents <= 0) throw new Error("Enter a valid target amount");
      return api("/targets", {
        method: "POST",
        body: {
          scope: "individual",
          staffId: targetStaffId,
          metric: "net_cash_collected",
          periodStart,
          periodEnd,
          targetValue: cents,
        },
      });
    },
    onSuccess: () => {
      toast.success("Sales target saved");
      setTargetOpen(false);
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const entries = query.data?.entries ?? [];
  const podium = entries.slice(0, 3);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={team} onValueChange={(v) => setTeam(v as typeof team)}>
            <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter by team">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All teams</SelectItem>
                <SelectItem value="front_sales">Front Sales</SelectItem>
                <SelectItem value="upsales">Upsales</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <Input
            type="date"
            className="h-8 w-36 text-xs"
            value={periodStart}
            onChange={(e) => setPeriodStart(e.target.value)}
            aria-label="Period start"
          />
          <Input
            type="date"
            className="h-8 w-36 text-xs"
            value={periodEnd}
            onChange={(e) => setPeriodEnd(e.target.value)}
            aria-label="Period end"
          />

          <Select
            value={brandId || "__all__"}
            onValueChange={(v) => setBrandId(v === "__all__" ? "" : v)}
          >
            <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter by brand">
              <SelectValue placeholder="All brands" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="__all__">All brands</SelectItem>
                {brands.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <Dialog open={targetOpen} onOpenChange={setTargetOpen}>
          <DialogTrigger asChild>
            <Button size="sm" className="h-8 text-xs">
              <Plus className="size-3.5" data-icon="inline-start" aria-hidden="true" />
              Set target
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Set sales target</DialogTitle>
              <DialogDescription>
                Assign a net cash collected target for {periodStart} to {periodEnd}.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel>Staff member</FieldLabel>
                <Select value={targetStaffId} onValueChange={setTargetStaffId}>
                  <SelectTrigger aria-label="Staff member">
                    <SelectValue placeholder="Choose staff…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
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
                <FieldLabel>Target ($)</FieldLabel>
                <Input
                  className="tabular-nums"
                  value={targetDollars}
                  onChange={(e) => setTargetDollars(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button variant="outline" onClick={() => setTargetOpen(false)}>
                Cancel
              </Button>
              <Button disabled={createTarget.isPending} onClick={() => createTarget.mutate()}>
                {createTarget.isPending && <Spinner data-icon="inline-start" />}
                Save target
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {query.isLoading ? (
        <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Spinner /> Loading leaderboard…
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          icon={Trophy}
          title="No approved collections or targets in this period."
          description="Set a target or approve payments to populate the leaderboard."
        />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {podium.map((entry, idx) => {
              const pct =
                entry.attainmentBps !== null ? Math.round(entry.attainmentBps / 100) : null;
              return (
                <div
                  key={entry.staffId}
                  className="flex flex-col gap-2 rounded-xl border bg-card p-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted-foreground uppercase">
                      #{idx + 1} · {entry.role.replace("_", " ")}
                    </span>
                    {entry.pacingStatus && (
                      <Badge
                        variant={
                          entry.pacingStatus === "ahead"
                            ? "secondary"
                            : entry.pacingStatus === "behind"
                              ? "destructive"
                              : "outline"
                        }
                        className="text-[11px]"
                      >
                        {entry.pacingStatus.replace("_", " ")}
                      </Badge>
                    )}
                  </div>
                  <div className="font-heading text-lg font-semibold">{entry.staffName}</div>
                  <div className="text-xl font-bold tabular-nums">
                    {formatMoney(entry.netCashCents)}
                  </div>
                  {pct !== null && (
                    <div className="flex flex-col gap-1">
                      <Progress value={Math.min(100, pct)} className="h-1.5" />
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {pct}% of {formatMoney(entry.targetValue)}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b bg-muted/60 text-xs text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-2.5">Rep</th>
                  <th className="px-4 py-2.5 text-right">Collected</th>
                  <th className="px-4 py-2.5 text-right">Clawbacks</th>
                  <th className="px-4 py-2.5 text-right">Net cash</th>
                  <th className="px-4 py-2.5 text-right">Deals</th>
                  <th className="px-4 py-2.5 text-right">Target</th>
                  <th className="px-4 py-2.5 text-right">Attainment</th>
                  <th className="px-4 py-2.5">Pacing</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {entries.map((e) => {
                  const pct =
                    e.attainmentBps !== null ? `${(e.attainmentBps / 100).toFixed(1)}%` : "—";
                  return (
                    <tr key={e.staffId} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-medium">{e.staffName}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {formatMoney(e.collectedCents)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-destructive tabular-nums">
                        {formatMoney(e.clawbackCents)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        {formatMoney(e.netCashCents)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{e.dealCount}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {e.targetValue !== null ? formatMoney(e.targetValue) : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{pct}</td>
                      <td className="px-4 py-2.5">
                        {e.pacingStatus ? (
                          <Badge variant="outline" className="text-xs">
                            {e.pacingStatus.replace("_", " ")}
                          </Badge>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
