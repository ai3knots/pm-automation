"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "@/lib/api";
import type { AuditCitation } from "@/lib/comment-sources";
import type {
  AuditMessageDto,
  AuditMode,
  AuditThreadDto,
} from "@/server/ai/harness/client-audit";

export type ToolCallChip = {
  callId: string;
  tool: string;
  label: string;
  status: "running" | "done" | "error";
};

export const STARTERS: { label: string; prompt: string; mode: AuditMode }[] = [
  {
    label: "What needs me today?",
    prompt: "What needs my attention today on this client, across all books?",
    mode: "qa",
  },
  {
    label: "Where does each book stand?",
    prompt: "Give me where each book stands, what is next, and who it is waiting on.",
    mode: "qa",
  },
  {
    label: "Are we keeping what sales promised?",
    prompt: "Cross-check all written and spoken sales handoff promises against briefs, tasks, and emails.",
    mode: "promise_audit",
  },
];

/** For the chat about all of a person's clients. */
export const TODAY_STARTERS: typeof STARTERS = [
  { label: "What should I do first?", prompt: "What should I do first today, across my clients, and why?", mode: "qa" },
  { label: "Who is waiting on us?", prompt: "Which clients are waiting on us, for what, and since when?", mode: "qa" },
  { label: "What is late?", prompt: "What is late, by client, and who has the next move?", mode: "qa" },
];

export const TOOL_LABELS: Record<string, string> = {
  get_client: "Reading up on a client",
  list_people: "Looking up staff",
  comment_card: "Commenting on a card",
  create_card: "Adding a card",
  update_card: "Updating a card",
  file_email: "Filing an email",
  remember_instruction: "Saving an instruction",
  log_interaction: "Logging it",
  remember_facts: "Noting what matters",
  confirm_facts: "Confirming facts",
  end_fact: "Updating the memory",
  answer_question: "Answering the agent’s question",
  get_memory_history: "Looking back",
  add_step: "Adding a next step",
  mark_step: "Updating a next step",
  propose_email: "Preparing an email",
  propose_call: "Preparing a call",
  get_client_audit_signals: "Computing audit signals",
  get_client_memory_ledger: "Reading client memory ledger",
  list_client_projects: "Listing client books",
  list_client_emails: "Searching client emails",
  read_email: "Reading full email",
  list_client_calls: "Listing voice calls",
  get_call_transcript: "Reading call transcript",
  list_client_tasks: "Checking deliverables & tasks",
  get_card_thread: "Reading task thread",
  get_handoff_and_briefs: "Checking handoff & briefs",
  get_concerns_and_health: "Checking health & concerns",
  get_ai_autopilot_activity: "Checking AI governance",
  get_lead_history: "Checking lead history",
  list_client_files: "Listing client files",
  ask_file: "Inspecting file contents",
  compare_files: "Comparing files",
  search_knowledge: "Searching SOPs",
  load_playbook: "Loading audit SOP",
  cite_sources: "Verifying citations",
};

export function formatToolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? tool.replace(/_/g, " ");
}

/** `clientId` is the chat's own client. One about several has each source's own. */
export function citationHref(clientId: string | null, c: AuditCitation): string {
  const whose = clientId ?? c.clientId;
  if (!whose) return "/clients";
  const client = `/clients/${whose}`;
  switch (c.kind) {
    case "email":
      return `${client}?tab=history&show=email&item=${c.emailId}`;
    case "card":
    case "comment":
      return `/projects/${c.projectId}/tasks/${c.taskId}`;
    case "file":
      return `/projects/${c.projectId}/files`;
    case "concern":
      return `/projects/${c.projectId}`;
    case "brief":
      return c.projectId ? `/projects/${c.projectId}/briefs/${c.briefType}` : client;
    case "handoff":
      return c.projectId ? `/projects/${c.projectId}/handoff` : client;
    case "call":
      return `/calls/${c.sessionId}`;
    case "proposal":
    case "lead_note":
    case "memory":
      return client;
  }
}

export function citationKindLabel(c: AuditCitation): string {
  switch (c.kind) {
    case "email":
      return "Email";
    case "call":
      return "Voice Call";
    case "file":
      return "File";
    case "card":
      return "Task Card";
    case "comment":
      return "Task Comment";
    case "concern":
      return "Concern";
    case "proposal":
      return "AI Proposal";
    case "brief":
      return "Project Brief";
    case "handoff":
      return "Sales Handoff";
    case "lead_note":
      return "Lead Note";
    case "memory":
      return "Client Memory";
  }
}

