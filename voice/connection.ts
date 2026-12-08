// Notes the public address left open to the CRM, so that other voice commands can
// use it and close it. Nothing here is secret, and the note is not committed.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export type Connection = { url: string; since: string };

const file = new URL("./.connection.json", import.meta.url);

export const readConnection = (): Connection | null =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;

export const saveConnection = (connection: Connection) =>
  writeFileSync(file, `${JSON.stringify(connection, null, 2)}\n`);

export const dropConnection = () => rmSync(file, { force: true });
