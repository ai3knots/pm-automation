"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SelectField, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import {
  type ClientDto,
  PROJECT_STAGES,
  PROJECT_STATES,
  type ProjectDto,
  STAGE_LABELS,
  STATE_LABELS,
  type StaffDto,
} from "@/lib/domain";

export function ProjectForm({ project, onSaved }: { project?: ProjectDto; onSaved?: () => void }) {
  const queryClient = useQueryClient();
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api<StaffDto[]>("/staff") });
  const clients = useQuery({
    queryKey: ["clients"],
    queryFn: () => api<ClientDto[]>("/clients"),
    enabled: !project,
  });

  const [values, setValues] = useState({
    clientId: "",
    bookTitle: project?.bookTitle ?? "",
    genre: project?.genre ?? "",
    package: project?.package ?? "",
    pmId: project?.pmId ?? "",
    amId: project?.amId ?? "",
    stage: project?.stage ?? "onboarding",
    state: project?.state ?? "active",
  });

  const save = useMutation({
    mutationFn: () => {
      const { clientId, pmId, amId, ...rest } = values;
      const body = { ...rest, pmId: pmId || null, amId: amId || null };
      return api<ProjectDto>(project ? `/projects/${project.id}` : "/projects", {
        method: project ? "PATCH" : "POST",
        body: project ? body : { ...body, clientId },
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved?.();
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
  const assignees = (role: "pm" | "am", assignedId: string | null | undefined) =>
    (staff.data ?? [])
      .filter((s) => s.id === assignedId || (s.isActive && (s.role === role || s.role === "admin")))
      .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }));

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      {!project && (
        <SelectField
          label="Client"
          placeholder="Choose a client"
          options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
          {...field("clientId")}
        />
      )}
      <TextField label="Book title" required {...field("bookTitle")} />
      <TextField label="Genre" {...field("genre")} />
      <TextField label="Package" {...field("package")} />
      {/* Rendered once names are loaded, so an assigned person is never shown as blank. */}
      {staff.data && (
        <>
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
        </>
      )}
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
      <FormError error={save.error ?? staff.error ?? clients.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : project ? "Save changes" : "Create project"}
        </Button>
        {project && save.isSuccess && <span className="text-sm text-muted-foreground">Saved</span>}
      </div>
    </form>
  );
}
