// Asks the ERP to tell this CRM when something changes there. Needs the CRM at a
// public https address whose host an ERP admin has approved for our key, and
// ERP_WEBHOOK_SECRET (32 characters or more) in the environment of both.
//
//   npm run erp:webhook -- https://crm.example.com
import { existsSync } from "node:fs";

import { erpFromEnv } from "../src/server/erp/client";
import { registerWebhook, webhookSecret } from "../src/server/erp/webhook";

async function main() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.argv[2];
  const erp = erpFromEnv();
  const secret = webhookSecret();
  if (!url?.startsWith("https://")) throw new Error("Give the CRM's public address, starting with https://");
  if (!erp) throw new Error("Set ERP_API_URL and ERP_API_KEY first");
  if (!secret) throw new Error("Set ERP_WEBHOOK_SECRET to 32 characters or more first");
  const made = await registerWebhook(erp, url, secret);
  console.log(`Registered ${made.url} (webhook #${made.id}).`);
  console.log(made.delivered ? "The ERP's test message arrived." : `The test did not arrive: ${made.error ?? made.status_code}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
