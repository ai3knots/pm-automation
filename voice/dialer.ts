// The ElevenLabs side of the call scheduler: rings the number, and reads how the call went.
// What is decided (whether, when, who) is in src/server/ai/policy.ts and src/server/agent/dial.ts.
import { eq } from "drizzle-orm";

import type { Db } from "../src/db/client";
import { clients, projects } from "../src/db/schema";
import { buildAgentContext } from "../src/server/agent/context";
import type { Dialer } from "../src/server/agent/dial";
import { PLACEHOLDERS, TOKEN_VARIABLE } from "./agents";
import { publicBaseUrl } from "./connection";
import { dialSip, hasHungUp, readAnalysis, readMade } from "./elevenlabs";

type Env = Record<string, string | undefined>;

/** Whether the CRM answers at the address the tools point at, so a call can use them. */
async function reachable(url: string, secret: string) {
  try {
    const response = await fetch(`${url}/api/agent/tools/ping`, {
      method: "POST",
      headers: { "x-agent-secret": secret },
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function elevenLabsDialer(db: Db, env: Env = process.env): Dialer {
  return {
    async problem() {
      if (env.AGENTS_ENABLED !== "true") return "AGENTS_ENABLED is not true";
      if (!env.ELEVENLABS_API_KEY) return "no ElevenLabs key";
      if (!env.VOICE_PHONE_NUMBER_ID) return "VOICE_PHONE_NUMBER_ID is not set";
      const secret = env.AGENT_PLATFORM_SECRET ?? "";
      if (secret.length < 32) return "AGENT_PLATFORM_SECRET is not set";
      const url = publicBaseUrl(env);
      if (!url) return "the CRM has no public address (PUBLIC_BASE_URL, or npm run voice -- connect)";
      if (!(await reachable(url, secret))) return `the CRM is not reachable at ${url}`;
      return null;
    },

    async place({ projectId, flow, to, token }) {
      const agent = readMade().agents[flow];
      if (!agent) throw new Error("The voice agents have not been created (npm run voice -- push)");
      const phoneNumberId = env.VOICE_PHONE_NUMBER_ID;
      if (!phoneNumberId) throw new Error("VOICE_PHONE_NUMBER_ID is not set");
      const [book] = await db
        .select({ title: projects.bookTitle, clientName: clients.name })
        .from(projects)
        .innerJoin(clients, eq(projects.clientId, clients.id))
        .where(eq(projects.id, projectId));
      if (!book) throw new Error("The book is gone");
      const { context } = await buildAgentContext(db, projectId);
      const variables = {
        ...PLACEHOLDERS,
        client_first_name: book.clientName.split(" ")[0],
        book_title: book.title,
        pm_name: context.team.projectManager?.split(" ")[0] ?? PLACEHOLDERS.pm_name,
        am_name: context.team.accountManager?.split(" ")[0] ?? PLACEHOLDERS.am_name,
        preferred_channel: context.client.preferredChannel ?? PLACEHOLDERS.preferred_channel,
        [TOKEN_VARIABLE]: token,
      };
      const placed = await dialSip({ agentId: agent.id, phoneNumberId, to, variables });
      if (!placed.success) throw new Error(`ElevenLabs did not place the call: ${placed.message}`);
      return { conversationId: placed.conversation_id };
    },

    hungUp: (conversationId) => hasHungUp(conversationId),
    analysis: (conversationId) => readAnalysis(conversationId),
  };
}
