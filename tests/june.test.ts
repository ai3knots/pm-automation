// The all-in-one June: proving who is on the line before anything is said, background
// work that a call can start and come back to, and what she remembers.
import { createHmac, randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import {
  agentJobs,
  agentSessions,
  attachments,
  aiRuns,
  bookDetails,
  clientFiles,
  emails,
  projects,
  tasks,
  taskVersions,
  versionEvents,
  timelineEntries,
} from "../src/db/schema";
import { removeStoredFile, storeFile } from "../src/server/attachment-store";
import { AGENT_FLOWS } from "../src/lib/agent";
import { redactText } from "../src/lib/screen";
import { callTool } from "../src/server/agent/dispatch";
import { receivePostCall, signatureMatches } from "../src/server/agent/post-call";
import { afterCall } from "../src/server/ai/after-call";
import type { AiProvider } from "../src/server/ai/provider";
import { raiseConcern } from "../src/server/health";
import { type JobRunner, readNewFiles } from "../src/server/agent/job-runners";
import { keepFile } from "../src/server/files/registry";
import { directFileIn, driveIdIn, registerSentVersions } from "../src/server/files/versions";
import { takeReply } from "../src/server/forms";
import {
  coverImageAllowed,
  discrepancies,
  fetchCoverImage,
  type ListingSeen,
  type ListingSource,
  lookUpListing,
} from "../src/server/web/listing";
import { answerInbound } from "../src/server/agent/inbound";
import { SESSION_TOKEN_VARIABLE } from "../src/lib/june";
import { queueJob, startJob, sweepJobs } from "../src/server/agent/jobs";
import type { AgentServices } from "../src/server/agent/services";
import { startPhoneSession, startSimulatedSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { AppError } from "../src/server/errors";
import { updateLead } from "../src/server/leads";
import type { Mailbox, Outgoing } from "../src/server/mail";
import type { FormSource } from "../src/server/forms/google";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const env = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40) };

function fakeServices(extra: Partial<AgentServices> = {}) {
  const sent: Outgoing[] = [];
  const mailbox: Mailbox = {
    address: "team@example.com",
    send: async (mail) => void sent.push(mail),
    fetchAfter: async () => [],
  };
  const services: AgentServices = {
    env,
    mailbox: () => mailbox,
    ai: () => null,
    forms: () => null,
    keepAlive: () => {},
    ...extra,
  };
  return { services, sent };
}

async function phoneCall(db: Db, extra: Partial<AgentServices> & { keepClosed?: boolean } = {}) {
  const { pm, client, project } = await addManagedProject(db, "The Lighthouse Keeper");
  const admin = await addStaff(db, "admin");
  for (const flow of AGENT_FLOWS) await setFlowSwitch(db, admin, flow, { enabled: true });
  await updateLead(db, admin, client.id, { phone: "+12025550199", email: "writer@example.com" });
  const { sessionId, token } = await startPhoneSession(
    db,
    admin,
    { projectId: project.id, flow: "all_in_one" },
    "+12025550199",
    { env },
  );
  const { services, sent } = fakeServices(extra);
  const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services });
  // The client says it is them: the call opens.
  if (!extra.keepClosed) await call("confirm_identity");
  return { pm, admin, client, project, sessionId, token, call, sent, services };
}

const sessionRow = async (db: Db, id: string) =>
  (await db.select().from(agentSessions).where(eq(agentSessions.id, id)))[0];

describe("who is on the line", () => {
  it("asks for no code: nothing about the book until the client says it is them", () =>
    rolledBack(async (db) => {
      const { call, sent, sessionId } = await phoneCall(db, { keepClosed: true });
      const before = await sessionRow(db, sessionId);
      expect([before.verification, before.stage, before.connected]).toEqual(["pending", "opening", false]);
      await expect(call("get_status")).rejects.toMatchObject({ status: 403 });
      await expect(call("get_history")).rejects.toMatchObject({ status: 403 });
      const opened = (await call("confirm_identity")) as { stage: string; status: { book: unknown } };
      expect(opened.stage).toBe("conversation");
      expect(opened.status).toHaveProperty("book");
      const after = await sessionRow(db, sessionId);
      expect([after.verification, after.stage, after.connected]).toEqual(["verified", "conversation", true]);
      await expect(call("verify_caller_start")).rejects.toMatchObject({ status: 404 });
      expect(sent).toHaveLength(0);
    }));

  it("lets a wrong person only leave: a callback, and nothing about the book", () =>
    rolledBack(async (db) => {
      const { call, sessionId } = await phoneCall(db, { keepClosed: true });
      await expect(call("schedule_callback", { about: "another time" })).resolves.toEqual({ logged: true });
      await expect(call("read_file", { fileId: randomUUID() })).rejects.toMatchObject({ status: 403 });
      const [card] = await db.select().from(tasks).where(eq(tasks.agentSessionId, sessionId));
      expect(card.agentOrigin).toBe("team");
    }));

  it("closes in one go, and opens again for one more thing", () =>
    rolledBack(async (db) => {
      const { call, sessionId } = await phoneCall(db);
      await expect(call("close_call", { summary: "A friendly call." })).resolves.toMatchObject({ closed: true });
      expect((await sessionRow(db, sessionId)).endReason).toBe("completed");
      await expect(call("close_call", { summary: "Again." })).rejects.toMatchObject({ status: 401 });
      await expect(call("log_open_question", { question: "Can the cover be darker?" })).resolves.toEqual({ logged: true });
      const reopened = await sessionRow(db, sessionId);
      expect([reopened.endedAt, reopened.stage]).toEqual([null, "conversation"]);
    }));

  it("gives an all-in-one call a longer token", () =>
    rolledBack(async (db) => {
      const { sessionId } = await phoneCall(db);
      const row = await sessionRow(db, sessionId);
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(45 * 60_000);
    }));
});

// Answers in the shape asked for, and keeps what it was sent.
function fakeReader() {
    const asked: { input: string; files: number }[] = [];
    const provider: AiProvider = {
      async generate({ input, schema, files = [] }) {
        asked.push({ input, files: files.length });
        const keys = Object.keys((schema as { properties: object }).properties);
        const answer = keys.includes("differences")
          ? { summary: "The ending changed.", differences: [{ what: "Ending", inFirst: "She leaves", inSecond: "She stays" }], same: ["The title"] }
          : keys.includes("found")
            ? { found: true, answer: "There are two chapters.", where: null }
            : {
                kind: "manuscript",
                title: "The Lighthouse Keeper",
                author: null,
                pages: null,
                words: 999,
                sections: ["Chapter One", "Chapter Two"],
                inside: "Two chapters about a keeper. Call me on 4111 1111 1111 1111.",
                notable: [],
              };
        return { text: JSON.stringify(answer), inputTokens: 10, outputTokens: 5 };
      },
    };
    return { provider, asked };
}

