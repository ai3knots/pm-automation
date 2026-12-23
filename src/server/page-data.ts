// Records that a page and its tab title both need, read once per request.
import "server-only";

import { cache } from "react";

import { requireStaff } from "@/auth/session";
import { getDb } from "@/db";
import { hasFullProjectView } from "@/lib/rbac";

import { getCardPage, getTaskBoard } from "./card-views";
import { getLead } from "./leads";
import { orNotFound } from "./or-not-found";
import { getProject } from "./projects";

export const loadProject = cache(async (id: string) => {
  const staff = await requireStaff();
  return orNotFound(getProject(getDb(), id, staff));
});

// Open to every role: the services below decide who may see which project and card.
export const loadTaskBoard = cache(async (projectId: string) => {
  const staff = await requireStaff("anyone");
  return orNotFound(getTaskBoard(getDb(), staff, projectId));
});

/** What the top of a project's pages shows: the whole record, or for the team only what it may know. */
export const loadProjectHeading = cache(async (id: string) => {
  const staff = await requireStaff("projects");
  return hasFullProjectView(staff) ? loadProject(id) : (await loadTaskBoard(id)).project;
});

export const loadCard = cache(async (taskId: string) => {
  const staff = await requireStaff("anyone");
  return orNotFound(getCardPage(getDb(), staff, taskId));
});

export const loadLead = cache(async (id: string) => {
  const staff = await requireStaff("leads");
  return orNotFound(getLead(getDb(), staff, id));
});
