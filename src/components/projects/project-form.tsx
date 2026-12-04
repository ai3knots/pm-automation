"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { QuickClient } from "@/components/clients/quick-client";
import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  type ClientDto,
  PROJECT_STAGES,
  PROJECT_STATES,
  type ProjectDto,
  REVISION_POLICIES,
  REVISION_POLICY_LABELS,
  STAGE_LABELS,
  STATE_LABELS,
  type StaffDto,
} from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import { canBeAm, canBePm } from "@/lib/roles";

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <FieldSet className="gap-4">
      <FieldLegend className="font-heading font-semibold">{title}</FieldLegend>
      {children}
    </FieldSet>
  );
}

export function ProjectForm({
  project,
  hasPlans,
  client,
  onSaved,
}: {
  project?: ProjectDto;
  /** With purchased plans recorded, there is nothing to type about the package. */
  hasPlans?: boolean;
  /** A new project started from a client's page is theirs. */
  client?: Pick<ClientDto, "id" | "name">;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api<StaffDto[]>("/staff") });
  const clients = useQuery({
    queryKey: ["clients"],
    queryFn: () => api<ClientDto[]>("/clients"),
    enabled: !project && !client,
  });
  const [newClient, setNewClient] = useState(false);

  const [initial] = useState({
    clientId: client?.id ?? "",
    bookTitle: project?.bookTitle ?? "",
    genre: project?.genre ?? "",
    package: project?.package ?? "",
    revisionPolicy: project?.revisionPolicy ?? "",
    revisionRounds: String(project?.revisionRounds ?? ""),
    platforms: project?.platforms ?? "",
    inclusions: project?.inclusions ?? "",
    pmId: project?.pmId ?? "",
    amId: project?.amId ?? "",
    stage: project?.stage ?? "onboarding",
    state: project?.state ?? "active",
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(initial);

  const save = useMutation({
    mutationFn: () => {
      const { clientId, pmId, amId, revisionPolicy, revisionRounds, ...rest } = project
        ? changedFields(values, initial)
        : values;
      // The rule and its number are sent together, so they cannot disagree.
      const limited = values.revisionPolicy === "limited";
      const revisions =
        revisionPolicy === undefined && revisionRounds === undefined
          ? {}
          : {
              revisionPolicy: values.revisionPolicy || null,
              revisionRounds:
                limited && values.revisionRounds !== "" ? Number(values.revisionRounds) : null,
            };
      // Fields left out of an edit stay undefined, and so are not sent.
      const body = {
        ...rest,
        ...revisions,
        pmId: pmId === undefined ? undefined : pmId || null,
        amId: amId === undefined ? undefined : amId || null,
      };
      return api<ProjectDto>(project ? `/projects/${project.id}` : "/projects", {
        method: project ? "PATCH" : "POST",
        body: project ? body : { ...body, clientId },
      });
    },
    meta: { success: project ? "Project saved" : "Project created" },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved?.();
      // A new project opens, where the next things to do are listed.
      if (!project) router.push(`/projects/${saved.id}`);
    },
  });

  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (value: string) => {
      save.reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  // Active people who can hold the role, plus whoever is already assigned.
  const assignees = (as: "pm" | "am", assignedId: string | null | undefined) =>
    (staff.data ?? [])
      .filter((s) => s.id === assignedId || (s.isActive && (as === "pm" ? canBePm : canBeAm)(s.role)))
      .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }));

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup>
        <SensitiveWarning />
        <Part title="The book">
          {!project &&
            (client ? (
              <p className="text-sm">
                For <span className="font-semibold">{client.name}</span>
              </p>
            ) : newClient ? (
              <QuickClient
                onAdded={(id) => {
                  field("clientId").onChange(id);
                  setNewClient(false);
                }}
                onCancel={() => setNewClient(false)}
              />
            ) : (
              <div className="flex flex-col gap-1">
                <SelectField
                  label="Client"
                  placeholder="Choose a client"
                  options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
                  {...field("clientId")}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() => setNewClient(true)}
                >
                  <UserPlus data-icon="inline-start" aria-hidden="true" />
                  The client is not listed
                </Button>
              </div>
            ))}
          <TextField label="Book title" required {...field("bookTitle")} />
          <TextField label="Genre" {...field("genre")} />
        </Part>

        <Part title="Who looks after it">
          {/* Shown once names are loaded, so an assigned person is never shown as blank. */}
          {staff.data ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="Project Manager"
                noneLabel="Not assigned"
                options={assignees("pm", project?.pmId)}
                {...field("pmId")}
              />
              <SelectField
                label="Account Manager"
                noneLabel="Not assigned"
                options={assignees("am", project?.amId)}
                {...field("amId")}
              />
            </div>
          ) : (
            !staff.error && <Skeleton className="h-14" />
          )}
        </Part>

        <Part title="Where it is">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Stage"
              options={PROJECT_STAGES.map((value) => ({ value, label: STAGE_LABELS[value] }))}
              {...field("stage")}
            />
            <SelectField
              label="State"
              options={PROJECT_STATES.map((value) => ({ value, label: STATE_LABELS[value] }))}
              {...field("state")}
            />
          </div>
        </Part>

        {!hasPlans && (
          <Part title="Package by hand">
            <p className="text-sm text-muted-foreground">Only while no purchased plan is recorded.</p>
            <TextField label="Package name" {...field("package")} />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="Revision rule"
                noneLabel="Not confirmed"
                options={REVISION_POLICIES.map((value) => ({
                  value,
                  label: REVISION_POLICY_LABELS[value],
                }))}
                {...field("revisionPolicy")}
              />
              {values.revisionPolicy === "limited" && (
                <TextField
                  label="Revision rounds included"
                  type="number"
                  min={0}
                  max={99}
                  required
                  {...field("revisionRounds")}
                />
              )}
            </div>
            <TextField label="Platforms included" {...field("platforms")} />
            <TextAreaField
              label="Also included (may be told to the client)"
              maxLength={1000}
              {...field("inclusions")}
            />
          </Part>
        )}

        <FormError error={save.error ?? staff.error ?? clients.error} />
        <SubmitButton pending={save.isPending}>
          {project ? "Save changes" : "Create project"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