/** Picked by "New chat": nothing is created until the first message is sent. */
const NEW_THREAD = "new";

export function useClientAuditChat({
  clientId,
  projectId = null,
  timeZone,
  startNew = false,
}: {
  /** Null: about all of the person's clients. */
  clientId: string | null;
  projectId?: string | null;
  timeZone?: string;
  /** Begin with an empty chat instead of the last one. */
  startNew?: boolean;
}) {
  const queryClient = useQueryClient();

  const resolvedTimeZone = useMemo(
    () => timeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
    [timeZone],
  );

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(startNew ? NEW_THREAD : null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [streamTools, setStreamTools] = useState<ToolCallChip[]>([]);
  const [streamCitations, setStreamCitations] = useState<AuditCitation[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [abortedOutput, setAbortedOutput] = useState<{
    userMessage: string;
    assistantText: string;
    tools: ToolCallChip[];
    citations: AuditCitation[];
  } | null>(null);
  const [lastFailedRequest, setLastFailedRequest] = useState<{
    text: string;
    mode: AuditMode;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const threadsQuery = useQuery<AuditThreadDto[]>({
    queryKey: ["ai-threads", clientId ?? "mine", projectId ?? "all"],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (clientId) qs.set("clientId", clientId);
      if (projectId) qs.set("projectId", projectId);
      return api<AuditThreadDto[]>(`/ai-harness/threads?${qs.toString()}`);
    },
  });

  const threads = useMemo(() => threadsQuery.data ?? [], [threadsQuery.data]);
  const effectiveThreadId = useMemo(() => {
    if (selectedThreadId === NEW_THREAD) return null;
    if (selectedThreadId && threads.some((t) => t.id === selectedThreadId)) {
      return selectedThreadId;
    }
    return threads[0]?.id ?? null;
  }, [selectedThreadId, threads]);

  const messagesQuery = useQuery<{ thread: AuditThreadDto; messages: AuditMessageDto[] }>({
    queryKey: ["ai-thread-messages", effectiveThreadId],
    queryFn: () => api(`/ai-harness/threads/${effectiveThreadId}/messages`),
    enabled: Boolean(effectiveThreadId),
  });

  const messages = messagesQuery.data?.messages ?? [];

  const changeThread = useCallback((nextThreadId: string) => {
    abortRef.current?.abort();
    setAbortedOutput(null);
    setStreamError(null);
    setSelectedThreadId(nextThreadId);
  }, []);

  const newThread = useCallback(() => changeThread(NEW_THREAD), [changeThread]);

  const sendMessage = useCallback(
    async (text: string, mode: AuditMode = "qa") => {
      const trimmed = text.trim();
      if (!trimmed || streaming) return;

      setStreamError(null);
      setAbortedOutput(null);
      setLastFailedRequest(null);
      setStreaming(true);
      setPendingUserMessage(trimmed);
      setStreamText("");
      setStreamTools([]);
      setStreamCitations([]);
      setInput("");

      let localText = "";
      let localTools: ToolCallChip[] = [];
      let localCitations: AuditCitation[] = [];
      let hydratedFromSse = false;

      try {
        let threadId = effectiveThreadId;
        if (!threadId) {
          // Named after its first message, so earlier chats can be told apart.
          const created = await api<AuditThreadDto>("/ai-harness/threads", {
            method: "POST",
            body: { clientId, projectId, title: trimmed.slice(0, 60) },
          });
          threadId = created.id;
          // Listed at once, or the screen would fall back to the last chat until the list is read again.
          queryClient.setQueryData<AuditThreadDto[]>(["ai-threads", clientId ?? "mine", projectId ?? "all"], (prev) => [
            created,
            ...(prev ?? []),
          ]);
          setSelectedThreadId(created.id);
        }

        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;

        const res = await fetch(`/api/ai-harness/threads/${threadId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: trimmed, mode }),
          signal: ctrl.signal,
        });

        if (!res.ok || !res.body) {
          const payload = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(payload?.error || "Could not reach the assistant");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let idx: number;
          while ((idx = buffer.indexOf("\n\n")) !== -1) {
            const rawEvent = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);

            let eventName = "message";
            const dataLines: string[] = [];
            for (const line of rawEvent.split("\n")) {
              if (line.startsWith("event:")) eventName = line.slice(6).trim();
              else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length === 0) continue;

            let parsed: unknown = null;
            try {
              parsed = JSON.parse(dataLines.join("\n"));
            } catch {
              continue;
            }

            if (eventName === "tool_start" && parsed && typeof parsed === "object") {
              const ev = parsed as { tool: string; callId: string };
              localTools = [
                ...localTools,
                {
                  callId: ev.callId,
                  tool: ev.tool,
                  label: formatToolLabel(ev.tool),
                  status: "running",
                },
              ];
              setStreamTools(localTools);
            } else if (eventName === "tool_end" && parsed && typeof parsed === "object") {
              const ev = parsed as { callId: string; ok: boolean };
              localTools = localTools.map((t) =>
                t.callId === ev.callId
                  ? { ...t, status: ev.ok ? "done" : "error" }
                  : t,
              );
              setStreamTools(localTools);
            } else if (eventName === "text_delta" && parsed && typeof parsed === "object") {
              const ev = parsed as { delta?: string };
              if (ev.delta) {
                localText += ev.delta;
                setStreamText(localText);
              }
            } else if (eventName === "citations" && parsed && typeof parsed === "object") {
              const ev = parsed as { citations?: AuditCitation[] };
              if (Array.isArray(ev.citations)) {
                localCitations = ev.citations;
                setStreamCitations(localCitations);
              }
            } else if (eventName === "messages" && parsed && typeof parsed === "object") {
              const ev = parsed as {
                userMessage?: AuditMessageDto;
                assistantMessage?: AuditMessageDto;
              };
              if (ev.userMessage && ev.assistantMessage) {
                hydratedFromSse = true;
                // The saved messages take the place of the streamed ones in the same moment.
                setStreaming(false);
                setPendingUserMessage(null);
                setStreamText("");
                queryClient.setQueryData<{
                  thread: AuditThreadDto;
                  messages: AuditMessageDto[];
                }>(["ai-thread-messages", threadId], (prev) => {
                  const baseThread: AuditThreadDto = prev?.thread ?? {
                    id: threadId,
                    clientId,
                    projectId,
                    title: trimmed.slice(0, 60),
                    createdById: "",
                    createdAt: ev.userMessage!.createdAt,
                    updatedAt: ev.assistantMessage!.createdAt,
                  };
                  const existing = prev?.messages ?? [];
                  const nextIds = new Set(existing.map((m) => m.id));
                  const appended = [...existing];
                  if (!nextIds.has(ev.userMessage!.id)) appended.push(ev.userMessage!);
                  if (!nextIds.has(ev.assistantMessage!.id)) appended.push(ev.assistantMessage!);
                  return { thread: baseThread, messages: appended };
                });
              }
            } else if (eventName === "error" && parsed && typeof parsed === "object") {
              const ev = parsed as { error?: string };
              throw new Error(ev.error || "The assistant could not finish");
            }
          }
        }

        if (!hydratedFromSse) {
          await queryClient.invalidateQueries({
            queryKey: ["ai-thread-messages", threadId],
          });
        }
        // Not waited for: the answer is in place, so the streamed copy of it must go now.
        void queryClient.invalidateQueries({ queryKey: ["ai-threads", clientId ?? "mine", projectId ?? "all"] });
        // An answer may have changed cards, the plan or what waits to be confirmed.
        void queryClient.invalidateQueries({ queryKey: clientId ? ["clients", clientId] : ["clients"] });
        void queryClient.invalidateQueries({ queryKey: ["projects"] });
      } catch (err) {
        if ((err as Error)?.name === "AbortError") {
          if (localText.trim() || localTools.length > 0) {
            setAbortedOutput({
              userMessage: trimmed,
              assistantText: localText,
              tools: localTools,
              citations: localCitations,
            });
          }
        } else {
          setStreamError((err as Error).message || "The assistant could not answer");
          setLastFailedRequest({ text: trimmed, mode });
        }
      } finally {
        setStreaming(false);
        setPendingUserMessage(null);
        setStreamText("");
        setStreamTools([]);
        setStreamCitations([]);
      }
    },
    [clientId, projectId, effectiveThreadId, queryClient, streaming],
  );

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const retryLast = useCallback(() => {
    if (!lastFailedRequest) return;
    void sendMessage(lastFailedRequest.text, lastFailedRequest.mode);
  }, [lastFailedRequest, sendMessage]);

  return {
    resolvedTimeZone,
    threads,
    effectiveThreadId,
    changeThread,
    newThread,
    messages,
    messagesQuery,
    input,
    setInput,
    streaming,
    pendingUserMessage,
    streamText,
    streamTools,
    streamCitations,
    streamError,
    abortedOutput,
    lastFailedRequest,
    sendMessage,
    stopStreaming,
    retryLast,
  };
}
