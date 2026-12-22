import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireStaff } from "@/auth/session";
import { CallDetail } from "@/components/agent/call-list";
import { PageHeader } from "@/components/layout/page-header";
import { getDb } from "@/db";
import { FLOW_LABELS } from "@/lib/agent";
import { formatDateTime } from "@/lib/dates";
import { getSessionDetail } from "@/server/agent/console";
import { AppError } from "@/server/errors";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "Call" };

export default async function CallPage({ params }: PageProps<"/calls/[id]">) {
  const [staff, { id }] = await Promise.all([requireStaff(), params]);
  const { session } = await getSessionDetail(getDb(), staff, id).catch((error) => {
    if (error instanceof AppError) notFound();
    throw error;
  });
  const timeZone = businessTimeZone();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[
          { label: "Clients", href: "/clients" },
          { label: session.clientName, href: `/clients/${session.clientId}` },
          { label: "Call" },
        ]}
        title={FLOW_LABELS[session.flow]}
        description={`${session.bookTitle}, ${formatDateTime(session.startedAt, timeZone)}`}
      />
      <CallDetail id={session.id} timeZone={timeZone} />
    </div>
  );
}
