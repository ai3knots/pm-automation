import { exportPayments } from "@/server/exports";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, query }) => {
    const format = query.get("format") === "xlsx" ? "xlsx" : "csv";
    const result = await exportPayments(db, staff, format, {
      dealId: query.get("dealId") ?? undefined,
      approvalStatus:
        (query.get("approvalStatus") as "pending" | "approved" | "rejected" | null) ?? undefined,
    });
    const body = typeof result.body === "string" ? result.body : Buffer.from(result.body);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Content-Disposition": `attachment; filename="${result.fileName}"`,
      },
    });
  },
  { require: "projects.financials.read" },
);
