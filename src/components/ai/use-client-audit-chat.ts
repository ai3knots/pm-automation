"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { HarnessRunDetailDto } from "@/lib/ai-harness";
import { api } from "@/lib/api";
import type { AuditCitation } from "@/lib/comment-sources";
import type {
  AuditMessageDto,
  AuditMode,
  AuditThreadDto,
} from "@/server/ai/harness/client-audit";

export type AskAiDrawerRequest = {
  prompt: string;
  mode?: AuditMode;
  nonce: number;
};

export type ToolCallChip = {
  callId: string;
  tool: string;
  label: string;
  status: "running" | "done" | "error";
};

export const AUDIT_MODE_OPTIONS: { value: AuditMode; label: string }[] = [
  { value: "qa", label: "Q&A" },
  { value: "full_audit", label: "Full Audit" },
  { value: "financial_audit", label: "Financial" },
  { value: "promise_audit", label: "Promises" },
  { value: "comms_audit", label: "Comms" },
];

export const DEFAULT_STARTERS = [
  {
    label: "Run Full Client Audit",
    prompt:
      "Run a comprehensive Client Audit across billing, promises, comms, voice calls, and delivery.",
    mode: "full_audit" as AuditMode,
  },
  {
    label: "Audit billing & arrears",
    prompt:
      "Audit all deals, payments, installment arrears, refunds, and chargebacks for this client.",
    mode: "financial_audit" as AuditMode,
  },
  {
    label: "Check sales promises vs delivery",
    prompt:
      "Cross-check all written and spoken sales handoff promises against briefs, tasks, and emails.",
    mode: "promise_audit" as AuditMode,
  },
  {
    label: "Audit comms & voice QA",
    prompt:
      "Audit unanswered emails, voice call transcripts/QA checks, client mood, and open concerns.",
    mode: "comms_audit" as AuditMode,
  },
];

export const TOOL_LABELS: Record<string, string> = {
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
  get_client_financials: "Checking billing ledger",
  cite_sources: "Verifying citations",
};

export function formatToolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? tool.replace(/_/g, " ");
}

