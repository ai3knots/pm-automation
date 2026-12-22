"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { AskAiButton } from "@/components/ai/ask-ai-drawer";
import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ProjectRows } from "@/components/projects/project-rows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { canEditLead } from "@/lib/leads";
import { isAdmin, type StaffRole } from "@/lib/roles";
import type { CommercialLeadDto } from "@/server/leads";

import { ClientEmailsTab } from "./client-emails-tab";
import { ClientForm } from "./client-form";
import { DoNotCallSection } from "./do-not-call-section";

export type ClientAccount = { projects: BoardProjectDto[]; doNotCall: DoNotCallDto };

export type ClientNoteDto = {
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

function Projects({ clientId, initial }: { clientId: string; initial: BoardProjectDto[] }) {
  const projects = useQuery({
    queryKey: ["projects", "of-client", clientId],
    queryFn: () => api<BoardProjectDto[]>(`/board/projects?client=${clientId}`),
    initialData: initial,
  });
  return (
    <Section title="Projects" plain>
      <FormError error={projects.error} />
      {projects.data.length === 0 ? (
        <EmptyState icon={BookOpen} title="No projects yet.">
          <p className="text-sm text-muted-foreground">
            A project is created when sales sends the handoff form.
          </p>
        </EmptyState>
      ) : (
        <ProjectRows projects={projects.data} />
      )}
    </Section>
  );
}

export function ClientDetail({
  role,
  currentUserId,
  canClientComms = false,
  initialClient,
  initialNotes,
  brands,
  account,
  timeZone,
}: {
  role: StaffRole;
  currentUserId: string;
  canClientComms?: boolean;
  initialClient: CommercialLeadDto;
  initialNotes: ClientNoteDto[];
  brands: { id: string; name: string }[];
  account: ClientAccount | null;
  timeZone: string;
}) {
  const queryClient = useQueryClient();
  const { id } = initialClient;
  const tab = useSearchParams().get("tab") === "emails" ? "emails" : "overview";

  const [noteBody, setNoteBody] = useState("");
  const [noteChannel, setNoteChannel] = useState<ClientNoteDto["channel"]>("note");

  const client = useQuery({
    queryKey: ["leads", id],
    queryFn: () => api<CommercialLeadDto>(`/leads/${id}`),
    initialData: initialClient,
  });
  const clientNotes = useQuery({
    queryKey: ["leads", id, "notes"],
    queryFn: () => api<ClientNoteDto[]>(`/leads/${id}/notes`),
    initialData: initialNotes,
  });
  const refreshNotes = () => queryClient.invalidateQueries({ queryKey: ["leads", id, "notes"] });

  const addNote = useMutation({
    mutationFn: () =>
      api<ClientNoteDto>(`/leads/${id}/notes`, {
        method: "POST",
        body: { body: noteBody.trim(), channel: noteChannel },
      }),
    onSuccess: () => {
      toast.success("Note added");
      setNoteBody("");
      refreshNotes();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteNote = useMutation({
    mutationFn: (noteId: string) => api(`/leads/${id}/notes/${noteId}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Note deleted");
      refreshNotes();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const { name, email, phone, preferredChannel, timeZone: theirZone, notes, status, brandName } =
    client.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[{ label: "Projects", href: "/projects" }, { label: name }]}
        title={name}
        badges={brandName ? <Badge variant="secondary">{brandName}</Badge> : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canClientComms && <AskAiButton clientId={id} clientName={name} />}
            {canEditLead(role, status) && (
              <FormDialog
                title="Edit client"
                variant="outline"
                icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
              >
                {(close) => <ClientForm client={client.data} brands={brands} onSaved={close} />}
              </FormDialog>
            )}
          </div>
        }
      />

      <FormError error={client.error} />

      <Tabs defaultValue={tab}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="emails">Emails</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 flex flex-col gap-6">
          <Section title="Contact">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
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

          {account && (
            <>
              <Projects clientId={id} initial={account.projects} />
              <DoNotCallSection clientId={id} initial={account.doNotCall} timeZone={timeZone} />
            </>
          )}

          <Section title="Notes and call log">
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
                  onValueChange={(v) => setNoteChannel(v as ClientNoteDto["channel"])}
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
              </div>
              <Textarea
                rows={2}
                placeholder="Log a call outcome or a note…"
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

            {clientNotes.data.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No notes logged yet.</p>
            ) : (
              <ol className="mt-4 divide-y text-sm">
                {clientNotes.data.map((n) => (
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
                        description="This permanently removes this note from the client's log."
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
        </TabsContent>

        <TabsContent value="emails" className="mt-4">
          <ClientEmailsTab clientId={id} timeZone={timeZone} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
