import { AppError } from "@/server/errors";
import { listImportBatches, uploadImportBatch } from "@/server/imports";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff }) => listImportBatches(db, staff),
  { require: "leads.write" },
);

export const POST = route(
  async ({ db, staff, request }) => {
    const form = await request.formData().catch(() => {
      throw new AppError(400, "Expected multipart form data");
    });
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new AppError(400, "Attach a CSV or XLSX file in the 'file' field");
    }
    const entityType = form.get("entityType") === "legacy_deals" ? "legacy_deals" : "leads";
    const bytes = new Uint8Array(await file.arrayBuffer());
    return uploadImportBatch(db, staff, { entityType, fileName: file.name, bytes });
  },
  { require: "leads.write" },
);
