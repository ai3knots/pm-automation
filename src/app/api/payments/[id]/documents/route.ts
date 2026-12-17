import { AppError } from "@/server/errors";
import { uploadPaymentDocument } from "@/server/payments";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff, params, request }) => {
    const form = await request.formData().catch(() => {
      throw new AppError(400, "Expected multipart form data");
    });
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new AppError(400, "Attach a file in the 'file' field");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const docType = form.get("docType");
    const documentNumber = form.get("documentNumber");
    return uploadPaymentDocument(
      db,
      staff,
      params.id,
      { name: file.name, contentType: file.type, bytes },
      docType,
      typeof documentNumber === "string" ? documentNumber : null,
    );
  },
  { require: "projects.financials.read" },
);
