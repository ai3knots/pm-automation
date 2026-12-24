"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import type { ErpImportResult, ErpOverview, ErpPreview, ErpProjectRow, ErpSyncResult } from "@/lib/erp";
import { TASK_STAGE_LABELS } from "@/lib/task-board";

export function ErpTab() {
  const queryClient = useQueryClient();
  const checking = useMutation({
    mutationFn: () => api<ErpSyncResult>("/erp/sync", { method: "POST", body: {} }),
    onSuccess: (result) => {
      if (result.busy) toast.info("A sync is already running. Try again in a moment.");
      else if (result.errors.length > 0) toast.error(result.errors[0]);
      else {
        const done = [
          result.changes > 0 ? `${result.changes} change${result.changes === 1 ? "" : "s"} brought in` : "",
          result.sent > 0 ? `${result.sent} sent to the ERP` : "",
        ].filter(Boolean);
        toast.success(done.join(", ") || "Nothing new to bring in or send");
      }
      void queryClient.invalidateQueries();
    },
    onError: (failure) => toast.error(failure.message),
  });
  const arriving = useMutation({
    mutationFn: (on: boolean) => api("/erp/new", { method: "POST", body: { on } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["settings", "erp"] }),
    onError: (failure) => toast.error(failure.message),
  });
  const sending = useMutation({
    mutationFn: (on: boolean) => api("/erp/send", { method: "POST", body: { on } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["settings", "erp"] }),
    onError: (failure) => toast.error(failure.message),
  });
  const [open, setOpen] = useState<ErpProjectRow | null>(null);
  const [search, setSearch] = useState("");
  const [allPeople, setAllPeople] = useState(false);
  const { data, error, isLoading } = useQuery<ErpOverview>({
    queryKey: ["settings", "erp"],
    queryFn: () => api<ErpOverview>("/erp"),
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (isLoading) return <Spinner />;
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (!data?.configured) {
    return (
      <p className="text-sm text-muted-foreground">
        The ERP is not connected. Set ERP_API_URL and ERP_API_KEY on the server, then restart it.
      </p>
    );
  }

  const wanted = search.trim().toLowerCase();
  const projects = data.projects.filter((p) => !wanted || p.name.toLowerCase().includes(wanted));
  const matched = data.people.filter((p) => p.staffName);
  const people = allPeople ? data.people : matched;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>ERP projects</CardTitle>
          <CardDescription>
            Connected to {data.company} ({data.environment}). Changes made in the ERP to an imported project follow
            here while the worker runs.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <Switch
              id="erp-new"
              checked={data.newProjects !== null}
              onCheckedChange={(on) => arriving.mutate(on)}
              disabled={arriving.isPending}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor="erp-new" className="text-sm font-medium">
                Bring in new projects by themselves
              </label>
              <p className="text-sm text-muted-foreground">
                {data.newProjects
                  ? `Projects numbered above #${data.newProjects.after} arrive here${data.newProjects.by ? `, switched on by ${data.newProjects.by}` : ""}. A sales handoff waits for its project.`
                  : "Off: a project comes over only when you import it below, and a sales handoff makes its own."}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Switch
              id="erp-send"
              checked={data.sending !== null}
              onCheckedChange={(on) => sending.mutate(on)}
              disabled={sending.isPending}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor="erp-send" className="text-sm font-medium">
                Send our changes to the ERP
              </label>
              <p className="text-sm text-muted-foreground">
                {data.sending
                  ? `What changes on imported projects since ${new Date(data.sending.since).toLocaleString()} is written to the ERP (${data.environment}), with your comments and files. Client work with dates shows there as milestones. ${
                      data.ai?.name
                        ? `The AI's comments go under ${data.ai.name}.`
                        : data.ai
                          ? `The AI's comments stay here: the ERP has no active user with the email ${data.ai.email}.`
                          : "The AI's comments stay here."
                    }`
                  : "Off: nothing is written to the ERP."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => checking.mutate()} disabled={checking.isPending}>
              {checking.isPending && <Spinner data-icon="inline-start" />}
              Check now
            </Button>
            <span className="text-sm text-muted-foreground">
              {data.sync.checkedAt
                ? `Last checked ${new Date(data.sync.checkedAt).toLocaleString()}`
                : "Not checked yet"}
            </span>
            {data.sync.error && <span className="text-sm text-destructive">{data.sync.error}</span>}
          </div>
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name"
            aria-label="Search ERP projects"
            className="max-w-xs"
          />
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead>
                <TableHead>Manager in the ERP</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Here</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((project) => (
                <TableRow key={project.erpId}>
                  <TableCell className="whitespace-normal">
                    <span className="text-muted-foreground tabular-nums">#{project.erpId}</span> {project.name}
                  </TableCell>
                  <TableCell>{project.manager ?? "None"}</TableCell>
                  <TableCell>{project.status.replace("_", " ")}</TableCell>
                  <TableCell className="text-right">
                    {project.projectId ? (
                      <Button variant="link" size="sm" asChild>
                        <Link href={`/projects/${project.projectId}`}>Open</Link>
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        {data.newProjects && project.erpId > data.newProjects.after && (
                          <Badge variant="outline">Not arrived</Badge>
                        )}
                        <Button variant="outline" size="sm" onClick={() => setOpen(project)}>
                          Preview
                        </Button>
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Staff matching</CardTitle>
          <CardDescription>
            People are matched by email address: {matched.length} of {data.people.length} match. Work belonging to
            anyone else keeps their name, and their cards go to the project&apos;s manager.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3">
          {people.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>In the ERP</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Here</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {people.map((person) => (
                  <TableRow key={person.erpId}>
                    <TableCell>{person.name}</TableCell>
                    <TableCell>{person.email}</TableCell>
                    <TableCell>{person.staffName ?? <Badge variant="outline">No account</Badge>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <Button variant="ghost" size="sm" onClick={() => setAllPeople(!allPeople)}>
            {allPeople ? "Show only those who match" : "Show everyone"}
          </Button>
        </CardContent>
      </Card>

      {open && <ImportDialog key={open.erpId} project={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ImportDialog({ project, onClose }: { project: ErpProjectRow; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [clientId, setClientId] = useState("");
  const [clientName, setClientName] = useState("");
  const { data: preview, error } = useQuery<ErpPreview>({
    queryKey: ["settings", "erp", project.erpId],
    queryFn: () => api<ErpPreview>(`/erp/projects/${project.erpId}`),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const importing = useMutation({
    mutationFn: () =>
      api<ErpImportResult>(`/erp/projects/${project.erpId}`, {
        method: "POST",
        body: clientId ? { clientId } : clientName.trim() ? { clientName: clientName.trim() } : {},
      }),
    onSuccess: (result) => {
      toast.success(`Imported ${result.cards} cards, ${result.comments} comments and ${result.files} files`);
      void queryClient.invalidateQueries();
      onClose();
    },
    onError: (failure) => toast.error(failure.message),
  });
  const client = preview?.client;
  const ready = client && (client.kind !== "missing" || clientId || clientName.trim());

  return (
    <Dialog open onOpenChange={(next) => !next && !importing.isPending && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{project.name}</DialogTitle>
          <DialogDescription>What will be copied here from ERP project #{project.erpId}.</DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {!preview && !error && <Spinner />}
        {preview && client && (
          <div className="flex flex-col gap-4 text-sm">
            <ul className="flex flex-col gap-1">
              <li>
                Client:{" "}
                {client.kind === "missing"
                  ? "the ERP has none, so choose one below"
                  : `${client.name}${client.email ? ` (${client.email})` : ""}, ${
                      client.kind === "new" ? "added as a new client" : "already here"
                    }${client.kind === "existing" && client.willClose ? " and will be marked closed (paid)" : ""}`}
              </li>
              <li>Project manager: {preview.manager ?? "none"}</li>
              <li>
                {preview.cards.length} cards, {preview.comments} comments, {preview.files} files
              </li>
              {preview.state !== "active" && <li>It comes in as {preview.state.replace("_", " ")}.</li>}
              <li>AI hands off is switched on until its sales handoff is accepted, or someone switches it off.</li>
            </ul>
            {client.kind === "missing" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="erp-client">Existing client</FieldLabel>
                  <Select
                    value={clientId}
                    onValueChange={(value) => {
                      setClientId(value);
                      setClientName("");
                    }}
                  >
                    <SelectTrigger id="erp-client">
                      <SelectValue placeholder="Choose a client" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {client.choices.map((choice) => (
                          <SelectItem key={choice.id} value={choice.id}>
                            {choice.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="erp-client-name">Or a new client&apos;s name</FieldLabel>
                  <Input
                    id="erp-client-name"
                    value={clientName}
                    onChange={(event) => {
                      setClientName(event.target.value);
                      setClientId("");
                    }}
                  />
                </Field>
              </div>
            )}
            {preview.cards.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Card</TableHead>
                    <TableHead>Stage</TableHead>
                    <TableHead>Owner here</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.cards.map((card) => (
                    <TableRow key={card.erpId}>
                      <TableCell className="whitespace-normal">{card.title}</TableCell>
                      <TableCell>{TASK_STAGE_LABELS[card.stage]}</TableCell>
                      <TableCell>{card.owner}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {preview.notes.length > 0 && (
              <ul className="list-disc pl-5 text-muted-foreground">
                {preview.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={importing.isPending}>
            Cancel
          </Button>
          <Button onClick={() => importing.mutate()} disabled={!ready || importing.isPending}>
            {importing.isPending && <Spinner data-icon="inline-start" />}
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
