import { defaultServices } from "@/server/agent/services";
import { askAuditThread, getAuditThreadMessages } from "@/server/ai/harness/client-audit";
import { aiConfig, geminiProvider } from "@/server/ai/provider";
import { AppError } from "@/server/errors";
import { route } from "@/server/route";
import { auditMessageCreate, parseComms } from "@/server/validation-comms";

export const GET = route(
  async ({ db, staff, params }) => getAuditThreadMessages(db, staff, params.threadId),
  { require: "client_comms.read" },
);

export const POST = route(
  async ({ db, staff, params, body, request }) => {
    const input = parseComms(auditMessageCreate, await body());
    const config = aiConfig();
    if (!config.enabled) {
      throw new AppError(503, "AI is disabled on this environment");
    }
    const provider = geminiProvider();
    const services = defaultServices();

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: string, data: unknown) => {
          if (request.signal.aborted) return;
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };

        void (async () => {
          try {
            const result = await askAuditThread(db, provider, staff, params.threadId, input, {
              services,
              onEvent: async (ev) => {
                send(ev.type, ev);
              },
            });
            send("messages", result);
          } catch (err) {
            const message = err instanceof Error ? err.message : "Client Audit AI failed";
            send("error", { type: "error", error: message });
          } finally {
            controller.close();
          }
        })();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  },
  { require: "client_comms.read" },
);
