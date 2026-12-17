import { eq, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { rolePermissions, roles, staffUserRoles, staffUsers } from "@/db/schema";
import { CAPABILITIES, SEEDED_ROLES } from "@/lib/rbac";
import type { Department } from "@/lib/roles";

let seededPromise: Promise<void> | null = null;

/** Idempotently seeds all system + agency preset roles and backfills any unmapped staff. */
export async function ensureRolesSeeded(db: Db): Promise<void> {
  if (!seededPromise) {
    seededPromise = seedNow(db).catch((err) => {
      seededPromise = null;
      throw err;
    });
  }
  return seededPromise;
}

/** Force-runs role seeding inside a specific DB/transaction (useful in tests). */
export async function seedRolesInTx(tx: Db): Promise<void> {
  await seedNow(tx);
}

async function seedNow(db: Db): Promise<void> {
  for (const def of SEEDED_ROLES) {
    const [existing] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(sql`lower(${roles.slug})`, def.slug.toLowerCase()));

    let roleId = existing?.id;
    if (!roleId) {
      const [inserted] = await db
        .insert(roles)
        .values({
          slug: def.slug,
          name: def.name,
          description: def.description,
          isSystem: def.isSystem,
          isSystemAdmin: def.traits.isSystemAdmin,
          canBePm: def.traits.canBePm,
          canBeAm: def.traits.canBeAm,
          inProductionPool: def.traits.inProductionPool,
          bypassIpAllowlist: def.traits.bypassIpAllowlist,
        })
        .onConflictDoNothing()
        .returning({ id: roles.id });
      roleId = inserted?.id;
      if (!roleId) {
        const [refetched] = await db
          .select({ id: roles.id })
          .from(roles)
          .where(eq(sql`lower(${roles.slug})`, def.slug.toLowerCase()));
        roleId = refetched?.id;
      }
      if (roleId) {
        const grants = CAPABILITIES.flatMap((cap) => {
          const scope = def.permissions[cap];
          return scope ? [{ roleId: roleId!, capability: cap, scope }] : [];
        });
        if (grants.length > 0) {
          await db.insert(rolePermissions).values(grants).onConflictDoNothing();
        }
      }
    }
  }

  // Backfill any existing staff_users that don't yet have a staff_user_roles row.
  await db.execute(sql`
    INSERT INTO staff_user_roles (staff_id, role_id, is_primary)
    SELECT u.id, r.id, true
    FROM staff_users u
    JOIN roles r ON lower(r.slug) = lower(u.role::text)
    WHERE NOT EXISTS (
      SELECT 1 FROM staff_user_roles sur WHERE sur.staff_id = u.id
    )
    ON CONFLICT DO NOTHING
  `);
}

/** Syncs a staff member's primary role row in `staff_user_roles` from a role slug. */
export async function syncStaffPrimaryRole(tx: Db, staffId: string, roleSlug: string): Promise<void> {
  await seedRolesInTx(tx);
  const [role] = await tx
    .select({ id: roles.id })
    .from(roles)
    .where(eq(sql`lower(${roles.slug})`, roleSlug.toLowerCase()));
  if (!role) return;

  await tx
    .update(staffUserRoles)
    .set({ isPrimary: false })
    .where(eq(staffUserRoles.staffId, staffId));

  await tx
    .insert(staffUserRoles)
    .values({ staffId, roleId: role.id, isPrimary: true })
    .onConflictDoUpdate({
      target: [staffUserRoles.staffId, staffUserRoles.roleId],
      set: { isPrimary: true },
    });

  // Backfill managed_departments for legacy head roles if empty.
  const [staff] = await tx
    .select({ managedDepartments: staffUsers.managedDepartments })
    .from(staffUsers)
    .where(eq(staffUsers.id, staffId));
  if (staff && staff.managedDepartments.length === 0) {
    const legacyMap: Record<string, string[]> = {
      writing_head: ["writing", "editing"],
      design_head: ["cover_design"],
      development_head: ["websites"],
      publishing_smm_head: ["publishing"],
      marketing_head: ["marketing"],
      animation_head: ["animation"],
    };
    const depts = legacyMap[roleSlug];
    if (depts) {
      await tx
        .update(staffUsers)
        .set({ managedDepartments: depts as Department[] })
        .where(eq(staffUsers.id, staffId));
    }
  }
}
