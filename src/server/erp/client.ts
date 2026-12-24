// The company's ERP, over its API.
import type { ErpSale } from "../../lib/erp";
import { AppError } from "../errors";

type Person = { id: number; name: string };

export type ErpUser = {
  id: number;
  name: string;
  email: string;
  role: string | null;
  is_active: boolean;
};

export type ErpProjectSummary = {
  id: number;
  name: string;
  status: string;
  url: string | null;
  project_manager: Person | null;
  deleted_at: string | null;
};

export type ErpFile = {
  id: number;
  /** Ours, on one we made. */
  external_id?: string | null;
  name: string;
  size_bytes: number;
  uploaded_by: Person | null;
  created_at: string;
  comment_id: number | null;
};

export type ErpComment = {
  id: number;
  /** Ours, on one we made. */
  external_id?: string | null;
  body_text: string;
  mention_user_ids: number[];
  by: Person | null;
  version: string | null;
  created_at: string;
  updated_at?: string;
};

export type ErpTask = {
  id: number;
  /** Ours, on a card we made. */
  external_id?: string | null;
  name: string;
  description: string | null;
  stage: { id: number; name: string } | null;
  priority: string | null;
  owner: Person | null;
  assignees: Person[];
  start_date: string | null;
  end_date: string | null;
  estimated_hours: number | null;
  version: string | null;
  created_at: string;
  last_activity_at?: string | null;
  deleted_at: string | null;
  checklist: { id: number; external_id?: string | null; name: string; is_done: boolean; updated_at?: string }[];
  files: ErpFile[];
  comments: ErpComment[];
};

/** One line of the ERP's change log. */
export type ErpEvent = {
  id: number;
  type: string;
  occurred_at: string;
  /** Written by our own key. */
  is_own: boolean;
  resource: { project_id: number | null; task_id: number | null };
  changes: Record<string, unknown> | null;
};

export type ErpSnapshot = {
  /** Where the change log stood when this was read. */
  as_of_event_id: number;
  project: ErpProjectSummary & {
    last_activity_at?: string | null;
    description: string | null;
    start_date: string | null;
    end_date: string | null;
    estimated_hours: number | null;
    tags: string[];
    version: string | null;
    members: Person[];
    milestones: unknown[];
  };
  tasks: ErpTask[];
};

export type ErpContact = { name: string | null; email: string | null; phone: string | null };

export type ErpSource = {
  /** The email of the ERP user the AI writes as, where one is set up. */
  aiEmail?: string;
  me(): Promise<{ company: string; environment: string }>;
  users(): Promise<ErpUser[]>;
  projects(): Promise<ErpProjectSummary[]>;
  snapshot(projectId: number): Promise<ErpSnapshot>;
  /** Null when the project has no client attached. */
  contact(projectId: number): Promise<ErpContact | null>;
  file(taskId: number, fileId: number): Promise<Uint8Array>;
  /**
   * What happened after an event, or with none, only where the log ends now.
   * "expired" means the log no longer goes back that far.
   */
  changes(after?: number): Promise<{ events: ErpEvent[]; next: number; more: boolean } | "expired">;
  /** What was sold for a project, without amounts. Null where our key may not see it. */
  deal?(projectId: number): Promise<ErpSale[] | null>;
};

/** Being told of changes, rather than asking. */
export type ErpHooks = Pick<ErpWriter, "write"> & {
  webhooks(): Promise<{ id: number; url: string; is_active: boolean }[]>;
};

export type ErpWritten<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; message: string; details?: Record<string, unknown> };

/** Changing the ERP. Kept apart, so that reading needs none of it. */
export type ErpWriter = {
  /** The ERP's card stages. */
  stages(): Promise<{ id: number; name: string }[]>;
  /** `as` is the ERP's number for the staff member it is written for. */
  write<T = unknown>(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown, as?: number): Promise<ErpWritten<T>>;
};

type Env = Record<string, string | undefined>;

const TRIES = 3;
const TIMEOUT_MS = 60_000;

