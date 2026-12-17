import { listInstallmentsDue, listPayments, recordPayment } from "@/server/payments";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff, query }) => {
    if (query.get("dueOnly") === "true") {
      return listInstallmentsDue(db, staff);
    }
    return listPayments(db, staff, {
      dealId: query.get("dealId") ?? undefined,
      clientId: query.get("clientId") ?? undefined,
      approvalStatus:
        (query.get("approvalStatus") as "pending" | "approved" | "rejected" | null) ?? undefined,
      kind:
        (query.get("kind") as
          | "front_sale"
          | "upsell"
          | "installment_scheduled"
          | "refund"
          | "chargeback"
          | "expense"
          | null) ?? undefined,
    });
  },
  { require: "projects.financials.read" },
);

export const POST = route(
  async ({ db, staff, body }) => recordPayment(db, staff, await body()),
  { require: "projects.financials.read" },
);
