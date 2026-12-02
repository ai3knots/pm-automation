// Records that a page and its tab title both need, read once per request.
import "server-only";

import { cache } from "react";

import { requireStaff } from "@/auth/session";
import { getDb } from "@/db";

import { getClient } from "./clients";
import { getDeliverable } from "./deliverables";
import { orNotFound } from "./or-not-found";
import { getProject } from "./projects";

export const loadProject = cache(async (id: string) => {
  await requireStaff();
  return orNotFound(getProject(getDb(), id));
});

export const loadClient = cache(async (id: string) => {
  await requireStaff();
  return orNotFound(getClient(getDb(), id));
});

export const loadDeliverable = cache(async (id: string) => {
  await requireStaff();
  return orNotFound(getDeliverable(getDb(), id));
});
