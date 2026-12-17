import { getImportErrorsCsv } from "@/server/imports";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params }) => {
    const csv = await getImportErrorsCsv(db, staff, params.id);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="import-errors-${params.id}.csv"`,
      },
    });
  },
  { require: "leads.write" },
);
