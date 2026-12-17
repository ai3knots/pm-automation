import { AppError } from "@/server/errors";
import { getImportBatch, mapImportBatch, validateImportBatch } from "@/server/imports";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff, params }) => getImportBatch(db, staff, params.id),
  { require: "leads.write" },
);

export const PATCH = route(
  async ({ db, staff, params, body }) => {
    const payload = (await body()) as {
      action?: "map" | "validate";
      columnMapping?: Record<string, string>;
      valueMappings?: Record<string, Record<string, string>>;
      duplicatePolicy?: "skip" | "update_blanks" | "error";
    };
    if (payload.action === "validate") {
      return validateImportBatch(db, staff, params.id);
    }
    if (!payload.columnMapping) {
      throw new AppError(400, "columnMapping is required");
    }
    await mapImportBatch(db, staff, params.id, {
      columnMapping: payload.columnMapping,
      valueMappings: payload.valueMappings,
      duplicatePolicy: payload.duplicatePolicy,
    });
    return validateImportBatch(db, staff, params.id);
  },
  { require: "leads.write" },
);
