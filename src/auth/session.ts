// The one place that answers "who is signed in?". Every page and API route checks here.
import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { getDb } from "@/db";
import { type Actor, can, CAPABILITIES, type Capability, hasFullProjectView } from "@/lib/rbac";
import type { Access } from "@/lib/roles";
import { loadActorById } from "@/server/access";

import { getAuth } from ".";

export type StaffRequirement = Capability | Access | "authenticated";

export function actorMeets(actor: Actor, requirement: StaffRequirement): boolean {
  if (requirement === "anyone" || requirement === "authenticated") return true;
  if ((CAPABILITIES as readonly string[]).includes(requirement)) {
    return can(actor, requirement as Capability);
  }
  switch (requirement as Access) {
    case "admin":
      return actor.traits.isSystemAdmin;
    case "accounts":
      return hasFullProjectView(actor);
    case "projects":
      return can(actor, "projects.read") || hasFullProjectView(actor);
    case "leads":
      return can(actor, "leads.read");
    default:
      return false;
  }
}

export const getStaff = cache(async (): Promise<Actor | null> => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session?.user.isActive) return null;
  return loadActorById(getDb(), session.user.id);
});

/**
 * For pages: sends signed-out visitors to sign-in, and hides pages from roles
 * without access. Closed to task-only roles unless explicitly opened.
 */
export async function requireStaff(requirement: StaffRequirement = "accounts"): Promise<Actor> {
  const staff = await getStaff();
  if (!staff) redirect("/login");
  if (!actorMeets(staff, requirement)) notFound();
  return staff;
}
