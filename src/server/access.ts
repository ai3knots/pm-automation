import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import {
  clients,
  projectAccountManagers,
  projectMembers,
  projects,
  rolePermissions,
  roles,
  staffUserRoles,
  staffUsers,
  taskMembers,
  tasks,
} from "@/db/schema";
import type { StaffDto } from "@/lib/domain";
import {
  type AccessScope,
  type Actor,
  type ActorRoleSummary,
  type Capability,
  maxScope,
  type RoleTraits,
  scopeOf,
} from "@/lib/rbac";
import type { StaffRole } from "@/lib/roles";

import { AppError } from "./errors";
import { getTeamIds } from "./org-chart";
import { seedRolesInTx } from "./rbac-seed";

function uuidList(ids: string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

/** Ensures a caller-provided `Actor | StaffDto` is hydrated as a full RBAC `Actor`. */
export async function ensureActor(db: Db, actor: Actor | StaffDto): Promise<Actor> {
  if ("permissions" in actor && actor.permissions && "traits" in actor && actor.traits) {
    return actor;
  }
  const loaded = await loadActorById(db, actor.id);
  if (!loaded) throw new AppError(401, "Sign in to continue");
  return loaded;
}

/** Loads a full RBAC `Actor` (roles, unioned capability scopes, traits) for an active staff user. */
export async function loadActorById(db: Db, staffId: string): Promise<Actor | null> {
  const [user] = await db
    .select({
      id: staffUsers.id,
      name: staffUsers.name,
      email: staffUsers.email,
      role: staffUsers.role,
      isActive: staffUsers.isActive,
      department: staffUsers.department,
      managedDepartments: staffUsers.managedDepartments,
      reportsToId: staffUsers.reportsToId,
      bypassIpAllowlist: staffUsers.bypassIpAllowlist,
    })
    .from(staffUsers)
    .where(and(eq(staffUsers.id, staffId), eq(staffUsers.isActive, true)));

  if (!user) return null;

  let roleRows = await db
    .select({
      roleId: roles.id,
      slug: roles.slug,
      name: roles.name,
      isPrimary: staffUserRoles.isPrimary,
      isSystemAdmin: roles.isSystemAdmin,
      canBePm: roles.canBePm,
      canBeAm: roles.canBeAm,
      inProductionPool: roles.inProductionPool,
      bypassIpAllowlist: roles.bypassIpAllowlist,
    })
    .from(staffUserRoles)
    .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
    .where(eq(staffUserRoles.staffId, staffId));

  // Lazy backfill if a user was inserted without role rows (e.g., direct SQL in tests).
  if (roleRows.length === 0) {
    await seedRolesInTx(db);
    roleRows = await db
      .select({
        roleId: roles.id,
        slug: roles.slug,
        name: roles.name,
        isPrimary: staffUserRoles.isPrimary,
        isSystemAdmin: roles.isSystemAdmin,
        canBePm: roles.canBePm,
        canBeAm: roles.canBeAm,
        inProductionPool: roles.inProductionPool,
        bypassIpAllowlist: roles.bypassIpAllowlist,
      })
      .from(staffUserRoles)
      .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
      .where(eq(staffUserRoles.staffId, staffId));
  }

  const roleIds = roleRows.map((r) => r.roleId);
  const permRows =
    roleIds.length > 0
      ? await db
          .select({
            capability: rolePermissions.capability,
            scope: rolePermissions.scope,
          })
          .from(rolePermissions)
          .where(inArray(rolePermissions.roleId, roleIds))
      : [];

  const permissions: Partial<Record<Capability, AccessScope>> = {};
  for (const row of permRows) {
    permissions[row.capability] = maxScope(permissions[row.capability], row.scope);
  }

  const traits: RoleTraits = {
    isSystemAdmin: roleRows.some((r) => r.isSystemAdmin),
    canBePm: roleRows.some((r) => r.canBePm),
    canBeAm: roleRows.some((r) => r.canBeAm),
    inProductionPool: roleRows.some((r) => r.inProductionPool),
    bypassIpAllowlist: user.bypassIpAllowlist || roleRows.some((r) => r.bypassIpAllowlist),
  };

  const actorRoles: ActorRoleSummary[] = roleRows.map((r) => ({
    id: r.roleId,
    slug: r.slug,
    name: r.name,
    isPrimary: r.isPrimary,
  }));

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role as StaffRole,
    isActive: true,
    department: user.department,
    managedDepartments: user.managedDepartments ?? [],
    reportsToId: user.reportsToId,
    bypassIpAllowlist: traits.bypassIpAllowlist,
    roles: actorRoles,
    permissions,
    traits,
  };
}

