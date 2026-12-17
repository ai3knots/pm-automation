"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  CircleCheck,
  Handshake,
  Mail,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AskAiButton } from "@/components/ai/ask-ai-drawer";
import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { GuardedLink } from "@/components/layout/guarded-link";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { LeadEmailsTab } from "@/components/leads/lead-emails-tab";
import { ProjectForm } from "@/components/projects/project-form";
import { ProjectRows } from "@/components/projects/project-rows";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { DoNotCallDto } from "@/lib/agent";
import { api } from "@/lib/api";
import type { BoardProjectDto } from "@/lib/board";
import { formatDateTime } from "@/lib/dates";
import type { LeadEventDto } from "@/lib/domain";
import {
  canEditLead,
  LEAD_STAGE_LABELS,
  LEAD_STAGES,
  type LeadStage,
} from "@/lib/leads";
import { isAdmin, managesAccounts, type StaffRole } from "@/lib/roles";
import type { CommercialLeadDto } from "@/server/leads";

import { CloseDealDrawer } from "./close-deal-drawer";
import { DoNotCallSection } from "./do-not-call-section";
import { LeadStatusBadge } from "./lead-badge";
import { LeadForm, type OwnerChoice } from "./lead-form";

export type LeadAccount = { projects: BoardProjectDto[]; doNotCall: DoNotCallDto };

export type LeadNoteDto = {
  id: string;
  clientId: string;
  authorId: string;
  authorName: string;
  body: string;
  channel: "call" | "email" | "sms" | "whatsapp" | "note";
  nextFollowUpAt: string | null;
  createdAt: string;
  editedAt: string | null;
};

type LeadHistoryWithChanges = LeadEventDto & {
  changes?: { field: string; from: unknown; to: unknown }[] | null;
};

function Projects({ lead, initial }: { lead: CommercialLeadDto; initial: BoardProjectDto[] }) {
  const projects = useQuery({
    queryKey: ["projects", "of-client", lead.id],
    queryFn: () => api<BoardProjectDto[]>(`/board/projects?client=${lead.id}`),
    initialData: initial,
  });
  return (
    <Section title="Projects" plain>
      <FormError error={projects.error} />
      {projects.data.length === 0 ? (
        <EmptyState icon={BookOpen} title="No projects yet.">
          <p className="text-sm text-muted-foreground">
            {lead.status === "closed"
              ? "Use New project to add their first book."
              : "A project can be added once the lead is marked closed (paid)."}
          </p>
        </EmptyState>
      ) : (
        <ProjectRows projects={projects.data} />
      )}
    </Section>
  );
}

