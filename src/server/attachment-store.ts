// Where the files themselves are kept: outside the public folder and outside Git,
// under random names, so nothing is reachable except through a checked route.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

function folder() {
  const chosen = process.env.ATTACHMENTS_DIR;
  // The comment stops the build from sweeping the whole project in with these files.
  return chosen
    ? resolve(/* turbopackIgnore: true */ chosen)
    : join(/* turbopackIgnore: true */ process.cwd(), "storage", "attachments");
}

const STORED = /^[0-9a-f]{32}$/;

function pathOf(storageName: string) {
  if (!STORED.test(storageName)) throw new Error("Not a stored file name");
  return join(/* turbopackIgnore: true */ folder(), storageName);
}

export async function storeFile(bytes: Uint8Array) {
  const storageName = randomBytes(16).toString("hex");
  await mkdir(folder(), { recursive: true });
  await writeFile(pathOf(storageName), bytes, { flag: "wx" });
  return storageName;
}

/** The file's contents, or null if it is not there. */
export async function readStoredFile(storageName: string) {
  try {
    return await readFile(pathOf(storageName));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function removeStoredFile(storageName: string) {
  await rm(pathOf(storageName), { force: true });
}
