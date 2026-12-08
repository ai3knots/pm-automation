// What is made of a Google Form submission, and who may see the locked parts.
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { briefs, clients, formResponses, formSecrets, timelineEntries } from "../src/db/schema";
import type { BriefType } from "../src/lib/intake";
import { holdsSecret } from "../src/lib/screen";
import { briefAnswers } from "../src/server/forms/answers";
import type { FormQuestion, FormReply } from "../src/server/forms/google";
import { formLink, listFormResponses, openPrivate, placeResponse, takeReply } from "../src/server/forms";
import { unseal } from "../src/server/forms/vault";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const env = { SECRETS_KEY: Buffer.alloc(32, 7).toString("base64") };

/** A submission, from question titles. "Page/Title" puts a question on a page. */
function submission(answers: Record<string, string | string[]>) {
  const questions: FormQuestion[] = [];
  const reply: FormReply = { id: randomUUID(), submittedAt: new Date(), email: null, answers: {} };
  Object.entries(answers).forEach(([key, value], index) => {
    const [title, page = ""] = key.split("@");
    questions.push({ id: String(index), title, page });
    reply.answers[String(index)] = [value].flat();
  });
  return { questions, reply };
}

const cover = (email: string) => ({
  "Name of the Author": "A. Writer",
  "Email Address": email,
  "What is the Genre of the book?": ["Non-Fiction"],
  "Do you have an ISBN Number? Or do you need one?": "I need one",
  "Book Trim Size": ['6" × 9"'],
  "Explain your book cover concept that you would like us to follow?": "An orchard at dawn",
  "What is your book about?": "A year in an orchard. My character loses a passport on her birthday.",
  "Keywords that define your book (7 Keywords in total)": "apples, seasons, orchard",
  "Select one of the style categories that you want us to follow for your book cover": "Woodcut",
});

const secretAnswers = {
  "Email Address@Author / Publisher Information": "kdp@example.com",
  "Password@Author / Publisher Information": "hunter2-secret",
  "Date of birth (DD-MM-YYYY)@Account Creation Details": "1980-05-01",
  "Address Line 1@Account Creation Details": "12 Elm Row",
};
const SECRETS = ["hunter2-secret", "1980-05-01", "12 Elm Row", "kdp@example.com"];

async function projectWithEmail(db: Db) {
  const made = await addManagedProject(db);
  const email = `${randomUUID()}@example.com`;
  await db.update(clients).set({ email }).where(eq(clients.id, made.project.clientId));
  return { ...made, email };
}

const briefOf = async (db: Db, projectId: string, type: BriefType) =>
  (await db.select().from(briefs).where(and(eq(briefs.projectId, projectId), eq(briefs.type, type))))[0];

describe("filing a submission", () => {
  it("fills the brief and marks it submitted when nothing required is missing, once", () =>
    rolledBack(async (db) => {
      const { project, email } = await projectWithEmail(db);
      const { questions, reply } = submission(cover(email.toUpperCase()));
      const taken = await takeReply(db, "cover_design", questions, reply, env);
      expect(taken).toMatchObject({ projectId: project.id, filed: { missing: [], unread: [] } });
      expect(await briefOf(db, project.id, "cover_design")).toMatchObject({
        status: "submitted",
        answers: {
          category: "non_fiction",
          trimSizes: ["6x9"],
          keywords: ["apples", "seasons", "orchard"],
          styleCategory: "other",
          styleOther: "Woodcut",
        },
      });
      // A story that mentions a passport is not a secret.
      expect(await db.select().from(formSecrets)).toEqual([]);
      expect(await takeReply(db, "cover_design", questions, reply, env)).toBeNull();
    }));

  it("says what is still missing, and what it could not read rather than guessing", () =>
    rolledBack(async (db) => {
      const { project, email } = await projectWithEmail(db);
      const { questions, reply } = submission({
        "Name of the Author?": "A. Writer",
        "Email Address": email,
        "What is the word count of your book?": "50,000 to 60,000",
        "What type of editing and proofreading services are you looking for?": "line editing and a proofread",
      });
      const taken = await takeReply(db, "editing_proofreading", questions, reply, env);
      expect(taken?.filed?.unread).toEqual(["Word count"]);
      expect(taken?.filed?.missing).toContain("Word count");
      expect(await briefOf(db, project.id, "editing_proofreading")).toMatchObject({
        status: "needs_information",
        answers: { serviceTypes: ["line", "proofreading"] },
      });
      expect(briefAnswers("editing_proofreading", [{ question: "What is the word count", values: ["about 60k"] }]))
        .toMatchObject({ answers: { wordCount: 60000 } });
    }));

  it("holds a submission it cannot place until someone places it", () =>
    rolledBack(async (db) => {
      const { project } = await projectWithEmail(db);
      const { questions, reply } = submission(cover("mistyped@example.com"));
      const taken = await takeReply(db, "cover_design", questions, reply, env);
      expect(taken).toMatchObject({ projectId: null, filed: null });
      expect((await placeResponse(db, taken!.id, project.id)).missing).toEqual([]);
      await expect(placeResponse(db, taken!.id, project.id)).rejects.toMatchObject({ status: 409 });
    }));
});

