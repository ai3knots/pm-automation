import "server-only";

import { getDb } from "@/db";

import { createAuth } from "./create-auth";

let auth: ReturnType<typeof createAuth> | undefined;

// Lazy, so that building the app does not require a database or secret.
export function getAuth() {
  return (auth ??= createAuth(getDb()));
}
