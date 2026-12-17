import { exportDeals } from "@/server/exports";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, query }) => {
    const format = query.get("format") === "xlsx" ? "xlsx" : "csv";
    const result = await exportDeals(db, staff, format, {
      brandId: query.get("brandId") ?? undefined,
      kind: (query.get("kind") as "front_sale" | "upsell" | "renewal" | null) ?? undefined,
      status:
        (query.get("status") as "draft" | "closed_won" | "cancelled" | "void" | null) ?? undefined,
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
