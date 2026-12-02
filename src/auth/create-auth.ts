// Auth configuration. App code imports from "@/auth"; tests use this directly.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { accounts, sessions, staffUsers, verifications } from "../db/schema";
import { MIN_PASSWORD_LENGTH, STAFF_ROLES } from "../lib/domain";

export function createAuth(db: Db) {
  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: staffUsers,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // Staff accounts are created by an admin only.
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    user: {
      additionalFields: {
        // input: false means a signed-in user cannot set these on themselves.
        role: { type: [...STAFF_ROLES], required: true, input: false },
        isActive: { type: "boolean", required: false, defaultValue: true, input: false },
      },
    },
    advanced: { database: { generateId: "uuid" } },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [user] = await db
              .select({ isActive: staffUsers.isActive })
              .from(staffUsers)
              .where(eq(staffUsers.id, session.userId));
            if (!user?.isActive) return false;
          },
        },
      },
    },
  });
}
