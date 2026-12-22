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

export const TOOL_LABELS: Record<string, string> = {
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

export function citationHref(clientId: string, c: AuditCitation): string {
  const client = `/clients/${clientId}`;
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
    case "proposal":
      return `/agent-inbox`;
    case "brief":
      return c.projectId ? `/projects/${c.projectId}/briefs/${c.briefType}` : client;
    case "handoff":
      return c.projectId ? `/projects/${c.projectId}/handoff` : client;
    case "call":
      return c.projectId ? `/projects/${c.projectId}` : client;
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
  clientId: string;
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
    queryKey: ["ai-threads", clientId, projectId ?? "all"],
    queryFn: () => {
      const qs = new URLSearchParams({ clientId });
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
          throw new Error(payload?.error || "Failed to reach Client Audit AI");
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
              throw new Error(ev.error || "Client Audit AI run failed");
            }
          }
        }

        if (!hydratedFromSse) {
          await queryClient.invalidateQueries({
            queryKey: ["ai-thread-messages", threadId],
          });
        }
        await queryClient.invalidateQueries({
          queryKey: ["ai-threads", clientId, projectId ?? "all"],
        });
        // An answer may have changed cards, the plan or what waits to be confirmed.
        await queryClient.invalidateQueries({ queryKey: ["clients", clientId] });
        await queryClient.invalidateQueries({ queryKey: ["projects"] });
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
          setStreamError((err as Error).message || "Client Audit AI request failed");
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