/** 4-tier SQL visibility predicate for `projects`. Returns `undefined` when unrestricted (`all`). */
export async function visibleProjectsWhere(
  db: Db,
  actorOrDto: Actor | StaffDto,
  capability: Capability = "projects.read",
): Promise<SQL | undefined> {
  const actor = await ensureActor(db, actorOrDto);
  const scope = scopeOf(actor, capability);
  if (!scope) return sql`false`;
  if (scope === "all") return undefined;

  if (scope === "downline") {
    const teamIds = await getTeamIds(db, actor.id);
    if (teamIds.length === 0) return sql`false`;
    const teamSql = uuidList(teamIds);
    return or(
      inArray(projects.pmId, teamIds),
      inArray(projects.amId, teamIds),
      inArray(projects.createdById, teamIds),
      sql`exists (select 1 from ${projectAccountManagers} pam where pam.project_id = ${projects.id} and pam.staff_id in (${teamSql}))`,
      sql`exists (select 1 from ${tasks} t where t.project_id = ${projects.id} and t.archived_at is null and (t.assignee_id in (${teamSql}) or exists (select 1 from ${taskMembers} tm where tm.task_id = t.id and tm.staff_id in (${teamSql}))))`,
    )!;
  }

  if (scope === "assigned") {
    return or(
      eq(projects.pmId, actor.id),
      eq(projects.amId, actor.id),
      eq(projects.createdById, actor.id),
      sql`exists (select 1 from ${projectAccountManagers} pam where pam.project_id = ${projects.id} and pam.staff_id = ${actor.id})`,
      sql`exists (select 1 from ${projectMembers} pm where pm.project_id = ${projects.id} and pm.staff_id = ${actor.id})`,
    )!;
  }

  // "own": only projects where actor owns or is a member of at least one active card.
  return sql`exists (select 1 from ${tasks} t where t.project_id = ${projects.id} and t.archived_at is null and (t.assignee_id = ${actor.id} or exists (select 1 from ${taskMembers} tm where tm.task_id = t.id and tm.staff_id = ${actor.id})))`;
}

/**
 * The projects someone may open. Sales has no `projects.read`, only the prices of its own deals, so
 * it opens the projects it created or whose client is its own. `undefined` when unrestricted.
 */
export async function openableProjectsWhere(db: Db, actorOrDto: Actor | StaffDto): Promise<SQL | undefined> {
  const actor = await ensureActor(db, actorOrDto);
  if (scopeOf(actor, "projects.read")) return visibleProjectsWhere(db, actor, "projects.read");
  const scope = scopeOf(actor, "projects.financials.read");
  if (!scope) return sql`false`;
  if (scope === "all") return undefined;
  const ids = uuidList(scope === "downline" ? await getTeamIds(db, actor.id) : [actor.id]);
  return sql`(${projects.createdById} in (${ids}) or exists (select 1 from ${clients} c where c.id = ${projects.clientId} and c.owner_id in (${ids})))`;
}

