import type { Metadata } from "next";
import { cache, Suspense } from "react";

import { requireStaff } from "@/auth/session";
import { ClientAuditView } from "@/components/analytics/client-audit-view";
import { getDb } from "@/db";
import { getClientAuditDossier } from "@/server/analytics/client-audit";
import { orNotFound } from "@/server/or-not-found";
import { businessTimeZone } from "@/server/time-zone";

const getCachedDossier = cache(async (id: string) => {
  const staff = await requireStaff("client_comms.read");
  return orNotFound(getClientAuditDossier(getDb(), staff, id));
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const dossier = await getCachedDossier(id);
  return { title: `${dossier.client.name} — Client Audit` };
}

export default async function ClientAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const dossier = await getCachedDossier(id);

  return (
    <Suspense fallback={null}>
      <ClientAuditView
        dossier={dossier}
        timeZone={businessTimeZone()}
        initialTab={query?.tab}
      />
    </Suspense>
  );
}