/** The ERP as set up on this machine, or null where it is not, which leaves the feature off. */
export function erpFromEnv(env: Env = process.env, send: typeof fetch = fetch): (ErpSource & ErpWriter & ErpHooks) | null {
  const base = env.ERP_API_URL?.trim().replace(/\/+$/, "");
  const key = env.ERP_API_KEY?.trim();
  if (!base || !key) return null;
  // The key travels with every request, so never over plain HTTP.
  if (!base.startsWith("https://")) throw new AppError(503, "ERP_API_URL must start with https://");

  async function get(path: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await send(`${base}${path}`, {
          method: init.method,
          body: init.body,
          headers: { authorization: `Bearer ${key}`, accept: "application/json", ...init.headers },
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw new AppError(502, "The ERP could not be reached. Try again in a moment.");
      }
      const after = Number(response.headers.get("retry-after")) || 5;
      // A limit for the day is not worth waiting out.
      if (response.status !== 429 || attempt === TRIES || after > 60) return response;
      const wait = after;
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    }
  }

  function refused(status: number) {
    if (status === 401 || status === 403) {
      return new AppError(502, "The ERP refused our key. Check ERP_API_KEY, and that this server's address is allowed.");
    }
    if (status === 404) return new AppError(404, "That is no longer in the ERP");
    if (status === 429) return new AppError(503, "The ERP is limiting requests. Try again in a few minutes.");
    return new AppError(502, `The ERP answered with an error (${status}). Try again in a moment.`);
  }

  async function read<T>(path: string) {
    const response = await get(path);
    if (!response.ok) throw refused(response.status);
    return (await response.json()) as { data: T; meta?: { last_page?: number } };
  }

  async function readAll<T>(path: string) {
    const all: T[] = [];
    for (let page = 1; ; page++) {
      const { data, meta } = await read<T[]>(`${path}?per_page=100&sort=id&page=${page}`);
      all.push(...data);
      if (page >= (meta?.last_page ?? 1)) return all;
    }
  }

  return {
    aiEmail: env.ERP_AI_USER_EMAIL?.trim().toLowerCase() || undefined,
    async deal(projectId) {
      const response = await get(`/projects/${projectId}/deal`);
      // Refused for want of the permission, or the day's limit: nothing to show.
      if (response.status === 429) return null;
      if (response.status === 403) {
        const answer = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        if (answer?.error?.code === "missing_scope") return null;
      }
      if (!response.ok) throw refused(response.status);
      return ((await response.json()) as { data: ErpSale[] }).data;
    },
    async webhooks() {
      return (await read<{ id: number; url: string; is_active: boolean }[]>("/webhooks")).data;
    },
    async stages() {
      return (await read<{ task_stages: { id: number; name: string }[] }>("/lookups")).data.task_stages;
    },
    async write<T>(method: string, path: string, body?: unknown, as?: number): Promise<ErpWritten<T>> {
      const response = await get(path, {
        method,
        ...(body !== undefined && { body: JSON.stringify(body) }),
        headers: { "content-type": "application/json", ...(as !== undefined && { "x-acting-user-id": String(as) }) },
      });
      const answer = (await response.json().catch(() => null)) as {
        data?: T;
        error?: { code?: string; message?: string; details?: Record<string, unknown> };
      } | null;
      if (response.ok) return { ok: true, data: answer?.data as T };
      return {
        ok: false,
        status: response.status,
        code: answer?.error?.code ?? "error",
        message: answer?.error?.message ?? refused(response.status).message,
        details: answer?.error?.details,
      };
    },
    async me() {
      const { data } = await read<{ company: { name: string }; environment: string }>("/me");
      return { company: data.company.name, environment: data.environment };
    },
    users: () => readAll<ErpUser>("/users"),
    projects: () => readAll<ErpProjectSummary>("/projects"),
    snapshot: async (projectId) => (await read<ErpSnapshot>(`/projects/${projectId}/snapshot`)).data,
    async contact(projectId) {
      const response = await get(`/projects/${projectId}/contact`);
      if (response.status === 404) return null;
      if (!response.ok) throw refused(response.status);
      return ((await response.json()) as { data: ErpContact }).data;
    },
    async changes(after) {
      const response = await get(after === undefined ? "/changes" : `/changes?after=${after}&limit=500`);
      if (response.status === 410) return "expired";
      if (!response.ok) throw refused(response.status);
      const { data, meta } = (await response.json()) as { data: ErpEvent[]; meta: { next_after: number; has_more: boolean } };
      return { events: data, next: meta.next_after, more: meta.has_more };
    },
    async file(taskId, fileId) {
      const response = await get(`/tasks/${taskId}/files/${fileId}`);
      if (!response.ok) throw refused(response.status);
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}