describe("reading the client's files", () => {
  async function withFiles(db: Db, ai: AgentServices["ai"]) {
    const { client, project } = await addManagedProject(db, "The Lighthouse Keeper");
    const admin = await addStaff(db, "admin");
    for (const flow of AGENT_FLOWS) await setFlowSwitch(db, admin, flow, { enabled: true });
    const keep = (name: string, contentType: string, text: string) =>
      keepFile(db, {
        clientId: client.id,
        projectId: project.id,
        source: "email",
        sourceRef: randomUUID(),
        name,
        contentType,
        receivedAt: new Date(),
        bytes: new TextEncoder().encode(text),
      });
    const draft = (await keep("chapter1.txt", "text/plain", "Chapter One\nThe keeper climbs.\nMy password is hunter2.\nChapter Two\nShe leaves."))!;
    const cover = (await keep("cover.png", "image/png", "not really a picture"))!;
    const { services } = fakeServices({ ai });
    const { token } = await startSimulatedSession(db, admin, { projectId: project.id, flow: "all_in_one" }, { env });
    await callTool(db, { token, tool: "confirm_identity", input: {} }, { env });
    const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services });
    const cleanUp = async () => {
      for (const f of await db.select().from(clientFiles).where(eq(clientFiles.clientId, client.id))) {
        if (f.storageName) await removeStoredFile(f.storageName);
      }
    };
    return { admin, client, project, draft, cover, call, services, cleanUp };
  }

  it("reads a file once, answers questions from it, and compares two", () =>
    rolledBack(async (db) => {
      const { provider, asked } = fakeReader();
      const config = { enabled: true, analysisModel: "model", fastModel: "fast" };
      const { draft, cover, call, admin, cleanUp } = await withFiles(db, () => ({ provider, config }));
      try {
        const listed = (await call("list_files")) as { files: { fileId: string; ready: boolean; book: string }[] };
        expect(listed.files).toHaveLength(2);
        expect(listed.files.every((f) => !f.ready && f.book === "The Lighthouse Keeper")).toBe(true);

        const read = (await call("read_file", { fileId: draft.id })) as { untrusted: boolean; summary: Record<string, unknown> };
        expect(read.untrusted).toBe(true);
        // Counted, not guessed; and masked on the way back.
        expect(read.summary).toMatchObject({ kind: "manuscript", words: 13, sections: ["Chapter One", "Chapter Two"] });
        expect(String(read.summary.inside)).not.toContain("4111");
        // The text was masked before it was sent, too.
        expect(asked[0].input).toContain("The keeper climbs.");
        expect(asked[0].input).not.toContain("hunter2");

        // Read once: the second time comes from what was kept.
        await call("read_file", { fileId: draft.id });
        expect(asked).toHaveLength(1);
        const [row] = await db.select().from(clientFiles).where(eq(clientFiles.id, draft.id));
        expect(row.inspectedAt).not.toBeNull();

        await expect(call("read_file", { fileId: draft.id, question: "How many chapters?" })).resolves.toMatchObject({
          found: true,
          answer: "There are two chapters.",
        });
        await expect(call("compare_files", { firstFileId: draft.id, secondFileId: cover.id })).resolves.toMatchObject({
          summary: "The ending changed.",
          untrusted: true,
        });
        expect(asked.at(-1)!.files).toBe(1); // The picture went as a file.
        const runs = await db.select().from(aiRuns).where(eq(aiRuns.job, "june_compare"));
        expect(runs.length).toBeGreaterThan(0);

        // Another client's call cannot reach them.
        const other = await addManagedProject(db, "Someone Else's Book");
        const theirs = await startSimulatedSession(db, admin, { projectId: other.project.id, flow: "all_in_one" }, { env });
        await callTool(db, { token: theirs.token, tool: "confirm_identity", input: {} }, { env });
        await expect(
          callTool(db, { token: theirs.token, tool: "read_file", input: { fileId: draft.id } }, { env }),
        ).rejects.toMatchObject({ status: 404 });
      } finally {
        await cleanUp();
      }
    }));

  it("says plainly when files can't be read, and the worker reads new ones ahead", () =>
    rolledBack(async (db) => {
      const { draft, call, services, cleanUp } = await withFiles(db, () => null);
      try {
        await expect(call("read_file", { fileId: draft.id })).resolves.toMatchObject({
          state: "failed",
          error: "Reading files isn't switched on right now",
        });
        expect(await readNewFiles(db, services)).toBe(0);
        const { provider, asked } = fakeReader();
        const on = { ...services, ai: () => ({ provider, config: { enabled: true, analysisModel: "m", fastModel: "f" } }) };
        expect(await readNewFiles(db, on, new Date(), 5)).toBe(2);
        expect(asked).toHaveLength(2);
      } finally {
        await cleanUp();
      }
    }));
});

