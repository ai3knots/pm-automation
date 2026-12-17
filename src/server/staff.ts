import { hashPassword } from "better-auth/crypto";
import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  accounts,
  rolePermissions,
  roles,
  sessions,
  staffSecondaryManagers,
  staffUserRoles,
  staffUsers,
} from "../db/schema";
import type { StaffDto, StaffRecordDto } from "../lib/domain";
import {
  type AccessScope,
  type Actor,
  type ActorRoleSummary,
  can,
  type Capability,
  dominates,
  maxScope,
  type RoleTraits,
  scopeOf,
} from "../lib/rbac";
import { type Department, STAFF_ROLES, type StaffRole } from "../lib/roles";
import { ensureActor, loadActorById, visibleStaffWhere } from "./access";
import { AppError } from "./errors";
import { assertNoOrgCycle, getDownlineIds, getTeamIds } from "./org-chart";
import { seedRolesInTx } from "./rbac-seed";
import { logSecurityAudit } from "./security-audit";
import { parse, parseId } from "./validation";
import {
  orgChartUpdateSchema,
  parseRbac,
  staffCreateRbac,
  staffPasswordResetSchema,
  staffUpdateRbac,
} from "./validation-rbac";

export type RequestMeta = {
  ipAddress?: string | null;
  userAgent?: string | null;
};

export type StaffListFilter = {
  search?: string;
  department?: Department;
  isActive?: boolean;
  roleId?: string;
};

export type StaffDirectoryDto = StaffRecordDto & {
  managedDepartments: Department[];
  bypassIpAllowlist: boolean;
  lastLoginAt: string | null;
  roles: ActorRoleSummary[];
  secondaryManagerIds: string[];
};

export type AssignableStaffDto = {
  id: string;
  name: string;
  department: Department | null;
  traits: RoleTraits;
};

const baseColumns = {
  id: staffUsers.id,
  name: staffUsers.name,
  email: staffUsers.email,
  role: staffUsers.role,
  isActive: staffUsers.isActive,
  department: staffUsers.department,
  managedDepartments: staffUsers.managedDepartments,
  reportsToId: staffUsers.reportsToId,
  bypassIpAllowlist: staffUsers.bypassIpAllowlist,
  lastLoginAt: staffUsers.lastLoginAt,
};

type RoleAggregate = {
  roleRows: {
    id: string;
    slug: string;
    name: string;
    isSystemAdmin: boolean;
    canBePm: boolean;
    canBeAm: boolean;
    inProductionPool: boolean;
    bypassIpAllowlist: boolean;
  }[];
  permissions: Partial<Record<Capability, AccessScope>>;
  traits: RoleTraits;
};

async function loadRolesAggregate(db: Db, roleIds: string[]): Promise<RoleAggregate> {
  if (roleIds.length === 0) {
    return {
      roleRows: [],
      permissions: {},
      traits: {
        isSystemAdmin: false,
        canBePm: false,
        canBeAm: false,
        inProductionPool: false,
        bypassIpAllowlist: false,
      },
    };
  }

  const roleRows = await db
    .select({
      id: roles.id,
      slug: roles.slug,
      name: roles.name,
      isSystemAdmin: roles.isSystemAdmin,
      canBePm: roles.canBePm,
      canBeAm: roles.canBeAm,
      inProductionPool: roles.inProductionPool,
      bypassIpAllowlist: roles.bypassIpAllowlist,
    })
    .from(roles)
    .where(inArray(roles.id, roleIds));

  if (roleRows.length !== new Set(roleIds).size) {
    throw new AppError(400, "One or more selected roles were not found");
  }

  const permRows = await db
    .select({
      capability: rolePermissions.capability,
      scope: rolePermissions.scope,
    })
    .from(rolePermissions)
    .where(inArray(rolePermissions.roleId, roleIds));

  const permissions: Partial<Record<Capability, AccessScope>> = {};
  for (const row of permRows) {
    permissions[row.capability] = maxScope(permissions[row.capability], row.scope);
  }

  const traits: RoleTraits = {
    isSystemAdmin: roleRows.some((r) => r.isSystemAdmin),
    canBePm: roleRows.some((r) => r.canBePm),
    canBeAm: roleRows.some((r) => r.canBeAm),
    inProductionPool: roleRows.some((r) => r.inProductionPool),
    bypassIpAllowlist: roleRows.some((r) => r.bypassIpAllowlist),
  };

  return { roleRows, permissions, traits };
}

