// The same file added to a card twice, as when an old version goes up in place of the new one.
import { createHash } from "node:crypto";

import { readStoredFile } from "./attachment-store";

type CardFile = { id: string; taskId: string; sizeBytes: number; storageName: string; createdAt: Date };

/** A stored file never changes, so each is read once at most. */
const known = new Map<string, string>();
const KNOWN_MAX = 2000;

async function contentOf(storageName: string) {
  const before = known.get(storageName);
  if (before) return before;
  // A file that cannot be read is no repeat of anything; the card must still open.
  const bytes = await readStoredFile(storageName).catch(() => null);
  if (!bytes) return null;
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(storageName, hash);
  return hash;
}

/**
 * For each file that repeats an earlier one on its card, the first of them, by the repeat's id.
 * Only files of the same size are read, so most cards cost nothing.
 */
export async function repeatedFiles<T extends CardFile>(files: T[]) {
  const sameSize = new Map<string, T[]>();
  for (const file of files) {
    const key = `${file.taskId}:${file.sizeBytes}`;
    sameSize.set(key, [...(sameSize.get(key) ?? []), file]);
  }
  const repeats = new Map<string, T>();
  for (const group of sameSize.values()) {
    if (group.length < 2) continue;
    const first = new Map<string, T>();
    for (const file of group.toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
      const content = await contentOf(file.storageName);
      if (!content) continue;
      const earlier = first.get(content);
      if (earlier) repeats.set(file.id, earlier);
      else first.set(content, file);
    }
  }
  return repeats;
}