describe("logins and personal details", () => {
  it("are stored only encrypted, and never on the brief or the timeline", () =>
    rolledBack(async (db) => {
      const { project, email } = await projectWithEmail(db);
      const { questions, reply } = submission({
        "Email Address": email,
        "Any Additional Instructions": "My password is trapdoor99",
        ...secretAnswers,
      });
      await takeReply(db, "formatting_publishing", questions, reply, env);
      const stored = JSON.stringify([
        await db.select().from(formResponses),
        await db.select().from(formSecrets),
        await db.select().from(briefs),
        await db.select().from(timelineEntries),
      ]);
      for (const secret of [...SECRETS, "trapdoor99"]) expect(stored).not.toContain(secret);
      expect(await briefOf(db, project.id, "formatting_publishing")).toMatchObject({
        answers: { hasPublishingAccount: true, contactEmail: email },
      });
      const [row] = await db.select().from(formSecrets);
      expect(() => unseal(row.sealed, randomUUID(), env)).toThrow();
      expect(() => unseal(row.sealed, row.formResponseId, { SECRETS_KEY: Buffer.alloc(32, 8).toString("base64") })).toThrow();
    }));

  it("open only for the project manager or an admin, and each viewing is recorded", () =>
    rolledBack(async (db) => {
      const { project, email, pm } = await projectWithEmail(db);
      const seller = await addStaff(db, "upseller");
      const admin = await addStaff(db, "ceo");
      const { questions, reply } = submission({ "Email Address": email, ...secretAnswers });
      await takeReply(db, "formatting_publishing", questions, reply, env);
      const [listed] = await listFormResponses(db, seller, project.id);
      expect(listed.canOpen).toBe(false);
      expect(JSON.stringify(listed)).not.toContain("hunter2-secret");
      await expect(openPrivate(db, seller, project.id, listed.id, env)).rejects.toMatchObject({ status: 403 });
      for (const viewer of [pm, admin]) {
        const { answers } = await openPrivate(db, viewer, project.id, listed.id, env);
        expect(answers).toContainEqual({ question: "Password", values: ["hunter2-secret"] });
      }
      const views = (await db.select().from(timelineEntries).where(eq(timelineEntries.projectId, project.id)))
        .filter((e) => e.summary.endsWith("private details viewed"));
      expect(views.map((e) => e.recordedByStaffId).sort()).toEqual([pm.id, admin.id].sort());
    }));

  it("are recognised when written out, and client links carry the address", () => {
    expect(holdsSecret("Password: orchard1")).toBe(true);
    expect(holdsSecret("The hero forgets the password and a passport")).toBe(false);
    for (const sample of ["client%40example.invalid", "client@example.invalid"]) {
      const env = { GOOGLE_FORM_COVER_LINK: `https://forms.test/v?entry.1=${sample}` };
      expect(formLink("cover_design", "a+b@example.com", env)).toBe(
        "https://forms.test/v?entry.1=a%2Bb%40example.com",
      );
    }
  });
});