function toLegacyRole(slug: string): StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(slug) ? (slug as StaffRole) : "employee";
}

async function hydrateDirectoryRows(
  db: Db,
  rows: {
    id: string;
    name: string;
    email: string;
    role: StaffRole;
    isActive: boolean;
    department: Department | null;
    managedDepartments: Department[];
    reportsToId: string | null;
    bypassIpAllowlist: boolean;
    lastLoginAt: Date | null;
  }[],
): Promise<StaffDirectoryDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const [roleLinks, secondaryLinks] = await Promise.all([
    db
      .select({
        staffId: staffUserRoles.staffId,
        id: roles.id,
        slug: roles.slug,
        name: roles.name,
        isPrimary: staffUserRoles.isPrimary,
      })
      .from(staffUserRoles)
      .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
      .where(inArray(staffUserRoles.staffId, ids)),
    db
      .select({
        staffId: staffSecondaryManagers.staffId,
        managerId: staffSecondaryManagers.managerId,
      })
      .from(staffSecondaryManagers)
      .where(inArray(staffSecondaryManagers.staffId, ids)),
  ]);

  const rolesByStaff = new Map<string, ActorRoleSummary[]>();
  for (const link of roleLinks) {
    const list = rolesByStaff.get(link.staffId) ?? [];
    list.push({ id: link.id, slug: link.slug, name: link.name, isPrimary: link.isPrimary });
    rolesByStaff.set(link.staffId, list);
  }

  const secondaryByStaff = new Map<string, string[]>();
  for (const link of secondaryLinks) {
    const list = secondaryByStaff.get(link.staffId) ?? [];
    list.push(link.managerId);
    secondaryByStaff.set(link.staffId, list);
  }

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    role: r.role,
    isActive: r.isActive,
    department: r.department,
    managedDepartments: r.managedDepartments ?? [],
    reportsToId: r.reportsToId,
    bypassIpAllowlist: r.bypassIpAllowlist,
    lastLoginAt: r.lastLoginAt ? r.lastLoginAt.toISOString() : null,
    roles: rolesByStaff.get(r.id) ?? [],
    secondaryManagerIds: secondaryByStaff.get(r.id) ?? [],
  }));
}

export async function listStaff(
  db: Db,
  actorOrDto?: Actor | StaffDto,
  filter?: StaffListFilter,
): Promise<StaffDirectoryDto[]> {
  const conditions = [];

  if (actorOrDto) {
    const actor = await ensureActor(db, actorOrDto);
    if (!can(actor, "staff.read")) {
      throw new AppError(403, "Your role does not have access to the staff directory");
    }
    const vis = await visibleStaffWhere(db, actor, "staff.read");
    if (vis) conditions.push(vis);
  }

  if (filter?.search?.trim()) {
    const q = `%${filter.search.trim()}%`;
    conditions.push(or(ilike(staffUsers.name, q), ilike(staffUsers.email, q))!);
  }
  if (filter?.department) {
    conditions.push(eq(staffUsers.department, filter.department));
  }
  if (typeof filter?.isActive === "boolean") {
    conditions.push(eq(staffUsers.isActive, filter.isActive));
  }
  if (filter?.roleId) {
    const rId = parseId(filter.roleId);
    conditions.push(
      sql`exists (select 1 from ${staffUserRoles} sur where sur.staff_id = ${staffUsers.id} and sur.role_id = ${rId})`,
    );
  }

  const rows = await db
    .select(baseColumns)
    .from(staffUsers)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(staffUsers.name));

  return hydrateDirectoryRows(db, rows);
}