describe("reading the client's forms", () => {
  it("says where each brief stands, reads answers back without what was locked away, and fetches uploads", () =>
    rolledBack(async (db) => {
      const { client, project } = await addManagedProject(db, "The Lighthouse Keeper");
      const admin = await addStaff(db, "admin");
      for (const flow of AGENT_FLOWS) await setFlowSwitch(db, admin, flow, { enabled: true });
      const email = `${randomUUID()}@example.com`;
      await updateLead(db, admin, client.id, { email });
      const secrets = { SECRETS_KEY: Buffer.alloc(32, 7).toString("base64") };
      const titles = [
        ["Email Address", email],
        ["What is the title of the book?", "The Lighthouse Keeper"],
        ["Any Additional Instructions", "Wide margins please."],
        ["Are there any special elements?", "My password is trapdoor99."],
        ["Upload your manuscript", "manuscript.txt https://drive.google.com/open?id=drive-file-1"],
        ["Password", "hunter2-secret"],
        ["Date of birth (DD-MM-YYYY)", "1980-05-01"],
      ];
      await takeReply(
        db,
        "formatting_publishing",
        titles.map(([title], i) => ({ id: String(i), title, page: "" })),
        { id: randomUUID(), submittedAt: new Date(), email: null, answers: Object.fromEntries(titles.map(([, v], i) => [String(i), [v]])) },
        secrets,
      );

      const downloaded: string[] = [];
      const { provider } = fakeReader();
      const { services } = fakeServices({
        ai: () => ({ provider, config: { enabled: true, analysisModel: "m", fastModel: "f" } }),
        forms: () => ({
          questions: async () => [],
          verifiesSender: async () => false,
          replies: async () => [],
          download: async (fileId) => {
            downloaded.push(fileId);
            return { bytes: new TextEncoder().encode("Chapter One\nIt was dark."), mimeType: "text/plain", name: "manuscript.txt" };
          },
        }),
      });
      const { token } = await startSimulatedSession(db, admin, { projectId: project.id, flow: "all_in_one" }, { env });
      await callTool(db, { token, tool: "confirm_identity", input: {} }, { env });
      const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services });

      const { forms } = (await call("check_forms")) as { forms: { briefType: string; files?: { fileId: string; name: string }[] }[] };
      const formatting = forms.find((f) => f.briefType === "formatting_publishing")!;
      expect(formatting).toMatchObject({ book: "The Lighthouse Keeper", files: [{ name: "manuscript.txt" }] });

      const read = (await call("read_form_answers", { briefType: "formatting_publishing" })) as {
        lockedAway: string;
        answers: { untrusted: true; text: string };
      };
      expect(read.lockedAway).toBeTruthy();
      expect(read.answers.untrusted).toBe(true);
      expect(read.answers.text).toContain("Wide margins please.");
      expect(read.answers.text).toContain("(kept privately)");
      expect(read.answers.text).toContain(`file manuscript.txt (fileId ${formatting.files![0].fileId})`);
      for (const secret of ["trapdoor99", "hunter2-secret", "1980-05-01", email]) expect(read.answers.text).not.toContain(secret);
      await expect(call("read_form_answers", { briefType: "cover_design" })).resolves.toMatchObject({ received: false });
      await expect(call("read_form_answers", { briefType: "cover_design", book: "No Such Book" })).rejects.toMatchObject({
        status: 404,
      });

      // The upload is fetched from Drive the first time it is needed, then kept.
      const { fileId } = formatting.files![0];
      await expect(call("read_file", { fileId })).resolves.toMatchObject({ summary: { words: 5 } });
      expect(downloaded).toEqual(["drive-file-1"]);
      const [kept] = await db.select().from(clientFiles).where(eq(clientFiles.id, fileId));
      expect(kept.storageName).not.toBeNull();
      await removeStoredFile(kept.storageName!);
    }));
});

describe("checking the public listing", () => {
  const seen = (extra: Partial<ListingSeen> = {}): ListingSeen => ({
    found: true,
    url: "https://www.amazon.com/dp/B0ABCDEFGH",
    store: "Amazon.com",
    title: "The Lighthouse Keeper",
    subtitle: null,
    author: "A. Writer",
    contributors: [],
    formats: ["Kindle eBook"],
    prices: [{ format: "Kindle eBook", price: "$4.99" }],
    pages: 220,
    published: "March 1, 2027",
    publisher: "Independently published",
    isbns: [],
    asin: "B0ABCDEFGH",
    rating: 4.5,
    reviews: 12,
    coverSeen: "A lighthouse at dusk.",
    coverImageUrl: null,
    notes: [],
    ...extra,
  });

  it("compares only what both sides have", () => {
    const expected = {
      title: "The Lighthouse Keeper",
      subtitle: null,
      author: "A. Writer",
      contributors: null,
      formats: ["eBook", "Paperback"],
      isbns: ["978-1-23456-789-7"],
      imprint: null,
      prices: { eBook: "$4.99", Paperback: null, Hardcover: null },
    };
    expect(discrepancies(expected, seen())).toEqual([
      { field: "formats", expected: "Paperback available", found: "not listed (shows Kindle eBook)" },
    ]);
    expect(discrepancies(expected, seen({ author: "A Writer", prices: [{ format: "eBook", price: "$5.99" }] }))).toEqual([
      { field: "formats", expected: "Paperback available", found: "not listed (shows Kindle eBook)" },
      { field: "eBook price", expected: "$4.99", found: "$5.99" },
    ]);
    expect(discrepancies(expected, seen({ found: false, title: "Something else" }))).toEqual([]);
  });

  it("looks the book up in the background and tells the PM once about what differs", () =>
    rolledBack(async (db) => {
      const { project, pm } = await addManagedProject(db, "The Lighthouse Keeper");
      const admin = await addStaff(db, "admin");
      for (const flow of AGENT_FLOWS) await setFlowSwitch(db, admin, flow, { enabled: true });
      await db.insert(bookDetails).values({ projectId: project.id, authorName: "A. Writer", formats: ["ebook", "paperback"] });
      const used: string[][] = [];
      const provider: AiProvider = {
        async generate({ tools = [] }) {
          used.push(tools);
          return { text: JSON.stringify(seen()), inputTokens: 1, outputTokens: 1, sources: [{ url: "https://www.amazon.com/dp/B0ABCDEFGH", title: null }] };
        },
      };
      const { services } = fakeServices({ ai: () => ({ provider, config: { enabled: true, analysisModel: "m", fastModel: "f" } }) });
      const { token } = await startSimulatedSession(db, admin, { projectId: project.id, flow: "all_in_one" }, { env });
      await callTool(db, { token, tool: "confirm_identity", input: {} }, { env });
      const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services });

      const result = (await call("look_up_listing", { asin: "b0abcdefgh" })) as {
        found: boolean;
        live: { untrusted: boolean };
        discrepancies: { field: string }[];
        sources: string[];
      };
      expect(result).toMatchObject({ found: true, live: { untrusted: true }, discrepancies: [{ field: "formats" }] });
      expect(result.sources).toEqual(["https://www.amazon.com/dp/B0ABCDEFGH"]);
      expect(used[0]).toEqual(["web_search", "read_pages"]);
      await call("look_up_listing");
      const cards = (await db.select().from(tasks).where(eq(tasks.projectId, project.id))).filter((t) =>
        t.title.startsWith("Public listing differs"),
      );
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ assigneeId: pm.id });
      expect(cards[0].description).toContain("Paperback available");
    }));

  it("fetches a store's cover only from the stores it trusts", async () => {
    expect(coverImageAllowed("https://m.media-amazon.com/images/I/81abc.jpg")).toBe("https://m.media-amazon.com/images/I/81abc.jpg");
    expect(coverImageAllowed("https://books.google.com/books/content?id=x&img=1")).not.toBeNull();
    expect(coverImageAllowed("http://m.media-amazon.com/images/I/81abc.jpg")).toBeNull();
    expect(coverImageAllowed("https://evil.example.com/m.media-amazon.com.jpg")).toBeNull();
    expect(coverImageAllowed("https://169.254.169.254/latest")).toBeNull();
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      return new Response(new Uint8Array([1, 2]), { headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    await expect(fetchCoverImage("https://evil.example.com/cover.jpg", fetcher)).resolves.toBeNull();
    expect(asked).toEqual([]);
    // Something that is not an image is not used.
    await expect(fetchCoverImage("https://m.media-amazon.com/images/I/81abc.jpg", fetcher)).resolves.toBeNull();
  });

  it("raises a different cover on the listing, and not the same one", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db, "The Lighthouse Keeper");
      const source: ListingSource = {
        lookUp: async () => ({ seen: seen({ coverImageUrl: "https://m.media-amazon.com/images/I/81abc.jpg" }), sources: [] }),
      };
      const raised: string[] = [];
      const run = (sameCover: "yes" | "no") =>
        lookUpListing(
          {
            db,
            projectId: project.id,
            now: new Date(),
            source,
            crossCheck: async () => null,
            raiseCard: async (title, description) => void raised.push(`${title}\n${description}`),
            checkCover: async (urls) => {
              expect(urls).toEqual(["https://m.media-amazon.com/images/I/81abc.jpg"]);
              return { sameCover, differences: sameCover === "no" ? ["The listing shows two boats"] : [], sentOn: "2026-12-10" };
            },
          },
          {},
        );
      const same = await run("yes");
      expect(same.discrepancies.map((d) => d.field)).not.toContain("cover");
      expect(raised).toEqual([]);
      const different = await run("no");
      expect(different.discrepancies).toContainEqual({
        field: "cover",
        expected: "the cover we sent on 2026-12-10",
        found: "The listing shows two boats",
      });
      expect(raised[0]).toContain("cover");
    }));
});

