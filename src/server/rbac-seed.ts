import { eq, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { rolePermissions, roles } from "@/db/schema";
import { CAPABILITIES, SEEDED_ROLES } from "@/lib/rbac";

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