/** Minimal operational projection for task/project assignment dropdowns. */
export async function listAssignableStaff(db: Db): Promise<AssignableStaffDto[]> {
  const users = await db
    .select({
      id: staffUsers.id,
      name: staffUsers.name,
      department: staffUsers.department,
      bypassIpAllowlist: staffUsers.bypassIpAllowlist,
    })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true))
    .orderBy(asc(staffUsers.name));

  if (users.length === 0) return [];
  const ids = users.map((u) => u.id);

  const roleLinks = await db
    .select({
      staffId: staffUserRoles.staffId,
      isSystemAdmin: roles.isSystemAdmin,
      canBePm: roles.canBePm,
      canBeAm: roles.canBeAm,
      inProductionPool: roles.inProductionPool,
      bypassIpAllowlist: roles.bypassIpAllowlist,
    })
    .from(staffUserRoles)
    .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
    .where(inArray(staffUserRoles.staffId, ids));

  const traitsMap = new Map<string, RoleTraits>();
  for (const link of roleLinks) {
    const prev = traitsMap.get(link.staffId) ?? {
      isSystemAdmin: false,
      canBePm: false,
      canBeAm: false,
      inProductionPool: false,
      bypassIpAllowlist: false,
    };
    traitsMap.set(link.staffId, {
      isSystemAdmin: prev.isSystemAdmin || link.isSystemAdmin,
      canBePm: prev.canBePm || link.canBePm,
      canBeAm: prev.canBeAm || link.canBeAm,
      inProductionPool: prev.inProductionPool || link.inProductionPool,
      bypassIpAllowlist: prev.bypassIpAllowlist || link.bypassIpAllowlist,
    });
  }

  return users.map((u) => {
    const t = traitsMap.get(u.id) ?? {
      isSystemAdmin: false,
      canBePm: false,
      canBeAm: false,
      inProductionPool: false,
      bypassIpAllowlist: false,
    };
    return {
      id: u.id,
      name: u.name,
      department: u.department,
      traits: { ...t, bypassIpAllowlist: t.bypassIpAllowlist || u.bypassIpAllowlist },
    };
  });
}

export async function getStaffMember(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
): Promise<StaffDirectoryDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "staff.read")) {
    throw new AppError(403, "Your role does not have access to the staff directory");
  }
  const staffId = parseId(id);
  const vis = await visibleStaffWhere(db, actor, "staff.read");
  const [row] = await db
    .select(baseColumns)
    .from(staffUsers)
    .where(vis ? and(eq(staffUsers.id, staffId), vis) : eq(staffUsers.id, staffId));
  if (!row) throw new AppError(404, "Staff member not found");
  const [hydrated] = await hydrateDirectoryRows(db, [row]);
  return hydrated;
}

export async function findStaffByEmail(db: Db, email: string) {
  const [staff] = await db
    .select(baseColumns)
    .from(staffUsers)
    .where(eq(sql`lower(${staffUsers.email})`, email.trim().toLowerCase()));
  return staff;
}

/** Sets the password used for email sign-in. */
export async function setPassword(db: Db, userId: string, password: string) {
  const hash = await hashPassword(password);
  await db
    .insert(accounts)
    .values({ userId, accountId: userId, providerId: "credential", password: hash })
    .onConflictDoUpdate({
      target: [accounts.providerId, accounts.accountId],
      set: { password: hash, updatedAt: new Date() },
    });
}

async function resolveRoleSelection(
  tx: Db,
  opts: { roleIds?: string[]; primaryRoleId?: string; roleSlug?: StaffRole },
): Promise<{ roleIds: string[]; primaryRoleId: string; primarySlug: StaffRole }> {
  await seedRolesInTx(tx);

  if (opts.roleIds && opts.roleIds.length > 0) {
    const uniqueIds = Array.from(new Set(opts.roleIds));
    const primaryId = opts.primaryRoleId ?? uniqueIds[0];
    if (!uniqueIds.includes(primaryId)) {
      throw new AppError(400, "Primary role must be one of the assigned roles");
    }
    const found = await tx
      .select({ id: roles.id, slug: roles.slug })
      .from(roles)
      .where(inArray(roles.id, uniqueIds));
    if (found.length !== uniqueIds.length) {
      throw new AppError(400, "One or more selected roles were not found");
    }
    const primary = found.find((r) => r.id === primaryId)!;
    return {
      roleIds: uniqueIds,
      primaryRoleId: primaryId,
      primarySlug: toLegacyRole(primary.slug),
    };
  }

  if (opts.roleSlug) {
    const [found] = await tx
      .select({ id: roles.id, slug: roles.slug })
      .from(roles)
      .where(eq(sql`lower(${roles.slug})`, opts.roleSlug.toLowerCase()));
    if (!found) throw new AppError(400, `Role '${opts.roleSlug}' was not found`);
    return {
      roleIds: [found.id],
      primaryRoleId: found.id,
      primarySlug: toLegacyRole(found.slug),
    };
  }

  throw new AppError(400, "Choose at least one role");
}