describe("a client ringing in (built, not connected)", () => {
  const on = { ...env, INBOUND_CALLS_ENABLED: "true" };

  it("answers the same fixed way while switched off, and writes nothing", () =>
    rolledBack(async (db) => {
      const { client } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await updateLead(db, admin, client.id, { phone: "+1 (202) 555-0177" });
      const before = (await db.select().from(agentSessions)).length;
      const answer = await answerInbound(db, { caller_id: "+12025550177" }, { env });
      expect(answer).toMatchObject({ type: "conversation_initiation_client_data", dynamic_variables: { inbound: "off" } });
      expect(answer.dynamic_variables).not.toHaveProperty(SESSION_TOKEN_VARIABLE);
      expect((await db.select().from(agentSessions)).length).toBe(before);
    }));

  it("binds a known caller to their book; a stranger gets nothing", () =>
    rolledBack(async (db) => {
      const { client, project } = await addManagedProject(db, "The Lighthouse Keeper");
      const admin = await addStaff(db, "admin");
      for (const flow of AGENT_FLOWS) await setFlowSwitch(db, admin, flow, { enabled: true });
      await updateLead(db, admin, client.id, { phone: "+1 (202) 555-0177", email: "writer@example.com" });

      const stranger = await answerInbound(db, { caller_id: "+12025550000" }, { env: on });
      expect(stranger.dynamic_variables).toMatchObject({ caller_known: "no" });
      expect(stranger.dynamic_variables).not.toHaveProperty(SESSION_TOKEN_VARIABLE);

      const known = await answerInbound(db, { caller_id: "+12025550177", called_number: "+12075550100" }, { env: on });
      expect(known.dynamic_variables).toMatchObject({ caller_known: "yes", book_title: "The Lighthouse Keeper" });
      const token = (known.dynamic_variables as Record<string, string>)[SESSION_TOKEN_VARIABLE];
      const [row] = await db.select().from(agentSessions).where(eq(agentSessions.projectId, project.id));
      expect(row).toMatchObject({ direction: "inbound", verification: "verified", callerNumber: "+12025550177", flow: "all_in_one" });

      // No code: the number on record is taken as the client.
      const { services } = fakeServices();
      const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services });
      await expect(call("get_status")).resolves.toHaveProperty("book");

      // A second book: the call can move onto it, but never onto another client's.
      const second = await addManagedProject(db, "Winter Orchard");
      await db.update(projects).set({ clientId: client.id }).where(eq(projects.id, second.project.id));
      await expect(call("choose_book", { book: "winter orchard" })).resolves.toMatchObject({ book: "Winter Orchard" });
      expect((await sessionRow(db, row.id)).projectId).toBe(second.project.id);
      await addManagedProject(db, "Someone Else's Book");
      await expect(call("choose_book", { book: "Someone Else's Book" })).rejects.toMatchObject({ status: 404 });
    }));
});

