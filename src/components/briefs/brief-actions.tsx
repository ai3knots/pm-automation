"use client";

import { FormDialog } from "@/components/form-dialog";
import type { BriefStep } from "@/lib/brief-progress";
import { BRIEF_TYPE_LABELS, type BriefType } from "@/lib/intake";
import type { BriefDto } from "@/lib/intake-types";

import { BriefFillPanel } from "./brief-fill-panel";
import { BriefStatusForm } from "./brief-status-form";

type Common = { projectId: string; type: BriefType; brief?: BriefDto };
type Look = Pick<React.ComponentProps<typeof FormDialog>, "variant" | "size">;

export function BriefStatusButton({
  projectId,
  type,
  brief,
  trigger = "Status",
  suggest,
  ...look
}: Common & Look & { trigger?: string; suggest?: BriefDto["status"] }) {
  return (
    <FormDialog title={`Status: ${BRIEF_TYPE_LABELS[type]}`} trigger={trigger} {...look}>
      {(close) => (
        <BriefStatusForm
          projectId={projectId}
          type={type}
          brief={brief}
          suggest={suggest}
          onSaved={close}
        />
      )}
    </FormDialog>
  );
}

export function BriefFillButton({
  projectId,
  type,
  trigger = "Fill details",
  onFilled,
  ...look
}: Omit<Common, "brief"> & Look & { trigger?: string; onFilled?: (fields: string[]) => void }) {
  return (
    <FormDialog
      title={`Fill book details from the ${BRIEF_TYPE_LABELS[type]}`}
      trigger={trigger}
      side
      wide
      {...look}
    >
      {(close) => (
        <BriefFillPanel
          projectId={projectId}
          type={type}
          onDone={(fields) => {
            onFilled?.(fields);
            close();
          }}
        />
      )}
    </FormDialog>
  );
}

/** The suggested next step, where it is something done in a dialog. */
export function BriefStepButton({
  step,
  onFilled,
  ...brief
}: Common & { step: BriefStep; onFilled?: (fields: string[]) => void }) {
  if (step?.kind === "status") {
    return <BriefStatusButton {...brief} trigger={step.label} suggest={step.status} size="sm" />;
  }
  if (step?.kind === "fill") {
    return (
      <BriefFillButton
        projectId={brief.projectId}
        type={brief.type}
        trigger={step.label}
        onFilled={onFilled}
        size="sm"
      />
    );
  }
  return null;
}