async function syncSecondaryManagers(
  tx: Db,
  staffId: string,
  managerIds: string[],
): Promise<void> {
  const unique = Array.from(new Set(managerIds)).filter((id) => id !== staffId);
  if (unique.length !== managerIds.length && managerIds.includes(staffId)) {
    throw new AppError(400, "A staff member cannot be their own secondary manager");
  }
  if (unique.length > 0) {
    const existing = await tx
      .select({ id: staffUsers.id })
      .from(staffUsers)
      .where(inArray(staffUsers.id, unique));
    if (existing.length !== unique.length) {
      throw new AppError(404, "One or more secondary managers were not found");
    }
  }
  await tx.delete(staffSecondaryManagers).where(eq(staffSecondaryManagers.staffId, staffId));
  if (unique.length > 0) {
    await tx
      .insert(staffSecondaryManagers)
      .values(unique.map((managerId) => ({ staffId, managerId })));
  }
}

/** Creates a staff account. Callers are responsible for authorization. */
export async function insertStaff(db: Db, input: unknown): Promise<StaffDirectoryDto> {
  const parsed = parseRbac(staffCreateRbac, input);
  return db.transaction(async (tx) => {
    const { roleIds, primaryRoleId, primarySlug } = await resolveRoleSelection(tx, {
      roleIds: parsed.roleIds,
      primaryRoleId: parsed.primaryRoleId,
      roleSlug: parsed.role,
    });

    const [staff] = await tx
      .insert(staffUsers)
      .values({
        name: parsed.name,
        email: parsed.email,
        role: primarySlug,
        department: parsed.department ?? null,
        managedDepartments: parsed.managedDepartments ?? [],
        reportsToId: parsed.reportsToId ?? null,
        bypassIpAllowlist: parsed.bypassIpAllowlist ?? false,
      })
      .onConflictDoNothing()
      .returning(baseColumns);
    if (!staff) throw new AppError(409, "Someone already has that email address");

    if (parsed.reportsToId) {
      await assertNoOrgCycle(tx, staff.id, parsed.reportsToId);
    }

    await tx.insert(staffUserRoles).values(
      roleIds.map((roleId) => ({
        staffId: staff.id,
        roleId,
        isPrimary: roleId === primaryRoleId,
      })),
    );

    if (parsed.secondaryManagerIds) {
      await syncSecondaryManagers(tx, staff.id, parsed.secondaryManagerIds);
    }

    await setPassword(tx, staff.id, parsed.password);
    const [hydrated] = await hydrateDirectoryRows(tx, [staff]);
    return hydrated;
  });
}