describe("reading the client's mail", () => {
  const withAttachment = (from: string) =>
    [
      "Authentication-Results: mx.google.com; dkim=pass; spf=pass; dmarc=pass",
      `From: Author <${from}>`,
      "Subject: Chapter three",
      "Message-ID: <chapter-three@example.com>",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/plain",
      "",
      "Here is chapter three, with the new ending.",
      "My password is hunter2 if you need it.",
      "--b1",
      'Content-Type: application/pdf; name="chapter3.pdf"',
      'Content-Disposition: attachment; filename="chapter3.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      "JVBERi0xLjQKJSBhIHRpbnkgdGVzdCBmaWxlCg==",
      "--b1--",
    ].join("\r\n");

  it("brings in new mail on request, keeps what came with it, and reads it back masked", () =>
    rolledBack(async (db) => {
      const { client, project } = await addManagedProject(db, "The Lighthouse Keeper");
      const admin = await addStaff(db, "admin");
      for (const flow of AGENT_FLOWS) await setFlowSwitch(db, admin, flow, { enabled: true });
      await updateLead(db, admin, client.id, { email: "writer@example.com" });
      const inbox = [withAttachment("writer@example.com")];
      const { services } = fakeServices({
        mailbox: () => ({
          address: "team@example.com",
          send: async () => {},
          fetchAfter: async (uid) =>
            inbox
              .map((raw, i) => ({ uid: i + 1, raw: new TextEncoder().encode(raw) }))
              .filter((m) => m.uid > (uid ?? 0)),
        }),
      });
      const { token } = await startSimulatedSession(db, admin, { projectId: project.id, flow: "all_in_one" }, { env });
      await callTool(db, { token, tool: "confirm_identity", input: {} }, { env });
      const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services });

      const listed = (await call("list_emails", { refresh: "yes" })) as {
        refreshed: boolean;
        emails: { emailId: string; subject: string; gist: string; heldBack?: string; attachments: { name: string }[] }[];
      };
      expect(listed.refreshed).toBe(true);
      expect(listed.emails).toHaveLength(1);
      const [mail] = listed.emails;
      expect(mail).toMatchObject({ subject: "Chapter three", direction: "from the client", answered: false });
      expect(mail.attachments).toMatchObject([{ name: "chapter3.pdf", read: false }]);
      expect(mail.heldBack).toContain("password");
      expect(mail.gist).toContain("new ending");
      expect(mail.gist).not.toContain("hunter2");

      const read = (await call("read_email", { emailId: mail.emailId })) as { content: { untrusted: true; text: string } };
      expect(read.content.untrusted).toBe(true);
      expect(read.content.text).toContain("Here is chapter three, with the new ending.");
      expect(read.content.text).toContain("[withheld:");
      expect(read.content.text).not.toContain("hunter2");

      // A reminder nobody wrote by hand is not an answer; a reply to it is.
      const [received] = await db.select().from(emails).where(eq(emails.id, mail.emailId));
      const sentLater = (minutes: number, extra: Partial<typeof emails.$inferInsert>) => ({
        state: "sent" as const,
        address: "writer@example.com",
        subject: "Re: Chapter three",
        body: "Thanks",
        messageId: `<${randomUUID()}@example.com>`,
        clientId: client.id,
        projectId: project.id,
        occurredAt: new Date(received.occurredAt.getTime() + minutes * 60_000),
        ...extra,
      });
      const answered = async () =>
        ((await call("list_emails")) as { emails: { emailId: string; answered?: boolean }[] }).emails.find(
          (e) => e.emailId === mail.emailId,
        )?.answered;
      await db.insert(emails).values(sentLater(5, { automatic: true }));
      expect(await answered()).toBe(false);
      await db.insert(emails).values(sentLater(10, { automatic: true, inReplyTo: received.messageId }));
      expect(await answered()).toBe(true);

      // Another client's call cannot reach it.
      const other = await addManagedProject(db, "Someone Else's Book");
      const theirs = await startSimulatedSession(db, admin, { projectId: other.project.id, flow: "all_in_one" }, { env });
      await callTool(db, { token: theirs.token, tool: "confirm_identity", input: {} }, { env });
      await expect(
        callTool(db, { token: theirs.token, tool: "read_email", input: { emailId: mail.emailId } }, { env, services }),
      ).rejects.toMatchObject({ status: 404 });

      const kept = await db.select().from(clientFiles).where(eq(clientFiles.clientId, client.id));
      expect(kept).toMatchObject([{ source: "email", name: "chapter3.pdf", contentType: "application/pdf" }]);
      for (const file of kept) if (file.storageName) await removeStoredFile(file.storageName);
    }));
});

describe("versions we sent", () => {
  it("knows a Drive link from a direct file link", () => {
    expect(driveIdIn("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing")).toBe("1AbCdEfGhIjKlMn");
    expect(driveIdIn("https://docs.google.com/document/d/1AbCdEfGhIjKlMn/edit")).toBe("1AbCdEfGhIjKlMn");
    expect(driveIdIn("https://drive.google.com/open?id=1AbCdEfGhIjKlMn")).toBe("1AbCdEfGhIjKlMn");
    expect(driveIdIn("https://example.com/file/d/1AbCdEfGhIjKlMn")).toBeNull();
    expect(directFileIn("https://files.example.com/covers/front%20v2.png")).toEqual({
      url: "https://files.example.com/covers/front%20v2.png",
      name: "front v2.png",
    });
    expect(directFileIn("https://www.dropbox.com/scl/fo/abc")).toBeNull();
    expect(directFileIn("http://files.example.com/front.png")).toBeNull();
  });

  it("lists only versions sent to the client, once, under that client", () =>
    rolledBack(async (db) => {
      const { pm, client, project } = await addManagedProject(db, "The Lighthouse Keeper");
      const work = async (title: string, fileUrl: string, sent: boolean) => {
        const [task] = await db
          .insert(tasks)
          .values({ projectId: project.id, title, assigneeId: pm.id, priority: "medium", estimatedHours: 1, clientType: "cover", version: 1 })
          .returning();
        const [version] = await db.insert(taskVersions).values({ taskId: task.id, number: 1, fileUrl }).returning();
        await db.insert(versionEvents).values({ versionId: version.id, kind: "submitted", actorId: pm.id });
        if (sent) await db.insert(versionEvents).values({ versionId: version.id, kind: "sent_to_client", actorId: pm.id });
        return version;
      };
      const fromDrive = await work("Cover design", "https://drive.google.com/file/d/1CoverFileIdXyz/view", true);
      const direct = await work("Back cover", "https://files.example.com/back.png", true);
      await work("Internal draft", "https://drive.google.com/file/d/1DraftFileIdXyz/view", false);
      await work("A web page", "https://example.com/gallery", true);

      const asked: string[] = [];
      const forms = {
        download: async (id: string) => {
          asked.push(id);
          return { bytes: new TextEncoder().encode("cover bytes"), mimeType: "image/png", name: "front.png" };
        },
      } as unknown as FormSource;
      const fetcher = (async () =>
        new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } })) as unknown as typeof fetch;
      const skip = new Set<string>();
      expect(await registerSentVersions(db, { forms, fetcher, skip })).toBe(2);
      expect(asked).toEqual(["1CoverFileIdXyz"]);
      expect(skip).toEqual(new Set(["https://example.com/gallery"]));
      // Nothing is listed twice.
      expect(await registerSentVersions(db, { forms, fetcher, skip })).toBe(0);

      const listed = await db.select().from(clientFiles).where(eq(clientFiles.source, "version"));
      expect(listed.map((f) => [f.name, f.sourceRef, f.clientId]).sort()).toEqual(
        [
          ["Back cover, version 1.png", direct.id, client.id],
          ["Cover design, version 1.png", fromDrive.id, client.id],
        ].sort(),
      );
      for (const file of listed) if (file.storageName) await removeStoredFile(file.storageName);
    }));

  it("takes the file attached to the card while a version without a link was made", () =>
    rolledBack(async (db) => {
      const { pm, client, project } = await addManagedProject(db, "The Lighthouse Keeper");
      const [task] = await db
        .insert(tasks)
        .values({ projectId: project.id, title: "Cover", assigneeId: pm.id, priority: "medium", estimatedHours: 1, clientType: "cover", version: 2 })
        .returning();
      const hour = 3_600_000;
      const start = Date.now() - 10 * hour;
      const at = (h: number) => new Date(start + h * hour);
      const attach = async (name: string, h: number, extra: Partial<typeof attachments.$inferInsert> = {}) => {
        const storageName = await storeFile(new TextEncoder().encode(name));
        await db.insert(attachments).values({ taskId: task.id, uploadedById: pm.id, name, contentType: "image/jpeg", sizeBytes: name.length, storageName, createdAt: at(h), ...extra });
        return storageName;
      };
      const stored = [await attach("first concept.jpg", 1)];
      const [v1] = await db.insert(taskVersions).values({ taskId: task.id, number: 1, createdAt: at(0) }).returning();
      await db.insert(versionEvents).values({ versionId: v1.id, kind: "sent_to_client", actorId: pm.id, createdAt: at(2) });
      // Version 2 is sent with nothing new attached, so nothing is listed for it.
      const [v2] = await db.insert(taskVersions).values({ taskId: task.id, number: 2, createdAt: at(3) }).returning();
      await db.insert(versionEvents).values({ versionId: v2.id, kind: "sent_to_client", actorId: pm.id, createdAt: at(4) });
      // Attached later, or to a comment: never counted.
      stored.push(await attach("after sending.jpg", 5));

      const skip = new Set<string>();
      expect(await registerSentVersions(db, { forms: null, skip })).toBe(1);
      expect(skip).toEqual(new Set([`attachment:${v2.id}`]));
      const listed = await db.select().from(clientFiles).where(eq(clientFiles.source, "version"));
      expect(listed).toMatchObject([
        { name: "Cover, version 1.jpg", sourceRef: v1.id, clientId: client.id, contentType: "image/jpeg", receivedAt: at(2) },
      ]);
      for (const file of listed) if (file.storageName) await removeStoredFile(file.storageName);
      for (const name of stored) await removeStoredFile(name);
    }));

  it("still lists a Drive version it cannot open, saying why", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db, "The Lighthouse Keeper");
      const [task] = await db
        .insert(tasks)
        .values({ projectId: project.id, title: "Cover design", assigneeId: pm.id, priority: "medium", estimatedHours: 1, clientType: "cover", version: 1 })
        .returning();
      const [version] = await db
        .insert(taskVersions)
        .values({ taskId: task.id, number: 1, fileUrl: "https://drive.google.com/file/d/1NotSharedYetAbc/view" })
        .returning();
      await db.insert(versionEvents).values({ versionId: version.id, kind: "sent_to_client", actorId: pm.id });
      const forms = {
        download: async () => {
          throw new Error("That file can't be reached. Its folder may not be shared with us yet");
        },
      } as unknown as FormSource;
      expect(await registerSentVersions(db, { forms })).toBe(1);
      const [listed] = await db.select().from(clientFiles).where(eq(clientFiles.sourceRef, version.id));
      expect(listed).toMatchObject({ source: "version", driveFileId: "1NotSharedYetAbc", storageName: null });
      expect(listed.error).toContain("not be shared");
    }));
});

