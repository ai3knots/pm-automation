"use client";

import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  CreditCard,
  FileText,
  FolderKanban,
  Mail,
  Phone,
  ShieldAlert,
  Sparkles,
  User,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
  AskAiDrawer,
  type AskAiDrawerRequest,
  citationHref,
} from "@/components/ai/ask-ai-drawer";
import { ClientAuditChat } from "@/components/ai/client-audit-chat";
import { PageHeader } from "@/components/layout/page-header";
import { LeadEmailsTab } from "@/components/leads/lead-emails-tab";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AuditCitation } from "@/lib/comment-sources";
import { formatDateTime } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import type { ClientAuditDossierDto, ClientAuditFindingDto } from "@/server/analytics/client-audit";

const STATUS_BADGE: Record<
  ClientAuditDossierDto["audit"]["overallStatus"],
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  healthy: { label: "Healthy", variant: "secondary" },
  watch: { label: "Watch", variant: "outline" },
  at_risk: { label: "At Risk", variant: "default" },
  critical: { label: "Critical", variant: "destructive" },
};

const HEALTH_BADGE: Record<string, string> = {
  green: "bg-done-surface text-done border-done/30",
  yellow: "bg-theirs-surface text-theirs border-theirs/30",
  red: "bg-alert-surface text-destructive border-destructive/30",
};

const VALID_TABS = new Set(["ai_chat", "emails", "calls", "tasks_concerns", "files", "ai_memory", "financials"]);

function tabForAnchor(hash: string): string | null {
  if (hash.startsWith("#email-")) return "emails";
  if (hash.startsWith("#call-")) return "calls";
  if (hash.startsWith("#file-")) return "files";
  if (hash.startsWith("#payment-") || hash.startsWith("#deal-")) return "financials";
  if (hash.startsWith("#concern-") || hash.startsWith("#card-")) return "tasks_concerns";
  if (hash.startsWith("#memory-") || hash.startsWith("#proposal-")) return "ai_memory";
  return null;
}