export async function createStaff(
  db: Db,
  actorOrDto: Actor | StaffDto,
  input: unknown,
  meta?: RequestMeta,
): Promise<StaffDirectoryDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "staff.manage")) {
    throw new AppError(403, "Your role does not have permission to create staff");
  }
  const parsed = parseRbac(staffCreateRbac, input);

  return db.transaction(async (tx) => {
    const { roleIds, primaryRoleId, primarySlug } = await resolveRoleSelection(tx, {
      roleIds: parsed.roleIds,
      primaryRoleId: parsed.primaryRoleId,
      roleSlug: parsed.role,
    });

    const agg = await loadRolesAggregate(tx, roleIds);
    const targetTraits: RoleTraits = {
      ...agg.traits,
      bypassIpAllowlist: agg.traits.bypassIpAllowlist || Boolean(parsed.bypassIpAllowlist),
    };
    if (!dominates(actor, agg.permissions, targetTraits)) {
      throw new AppError(403, "Cannot assign roles or privileges higher than your own");
    }

    if (scopeOf(actor, "staff.manage") === "downline") {
      const teamIds = await getTeamIds(tx, actor.id);
      if (!parsed.reportsToId || !teamIds.includes(parsed.reportsToId)) {
        throw new AppError(403, "Downline managers can only create staff reporting to their team");
      }
    }

    const [staff] = await tx
      .insert(staffUsers)
      .values({
        name: parsed.name,
        email: parsed.email,
        role: primarySlug,
        department: parsed.department ?? null,
        managedDepartments: parsed.managedDepartments ?? [],
        reportsToId: parsed.reportsToId ?? null,
        bypassIpAllowlist: parsed.bypassIpAllowlist ?? false,
      })
      .onConflictDoNothing()
      .returning(baseColumns);
    if (!staff) throw new AppError(409, "Someone already has that email address");

    if (parsed.reportsToId) {
      await assertNoOrgCycle(tx, staff.id, parsed.reportsToId);
    }

    await tx.insert(staffUserRoles).values(
      roleIds.map((roleId) => ({
        staffId: staff.id,
        roleId,
        isPrimary: roleId === primaryRoleId,
      })),
    );

    if (parsed.secondaryManagerIds) {
      await syncSecondaryManagers(tx, staff.id, parsed.secondaryManagerIds);
    }

    await setPassword(tx, staff.id, parsed.password);

    await logSecurityAudit(tx, {
      event: "staff.created",
      actorId: actor.id,
      targetType: "staff",
      targetId: staff.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Created staff account for ${staff.name} (${staff.email})`,
      metadata: { roleIds, primaryRoleId },
    });

    const [hydrated] = await hydrateDirectoryRows(tx, [staff]);
    return hydrated;
  });
}

/** Saves changes to an account without RBAC actor checks (used internally/in tests). */
export async function saveStaff(
  db: Db,
  staffId: string,
  input: unknown,
): Promise<StaffDirectoryDto> {
  const parsed = parseRbac(staffUpdateRbac, input);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select(baseColumns)
      .from(staffUsers)
      .where(eq(staffUsers.id, staffId))
      .for("update");
    if (!current) throw new AppError(404, "Staff member not found");

    if (parsed.reportsToId !== undefined) {
      await assertNoOrgCycle(tx, staffId, parsed.reportsToId);
    }

    let nextPrimarySlug: StaffRole | undefined;
    if (parsed.roleIds || parsed.role) {
      const { roleIds, primaryRoleId, primarySlug } = await resolveRoleSelection(tx, {
        roleIds: parsed.roleIds,
        primaryRoleId: parsed.primaryRoleId,
        roleSlug: parsed.role,
      });
      nextPrimarySlug = primarySlug;
      await tx.delete(staffUserRoles).where(eq(staffUserRoles.staffId, staffId));
      await tx.insert(staffUserRoles).values(
        roleIds.map((roleId) => ({
          staffId,
          roleId,
          isPrimary: roleId === primaryRoleId,
        })),
      );
    } else if (parsed.primaryRoleId) {
      const [existing] = await tx
        .select({ roleId: staffUserRoles.roleId, slug: roles.slug })
        .from(staffUserRoles)
        .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
        .where(and(eq(staffUserRoles.staffId, staffId), eq(staffUserRoles.roleId, parsed.primaryRoleId)));
      if (!existing) throw new AppError(400, "Primary role must be one of the assigned roles");
      nextPrimarySlug = toLegacyRole(existing.slug);
      await tx
        .update(staffUserRoles)
        .set({ isPrimary: false })
        .where(eq(staffUserRoles.staffId, staffId));
      await tx
        .update(staffUserRoles)
        .set({ isPrimary: true })
        .where(and(eq(staffUserRoles.staffId, staffId), eq(staffUserRoles.roleId, parsed.primaryRoleId)));
    }

    if (parsed.secondaryManagerIds !== undefined) {
      await syncSecondaryManagers(tx, staffId, parsed.secondaryManagerIds);
    }

    const [updated] = await tx
      .update(staffUsers)
      .set({
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
        ...(nextPrimarySlug !== undefined ? { role: nextPrimarySlug } : {}),
        ...(parsed.department !== undefined ? { department: parsed.department } : {}),
        ...(parsed.managedDepartments !== undefined
          ? { managedDepartments: parsed.managedDepartments }
          : {}),
        ...(parsed.reportsToId !== undefined ? { reportsToId: parsed.reportsToId } : {}),
        ...(parsed.bypassIpAllowlist !== undefined
          ? { bypassIpAllowlist: parsed.bypassIpAllowlist }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(staffUsers.id, staffId))
      .returning(baseColumns);

    if (parsed.password) await setPassword(tx, staffId, parsed.password);
    const [hydrated] = await hydrateDirectoryRows(tx, [updated]);
    return hydrated;
  });
}

function assertCanManageTarget(actor: Actor, target: Actor | null, action: string) {
  if (!target || actor.traits.isSystemAdmin) return;
  if (
    target.traits.isSystemAdmin ||
    (target.permissions["roles.manage"] && !actor.permissions["roles.manage"]) ||
    (target.permissions["security.manage"] && !actor.permissions["security.manage"])
  ) {
    throw new AppError(403, `Cannot ${action} a staff member with higher privileges than your own`);
  }
}

export async function updateStaff(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
  meta?: RequestMeta,
): Promise<StaffDirectoryDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "staff.manage")) {
    throw new AppError(403, "Your role does not have permission to manage staff");
  }
  const staffId = parseId(id);
  const parsed = parseRbac(staffUpdateRbac, input);

  if (scopeOf(actor, "staff.manage") === "downline") {
    const downline = await getDownlineIds(db, actor.id);
    if (staffId !== actor.id && !downline.includes(staffId)) {
      throw new AppError(404, "Staff member not found");
    }
  }

  // Load target's current RBAC profile for escalation & self-lockout checks.
  const targetActor = await loadActorById(db, staffId);
  assertCanManageTarget(actor, targetActor, "modify");

  if (staffId === actor.id && parsed.isActive === false) {
    throw new AppError(400, "You cannot remove your own admin access");
  }

  return db.transaction(async (tx) => {
    if (parsed.roleIds || parsed.role || parsed.bypassIpAllowlist !== undefined) {
      let roleIdsToCheck: string[] = [];
      if (parsed.roleIds || parsed.role) {
        const resolved = await resolveRoleSelection(tx, {
          roleIds: parsed.roleIds,
          primaryRoleId: parsed.primaryRoleId,
          roleSlug: parsed.role,
        });
        roleIdsToCheck = resolved.roleIds;
      } else {
        const existingRoles = await tx
          .select({ roleId: staffUserRoles.roleId })
          .from(staffUserRoles)
          .where(eq(staffUserRoles.staffId, staffId));
        roleIdsToCheck = existingRoles.map((r) => r.roleId);
      }

      const agg = await loadRolesAggregate(tx, roleIdsToCheck);
      const nextBypass =
        parsed.bypassIpAllowlist ?? targetActor?.bypassIpAllowlist ?? false;
      const nextTraits: RoleTraits = {
        ...agg.traits,
        bypassIpAllowlist: agg.traits.bypassIpAllowlist || nextBypass,
      };

      if (!dominates(actor, agg.permissions, nextTraits)) {
        throw new AppError(403, "Cannot assign roles or privileges higher than your own");
      }

      if (staffId === actor.id) {
        if (actor.traits.isSystemAdmin && !nextTraits.isSystemAdmin) {
          throw new AppError(400, "You cannot remove your own admin access");
        }
        if (!nextTraits.isSystemAdmin && !agg.permissions["staff.manage"]) {
          throw new AppError(400, "You cannot remove your own staff management access");
        }
      }
    }

    const updated = await saveStaff(tx, staffId, parsed);

    if (parsed.isActive === false || (parsed.password && staffId !== actor.id)) {
      await tx.delete(sessions).where(eq(sessions.userId, staffId));
    }

    await logSecurityAudit(tx, {
      event: parsed.isActive === false ? "staff.deactivated" : "staff.updated",
      actorId: actor.id,
      targetType: "staff",
      targetId: staffId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary:
        parsed.isActive === false
          ? `Deactivated staff account ${updated.name}`
          : `Updated staff account ${updated.name}`,
      metadata: {
        changedFields: Object.keys(parsed).filter((k) => k !== "password"),
      },
    });

    return updated;
  });
}

export async function resetStaffPassword(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
  meta?: RequestMeta,
): Promise<{ ok: true }> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "staff.manage")) {
    throw new AppError(403, "Your role does not have permission to reset passwords");
  }
  const staffId = parseId(id);
  const { password } = parse(staffPasswordResetSchema, input);

  if (scopeOf(actor, "staff.manage") === "downline") {
    const downline = await getDownlineIds(db, actor.id);
    if (staffId !== actor.id && !downline.includes(staffId)) {
      throw new AppError(404, "Staff member not found");
    }
  }

  const [targetUser] = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(eq(staffUsers.id, staffId));
  if (!targetUser) throw new AppError(404, "Staff member not found");

  const targetActor = await loadActorById(db, staffId);
  assertCanManageTarget(actor, targetActor, "reset password for");

  await db.transaction(async (tx) => {
    await setPassword(tx, staffId, password);
    if (staffId !== actor.id) {
      await tx.delete(sessions).where(eq(sessions.userId, staffId));
    }
    await logSecurityAudit(tx, {
      event: "staff.password_reset",
      actorId: actor.id,
      targetType: "staff",
      targetId: staffId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Reset password for ${targetUser.name}`,
    });
  });

  return { ok: true };
}