describe("background work", () => {
  const quick: JobRunner = async ({ job }) => ({ echoed: job.input.word });
  const slow: JobRunner = async ({ job }) => {
    await new Promise((done) => setTimeout(done, 150));
    return { echoed: job.input.word };
  };

  it("answers at once when it is quick, and hands back a job to check when it is not", () =>
    rolledBack(async (db) => {
      const { call, services, client, sessionId } = await phoneCall(db);
      const done = await startJob(
        db,
        services,
        { sessionId, clientId: client.id, kind: "inspect_file", input: { word: "hello" } },
        { runners: { inspect_file: quick } },
      );
      expect(done).toMatchObject({ state: "done", result: { echoed: "hello" } });

      let finishing: Promise<unknown> = Promise.resolve();
      const waiting = await startJob(
        db,
        { ...services, keepAlive: (work) => void (finishing = work) },
        { sessionId, clientId: client.id, kind: "inspect_file", input: { word: "later" } },
        { runners: { inspect_file: slow }, waitMs: 10 },
      );
      expect(waiting).toMatchObject({ state: "running", meanwhile: expect.any(String) as unknown });
      await finishing;

      // The call checks on it later.
      await expect(call("check_job", { jobId: waiting.jobId })).resolves.toMatchObject({
        state: "done",
        result: { echoed: "later" },
      });
    }));

  it("shows a call only its own client's jobs", () =>
    rolledBack(async (db) => {
      const { call, sessionId } = await phoneCall(db);
      await db.update(agentSessions).set({ verification: "verified" }).where(eq(agentSessions.id, sessionId));
      const other = await addManagedProject(db, "Somebody else's book");
      const theirs = await queueJob(db, { sessionId: null, clientId: other.client.id, kind: "inspect_file", input: {} });
      await expect(call("check_job", { jobId: theirs.id })).rejects.toMatchObject({ status: 404 });
      await expect(call("check_job", { jobId: "not-an-id" })).rejects.toMatchObject({ status: 404 });
    }));

  it("passes on only our own sentences when something goes wrong", () =>
    rolledBack(async (db) => {
      const { services, client, sessionId } = await phoneCall(db);
      const start = (runner: JobRunner) =>
        startJob(db, services, { sessionId, clientId: client.id, kind: "inspect_file", input: {} }, { runners: { inspect_file: runner } });
      await expect(
        start(async () => {
          throw new Error("connect ECONNREFUSED 10.0.0.1 with a secret in it");
        }),
      ).resolves.toMatchObject({ state: "failed", error: "That could not be finished" });
      await expect(
        start(async () => {
          throw new AppError(409, "That file is too big to read on a call");
        }),
      ).resolves.toMatchObject({ state: "failed", error: "That file is too big to read on a call" });
      await expect(start(undefined as unknown as JobRunner)).resolves.toMatchObject({ state: "failed" });
    }));

  it("is picked up by the worker when left behind, and given up when too old", () =>
    rolledBack(async (db) => {
      const { services, client } = await phoneCall(db);
      const now = new Date();
      const at = (secondsAgo: number) => new Date(now.getTime() - secondsAgo * 1000);
      const left = await queueJob(db, { sessionId: null, clientId: client.id, kind: "inspect_file", input: { word: "left" } }, at(30));
      const fresh = await queueJob(db, { sessionId: null, clientId: client.id, kind: "inspect_file", input: {} }, at(1));
      const old = await queueJob(db, { sessionId: null, clientId: client.id, kind: "inspect_file", input: {} }, at(20 * 60));
      const died = await queueJob(db, { sessionId: null, clientId: client.id, kind: "inspect_file", input: { word: "again" } }, at(5 * 60));
      await db
        .update(agentJobs)
        .set({ state: "running", startedAt: at(4 * 60), attempts: 1 })
        .where(eq(agentJobs.id, died.id));

      const swept = await sweepJobs(db, services, { now, runners: { inspect_file: quick } });
      expect(swept).toMatchObject({ expired: 1, retried: 1 });
      const state = async (id: string) =>
        (await db.select().from(agentJobs).where(and(eq(agentJobs.id, id))))[0];
      expect(await state(left.id)).toMatchObject({ state: "done", result: { echoed: "left" } });
      expect((await state(fresh.id)).state).toBe("queued");
      expect((await state(old.id)).state).toBe("expired");
      // Restarted, and as it was left more than fifteen seconds ago, run again in the same sweep.
      expect(await state(died.id)).toMatchObject({ state: "done", attempts: 2 });
    }));
});