export function ClientAuditView({
  dossier,
  timeZone,
  initialTab,
}: {
  dossier: ClientAuditDossierDto;
  timeZone: string;
  initialTab?: string;
}) {
  const { client, audit, financials, projects, tasks, calls, files, memories, aiGovernance, leadNotes } = dossier;
  const router = useRouter();
  const searchParams = useSearchParams();

  const tabFromUrl = searchParams.get("tab");
  const resolvedInitialTab =
    tabFromUrl && VALID_TABS.has(tabFromUrl)
      ? tabFromUrl
      : initialTab && VALID_TABS.has(initialTab)
        ? initialTab
        : "emails";

  const [activeTab, setActiveTabState] = useState(resolvedInitialTab);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerRequest, setDrawerRequest] = useState<AskAiDrawerRequest | null>(null);
  const [inlineRequest, setInlineRequest] = useState<AskAiDrawerRequest | null>(null);

  const setActiveTab = useCallback(
    (nextTab: string) => {
      setActiveTabState(nextTab);
      const next = new URLSearchParams(searchParams.toString());
      next.set("tab", nextTab);
      router.replace(`/clients/${client.id}/audit?${next.toString()}`, { scroll: false });
    },
    [client.id, router, searchParams],
  );

  const jumpToAnchor = useCallback(
    (anchor: string) => {
      const clean = anchor.startsWith("#") ? anchor : `#${anchor}`;
      const targetTab = tabForAnchor(clean);
      if (targetTab) setActiveTab(targetTab);
      const id = clean.slice(1);
      setHighlightId(id);
      requestAnimationFrame(() => {
        setTimeout(() => {
          document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
      });
      setTimeout(() => setHighlightId((prev) => (prev === id ? null : prev)), 2500);
    },
    [setActiveTab],
  );

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.hash) {
      const h = window.location.hash;
      const t = setTimeout(() => jumpToAnchor(h), 0);
      return () => clearTimeout(t);
    }
  }, [jumpToAnchor]);

  const openAiWith = (prompt: string, mode: AskAiDrawerRequest["mode"] = "qa") => {
    setInlineRequest({ prompt, mode, nonce: Date.now() });
    setActiveTab("ai_chat");
    requestAnimationFrame(() => {
      document.getElementById("client-audit-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const handleCitationNavigate = (c: AuditCitation) => {
    if (c.kind === "proposal") {
      jumpToAnchor(`#proposal-${c.proposalId}`);
      return;
    }
    const href = citationHref(client.id, c);
    const hashIdx = href.indexOf("#");
    if (hashIdx !== -1) {
      jumpToAnchor(href.slice(hashIdx));
    } else {
      router.push(href);
    }
  };

  const statusMeta = STATUS_BADGE[audit.overallStatus];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[
          { label: "Leads", href: "/leads" },
          { label: client.name, href: `/leads/${client.id}` },
          { label: "Client Audit" },
        ]}
        title={`${client.name} — Client Audit`}
        description="Unified 360° audit dossier combining deterministic billing, promise, delivery, and voice QA signals with the Internal AI Harness."
        badges={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            <Badge variant="outline" className="tabular-nums">
              Risk {audit.riskScore}/100
            </Badge>
            {client.brand ? (
              <Badge variant="outline">{client.brand.name}</Badge>
            ) : null}
            <Badge variant="secondary">{client.leadStage}</Badge>
            {client.doNotCallAt ? <Badge variant="destructive">Do Not Call</Badge> : null}
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                openAiWith(
                  "Run a full Client Audit across billing, promises, comms, voice QA, tasks, and AI governance.",
                  "full_audit",
                )
              }
            >
              <Sparkles data-icon="inline-start" aria-hidden="true" />
              Run Full Client Audit
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setDrawerOpen(true)}
            >
              <Bot data-icon="inline-start" aria-hidden="true" />
              Client Audit AI
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/leads/${client.id}`}>Lead Record</Link>
            </Button>
          </div>
        }
      />

      {/* Deterministic SLA & Pitch-Block Strip */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-4 py-3 text-xs">
        {audit.pitchBlocked && (
          <Badge variant="destructive" className="gap-1">
            <ShieldAlert className="size-3" aria-hidden="true" />
            Pitch Blocked: {audit.pitchBlockReasons.join("; ")}
          </Badge>
        )}
        <Badge
          variant="outline"
          className={`tabular-nums ${
            audit.counts.critical > 0
              ? "border-destructive/40 bg-alert-surface text-destructive"
              : "text-muted-foreground opacity-50"
          }`}
        >
          Critical: {audit.counts.critical}
        </Badge>
        <Badge
          variant="outline"
          className={`tabular-nums ${
            audit.counts.warning > 0
              ? "border-theirs/40 bg-theirs-surface text-theirs"
              : "text-muted-foreground opacity-50"
          }`}
        >
          Warnings: {audit.counts.warning}
        </Badge>
        <Badge
          variant="outline"
          className={`tabular-nums ${
            audit.slaMetrics.overdueClientTasks > 0
              ? "border-destructive/40 bg-alert-surface text-destructive"
              : "text-muted-foreground opacity-50"
          }`}
        >
          Overdue Client Tasks: {audit.slaMetrics.overdueClientTasks}
        </Badge>
        <Badge
          variant="outline"
          className={`tabular-nums ${
            audit.slaMetrics.unconfirmedPromises > 0
              ? "border-theirs/40 bg-theirs-surface text-theirs"
              : "text-muted-foreground opacity-50"
          }`}
        >
          Unconfirmed Promises: {audit.slaMetrics.unconfirmedPromises}
        </Badge>
        <Badge
          variant="outline"
          className={`tabular-nums ${
            audit.slaMetrics.pendingProposals > 0
              ? "border-theirs/40 bg-theirs-surface text-theirs"
              : "text-muted-foreground opacity-50"
          }`}
        >
          Pending AI Proposals: {audit.slaMetrics.pendingProposals}
        </Badge>
        {audit.slaMetrics.unansweredEmailHours !== null && (
          <Badge variant="outline" className="tabular-nums">
            Unanswered Inbound: {audit.slaMetrics.unansweredEmailHours}h
          </Badge>
        )}
        {financials && audit.slaMetrics.arrearsCents > 0 && (
          <Badge variant="destructive" className="tabular-nums">
            Arrears: {formatMoney(audit.slaMetrics.arrearsCents)}
          </Badge>
        )}
      </div>

      {/* Deterministic Audit Findings Panel */}
      {audit.findings.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 font-heading text-base">
              <AlertTriangle className="size-4 text-theirs" aria-hidden="true" />
              Deterministic Audit Findings ({audit.findings.length})
            </CardTitle>
            <CardDescription>
              Computed directly from billing, handoff, health, task, and comms records.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {audit.findings.map((f: ClientAuditFindingDto) => (
              <div
                key={f.id}
                className="flex flex-col justify-between gap-2 rounded-md border p-3 text-sm"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      variant={
                        f.severity === "critical"
                          ? "destructive"
                          : f.severity === "warning"
                            ? "default"
                            : "secondary"
                      }
                    >
                      {f.severity}
                    </Badge>
                    <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      {f.category.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="font-medium">{f.title}</p>
                  <p className="text-xs text-muted-foreground">{f.detail}</p>
                  <p className="text-xs text-foreground/80">
                    <span className="font-medium">Action:</span> {f.recommendedAction}
                  </p>
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => openAiWith(f.investigatePrompt, "qa")}
                  >
                    <Sparkles data-icon="inline-start" className="text-primary" aria-hidden="true" />
                    Investigate with AI
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Client Profile & Team Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 font-heading text-base">
              <User className="size-4 text-muted-foreground" aria-hidden="true" />
              Client Profile
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-y-2 text-sm">
            <span className="text-muted-foreground">Email</span>
            <span className="truncate font-medium">{client.email ?? "—"}</span>
            <span className="text-muted-foreground">Phone</span>
            <span className="font-medium">{client.phone ?? "—"}</span>
            <span className="text-muted-foreground">Preferred</span>
            <span className="font-medium capitalize">{client.preferredChannel ?? "—"}</span>
            <span className="text-muted-foreground">Lead Owner</span>
            <span className="font-medium">{client.owner?.name ?? "Open Pool"}</span>
            <span className="text-muted-foreground">Source</span>
            <span className="truncate font-medium">
              {client.source ?? client.utmSource ?? "—"}
            </span>
            <span className="text-muted-foreground">Closed</span>
            <span className="font-medium">
              {client.closedAt ? formatDateTime(client.closedAt, timeZone) : "Not closed"}
            </span>
          </CardContent>
        </Card>

        {financials ? (
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 font-heading text-base">
                <CreditCard className="size-4 text-muted-foreground" aria-hidden="true" />
                Financial &amp; Billing Audit
              </CardTitle>
              <CardDescription>
                Immutable ledger rollups across deals, approved payments, arrears, refunds, chargebacks, and rep splits.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                <div>
                  <span className="text-xs text-muted-foreground">Contracted</span>
                  <p className="font-heading text-lg font-semibold tabular-nums">
                    {formatMoney(financials.contractedCents)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">Collected</span>
                  <p className="font-heading text-lg font-semibold tabular-nums text-done">
                    {formatMoney(financials.collectedCents)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">Arrears</span>
                  <p className="font-heading text-lg font-semibold tabular-nums text-destructive">
                    {formatMoney(financials.arrearsCents)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">Pending</span>
                  <p className="font-heading text-lg font-semibold tabular-nums">
                    {formatMoney(financials.pendingCents)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">Refund / CB</span>
                  <p className="font-heading text-lg font-semibold tabular-nums text-destructive">
                    {formatMoney(financials.refundedCents + financials.chargebackCents)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground">Net</span>
                  <p className="font-heading text-lg font-semibold tabular-nums">
                    {formatMoney(financials.netCents)}
                  </p>
                </div>
              </div>

              {financials.repSplits.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  <span className="text-xs font-medium text-muted-foreground">Rep Splits:</span>
                  {financials.repSplits.map((r) => (
                    <Badge key={r.staffId} variant="secondary" className="tabular-nums">
                      {r.staffName}: {formatMoney(r.amountCents)}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="font-heading text-base">Books &amp; Team</CardTitle>
              <CardDescription>
                Financial details are restricted to roles with financial audit permissions.
              </CardDescription>
            </CardHeader>
          </Card>
        )}
      </div>

      {/* Books, Health & Promises */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="font-heading text-base">
            Books, Effective Health &amp; Sales Promises ({projects.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {projects.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No provisioned books yet.</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            projects.map((p) => (
              <div key={p.id} className="flex flex-col gap-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/projects/${p.id}`}
                      className="font-heading text-base font-semibold hover:underline"
                    >
                      {p.bookTitle}
                    </Link>
                    <Badge variant="outline">{p.stage}</Badge>
                    {p.health.rating && (
                      <Badge variant="outline" className={HEALTH_BADGE[p.health.rating] ?? ""}>
                        Effective Health: {p.health.rating}
                      </Badge>
                    )}
                    {p.handsOff && <Badge variant="secondary">Hands-off AI</Badge>}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span>PM: {p.pm?.name ?? "Unassigned"}</span>
                    <span>AM: {p.am?.name ?? "Unassigned"}</span>
                  </div>
                </div>

                {p.briefing && (
                  <div className="rounded bg-muted/40 p-2.5 text-xs">
                    <span className="font-medium">AI Briefing ({p.briefing.priority}):</span>{" "}
                    {p.briefing.summary}
                    {p.briefing.risks.length > 0 && (
                      <p className="mt-1 text-destructive">
                        Risks: {p.briefing.risks.join(" · ")}
                      </p>
                    )}
                  </div>
                )}

                {p.handoff && (p.handoff.promises.length > 0 || p.handoff.spokenPromises.length > 0) && (
                  <div className="flex flex-col gap-1 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-muted-foreground">
                        Sales Promises ({p.handoff.status}):
                      </span>
                      <Badge variant={p.handoff.promisesReviewedAt ? "secondary" : "destructive"}>
                        {p.handoff.promisesReviewedAt ? "Spoken Cleared" : "Unreviewed"}
                      </Badge>
                    </div>
                    <ul className="list-disc pl-5">
                      {p.handoff.promises.map((pr, idx) => (
                        <li key={idx}>{pr}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Unified Client Audit Records Tabs */}
      <Tabs id="client-audit-tabs" value={activeTab} onValueChange={setActiveTab} className="flex flex-col gap-4">
        <TabsList className="h-auto flex-wrap justify-start gap-1 p-1">
          <TabsTrigger value="ai_chat" className="gap-1.5">
            <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            AI Audit Chat
          </TabsTrigger>
          <TabsTrigger value="emails" className="gap-1.5">
            <Mail className="size-3.5" aria-hidden="true" />
            Emails ({dossier.emails.length})
          </TabsTrigger>
          <TabsTrigger value="calls" className="gap-1.5">
            <Phone className="size-3.5" aria-hidden="true" />
            Voice Calls ({calls.length})
          </TabsTrigger>
          <TabsTrigger value="tasks_concerns" className="gap-1.5">
            <FolderKanban className="size-3.5" aria-hidden="true" />
            Tasks &amp; Concerns ({tasks.totalOpen})
          </TabsTrigger>
          <TabsTrigger value="files" className="gap-1.5">
            <FileText className="size-3.5" aria-hidden="true" />
            Files ({files.length})
          </TabsTrigger>
          <TabsTrigger value="ai_memory" className="gap-1.5">
            <Bot className="size-3.5" aria-hidden="true" />
            AI &amp; Memory ({memories.items.length + aiGovernance.pendingProposals.length})
          </TabsTrigger>
          {financials && (
            <TabsTrigger value="financials" className="gap-1.5">
              <CreditCard className="size-3.5" aria-hidden="true" />
              Deals &amp; Payments ({financials.payments.length})
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="ai_chat">
          <Card className="overflow-hidden p-0">
            <ClientAuditChat
              clientId={client.id}
              clientName={client.name}
              timeZone={timeZone}
              projects={projects.map((p) => ({ id: p.id, bookTitle: p.bookTitle }))}
              findings={audit.findings.map((f) => ({
                title: f.title,
                investigatePrompt: f.investigatePrompt,
              }))}
              initialRequest={inlineRequest}
              enabled={activeTab === "ai_chat"}
              variant="inline"
              className="h-[680px]"
              onNavigateCitation={handleCitationNavigate}
            />
          </Card>
        </TabsContent>

        <TabsContent value="emails">
          <LeadEmailsTab clientId={client.id} timeZone={timeZone} highlightId={highlightId} />
        </TabsContent>

        <TabsContent value="calls">
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              {calls.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No voice calls recorded.</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                calls.map((c) => {
                  const anchorId = `call-${c.id}`;
                  return (
                    <div
                      key={c.id}
                      id={anchorId}
                      className={`flex flex-col gap-2 rounded-md border p-3.5 text-sm transition-colors ${
                        highlightId === anchorId ? "ring-2 ring-primary" : ""
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline">{c.flow}</Badge>
                          <Badge variant={c.connected ? "secondary" : "outline"}>
                            {c.connected ? "Connected" : c.stage}
                          </Badge>
                          <Badge variant="outline">{c.verification}</Badge>
                          {c.digest?.mood && <Badge variant="secondary">Mood: {c.digest.mood}</Badge>}
                          {c.report && (() => {
                            const passedAll = c.report.checks.every((ch) => ch.result !== "fail");
                            return (
                              <Badge variant={passedAll ? "secondary" : "destructive"}>
                                {passedAll ? (
                                  <CheckCircle2 className="mr-1 size-3" />
                                ) : (
                                  <AlertTriangle className="mr-1 size-3" />
                                )}
                                {c.report.checks.filter((ch) => ch.result === "pass").length}/
                                {c.report.checks.length} QA Checks
                              </Badge>
                            );
                          })()}
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {formatDateTime(c.createdAt, timeZone)}
                        </span>
                      </div>

                      {c.digest && (
                        <div className="flex flex-col gap-1 text-xs">
                          <p className="text-foreground">{c.digest.summary}</p>
                          {c.digest.weSaidWeWould.length > 0 && (
                            <p className="text-muted-foreground">
                              <span className="font-medium text-foreground">Commitments:</span>{" "}
                              {c.digest.weSaidWeWould.join("; ")}
                            </p>
                          )}
                          {c.digest.openQuestions.length > 0 && (
                            <p className="text-muted-foreground">
                              <span className="font-medium text-foreground">Open questions:</span>{" "}
                              {c.digest.openQuestions.join("; ")}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="tasks_concerns">
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-heading text-base">Open &amp; Overdue Tasks</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {tasks.items.length === 0 ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>No tasks recorded.</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Card</TableHead>
                          <TableHead>Book</TableHead>
                          <TableHead>Stage</TableHead>
                          <TableHead>Owner</TableHead>
                          <TableHead>Due</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(showAllTasks ? tasks.items : tasks.items.slice(0, 30)).map((t) => (
                          <TableRow
                            key={t.id}
                            id={`card-${t.id}`}
                            className={highlightId === `card-${t.id}` ? "bg-primary/5" : ""}
                          >
                            <TableCell className="font-medium">
                              <Link
                                href={`/projects/${t.projectId}/tasks/${t.id}`}
                                className="hover:underline"
                              >
                                {t.title}
                              </Link>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {t.bookTitle}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{t.stage}</Badge>
                            </TableCell>
                            <TableCell className="text-xs">{t.ownerName ?? "—"}</TableCell>
                            <TableCell className="text-xs">
                              {t.dueDate ? (
                                <Badge variant={t.overdue ? "destructive" : "secondary"}>
                                  {t.dueDate}
                                </Badge>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {tasks.items.length > 30 && (
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          Showing {showAllTasks ? tasks.items.length : 30} of {tasks.items.length} tasks
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setShowAllTasks((v) => !v)}
                        >
                          {showAllTasks ? "Show first 30" : "Show all"}
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-heading text-base">Concerns Log</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {projects.every((p) => p.concerns.length === 0) ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>No concerns logged.</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  projects.flatMap((p) =>
                    p.concerns.map((c) => (
                      <div
                        key={c.id}
                        id={`concern-${c.id}`}
                        className={`flex items-center justify-between rounded-md border p-3 text-xs ${
                          highlightId === `concern-${c.id}` ? "ring-2 ring-primary" : ""
                        }`}
                      >
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={c.severity === "major" ? "destructive" : "outline"}
                            >
                              {c.severity}
                            </Badge>
                            <Badge variant="secondary">{c.status}</Badge>
                            <span className="font-medium">{p.bookTitle}</span>
                          </div>
                          <p>{c.summary}</p>
                        </div>
                        <span className="text-muted-foreground">
                          {c.ownerName ?? "Unowned"}
                        </span>
                      </div>
                    )),
                  )
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="files">
          <Card>
            <CardContent className="pt-6">
              {files.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No client files uploaded.</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>File</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Received</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {files.map((f) => (
                      <TableRow
                        key={f.id}
                        id={`file-${f.id}`}
                        className={highlightId === `file-${f.id}` ? "bg-primary/5" : ""}
                      >
                        <TableCell className="font-medium">{f.name}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{f.source}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {f.contentType}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDateTime(f.receivedAt, timeZone)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="ai_memory">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-heading text-base">
                  Client Memory &amp; Lead Notes
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-xs">
                {memories.items.map((m) => (
                  <div
                    key={m.id}
                    id={`memory-${m.id}`}
                    className={`rounded border p-2.5 transition-colors ${
                      highlightId === `memory-${m.id}` ? "ring-2 ring-primary" : ""
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <Badge variant="outline">{m.kind}</Badge>
                      <span className="text-muted-foreground">
                        {formatDateTime(m.createdAt, timeZone)}
                      </span>
                    </div>
                    <p>{m.body}</p>
                  </div>
                ))}
                {leadNotes.map((n) => (
                  <div
                    key={n.id}
                    id={`memory-${n.id}`}
                    className={`rounded border p-2.5 transition-colors ${
                      highlightId === `memory-${n.id}` ? "ring-2 ring-primary" : ""
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <Badge variant="secondary">Lead note ({n.channel})</Badge>
                      <span className="text-muted-foreground">{n.authorName ?? "Staff"}</span>
                    </div>
                    <p>{n.body}</p>
                  </div>
                ))}
                {memories.items.length === 0 && leadNotes.length === 0 && (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>No memories or lead notes recorded.</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-heading text-base">
                  AI Governance &amp; Harness Runs
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-xs">
                {aiGovernance.pendingProposals.map((p) => (
                  <div
                    key={p.id}
                    id={`proposal-${p.id}`}
                    className={`rounded border p-2.5 transition-colors ${
                      highlightId === `proposal-${p.id}` ? "ring-2 ring-primary" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <Badge variant="default">Pending Proposal: {p.kind}</Badge>
                      <span className="text-muted-foreground">
                        {formatDateTime(p.createdAt, timeZone)}
                      </span>
                    </div>
                    {p.aiNote && <p className="mt-1">{p.aiNote}</p>}
                  </div>
                ))}
                {aiGovernance.recentHarnessRuns.map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded border p-2.5">
                    <div>
                      <span className="font-medium">{r.agent}</span> · {r.stepsUsed} steps
                    </div>
                    <Badge variant={r.status === "completed" ? "secondary" : "destructive"}>
                      {r.status}
                    </Badge>
                  </div>
                ))}
                {aiGovernance.pendingProposals.length === 0 &&
                  aiGovernance.recentHarnessRuns.length === 0 && (
                    <Empty>
                      <EmptyHeader>
                        <EmptyTitle>No AI activity yet.</EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {financials && (
          <TabsContent value="financials">
            <div className="flex flex-col gap-4">
              {financials.deals.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="font-heading text-base">Deals</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Deal</TableHead>
                          <TableHead>Kind</TableHead>
                          <TableHead>Handoff</TableHead>
                          <TableHead>Flags</TableHead>
                          <TableHead className="text-right">Gross</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {financials.deals.map((d) => (
                          <TableRow
                            key={d.id}
                            id={`deal-${d.id}`}
                            className={highlightId === `deal-${d.id}` ? "bg-primary/5 ring-2 ring-primary" : ""}
                          >
                            <TableCell className="font-medium">
                              {d.dealNumber} — {d.title}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{d.kind}</Badge>
                            </TableCell>
                            <TableCell>
                              <Badge variant="secondary">{d.handoffStatus}</Badge>
                            </TableCell>
                            <TableCell className="text-xs">
                              {d.pitchBlockOverrideReason ? (
                                <Badge variant="destructive">Pitch Override</Badge>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatMoney(d.grossAmountCents)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="font-heading text-base">Payments Ledger</CardTitle>
                </CardHeader>
                <CardContent>
                  {financials.payments.length === 0 ? (
                    <Empty>
                      <EmptyHeader>
                        <EmptyTitle>No payments recorded.</EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Kind</TableHead>
                          <TableHead>Mode</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {financials.payments.map((p) => (
                          <TableRow
                            key={p.id}
                            id={`payment-${p.id}`}
                            className={highlightId === `payment-${p.id}` ? "bg-primary/5" : ""}
                          >
                            <TableCell className="text-xs">
                              {formatDateTime(p.occurredAt, timeZone)}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{p.kind}</Badge>
                            </TableCell>
                            <TableCell className="text-xs">{p.modeName ?? "—"}</TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  p.approvalStatus === "approved"
                                    ? "secondary"
                                    : p.approvalStatus === "rejected"
                                      ? "destructive"
                                      : "outline"
                                }
                              >
                                {p.approvalStatus}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-medium tabular-nums">
                              {formatMoney(p.amountCents)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        )}
      </Tabs>

      <AskAiDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        clientId={client.id}
        clientName={client.name}
        timeZone={timeZone}
        projects={projects.map((p) => ({ id: p.id, bookTitle: p.bookTitle }))}
        findings={audit.findings.map((f) => ({
          title: f.title,
          investigatePrompt: f.investigatePrompt,
        }))}
        initialRequest={drawerRequest}
        onNavigateCitation={handleCitationNavigate}
      />
    </div>
  );
}