export function LeadDetail({
  role,
  currentUserId,
  canClientComms = false,
  initialLead,
  initialHistory,
  initialNotes,
  owners,
  brands,
  sources,
  account,
  timeZone,
}: {
  role: StaffRole;
  currentUserId: string;
  canClientComms?: boolean;
  initialLead: CommercialLeadDto;
  initialHistory: LeadHistoryWithChanges[];
  initialNotes: LeadNoteDto[];
  owners: OwnerChoice[];
  brands: { id: string; name: string }[];
  sources: { id: string; name: string }[];
  account: LeadAccount | null;
  timeZone: string;
}) {
  const queryClient = useQueryClient();
  const { id } = initialLead;

  const [closeDealOpen, setCloseDealOpen] = useState(false);
  const [markClosedOpen, setMarkClosedOpen] = useState(false);
  const [noteBody, setNoteBody] = useState("");
  const [noteChannel, setNoteChannel] = useState<LeadNoteDto["channel"]>("note");
  const [noteFollowUp, setNoteFollowUp] = useState("");

  const lead = useQuery({
    queryKey: ["leads", id],
    queryFn: () => api<CommercialLeadDto>(`/leads/${id}`),
    initialData: initialLead,
  });
  const history = useQuery({
    queryKey: ["leads", id, "history"],
    queryFn: () => api<LeadHistoryWithChanges[]>(`/leads/${id}/history`),
    initialData: initialHistory,
  });
  const leadNotes = useQuery({
    queryKey: ["leads", id, "notes"],
    queryFn: () => api<LeadNoteDto[]>(`/leads/${id}/notes`),
    initialData: initialNotes,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["leads"] });
    queryClient.invalidateQueries({ queryKey: ["leads", id] });
    queryClient.invalidateQueries({ queryKey: ["leads", id, "history"] });
    queryClient.invalidateQueries({ queryKey: ["leads", id, "notes"] });
  };

  const move = useMutation({
    mutationFn: (to: "close" | "reopen" | "claim" | "release") =>
      api<CommercialLeadDto>(`/leads/${id}/${to}`, { method: "POST", body: {} }),
    onSuccess: (_data, to) => {
      toast.success(
        to === "claim"
          ? "Lead claimed"
          : to === "release"
            ? "Released to Open Pool"
            : "Lead updated",
      );
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const patchLead = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      api<CommercialLeadDto>(`/leads/${id}`, { method: "PATCH", body: patch }),
    onSuccess: () => {
      toast.success("Lead updated");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const addNote = useMutation({
    mutationFn: () =>
      api<LeadNoteDto>(`/leads/${id}/notes`, {
        method: "POST",
        body: {
          body: noteBody.trim(),
          channel: noteChannel,
          nextFollowUpAt: noteFollowUp ? new Date(noteFollowUp).toISOString() : undefined,
        },
      }),
    onSuccess: () => {
      toast.success("Note added");
      setNoteBody("");
      setNoteFollowUp("");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteNote = useMutation({
    mutationFn: (noteId: string) =>
      api(`/leads/${id}/notes/${noteId}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Note deleted");
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const { name, email, phone, preferredChannel, timeZone: theirZone, notes } = lead.data;
  const { status, ownerId, ownerName, closedAt, closedByName } = lead.data;
  const accounts = managesAccounts(role);
  const closed = status === "closed";
  const editable = canEditLead(role, status);
  const isPool = !closed && ownerId === null;

  const closing = closedAt
    ? `${closedByName ?? "Not recorded"}, ${formatDateTime(closedAt, timeZone)}`
    : "Already a client when leads were added";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[{ label: "Leads", href: "/leads" }, { label: name }]}
        title={name}
        badges={
          <div className="flex flex-wrap items-center gap-2">
            <LeadStatusBadge status={status} />
            <Badge variant="outline">
              {LEAD_STAGE_LABELS[lead.data.leadStage] ?? lead.data.leadStage}
            </Badge>
            {lead.data.brandName && <Badge variant="secondary">{lead.data.brandName}</Badge>}
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canClientComms && (
              <>
                <Button variant="outline" size="sm" asChild>
                  <GuardedLink href={`/clients/${id}/audit`}>Client Audit</GuardedLink>
                </Button>
                <AskAiButton clientId={id} clientName={name} />
              </>
            )}
            {isPool && (
              <Button
                variant="secondary"
                size="sm"
                disabled={move.isPending}
                onClick={() => move.mutate("claim")}
              >
                <UserPlus data-icon="inline-start" aria-hidden="true" />
                Claim
              </Button>
            )}
            {!closed && ownerId !== null && (
              <ConfirmButton
                title={`Release ${name} to Open Pool?`}
                description="This removes the current owner so anyone on sales can claim the lead."
                confirm="Release to Open Pool"
                variant="outline"
                disabled={move.isPending}
                onConfirm={() => move.mutate("release")}
              >
                <UserMinus data-icon="inline-start" aria-hidden="true" />
                Release
              </ConfirmButton>
            )}
            {editable && (
              <FormDialog
                title="Edit lead"
                variant="outline"
                icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
              >
                {(close) => (
                  <LeadForm
                    lead={lead.data}
                    owners={owners}
                    brands={brands}
                    sources={sources}
                    accounts={accounts}
                    onSaved={close}
                  />
                )}
              </FormDialog>
            )}
            {!closed && (
              <Button size="sm" onClick={() => setCloseDealOpen(true)}>
                <Handshake data-icon="inline-start" aria-hidden="true" />
                Close deal
              </Button>
            )}
            {!closed && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="More lead actions">
                    <MoreHorizontal className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuGroup>
                    <DropdownMenuItem onSelect={() => setMarkClosedOpen(true)}>
                      <CircleCheck data-icon="inline-start" aria-hidden="true" />
                      Mark closed without deal…
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {closed && isAdmin(role) && (
              <ConfirmButton
                title={`Reopen ${name}?`}
                description="Their projects stay as they are. No new project can be added until the lead is closed again."
                confirm="Reopen lead"
                onConfirm={() => move.mutate("reopen")}
                disabled={move.isPending}
                variant="ghost"
              >
                <RotateCcw data-icon="inline-start" aria-hidden="true" />
                Reopen
              </ConfirmButton>
            )}
            {closed && accounts && (
              <FormDialog
                title="New project for this client"
                trigger="New project"
                icon={<Plus data-icon="inline-start" aria-hidden="true" />}
                side
              >
                {(close) => <ProjectForm client={lead.data} onSaved={close} />}
              </FormDialog>
            )}
          </div>
        }
      />

      <FormError error={lead.error ?? history.error ?? move.error ?? patchLead.error} />

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="emails" className="gap-1.5">
            <Mail className="size-3.5" aria-hidden="true" />
            Emails
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 flex flex-col gap-6">
          <Section title="Funnel & attribution">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="lead-stage-select" className="text-xs text-muted-foreground">
                  Funnel stage
                </Label>
                <Select
                  disabled={!editable || patchLead.isPending}
                  value={lead.data.leadStage}
                  onValueChange={(v) => patchLead.mutate({ leadStage: v as LeadStage })}
                >
                  <SelectTrigger id="lead-stage-select" className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {LEAD_STAGES.map((s) => (
                        <SelectItem key={s} value={s} disabled={s === "won" && !closed}>
                          {LEAD_STAGE_LABELS[s]}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="lead-brand-select" className="text-xs text-muted-foreground">
                  Brand
                </Label>
                <Select
                  disabled={!editable || patchLead.isPending}
                  value={lead.data.brandId ?? "__none__"}
                  onValueChange={(v) =>
                    patchLead.mutate({ brandId: v === "__none__" ? null : v })
                  }
                >
                  <SelectTrigger id="lead-brand-select" className="h-9">
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="__none__">None</SelectItem>
                      {brands.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="lead-source-select" className="text-xs text-muted-foreground">
                  Lead source
                </Label>
                <Select
                  disabled={!editable || patchLead.isPending}
                  value={lead.data.sourceId ?? "__none__"}
                  onValueChange={(v) =>
                    patchLead.mutate({ sourceId: v === "__none__" ? null : v })
                  }
                >
                  <SelectTrigger id="lead-source-select" className="h-9">
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="__none__">None</SelectItem>
                      {sources.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <dl className="mt-4 grid gap-x-6 gap-y-3 border-t pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["GCLID", lead.data.gclid ?? "—"],
                ["Keyword", lead.data.keyword ?? "—"],
                ["Campaign", lead.data.campaign ?? "—"],
                [
                  "Next follow-up",
                  lead.data.nextFollowUpAt
                    ? formatDateTime(lead.data.nextFollowUpAt, timeZone)
                    : "Not scheduled",
                ],
              ].map(([term, val]) => (
                <div key={term} className="min-w-0">
                  <dt className="text-muted-foreground">{term}</dt>
                  <dd className="wrap-anywhere tabular-nums">{val}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section title="Contact">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {[
                [
                  "Email",
                  email ? (
                    <a
                      key="e"
                      className="text-primary underline underline-offset-4"
                      href={`mailto:${email}`}
                    >
                      {email}
                    </a>
                  ) : (
                    "Not recorded"
                  ),
                ],
                ["Phone", phone ?? "Not recorded"],
                ["Preferred channel", preferredChannel ?? "Not recorded"],
                ["Time zone", theirZone ?? "Not recorded"],
                ["Lead owner", ownerName ?? "Open Pool"],
                ...(closed ? [["Closed (paid)", closing]] : []),
              ].map(([term, value]) => (
                <div key={term as string} className="min-w-0">
                  <dt className="text-muted-foreground">{term}</dt>
                  <dd className="wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
            {notes && (
              <p className="mt-4 border-t pt-3 text-sm wrap-anywhere whitespace-pre-wrap">
                {notes}
              </p>
            )}
          </Section>

          <Section title="Lead notes & call log">
            <form
              className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!noteBody.trim()) return;
                addNote.mutate();
              }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={noteChannel}
                  onValueChange={(v) => setNoteChannel(v as LeadNoteDto["channel"])}
                >
                  <SelectTrigger className="h-8 w-36 text-xs" aria-label="Note channel">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="note">Note</SelectItem>
                      <SelectItem value="call">Call</SelectItem>
                      <SelectItem value="email">Email</SelectItem>
                      <SelectItem value="sms">SMS</SelectItem>
                      <SelectItem value="whatsapp">WhatsApp</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Input
                  type="datetime-local"
                  value={noteFollowUp}
                  onChange={(e) => setNoteFollowUp(e.target.value)}
                  className="h-8 w-52 text-xs"
                  aria-label="Next follow-up"
                />
                <span className="text-xs text-muted-foreground">Optional next follow-up</span>
              </div>
              <Textarea
                rows={2}
                placeholder="Log a call outcome, objection, or follow-up note…"
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
              />
              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={!noteBody.trim() || addNote.isPending}
                >
                  {addNote.isPending ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <MessageSquarePlus data-icon="inline-start" aria-hidden="true" />
                  )}
                  Add note
                </Button>
              </div>
            </form>

            {leadNotes.data.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No notes logged yet.</p>
            ) : (
              <ol className="mt-4 divide-y text-sm">
                {leadNotes.data.map((n) => (
                  <li key={n.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="outline" className="text-[11px] uppercase">
                          {n.channel}
                        </Badge>
                        <span className="font-medium text-foreground">{n.authorName}</span>
                        <span className="tabular-nums">
                          {formatDateTime(n.createdAt, timeZone)}
                        </span>
                      </div>
                      <p className="wrap-anywhere whitespace-pre-wrap">{n.body}</p>
                    </div>
                    {(n.authorId === currentUserId || isAdmin(role)) && (
                      <ConfirmButton
                        title="Delete note?"
                        description="This permanently removes this note from the lead log."
                        confirm="Delete"
                        variant="ghost"
                        size="icon"
                        className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                        aria-label="Delete note"
                        disabled={deleteNote.isPending}
                        onConfirm={() => deleteNote.mutate(n.id)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </ConfirmButton>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Section>

          {account && (
            <>
              <Projects lead={lead.data} initial={account.projects} />
              <DoNotCallSection clientId={id} initial={account.doNotCall} timeZone={timeZone} />
            </>
          )}

          <Section title="History" description={`Times are shown in ${timeZone}.`}>
            {history.data.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing has been recorded yet.</p>
            ) : (
              <ol className="divide-y text-sm">
                {history.data.map((entry) => (
                  <li key={entry.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                    <span className="text-xs text-muted-foreground">
                      {entry.who},{" "}
                      <span className="tabular-nums">{formatDateTime(entry.at, timeZone)}</span>
                    </span>
                    <span className="wrap-anywhere">{entry.summary}</span>
                    {entry.changes && entry.changes.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {entry.changes.map((c, idx) => {
                          const formatVal = (val: unknown) => {
                            if (val === null || val === undefined || val === "") return "None";
                            if (c.field === "brandId") {
                              return brands.find((b) => b.id === String(val))?.name ?? String(val);
                            }
                            if (c.field === "sourceId") {
                              return sources.find((s) => s.id === String(val))?.name ?? String(val);
                            }
                            if (c.field === "nextFollowUpAt") {
                              return formatDateTime(String(val), timeZone);
                            }
                            if (c.field === "leadStage") {
                              return LEAD_STAGE_LABELS[val as LeadStage] ?? String(val);
                            }
                            return String(val);
                          };
                          const fieldLabel =
                            c.field === "brandId"
                              ? "Brand"
                              : c.field === "sourceId"
                                ? "Source"
                                : c.field === "nextFollowUpAt"
                                  ? "Next follow-up"
                                  : c.field === "leadStage"
                                    ? "Stage"
                                    : c.field;
                          return (
                            <span
                              key={`${entry.id}-${idx}`}
                              className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
                            >
                              {fieldLabel}: {formatVal(c.from)} → {formatVal(c.to)}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Section>
        </TabsContent>

        <TabsContent value="emails" className="mt-4">
          <div className="flex flex-col gap-4" data-slot="lead-emails-tab">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">
                Synced correspondence across company &amp; sales mailboxes
              </span>
            </div>
            <LeadEmailsTab clientId={lead.data.id} timeZone={timeZone} />
          </div>
        </TabsContent>
      </Tabs>

      <AlertDialog open={markClosedOpen} onOpenChange={setMarkClosedOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark {name} closed without a deal?</AlertDialogTitle>
            <AlertDialogDescription>
              This marks the lead closed without creating a deal or payment record. Use Close deal
              instead if they paid.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={move.isPending}
              onClick={() => {
                move.mutate("close");
                setMarkClosedOpen(false);
              }}
            >
              Mark closed (paid)
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CloseDealDrawer
        open={closeDealOpen}
        onOpenChange={setCloseDealOpen}
        leadId={id}
        leadName={name}
        defaultBrandId={lead.data.brandId}
        defaultSellerId={ownerId ?? currentUserId}
        owners={owners}
        onClosed={invalidateAll}
      />
    </div>
  );
}
