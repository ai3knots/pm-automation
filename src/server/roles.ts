import "server-only";

import { asc, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { rolePermissions, roles, staffUserRoles } from "@/db/schema";
import type { AccessScope, Capability, RoleTraits } from "@/lib/rbac";

import { ensureRolesSeeded } from "./rbac-seed";

export type RoleDto = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  traits: RoleTraits;
  permissions: Partial<Record<Capability, AccessScope>>;
  staffCount: number;
};

export async function listRoles(db: Db): Promise<RoleDto[]> {
  await ensureRolesSeeded(db);

  const [roleRows, permRows, counts] = await Promise.all([
    db.select().from(roles).orderBy(asc(roles.isSystem), asc(roles.name)),
    db.select().from(rolePermissions),
    db
      .select({
        roleId: staffUserRoles.roleId,
        count: sql<number>`count(*)::int`,
      })
      .from(staffUserRoles)
      .groupBy(staffUserRoles.roleId),
  ]);

  const permsByRole = new Map<string, Partial<Record<Capability, AccessScope>>>();
  for (const row of permRows) {
    const map = permsByRole.get(row.roleId) ?? {};
    map[row.capability] = row.scope;
    permsByRole.set(row.roleId, map);
  }

  const countByRole = new Map<string, number>();
  for (const c of counts) {
    countByRole.set(c.roleId, c.count);
  }

  return roleRows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    isSystem: r.isSystem,
    traits: {
      isSystemAdmin: r.isSystemAdmin,
      canBePm: r.canBePm,
      canBeAm: r.canBeAm,
      inProductionPool: r.inProductionPool,
      bypassIpAllowlist: r.bypassIpAllowlist,
    },
    permissions: permsByRole.get(r.id) ?? {},
    staffCount: countByRole.get(r.id) ?? 0,
  }));
}
