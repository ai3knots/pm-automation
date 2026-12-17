import type { LeadStage } from "@/lib/leads";
import { exportLeads } from "@/server/exports";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, query }) => {
    const format = query.get("format") === "xlsx" ? "xlsx" : "csv";
    const result = await exportLeads(db, staff, format, {
      status: (query.get("status") as "open" | "closed" | null) ?? undefined,
      leadStage: (query.get("leadStage") as LeadStage | null) ?? undefined,
      brandId: query.get("brandId") ?? undefined,
      sourceId: query.get("sourceId") ?? undefined,
      ownerId: query.get("ownerId") ?? undefined,
      openPool: query.get("openPool") === "true" ? true : undefined,
      search: query.get("search") ?? undefined,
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
  { require: "leads.read" },
);
