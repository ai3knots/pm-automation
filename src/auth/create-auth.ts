// Auth configuration. App code imports from "@/auth"; tests use this directly.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { accounts, sessions, staffUsers, verifications } from "../db/schema";
import { MIN_PASSWORD_LENGTH, STAFF_ROLES } from "../lib/domain";
import { loadActorById } from "../server/access";
import { extractClientIp, isIpAllowed } from "../server/ip-allowlist";
import { logSecurityAudit } from "../server/security-audit";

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
          before: async (session, context) => {
            const actor = await loadActorById(db, session.userId);
            if (!actor) return false;

            const hdrs = context?.headers;
            const ipAddress =
              (hdrs ? extractClientIp(hdrs) : null) ?? session.ipAddress ?? null;
            const userAgent =
              session.userAgent ?? (hdrs ? hdrs.get("user-agent") : null) ?? null;

            const ipCheck = await isIpAllowed(db, ipAddress);
            if (ipCheck.enabled && !ipCheck.allowed && !actor.bypassIpAllowlist) {
              await logSecurityAudit(db, {
                event: "auth.ip_blocked",
                actorId: actor.id,
                targetType: "staff",
                targetId: actor.id,
                ipAddress,
                userAgent,
                summary: `Blocked sign-in for ${actor.email} from non-allowlisted IP (${ipAddress ?? "unknown"})`,
              });
              return false;
            }

            if (ipAddress && ipAddress !== session.ipAddress) {
              return { data: { ...session, ipAddress } };
            }
          },
          after: async (session, context) => {
            const hdrs = context?.headers;
            const ipAddress =
              session.ipAddress ?? (hdrs ? extractClientIp(hdrs) : null) ?? null;
            const userAgent =
              session.userAgent ?? (hdrs ? hdrs.get("user-agent") : null) ?? null;

            await db
              .update(staffUsers)
              .set({ lastLoginAt: new Date() })
              .where(eq(staffUsers.id, session.userId));

            await logSecurityAudit(db, {
              event: "auth.login_success",
              actorId: session.userId,
              targetType: "staff",
              targetId: session.userId,
              ipAddress,
              userAgent,
              summary: "Signed in",
            });
          },
        },
      },
    },
  });
}
