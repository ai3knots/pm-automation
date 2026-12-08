// Locks what a client gave that must not sit readable in the database. The key is
// SECRETS_KEY, kept outside the database: without it, or with another, nothing opens.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { AppError } from "../errors";

type Env = Record<string, string | undefined>;

function key(env: Env) {
  const bytes = Buffer.from(env.SECRETS_KEY ?? "", "base64");
  if (bytes.length !== 32) throw new AppError(503, "SECRETS_KEY must be set: 32 bytes in base64");
  return bytes;
}

/** `owner` ties the result to its record, so it cannot be moved to another. */
export function seal(value: unknown, owner: string, env: Env = process.env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(env), iv).setAAD(Buffer.from(owner));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function unseal<T>(sealed: string, owner: string, env: Env = process.env): T {
  const bytes = Buffer.from(sealed, "base64");
  const secret = key(env);
  try {
    const decipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(0, 12))
      .setAAD(Buffer.from(owner))
      .setAuthTag(bytes.subarray(12, 28));
    const text = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    return JSON.parse(text.toString("utf8")) as T;
  } catch {
    throw new AppError(409, "These details cannot be opened with the current SECRETS_KEY");
  }
}
