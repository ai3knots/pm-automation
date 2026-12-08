"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { QuickLead } from "@/components/leads/quick-lead";
import {
  CheckboxGroup,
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
  type LeadDto,
  parseTags,
  PROJECT_STAGES,
  PROJECT_STATES,
  type ProjectColor,
  type ProjectDto,
  type ProjectIcon,
  REVISION_POLICIES,
  REVISION_POLICY_LABELS,
  STAGE_LABELS,
  STATE_LABELS,
  type StaffDto,
} from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import { parseDollars, toDollars } from "@/lib/money";
import { canBeAm, canBePm } from "@/lib/roles";

import { MarkFields } from "./project-mark";

/** Ticked boxes are held as one value, so that an unchanged set compares as equal. */
const listed = (ids: string) => ids.split(",").filter(Boolean);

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
  client?: Pick<LeadDto, "id" | "name">;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api<StaffDto[]>("/staff") });
  const leads = useQuery({
    queryKey: ["leads"],
    queryFn: () => api<LeadDto[]>("/leads"),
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
    additionalAmIds: (project?.additionalAms ?? []).map((a) => a.id).sort().join(","),
    stage: project?.stage ?? "onboarding",
    state: project?.state ?? "active",
    icon: project?.icon ?? "book",
    color: project?.color ?? "blue",
    startDate: project?.startDate ?? "",
    endDate: project?.endDate ?? "",
    clientTargetDate: project?.clientTargetDate ?? "",
    clientTargetReason: project?.clientTargetReason ?? "",
    description: project?.description ?? "",
    tags: (project?.tags ?? []).join(", "),
    budget: toDollars(project?.budgetCents),
    estimatedHours: String(project?.estimatedHours ?? ""),
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(initial);

  const save = useMutation({
    mutationFn: () => {
      const {
        clientId,
        pmId,
        amId,
        additionalAmIds,
        revisionPolicy,
        revisionRounds,
        tags,
        budget,
        estimatedHours,
        ...rest
      } = project ? changedFields(values, initial) : values;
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
        additionalAmIds: additionalAmIds === undefined ? undefined : listed(additionalAmIds),
        tags: tags === undefined ? undefined : parseTags(tags),
        budgetCents: budget === undefined ? undefined : parseDollars(budget),
        estimatedHours:
          estimatedHours === undefined
            ? undefined
            : estimatedHours === ""
              ? null
              : Number(estimatedHours),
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
  const assignees = (as: "pm" | "am", assigned: (string | null | undefined)[]) =>
    (staff.data ?? [])
      .filter((s) => assigned.includes(s.id) || (s.isActive && (as === "pm" ? canBePm : canBeAm)(s.role)))
      .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }));
  const others = listed(values.additionalAmIds).filter((id) => id !== values.amId);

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
              <QuickLead
                onAdded={(id) => {
                  field("clientId").onChange(id);
                  setNewClient(false);
                }}
                onCancel={() => setNewClient(false)}
              />
            ) : (
              <div className="flex flex-col gap-1">
                <SelectField
                  label="Lead (client)"
                  placeholder="Choose a client"
                  hint="Leads marked closed (paid)."
                  options={(leads.data ?? [])
                    .filter((lead) => lead.status === "closed")
                    .map((lead) => ({ value: lead.id, label: lead.name }))}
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
          <TextAreaField
            label="Description"
            hint="For the team. It is not told to the client."
            maxLength={4000}
            {...field("description")}
          />
          <TextField label="Tags" hint="Separate tags with commas." {...field("tags")} />
          <MarkFields
            icon={values.icon as ProjectIcon}
            color={values.color as ProjectColor}
            onIcon={field("icon").onChange}
            onColor={field("color").onChange}
          />
        </Part>

        <Part title="Who looks after it">
          {/* Shown once names are loaded, so an assigned person is never shown as blank. */}
          {staff.data ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="Project Manager"
                  noneLabel="Not assigned"
                  options={assignees("pm", [project?.pmId])}
                  {...field("pmId")}
                />
                <SelectField
                  label="Account Manager"
                  noneLabel="Not assigned"
                  hint="The primary one, whom voice agents introduce."
                  options={assignees("am", [project?.amId])}
                  {...field("amId")}
                />
              </div>
              {(values.amId || others.length > 0) && (
                <CheckboxGroup
                  label="Also managing the account"
                  options={assignees("am", project?.additionalAms.map((a) => a.id) ?? [])
                    .filter((choice) => choice.value !== values.amId)
                    .toSorted((a, b) => a.label.localeCompare(b.label))}
                  value={others}
                  onChange={(ids) => field("additionalAmIds").onChange(ids.toSorted().join(","))}
                />
              )}
            </>
          ) : (
            !staff.error && <Skeleton className="h-14" />
          )}
        </Part>

        <Part title="Plan">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Start date" type="date" {...field("startDate")} />
            <TextField
              label="End date"
              type="date"
              min={values.startDate || undefined}
              {...field("endDate")}
            />
            <TextField
              label="Estimated hours"
              type="number"
              inputMode="decimal"
              min={0}
              max={99999}
              step={0.25}
              {...field("estimatedHours")}
            />
            <TextField label="Budget (US dollars)" inputMode="decimal" {...field("budget")} />
            <TextField
              label="Client’s target date"
              type="date"
              hint="When they hope to have the book. Not our end date."
              {...field("clientTargetDate")}
            />
            <TextField
              label="Reason for that date"
              maxLength={120}
              placeholder="school book fair"
              {...field("clientTargetReason")}
            />
          </div>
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

        <FormError error={save.error ?? staff.error ?? leads.error} />
        <SubmitButton pending={save.isPending}>
          {project ? "Save changes" : "Create project"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
