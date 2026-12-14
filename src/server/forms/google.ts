// Reading the Google Forms and their responses, signed in as the service account.
// Nothing here changes a form.
import { sign } from "node:crypto";
import { readFileSync } from "node:fs";

import { AppError } from "../errors";

export type FormQuestion = { id: string; title: string; page: string };
export type FormReply = {
  id: string;
  submittedAt: Date;
  /** Only on forms set to collect it. */
  email: string | null;
  /** By question ID. A file is given as its name and link. */
  answers: Record<string, string[]>;
};
export type FormSource = {
  questions(formId: string): Promise<FormQuestion[]>;
  /** Whether Google itself vouches for the address on each response. */
  verifiesSender(formId: string): Promise<boolean>;
  replies(formId: string): Promise<FormReply[]>;
  /** A file uploaded on a form, fetched from Drive. Refuses files over `maxBytes`. */
  download?(fileId: string, maxBytes: number): Promise<{ bytes: Uint8Array; mimeType: string; name: string }>;
};

type ApiForm = {
  settings?: { emailCollectionType?: string };
  items?: {
    title?: string;
    pageBreakItem?: object;
    questionItem?: { question: { questionId: string } };
  }[];
};
type ApiResponses = {
  nextPageToken?: string;
  responses?: {
    responseId: string;
    lastSubmittedTime: string;
    respondentEmail?: string;
    answers?: Record<
      string,
      {
        textAnswers?: { answers: { value?: string }[] };
        fileUploadAnswers?: { answers: { fileId: string; fileName: string }[] };
      }
    >;
  }[];
};

const SCOPES = [
  "https://www.googleapis.com/auth/forms.body.readonly",
  "https://www.googleapis.com/auth/forms.responses.readonly",
  // To read files clients upload on the forms. The upload folder must be shared with
  // the service account.
  "https://www.googleapis.com/auth/drive.readonly",
].join(" ");

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function googleForms(env: Record<string, string | undefined> = process.env): FormSource {
  const file = env.GOOGLE_SERVICE_ACCOUNT_FILE;
  if (!file) throw new AppError(503, "Google is not set up: GOOGLE_SERVICE_ACCOUNT_FILE");
  const account = JSON.parse(readFileSync(file, "utf8")) as {
    client_email: string;
    private_key: string;
  };
  let token: { value: string; until: number } | undefined;

  async function accessToken() {
    if (token && Date.now() < token.until) return token.value;
    const now = Math.floor(Date.now() / 1000);
    const claim = `${part({ alg: "RS256", typ: "JWT" })}.${part({
      iss: account.client_email,
      scope: SCOPES,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = sign("RSA-SHA256", Buffer.from(claim), account.private_key).toString("base64url");
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${claim}.${signature}`,
      }),
    });
    const body = (await response.json()) as { access_token?: string; error_description?: string };
    if (!body.access_token) {
      throw new AppError(502, `Google refused the service account: ${body.error_description ?? response.status}`);
    }
    token = { value: body.access_token, until: Date.now() + 50 * 60_000 };
    return token.value;
  }

  async function get<T>(path: string) {
    const response = await fetch(`https://forms.googleapis.com/v1/forms/${path}`, {
      headers: { authorization: `Bearer ${await accessToken()}` },
    });
    const body = (await response.json()) as T & { error?: { message?: string } };
    if (!response.ok) throw new AppError(502, `Google Forms: ${body.error?.message ?? response.status}`);
    return body;
  }

  return {
    async questions(formId) {
      const form = await get<ApiForm>(formId);
      let page = "";
      return (form.items ?? []).flatMap((item) => {
        if (item.pageBreakItem) page = item.title ?? "";
        const id = item.questionItem?.question.questionId;
        return id ? [{ id, title: (item.title ?? "").trim(), page }] : [];
      });
    },

    async verifiesSender(formId) {
      return (await get<ApiForm>(formId)).settings?.emailCollectionType === "VERIFIED";
    },

    async replies(formId) {
      const all: FormReply[] = [];
      let next: string | undefined;
      do {
        const body: ApiResponses = await get<ApiResponses>(
          `${formId}/responses${next ? `?pageToken=${encodeURIComponent(next)}` : ""}`,
        );
        for (const reply of body.responses ?? []) {
          all.push({
            id: reply.responseId,
            submittedAt: new Date(reply.lastSubmittedTime),
            email: reply.respondentEmail ?? null,
            answers: Object.fromEntries(
              Object.entries(reply.answers ?? {}).map(([id, answer]) => [
                id,
                [
                  ...(answer.textAnswers?.answers ?? []).map((a) => a.value ?? ""),
                  ...(answer.fileUploadAnswers?.answers ?? []).map(
                    (f) => `${f.fileName} https://drive.google.com/open?id=${f.fileId}`,
                  ),
                ].filter((value) => value.trim() !== ""),
              ]),
            ),
          });
        }
        next = body.nextPageToken;
      } while (next);
      return all.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
    },

    async download(fileId, maxBytes) {
      const base = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`;
      const headers = { authorization: `Bearer ${await accessToken()}` };
      const about = await fetch(`${base}?fields=name,mimeType,size&supportsAllDrives=true`, { headers });
      const meta = (await about.json()) as { name?: string; mimeType?: string; size?: string; error?: { message?: string } };
      if (!about.ok) {
        throw new AppError(
          502,
          about.status === 404
            ? "That file can't be reached. Its folder may not be shared with us yet"
            : `Google Drive: ${meta.error?.message ?? about.status}`,
        );
      }
      if (Number(meta.size ?? 0) > maxBytes) throw new AppError(413, "That file is too large to read on a call");
      // A Google Doc, Sheet or Slides file has no bytes of its own: it is read as a PDF.
      const native = meta.mimeType?.startsWith("application/vnd.google-apps.") ?? false;
      const response = await fetch(
        native ? `${base}/export?mimeType=application/pdf&supportsAllDrives=true` : `${base}?alt=media&supportsAllDrives=true`,
        { headers },
      );
      if (!response.ok) throw new AppError(502, `Google Drive: ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > maxBytes) throw new AppError(413, "That file is too large to read on a call");
      const name = meta.name ?? "file";
      return native
        ? { bytes, mimeType: "application/pdf", name: `${name}.pdf` }
        : { bytes, mimeType: meta.mimeType ?? "application/octet-stream", name };
    },
  };
}
