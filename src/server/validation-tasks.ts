import { z } from "zod";

import { TASK_PRIORITIES, TASK_STAGES } from "../lib/task-board";
import { optionalDate } from "./validation";

export const fractionalPosition = z
  .string()
  .trim()
  .min(1, "Position is required")
  .max(128, "Position is too long")
  .regex(/^[0-9A-Za-z]+$/, "Invalid position key");

export const descriptionDocInput = z.unknown().nullable().optional();

export const taskPositionUpdate = z.strictObject({
  position: fractionalPosition,
  stage: z.enum(TASK_STAGES).optional(),
});

export const taskArchiveUpdate = z.strictObject({
  archived: z.boolean(),
});

export const bulkTaskAction = z
  .strictObject({
    taskIds: z.array(z.uuid("Choose valid tasks")).min(1, "Select at least one card").max(100, "Too many cards at once"),
    stage: z.enum(TASK_STAGES).optional(),
    ownerId: z.uuid("Choose a valid owner").optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    dueDate: optionalDate,
    archived: z.boolean().optional(),
    addMemberIds: z.array(z.uuid()).max(30).optional(),
    removeMemberIds: z.array(z.uuid()).max(30).optional(),
  })
  .refine(
    (data) =>
      data.stage !== undefined ||
      data.ownerId !== undefined ||
      data.priority !== undefined ||
      data.dueDate !== undefined ||
      data.archived !== undefined ||
      (data.addMemberIds?.length ?? 0) > 0 ||
      (data.removeMemberIds?.length ?? 0) > 0,
    "Choose at least one bulk action",
  );

export const checklistCreate = z.strictObject({
  title: z.string().trim().min(1, "Item title is required").max(300, "Item title is too long"),
  position: fractionalPosition.optional(),
  beforeId: z.uuid().optional(),
  afterId: z.uuid().optional(),
});

export const checklistUpdate = z
  .strictObject({
    title: z.string().trim().min(1, "Item title is required").max(300, "Item title is too long").optional(),
    completed: z.boolean().optional(),
    position: fractionalPosition.optional(),
    beforeId: z.uuid().optional(),
    afterId: z.uuid().optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.completed !== undefined ||
      data.position !== undefined ||
      data.beforeId !== undefined ||
      data.afterId !== undefined,
    "Nothing to update",
  );

export const projectMembersAdd = z.strictObject({
  staffIds: z.array(z.uuid("Choose valid staff")).min(1, "Choose at least one person").max(50, "Too many people"),
});

export const projectMemberRemove = z.strictObject({
  reassignToId: z.uuid("Choose a valid replacement owner").optional(),
});