export function citationHref(clientId: string, c: AuditCitation): string {
  switch (c.kind) {
    case "email":
      return `/clients/${clientId}/audit#email-${c.emailId}`;
    case "call":
      return `/clients/${clientId}/audit#call-${c.sessionId}`;
    case "file":
      return `/clients/${clientId}/audit#file-${c.fileId}`;
    case "card":
    case "comment":
      return `/projects/${c.projectId}/tasks/${c.taskId}`;
    case "payment":
      return `/clients/${clientId}/audit#payment-${c.paymentId}`;
    case "deal":
      return `/clients/${clientId}/audit#deal-${c.dealId}`;
    case "concern":
      return `/clients/${clientId}/audit#concern-${c.concernId}`;
    case "proposal":
      return `/agent-inbox`;
    case "brief":
      return c.projectId
        ? `/projects/${c.projectId}/briefs/${c.briefType}`
        : `/clients/${clientId}/audit`;
    case "handoff":
      return c.projectId
        ? `/projects/${c.projectId}/handoff`
        : `/clients/${clientId}/audit`;
    case "lead_note":
    case "memory":
      return `/clients/${clientId}/audit#memory-${c.kind === "memory" ? c.memoryId : c.noteId}`;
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
    case "payment":
      return "Payment";
    case "deal":
      return "Deal";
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

export function useClientAuditChat({
  clientId,
  projectId = null,
  timeZone,
  findings = [],
  initialRequest = null,
  enabled = true,
}: {
  clientId: string;
  projectId?: string | null;
  timeZone?: string;
  findings?: { title: string; investigatePrompt: string }[];
  initialRequest?: AskAiDrawerRequest | null;
  enabled?: boolean;
}) {
  const queryClient = useQueryClient();

  const resolvedTimeZone = useMemo(
    () => timeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
    [timeZone],
  );

  const [scopeProjectId, setScopeProjectId] = useState<string | null>(projectId);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [auditMode, setAuditMode] = useState<AuditMode>("qa");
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
  const [traceTarget, setTraceTarget] = useState<{ threadId: string; runId: string } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const lastNonceRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const effectiveProjectId = scopeProjectId ?? projectId ?? null;

  const threadsQuery = useQuery<AuditThreadDto[]>({
    queryKey: ["ai-threads", clientId, effectiveProjectId ?? "all"],
    queryFn: () => {
      const qs = new URLSearchParams({ clientId });
      if (effectiveProjectId) qs.set("projectId", effectiveProjectId);
      return api<AuditThreadDto[]>(`/ai-harness/threads?${qs.toString()}`);
    },
    enabled,
  });

  const threads = useMemo(() => threadsQuery.data ?? [], [threadsQuery.data]);
  const effectiveThreadId = useMemo(() => {
    if (selectedThreadId && threads.some((t) => t.id === selectedThreadId)) {
      return selectedThreadId;
    }
    return threads[0]?.id ?? null;
  }, [selectedThreadId, threads]);

  const messagesQuery = useQuery<{ thread: AuditThreadDto; messages: AuditMessageDto[] }>({
    queryKey: ["ai-thread-messages", effectiveThreadId],
    queryFn: () => api(`/ai-harness/threads/${effectiveThreadId}/messages`),
    enabled: enabled && Boolean(effectiveThreadId),
  });

  const traceQuery = useQuery<HarnessRunDetailDto>({
    queryKey: ["ai-thread-run-trace", traceTarget?.threadId, traceTarget?.runId],
    queryFn: () =>
      api<HarnessRunDetailDto>(
        `/ai-harness/threads/${traceTarget!.threadId}/runs/${traceTarget!.runId}`,
      ),
    enabled: Boolean(traceTarget),
  });

  const messages = messagesQuery.data?.messages ?? [];

  const createNewThread = useCallback(async () => {
    abortRef.current?.abort();
    setAbortedOutput(null);
    const created = await api<AuditThreadDto>("/ai-harness/threads", {
      method: "POST",
      body: {
        clientId,
        projectId: effectiveProjectId,
      },
    });
    setSelectedThreadId(created.id);
    await queryClient.invalidateQueries({
      queryKey: ["ai-threads", clientId, effectiveProjectId ?? "all"],
    });
    return created.id;
  }, [clientId, effectiveProjectId, queryClient]);

  const changeScope = useCallback((nextProjectId: string | null) => {
    abortRef.current?.abort();
    setAbortedOutput(null);
    setScopeProjectId(nextProjectId);
    setSelectedThreadId(null);
  }, []);

  const changeThread = useCallback((nextThreadId: string | null) => {
    abortRef.current?.abort();
    setAbortedOutput(null);
    setSelectedThreadId(nextThreadId);
  }, []);

  const sendMessage = useCallback(
    async (text: string, mode: AuditMode = auditMode) => {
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
          threadId = await createNewThread();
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
                    projectId: effectiveProjectId,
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
          queryKey: ["ai-threads", clientId, effectiveProjectId ?? "all"],
        });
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
    [
      auditMode,
      clientId,
      createNewThread,
      effectiveProjectId,
      effectiveThreadId,
      queryClient,
      streaming,
    ],
  );

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const retryLast = useCallback(() => {
    if (!lastFailedRequest) return;
    void sendMessage(lastFailedRequest.text, lastFailedRequest.mode);
  }, [lastFailedRequest, sendMessage]);

  useEffect(() => {
    if (!enabled || !threadsQuery.isFetched || !initialRequest) return;
    if (lastNonceRef.current === initialRequest.nonce) return;
    lastNonceRef.current = initialRequest.nonce;
    const id = setTimeout(() => {
      if (initialRequest.mode) setAuditMode(initialRequest.mode);
      void sendMessage(initialRequest.prompt, initialRequest.mode ?? "qa");
    }, 0);
    return () => clearTimeout(id);
  }, [enabled, threadsQuery.isFetched, initialRequest, sendMessage]);

  const starters = useMemo(() => {
    const dynamic = findings.slice(0, 2).map((f) => ({
      label: f.title.slice(0, 44),
      prompt: f.investigatePrompt,
      mode: "qa" as AuditMode,
    }));
    return [...dynamic, ...DEFAULT_STARTERS].slice(0, 4);
  }, [findings]);

  return {
    resolvedTimeZone,
    effectiveProjectId,
    changeScope,
    threads,
    threadsQuery,
    effectiveThreadId,
    changeThread,
    createNewThread,
    messages,
    messagesQuery,
    input,
    setInput,
    auditMode,
    setAuditMode,
    streaming,
    pendingUserMessage,
    streamText,
    streamTools,
    streamCitations,
    streamError,
    abortedOutput,
    lastFailedRequest,
    starters,
    sendMessage,
    stopStreaming,
    retryLast,
    traceTarget,
    setTraceTarget,
    traceQuery,
  };
}
