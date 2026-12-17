import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { SalesView } from "@/components/sales/sales-view";
import { getDb } from "@/db";
import { listBrands, listPaymentModes } from "@/server/brands";
import { listDeals } from "@/server/deals";
import { listInstallmentsDue, listPayments } from "@/server/payments";
import { listAssignableStaff } from "@/server/staff";

export const metadata: Metadata = { title: "Sales & Billing" };

export default async function SalesPage({ searchParams }: PageProps<"/sales">) {
  const staff = await requireStaff("projects.financials.read");
  const { tab } = await searchParams;
  const initialTab =
    tab === "payments" ||
    tab === "installments" ||
    tab === "leaderboard" ||
    tab === "import"
      ? tab
      : "deals";

  const db = getDb();
  const [deals, payments, installments, brands, paymentModes, assignable] = await Promise.all([
    listDeals(db, staff),
    listPayments(db, staff),
    listInstallmentsDue(db, staff),
    listBrands(db),
    listPaymentModes(db),
    listAssignableStaff(db),
  ]);

  const staffList = assignable.map((s) => ({
    id: s.id,
    name: s.name,
    role: s.department ?? "staff",
  }));

  return (
    <SalesView
      initialTab={initialTab}
      initialDeals={deals}
      initialPayments={payments}
      initialInstallments={installments}
      brands={brands}
      paymentModes={paymentModes}
      staffList={staffList}
    />
  );
}
