// The confirmed facts about a book. Only the names of changed fields go on the
// timeline, so client-supplied content can still be removed later.
import { isDeepStrictEqual } from "node:util";

import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { bookDetails } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import type { BookDetailsDto } from "../lib/intake-types";
import { bookDetailsUpdate } from "./intake-validation";
import { recordChange, requireProject } from "./timeline";
import { parse } from "./validation";

function toDto(row: typeof bookDetails.$inferSelect): BookDetailsDto {
  const { projectId, createdAt, updatedAt, ...details } = row;
  void [projectId, createdAt, updatedAt];
  return details;
}

export async function getBookDetails(db: Db, projectId: string) {
  const id = await requireProject(db, projectId);
  const [row] = await db.select().from(bookDetails).where(eq(bookDetails.projectId, id));
  return row ? toDto(row) : null;
}

/** "ebookPriceCents" to "ebook price". */
const label = (field: string) =>
  field.replace(/Cents$/, "").replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);

export async function saveBookDetails(
  db: Db,
  actor: StaffDto,
  projectId: string,
  input: unknown,
  /** Where the values came from, if not typed by hand. */
  source?: string,
) {
  const values = parse(bookDetailsUpdate, input);
  return db.transaction(async (tx) => {
    const current = await getBookDetails(tx, projectId);
    const changed = Object.entries(values).filter(
      ([field, value]) =>
        value !== undefined &&
        !isDeepStrictEqual(value, current?.[field as keyof typeof values] ?? null),
    );
    if (changed.length === 0) return current;

    const id = await requireProject(tx, projectId);
    const [row] = await tx
      .insert(bookDetails)
      .values({ ...values, projectId: id })
      .onConflictDoUpdate({
        target: bookDetails.projectId,
        set: { ...values, updatedAt: new Date() },
      })
      .returning();
    const names = changed.map(([field]) => label(field)).join(", ");
    const from = source ? `, ${source}` : "";
    await recordChange(tx, actor, id, `Book details updated${from}: ${names}`);
    return toDto(row);
  });
}
