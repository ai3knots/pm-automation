// Records that a page and its tab title both need, read once per request.
import "server-only";

import { cache } from "react";

import { requireStaff } from "@/auth/session";
import { getDb } from "@/db";

import { getCardPage, getTaskBoard } from "./card-views";
import { getClient } from "./clients";
import { getDeliverable } from "./deliverables";
import { orNotFound } from "./or-not-found";
import { getProject } from "./projects";

export const loadProject = cache(async (id: string) => {
  await requireStaff();
  return orNotFound(getProject(getDb(), id));
});

// Open to every role: the services below decide who may see which project and card.
export const loadTaskBoard = cache(async (projectId: string) => {
  const staff = await requireStaff("anyone");
  return orNotFound(getTaskBoard(getDb(), staff, projectId));
});

export const loadCard = cache(async (taskId: string) => {
  const staff = await requireStaff("anyone");
  return orNotFound(getCardPage(getDb(), staff, taskId));
});

export const loadClient = cache(async (id: string) => {
  await requireStaff();
  return orNotFound(getClient(getDb(), id));
});

export const loadDeliverable = cache(async (id: string) => {
  await requireStaff();
  return orNotFound(getDeliverable(getDb(), id));
});