/** 4-tier SQL visibility predicate for `clients` (leads & closed clients). */
export async function visibleLeadsWhere(
  db: Db,
  actorOrDto: Actor | StaffDto,
  capability: Capability = "leads.read",
): Promise<SQL | undefined> {
  const actor = await ensureActor(db, actorOrDto);
  const scope = scopeOf(actor, capability);
  if (!scope) return sql`false`;
  if (scope === "all") return undefined;

  if (scope === "downline") {
    const teamIds = await getTeamIds(db, actor.id);
    if (teamIds.length === 0) return sql`false`;
    const teamSql = uuidList(teamIds);
    const canAssign = Boolean(scopeOf(actor, "leads.assign"));
    const base = or(
      inArray(clients.ownerId, teamIds),
      sql`exists (select 1 from ${projects} p where p.client_id = ${clients.id} and (p.pm_id in (${teamSql}) or p.am_id in (${teamSql}) or p.created_by_id in (${teamSql}) or exists (select 1 from ${projectAccountManagers} pam where pam.project_id = p.id and pam.staff_id in (${teamSql}))))`,
    )!;
    return canAssign
      ? or(
          base,
          sql`(${clients.status} = 'open' and ${clients.ownerId} is null)`,
        )!
      : base;
  }

  if (scope === "assigned") {
    return or(
      eq(clients.ownerId, actor.id),
      sql`exists (select 1 from ${projects} p where p.client_id = ${clients.id} and (p.pm_id = ${actor.id} or p.am_id = ${actor.id} or p.created_by_id = ${actor.id} or exists (select 1 from ${projectAccountManagers} pam where pam.project_id = p.id and pam.staff_id = ${actor.id})))`,
    )!;
  }

  // "own": owned by actor OR in the claimable open pool.
  return or(
    eq(clients.ownerId, actor.id),
    sql`(${clients.status} = 'open' and ${clients.ownerId} is null)`,
  )!;
}

/** 4-tier SQL visibility predicate for `tasks`. */
export async function visibleTasksWhere(
  db: Db,
  actorOrDto: Actor | StaffDto,
  capability: Capability = "tasks.read",
): Promise<SQL | undefined> {
  const actor = await ensureActor(db, actorOrDto);
  const scope = scopeOf(actor, capability);
  if (!scope) return sql`false`;
  if (scope === "all") return undefined;

  const isTheirs = sql`(${tasks.assigneeId} = ${actor.id} or exists (select 1 from ${taskMembers} tm where tm.task_id = ${tasks.id} and tm.staff_id = ${actor.id}))`;

  if (scope === "downline") {
    const teamIds = await getTeamIds(db, actor.id);
    if (teamIds.length === 0) return sql`false`;
    const teamSql = uuidList(teamIds);
    if (scopeOf(actor, "client_comms.read")) {
      return or(
        isTheirs,
        inArray(tasks.assigneeId, teamIds),
        sql`exists (select 1 from ${projects} p where p.id = ${tasks.projectId} and (p.pm_id in (${teamSql}) or p.am_id in (${teamSql}) or p.created_by_id in (${teamSql}) or exists (select 1 from ${projectAccountManagers} pam where pam.project_id = p.id and pam.staff_id in (${teamSql}))))`,
      )!;
    }
    return and(
      or(
        inArray(tasks.assigneeId, teamIds),
        sql`exists (select 1 from ${taskMembers} tm where tm.task_id = ${tasks.id} and tm.staff_id in (${teamSql}))`,
      ),
      or(sql`${tasks.agentSessionId} is null`, isTheirs),
    )!;
  }

  if (scope === "assigned") {
    return or(
      isTheirs,
      sql`exists (select 1 from ${projects} p where p.id = ${tasks.projectId} and (p.pm_id = ${actor.id} or p.am_id = ${actor.id} or p.created_by_id = ${actor.id} or exists (select 1 from ${projectAccountManagers} pam where pam.project_id = p.id and pam.staff_id = ${actor.id})))`,
    )!;
  }

  return isTheirs;
}

/** 4-tier SQL visibility predicate for `staff_users`. */
export async function visibleStaffWhere(
  db: Db,
  actorOrDto: Actor | StaffDto,
  capability: Capability = "staff.read",
): Promise<SQL | undefined> {
  const actor = await ensureActor(db, actorOrDto);
  const scope = scopeOf(actor, capability);
  if (!scope) return sql`false`;
  if (scope === "all") return undefined;
  const teamIds = await getTeamIds(db, actor.id);
  if (teamIds.length === 0) return sql`false`;
  return inArray(staffUsers.id, teamIds);
}
