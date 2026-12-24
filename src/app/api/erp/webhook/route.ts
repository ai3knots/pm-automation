// The ERP's word that something changed. For the ERP only: it signs what it sends.
import { after } from "next/server";

import { getDb } from "@/db";
import { checkErp } from "@/server/erp/check";
import { erpFromEnv } from "@/server/erp/client";
import { receiveErpWebhook } from "@/server/erp/webhook";

const MAX_BODY = 2_000_000;

export async function POST(request: Request) {
  const body = await request.text();
  if (body.length > MAX_BODY) return Response.json({ error: "The request is too large" }, { status: 413 });
  const { status, read } = receiveErpWebhook(request.headers, body);
  const erp = erpFromEnv();
  // Answered first: the ERP waits only ten seconds.
  if (read && erp) after(() => checkErp(getDb(), erp).catch((error) => console.error(error)));
  return Response.json({ ok: status === 200 }, { status });
}
