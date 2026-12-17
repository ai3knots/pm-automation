import "server-only";

import { asc, eq, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { rolePermissions, roles, staffUserRoles } from "@/db/schema";
import type { StaffDto } from "@/lib/domain";
import {
  type AccessScope,
  type Actor,
  can,
  CAPABILITIES,
  type Capability,
  dominates,
  type RoleTraits,
} from "@/lib/rbac";

import { ensureActor } from "./access";
import { AppError } from "./errors";
import { ensureRolesSeeded } from "./rbac-seed";
import { logSecurityAudit } from "./security-audit";
import type { RequestMeta } from "./staff";
import { parseId } from "./validation";
import { parseRbac, roleCreateSchema, roleUpdateSchema } from "./validation-rbac";

export type RoleAdminDto = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  traits: RoleTraits;
  permissions: Partial<Record<Capability, AccessScope>>;
  staffCount: number;
};

function toSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
  return base.length >= 2 ? base : `role_${Date.now()}`;
}

export async function listRoles(db: Db): Promise<RoleAdminDto[]> {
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

export async function createRole(
  db: Db,
  actorOrDto: Actor | StaffDto,
  input: unknown,
  meta?: RequestMeta,
): Promise<RoleAdminDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "roles.manage")) {
    throw new AppError(403, "Your role does not have permission to manage roles");
  }

  const parsed = parseRbac(roleCreateSchema, input);
  await ensureRolesSeeded(db);

  let baseTraits: RoleTraits = {
    isSystemAdmin: false,
    canBePm: false,
    canBeAm: false,
    inProductionPool: false,
    bypassIpAllowlist: false,
  };
  const basePermissions: Partial<Record<Capability, AccessScope>> = {};

  if (parsed.duplicateFromRoleId) {
    const [source] = await db
      .select()
      .from(roles)
      .where(eq(roles.id, parsed.duplicateFromRoleId));
    if (!source) throw new AppError(404, "Source role to duplicate was not found");
    baseTraits = {
      isSystemAdmin: source.isSystemAdmin,
      canBePm: source.canBePm,
      canBeAm: source.canBeAm,
      inProductionPool: source.inProductionPool,
      bypassIpAllowlist: source.bypassIpAllowlist,
    };
    const sourcePerms = await db
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, source.id));
    for (const p of sourcePerms) {
      basePermissions[p.capability] = p.scope;
    }
  }

  const traits: RoleTraits = {
    ...baseTraits,
    ...(parsed.traits ?? {}),
  };

  const permissions: Partial<Record<Capability, AccessScope>> = { ...basePermissions };
  if (parsed.permissions) {
    for (const [cap, scope] of Object.entries(parsed.permissions)) {
      if (scope === null) {
        delete permissions[cap as Capability];
      } else {
        permissions[cap as Capability] = scope;
      }
    }
  }

  if (!dominates(actor, permissions, traits)) {
    throw new AppError(403, "Cannot create a role with permissions higher than your own");
  }

  const slug = parsed.slug ?? toSlug(parsed.name);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(roles)
      .values({
        slug,
        name: parsed.name,
        description: parsed.description ?? null,
        isSystem: false,
        isSystemAdmin: traits.isSystemAdmin,
        canBePm: traits.canBePm,
        canBeAm: traits.canBeAm,
        inProductionPool: traits.inProductionPool,
        bypassIpAllowlist: traits.bypassIpAllowlist,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      throw new AppError(409, "A role with that name or slug already exists");
    }

    const grants = CAPABILITIES.flatMap((cap) => {
      const scope = permissions[cap];
      return scope ? [{ roleId: created.id, capability: cap, scope }] : [];
    });
    if (grants.length > 0) {
      await tx.insert(rolePermissions).values(grants);
    }

    await logSecurityAudit(tx, {
      event: "role.created",
      actorId: actor.id,
      targetType: "role",
      targetId: created.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Created custom role "${created.name}"`,
      metadata: { slug: created.slug, duplicatedFrom: parsed.duplicateFromRoleId ?? null },
    });

    return {
      id: created.id,
      slug: created.slug,
      name: created.name,
      description: created.description,
      isSystem: created.isSystem,
      traits,
      permissions,
      staffCount: 0,
    };
  });
}

export async function updateRole(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
  meta?: RequestMeta,
): Promise<RoleAdminDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "roles.manage")) {
    throw new AppError(403, "Your role does not have permission to manage roles");
  }
  const roleId = parseId(id);
  const parsed = parseRbac(roleUpdateSchema, input);

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(roles).where(eq(roles.id, roleId)).for("update");
    if (!existing) throw new AppError(404, "Role not found");
    if (existing.isSystem) {
      throw new AppError(403, "System roles cannot be modified; duplicate the role instead");
    }

    const currentPermRows = await tx
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleId));
    const currentPerms: Partial<Record<Capability, AccessScope>> = {};
    for (const row of currentPermRows) {
      currentPerms[row.capability] = row.scope;
    }

    const currentTraits: RoleTraits = {
      isSystemAdmin: existing.isSystemAdmin,
      canBePm: existing.canBePm,
      canBeAm: existing.canBeAm,
      inProductionPool: existing.inProductionPool,
      bypassIpAllowlist: existing.bypassIpAllowlist,
    };

    if (!dominates(actor, currentPerms, currentTraits)) {
      throw new AppError(403, "Cannot modify a role with permissions higher than your own");
    }

    const nextTraits: RoleTraits = {
      ...currentTraits,
      ...(parsed.traits ?? {}),
    };
    const nextPerms: Partial<Record<Capability, AccessScope>> = { ...currentPerms };
    if (parsed.permissions) {
      for (const [cap, scope] of Object.entries(parsed.permissions)) {
        if (scope === null) {
          delete nextPerms[cap as Capability];
        } else {
          nextPerms[cap as Capability] = scope;
        }
      }
    }

    if (!dominates(actor, nextPerms, nextTraits)) {
      throw new AppError(403, "Cannot grant permissions higher than your own");
    }

    const [updated] = await tx
      .update(roles)
      .set({
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.description !== undefined ? { description: parsed.description } : {}),
        isSystemAdmin: nextTraits.isSystemAdmin,
        canBePm: nextTraits.canBePm,
        canBeAm: nextTraits.canBeAm,
        inProductionPool: nextTraits.inProductionPool,
        bypassIpAllowlist: nextTraits.bypassIpAllowlist,
        updatedAt: new Date(),
      })
      .where(eq(roles.id, roleId))
      .returning();

    if (parsed.permissions) {
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      const grants = CAPABILITIES.flatMap((cap) => {
        const scope = nextPerms[cap];
        return scope ? [{ roleId, capability: cap, scope }] : [];
      });
      if (grants.length > 0) {
        await tx.insert(rolePermissions).values(grants);
      }
    }

    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(staffUserRoles)
      .where(eq(staffUserRoles.roleId, roleId));

    await logSecurityAudit(tx, {
      event: "role.updated",
      actorId: actor.id,
      targetType: "role",
      targetId: roleId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Updated custom role "${updated.name}"`,
    });

    return {
      id: updated.id,
      slug: updated.slug,
      name: updated.name,
      description: updated.description,
      isSystem: updated.isSystem,
      traits: nextTraits,
      permissions: nextPerms,
      staffCount: countRow?.count ?? 0,
    };
  });
}

export async function deleteRole(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  meta?: RequestMeta,
): Promise<{ deleted: true }> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "roles.manage")) {
    throw new AppError(403, "Your role does not have permission to delete roles");
  }
  const roleId = parseId(id);

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(roles).where(eq(roles.id, roleId)).for("update");
    if (!existing) throw new AppError(404, "Role not found");
    if (existing.isSystem) {
      throw new AppError(403, "System roles cannot be deleted");
    }

    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(staffUserRoles)
      .where(eq(staffUserRoles.roleId, roleId));
    const count = countRow?.count ?? 0;
    if (count > 0) {
      throw new AppError(
        409,
        `Cannot delete "${existing.name}" while it is assigned to ${count} staff member(s)`,
      );
    }

    await tx.delete(roles).where(eq(roles.id, roleId));

    await logSecurityAudit(tx, {
      event: "role.deleted",
      actorId: actor.id,
      targetType: "role",
      targetId: roleId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Deleted custom role "${existing.name}"`,
    });

    return { deleted: true };
  });
}