describe("masking what June reads", () => {
  it("hides only the sentence that carries a secret, and says what kind it was", () => {
    const { text, withheld } = redactText(
      "Hi Nick! The cover looks lovely. My password is Rosebud#22 if you need it.\nCan we talk on Friday?",
    );
    expect(text).toBe("Hi Nick! The cover looks lovely. [withheld: a password or login]\nCan we talk on Friday?");
    expect(withheld).toEqual(["credential"]);
    expect(redactText("Nothing private here.")).toEqual({ text: "Nothing private here.", withheld: [] });
  });
});

type Remembered = {
  book: { title: string };
  rules: { needsPerson: boolean };
  guidance?: string;
  sinceLastCall: Record<string, unknown>;
  firstTopic: { id: string; about: string } | null;
  plans: Record<string, unknown>[];
};
type History = {
  touchpoints: { channel: string; by: string; about: string }[];
  commitments: { what: string; source: string; status: string }[];
  openRequests: { id: string; kind: string; about: string; status: string }[];
};
type Next = { topic: { id: string; about: string } | null; left: number; readyFirst?: unknown[] };

describe("what June remembers", () => {
  it("knows it is the first call, then what changed since the last one and what was promised", () =>
    rolledBack(async (db) => {
      const first = await phoneCall(db);
      const status = (await first.call("get_status")) as Record<string, unknown>;
      expect(status.sinceLastCall).toEqual({ firstCall: true });
      expect(status.books).toEqual([{ title: "The Lighthouse Keeper", stage: expect.any(String) as unknown, thisCall: true }]);

      // The first call asks for a callback, writes its digest, and ends.
      await first.call("schedule_callback", { about: "their trim size" });
      await first.call("close_call", { summary: "Asked about trim size." });
      const lastWeek = new Date(Date.now() - 7 * 86_400_000);
      await db
        .update(agentSessions)
        .set({
          endedAt: lastWeek,
          digest: {
            summary: "The client asked about trim sizes.",
            topics: ["trim size"],
            confirmed: ["Prefers email"],
            weSaidWeWould: ["Ask the PM about trim size"],
            openQuestions: [],
            mood: "positive",
          },
        })
        .where(eq(agentSessions.id, first.sessionId));
      // A call that dropped as it connected since then does not count as a call.
      const dropped = await startPhoneSession(db, first.admin, { projectId: first.project.id, flow: "all_in_one" }, "+12025550199", { env });
      await db.update(agentSessions).set({ endedAt: new Date(Date.now() - 3 * 86_400_000), endReason: "stopped" }).where(eq(agentSessions.id, dropped.sessionId));

      // Since then: an email from the client, and news on the book.
      await db.insert(emails).values({
        state: "received",
        address: "writer@example.com",
        subject: "Chapter 3 changes",
        body: "Here are my notes.",
        messageId: "<since@example.com>",
        clientId: first.client.id,
        projectId: first.project.id,
        occurredAt: new Date(Date.now() - 86_400_000),
      });
      await db.insert(timelineEntries).values({
        projectId: first.project.id,
        occurredAt: new Date(Date.now() - 2 * 86_400_000),
        recordedByType: "system",
        kind: "record_change",
        summary: "The editorial review started",
        clientSafe: true,
      });

      const { token } = await startPhoneSession(db, first.admin, { projectId: first.project.id, flow: "all_in_one" }, "+12025550199", { env });
      const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services: first.services });
      const opened = (await call("confirm_identity")) as { status: Remembered };
      expect(opened.status.sinceLastCall).toMatchObject({
        firstCall: false,
        daysAgo: 7,
        emailsFromClient: ["Chapter 3 changes"],
        updates: expect.arrayContaining([expect.objectContaining({ what: "The editorial review started" })]) as unknown,
      });
      // What a plan includes is the PM's to say.
      for (const plan of opened.status.plans) expect(plan).not.toHaveProperty("included");

      const history = (await call("get_history")) as History;
      expect(history.commitments).toEqual(expect.arrayContaining([expect.objectContaining({ what: "Ask the PM about trim size", source: "call" })]));
      expect(history.openRequests).toEqual([expect.objectContaining({ kind: "callback", about: "their trim size", status: "open" })]);
      expect(history.touchpoints).toEqual(expect.arrayContaining([expect.objectContaining({ channel: "email_in", by: "client" })]));

      // One topic at a time: each is marked covered when the next is asked for, and never comes back.
      const seen: string[] = [];
      let next = (await call("get_next_topic")) as Next;
      while (next.topic) {
        expect(seen).not.toContain(next.topic.id);
        seen.push(next.topic.id);
        next = (await call("get_next_topic")) as Next;
      }
      expect(seen.some((id) => id.startsWith("unanswered_email:"))).toBe(true);
      expect(seen.some((id) => id.startsWith("client_request:"))).toBe(true);
      expect(next.left).toBe(0);
    }));

  it("leaves out a request something since may have settled, and a team card", () =>
    rolledBack(async (db) => {
      const first = await phoneCall(db);
      await first.call("log_open_question", { question: "Can the spine be wider?", forClient: "Whether your spine can be wider" });
      await first.call("close_call", { summary: "One question." });
      // A card for the team about the call, never the client's own request.
      await db.insert(tasks).values({ projectId: first.project.id, title: "Check the welcome call", agentSessionId: first.sessionId, agentOrigin: "team", priority: "high", estimatedHours: 0.5, assigneeId: first.pm.id, dueDate: "2026-12-15" });
      await db.insert(emails).values({
        state: "sent",
        address: "writer@example.com",
        subject: "About your spine",
        messageId: "<reply@example.com>",
        clientId: first.client.id,
        projectId: first.project.id,
        occurredAt: new Date(Date.now() + 1000),
      });
      const { token } = await startPhoneSession(db, first.admin, { projectId: first.project.id, flow: "all_in_one" }, "+12025550199", { env });
      const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services: first.services });
      await call("confirm_identity");
      const history = (await call("get_history")) as History;
      expect(history.openRequests).toEqual([
        expect.objectContaining({ about: "Whether your spine can be wider", status: "may_be_settled" }),
      ]);
      const topics: string[] = [];
      for (let next = (await call("get_next_topic")) as Next; next.topic; next = (await call("get_next_topic")) as Next) topics.push(next.topic.about);
      expect(topics.join(" ")).not.toMatch(/spine|welcome call/i);
    }));

  it("still knows the whole picture when the account needs a person, and is told so", () =>
    rolledBack(async (db) => {
      const { call, pm, project } = await phoneCall(db);
      await raiseConcern(db, pm, project.id, { summary: "Unhappy about delays", severity: "major" });
      const status = (await call("get_status")) as Remembered;
      expect(status.book.title).toBe("The Lighthouse Keeper");
      expect(status.rules.needsPerson).toBe(true);
      expect(status.guidance).toContain("offer a call from the team");
      expect(status.firstTopic?.id).toBe("needs_person:account");
    }));

  it("writes a masked digest of the call for next time", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const { createSession } = await import("../src/server/agent/sessions");
      const { session } = await createSession(db, { projectId: project.id, flow: "all_in_one", mode: "phone", verification: "verified" });
      await db
        .update(agentSessions)
        .set({
          endedAt: new Date(),
          endReason: "completed",
          transcript: [
            { speaker: "agent", text: "How are you?" },
            { speaker: "caller", text: "Good. Please use email." },
          ],
        })
        .where(eq(agentSessions.id, session.id));
      const provider: AiProvider = {
        generate: async () => ({
          text: JSON.stringify({
            notes: [],
            checks: [],
            digest: {
              summary: "The client asked for email. Their login is abc123 they said.",
              topics: ["contact"],
              confirmed: ["Email is best"],
              weSaidWeWould: ["Send the cover by Friday"],
              openQuestions: [],
              mood: "positive",
            },
          }),
          inputTokens: 1,
          outputTokens: 1,
        }),
      };
      const config = { enabled: true, analysisModel: "test", fastModel: "test" };
      await expect(afterCall(db, provider, config, session.id)).resolves.toMatchObject({ status: "done" });
      const [row] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id));
      expect(row.digest).toMatchObject({
        summary: "The client asked for email. [withheld: a password or login]",
        weSaidWeWould: ["Send the cover by Friday"],
      });
    }));
});