export async function revokeStaffSessions(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  meta?: RequestMeta,
): Promise<{ revokedCount: number }> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "security.manage") && !can(actor, "staff.manage")) {
    throw new AppError(403, "Your role does not have permission to revoke sessions");
  }
  const staffId = parseId(id);

  const [targetUser] = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(eq(staffUsers.id, staffId));
  if (!targetUser) throw new AppError(404, "Staff member not found");

  const targetActor = await loadActorById(db, staffId);
  assertCanManageTarget(actor, targetActor, "revoke sessions for");

  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(sessions)
      .where(eq(sessions.userId, staffId))
      .returning({ id: sessions.id });

    await logSecurityAudit(tx, {
      event: "staff.sessions_revoked",
      actorId: actor.id,
      targetType: "staff",
      targetId: staffId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Revoked ${deleted.length} active session(s) for ${targetUser.name}`,
      metadata: { revokedCount: deleted.length },
    });

    return { revokedCount: deleted.length };
  });
}

export async function updateOrgChartReporting(
  db: Db,
  actorOrDto: Actor | StaffDto,
  input: unknown,
  meta?: RequestMeta,
): Promise<StaffDirectoryDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "staff.manage")) {
    throw new AppError(403, "Your role does not have permission to update the org chart");
  }
  const { staffId, reportsToId, secondaryManagerIds } = parseRbac(orgChartUpdateSchema, input);

  if (scopeOf(actor, "staff.manage") === "downline") {
    const teamIds = await getTeamIds(db, actor.id);
    if (!teamIds.includes(staffId)) {
      throw new AppError(404, "Staff member not found");
    }
    if (reportsToId && !teamIds.includes(reportsToId)) {
      throw new AppError(403, "Cannot assign a manager outside your own downline");
    }
  }

  const targetActor = await loadActorById(db, staffId);
  assertCanManageTarget(actor, targetActor, "modify reporting for");

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select(baseColumns)
      .from(staffUsers)
      .where(eq(staffUsers.id, staffId))
      .for("update");
    if (!current) throw new AppError(404, "Staff member not found");

    await assertNoOrgCycle(tx, staffId, reportsToId);

    const [updated] = await tx
      .update(staffUsers)
      .set({ reportsToId, updatedAt: new Date() })
      .where(eq(staffUsers.id, staffId))
      .returning(baseColumns);

    if (secondaryManagerIds !== undefined) {
      await syncSecondaryManagers(tx, staffId, secondaryManagerIds);
    }

    await logSecurityAudit(tx, {
      event: "org.reporting_updated",
      actorId: actor.id,
      targetType: "staff",
      targetId: staffId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Updated reporting line for ${updated.name}`,
      metadata: { reportsToId, secondaryManagerIds },
    });

    const [hydrated] = await hydrateDirectoryRows(tx, [updated]);
    return hydrated;
  });
}
