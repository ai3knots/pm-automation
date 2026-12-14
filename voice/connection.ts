// Where ElevenLabs reaches the CRM. Two kinds of address:
//   - a permanent one, PUBLIC_BASE_URL, once the CRM runs on a server of its own;
//   - a temporary tunnel opened by `npm run voice -- connect` (cloudflared), noted
//     here so that other voice commands can use it and close it.
// Moving from the tunnel to a server is only setting PUBLIC_BASE_URL and pushing again.
// Nothing here is secret, and the note is not committed.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export type Connection = { url: string; since: string };

const file = new URL("./.connection.json", import.meta.url);

export const readConnection = (): Connection | null =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;

export const saveConnection = (connection: Connection) =>
  writeFileSync(file, `${JSON.stringify(connection, null, 2)}\n`);

export const dropConnection = () => rmSync(file, { force: true });

const tidy = (url: string | undefined) => url?.trim().replace(/\/+$/, "") || null;

/** The CRM's own public address, when it has one. */
export function permanentUrl(env: Record<string, string | undefined> = process.env) {
  const url = tidy(env.PUBLIC_BASE_URL);
  if (url && !url.startsWith("https://")) throw new Error("PUBLIC_BASE_URL must start with https://");
  return url;
}

/** Where the tools should point right now: an open tunnel first, else the permanent address. */
export function publicBaseUrl(env: Record<string, string | undefined> = process.env) {
  return tidy(readConnection()?.url) ?? permanentUrl(env);
}