describe("word from ElevenLabs that a call ended", () => {
  const secret = "w".repeat(32);
  const sign = (body: string, at = Math.floor(Date.now() / 1000)) =>
    `t=${at},v0=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;

  it("is believed only when signed with our secret, recently", () => {
    const body = '{"type":"post_call_transcription"}';
    const signedEnv = { ELEVENLABS_WEBHOOK_SECRET: secret };
    expect(signatureMatches(sign(body), body, signedEnv)).toBe(true);
    expect(signatureMatches(sign(body), `${body} `, signedEnv)).toBe(false);
    expect(signatureMatches(sign(body, Math.floor(Date.now() / 1000) - 3600), body, signedEnv)).toBe(false);
    expect(signatureMatches(null, body, signedEnv)).toBe(false);
    expect(signatureMatches(sign(body), body, {})).toBe(false);
  });

  it("keeps the transcript of our own calls only", () =>
    rolledBack(async (db) => {
      const { sessionId } = await phoneCall(db);
      await db.update(agentSessions).set({ platformConversationId: "conv_ours_1" }).where(eq(agentSessions.id, sessionId));
      const message = (conversation: string) =>
        JSON.stringify({
          type: "post_call_transcription",
          data: {
            conversation_id: conversation,
            transcript: [
              { role: "agent", message: "Hi, this is June." },
              { role: "user", message: "Hello! My password is hunter2." },
              { role: "agent", message: null },
            ],
            analysis: { evaluation_criteria_results: {} },
          },
        });
      await expect(receivePostCall(db, message("conv_someone_else"))).resolves.toEqual({ taken: false, why: "not one of ours" });
      await expect(receivePostCall(db, message("conv_ours_1"))).resolves.toEqual({ taken: true });
      const row = await sessionRow(db, sessionId);
      expect(row.transcript?.map((l) => l.speaker)).toEqual(["agent", "caller"]);
      expect(JSON.stringify(row.transcript)).not.toContain("hunter2");
    }));
});

describe("feedback across calls", () => {
  it("adds to feedback on the same work still waiting from an earlier call, instead of filing it twice", () =>
    rolledBack(async (db) => {
      const first = await phoneCall(db);
      const { readyForWelcome } = await import("./helpers");
      await readyForWelcome(db, first.pm, first.project.id);
      const title = "Cover";
      await first.call("capture_revision_feedback", { work: title, feedback: "A warmer colour" });
      await first.call("close_call", { summary: "Feedback." });
      const { token } = await startPhoneSession(db, first.admin, { projectId: first.project.id, flow: "all_in_one" }, "+12025550199", { env });
      const call = (tool: string, input: unknown = {}) => callTool(db, { token, tool, input }, { env, services: first.services });
      await call("confirm_identity");
      await expect(call("capture_revision_feedback", { work: title, feedback: "And a bigger title" })).resolves.toMatchObject({
        addedToEarlierFeedback: expect.any(String) as unknown,
      });
      const { agentProposals } = await import("../src/db/schema");
      const waiting = await db.select().from(agentProposals).where(eq(agentProposals.projectId, first.project.id));
      const feedback = waiting.filter((p) => p.payload.kind === "revision_feedback");
      expect(feedback).toHaveLength(1);
      expect(feedback[0].payload).toMatchObject({ feedback: expect.stringContaining("And a bigger title") as unknown });
    }));
});
