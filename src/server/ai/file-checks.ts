// Finished work is opened and checked before the PM sends it: first by plain checks that need
// no AI (../../lib/file-checks.ts), then by the AI, against what the client asked for in their
// form and the changes asked for on the card. A problem becomes one ordinary comment on the
// card; when all is well nothing is said. It is advice: it moves no card, holds nothing back
// and tells neither the client nor June.
import { createHash } from "node:crypto";

import { and, asc, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";

import type { Db } from "../../db/client";
import { attachments, briefs, clientFiles, comments, fileChecks, projects, tasks } from "../../db/schema";
import { extensionOf } from "../../lib/attachments";
import { briefRows, CARD_BRIEF } from "../../lib/card-brief";
import { type CommentDoc, plainText } from "../../lib/comment-doc";
import type { CommentSource } from "../../lib/comment-sources";
import type { ClientWorkType } from "../../lib/domain";
import {
  type CheckPoint,
  coverPoints,
  formatPoints,
  inchesOf,
  manuscriptPoints,
  point,
  problemsIn,
  spelledPoint,
} from "../../lib/file-checks";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { redactText, screenText } from "../../lib/screen";
import { diffText, sharedPart, wordsOf } from "../../lib/text-diff";
import type { AgentServices } from "../agent/services";
import { addAiComment } from "../comments";
import type { DocumentText } from "../files/documents";
import {
  ask,
  bytesOf,
  differenceLines,
  hashOf,
  markupLines,
  type Material,
  materialOf,
  type ReadableFile,
  STAFF_RULES,
  textOf,
  type Use,
} from "../files/inspect";
import { repeatedFiles } from "../repeated-files";
import { autonomyAllowed, getMaster, getModes, isHandsOff, logAiAction } from "./autopilot";

type Card = typeof tasks.$inferSelect;
type CardFile = typeof attachments.$inferSelect;
type Check = typeof fileChecks.$inferSelect;
type Answers = Record<string, unknown>;

/** Publishing is done in the stores, so it has no file to check. */
const PICTURES: ClientWorkType[] = ["cover", "illustrations"];
const EDITED: ClientWorkType[] = ["manuscript", "editorial_review", "proofreading"];
const CHECKED: ClientWorkType[] = [...PICTURES, ...EDITED, "formatting"];

const PICTURE_TYPES = ["png", "jpg", "jpeg", "webp", "gif", "tif", "tiff"];
const TEXT_TYPES = ["docx", "epub", "txt"];
/** A file is left for a minute, as others are often added right after it. */
const SETTLE_MS = 60_000;
/** Files one person adds this close together are one version. */
const TOGETHER_MS = 10 * 60_000;
const RETRY_AFTER_MS = 60 * 60_000;
const MAX_TRIES = 3;
const MAX_ASKS = 8;
const WHOLE_TEXT = 600_000;

const mask = (text: string) => redactText(text).text;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const flat = (text: string) => wordsOf(text).join(" ").toLowerCase();

/** The files of the newest version, newest last, and those before it. */
export function newestVersion<T extends Pick<CardFile, "id" | "commentId" | "uploadedById" | "createdAt">>(files: T[]) {
  const newest = files.at(-1);
  if (!newest) return { version: [], before: [] };
  const together = (f: T) => {
    if (f.id === newest.id) return true;
    // Files put up with two different comments are two versions, however close together.
    if (f.commentId !== null && newest.commentId !== null) return f.commentId === newest.commentId;
    return f.uploadedById === newest.uploadedById && newest.createdAt.getTime() - f.createdAt.getTime() <= TOGETHER_MS;
  };
  return { version: files.filter(together), before: files.filter((f) => !together(f)) };
}

type Ask = { id: string; text: string };

/** A comment without the names it calls on. */
function wordsIn(body: CommentDoc) {
  const strip = <T,>(node: T): T => {
    const { content } = node as { content?: { type: string }[] };
    return Array.isArray(content) ? { ...node, content: content.filter((c) => c.type !== "mention").map(strip) } : node;
  };
  return plainText(strip(body)).trim();
}

/** The last check of another version. One that only saw the old file again read nothing. */
const lastRead = (checks: Check[], attachmentId?: string) =>
  checks.find((c) => c.attachmentId !== attachmentId && !c.points.some((p) => p.key === "repeat"));

/** What people wrote on the card between the last version and this one, and what the last check found undone. */
async function asksFor(db: Db, card: Card, version: CardFile[], before: CardFile[], earlier: Check[]): Promise<Ask[]> {
  const until = version.at(-1)!.createdAt;
  // The old file put up again by mistake is no version: what was asked for before it still stands.
  const repeats = await repeatedFiles(before);
  const from = before.filter((f) => !repeats.has(f.id)).at(-1)?.createdAt ?? new Date(0);
  const undone = new Set((lastRead(earlier)?.points ?? []).filter((p) => p.verdict === "not_met").map((p) => p.key));
  const rows = await db
    .select()
    .from(comments)
    .where(and(eq(comments.taskId, card.id), isNull(comments.deletedAt)))
    .orderBy(desc(comments.createdAt));
  return rows
    .filter((c) => c.createdAt <= until && (c.createdAt > from || undone.has(`ask:${c.id}`)))
    // The AI's own comments count only when they pass on what the client said.
    .filter((c) => c.authorType === "staff" || c.sources?.some((s) => s.kind === "email" || s.kind === "call"))
    .slice(0, MAX_ASKS)
    .map((c) => ({ id: c.id, text: clip(mask(wordsIn(c.body)), 800) }))
    .filter((a) => a.text);
}

/** The manuscript this one should be a version of: what the client last saw, or else what they gave us. */
async function manuscriptBefore(db: Db, card: Card, clientId: string, before: CardFile[]) {
  const readable = (name: string) => TEXT_TYPES.includes(extensionOf(name));
  const seen = before.filter((f) => f.sentToClientAt && readable(f.name)).at(-1);
  if (seen) return { file: seen as ReadableFile, fromClient: false };
  if (card.clientType === "proofreading" || card.clientType === "formatting") {
    const approved = await db
      .select({ file: attachments })
      .from(attachments)
      .innerJoin(tasks, eq(attachments.taskId, tasks.id))
      .where(
        and(
          eq(tasks.projectId, card.projectId),
          ne(tasks.id, card.id),
          inArray(tasks.clientType, EDITED),
          isNotNull(attachments.sentToClientAt),
          isNull(attachments.removedAt),
        ),
      )
      .orderBy(desc(attachments.sentToClientAt));
    const last = approved.find((a) => readable(a.file.name));
    if (last) return { file: last.file as ReadableFile, fromClient: false };
  }
  const theirs = await db
    .select()
    .from(clientFiles)
    .where(
      and(eq(clientFiles.clientId, clientId), eq(clientFiles.projectId, card.projectId), ne(clientFiles.source, "version")),
    )
    .orderBy(desc(clientFiles.receivedAt));
  const manuscript = theirs.find((f) => readable(f.name));
  return manuscript ? { file: manuscript as ReadableFile, fromClient: true } : null;
}

type Opened = { file: CardFile; bytes: Uint8Array; text: DocumentText | null };
type Work = {
  card: Card;
  bookTitle: string;
  version: CardFile[];
  before: CardFile[];
  answers: Answers;
  asks: Ask[];
  earlier: Check[];
};

async function open(use: Use, file: CardFile): Promise<Opened | null> {
  try {
    const bytes = await bytesOf(use.db, file, use.services);
    if (PICTURE_TYPES.includes(extensionOf(file.name))) await sharp(bytes).metadata();
    return { file, bytes, text: textOf(file, bytes) };
  } catch {
    return null;
  }
}

/** The checks without the AI, and what they opened, so that the AI need not open it again. */
async function plainChecks(use: Use, work: Work, clientId: string) {
  const { card, version, before, answers, bookTitle } = work;
  const type = card.clientType!;
  const points: CheckPoint[] = [];
  const wanted = PICTURES.includes(type) ? [...PICTURE_TYPES, "pdf"] : [...TEXT_TYPES, "pdf"];
  const readable = version.filter((f) => wanted.includes(extensionOf(f.name))).slice(-3);
  const newest = version.at(-1)!;
  if (readable.length === 0) {
    const copy = PICTURES.includes(type) ? "a JPG, PNG or PDF" : "a .docx, an EPUB or a PDF";
    points.push(point("readable", "A copy that can be opened here", "not_met", `"${newest.name}" can't be opened here. Please add ${copy} beside it.`));
    return { points, opened: [], against: null };
  }
  const opened: Opened[] = [];
  for (const file of readable) {
    const one = await open(use, file);
    if (one) opened.push(one);
    else points.push(point("opens", "The file opens", "not_met", `"${file.name}" could not be opened. It may be damaged.`));
  }

  if (type === "cover") {
    const formats = Array.isArray(answers.formats) ? (answers.formats as string[]) : [];
    const sizes = [...(Array.isArray(answers.trimSizes) ? answers.trimSizes : []), answers.trimSizeOther].filter(
      (s): s is string => typeof s === "string",
    );
    const asked = { trims: inchesOf(sizes), print: formats.length === 0 || formats.some((f) => f !== "ebook") };
    const measured = [];
    for (const { file, bytes } of opened) {
      if (!PICTURE_TYPES.includes(extensionOf(file.name))) continue;
      const { width, height } = await sharp(bytes).metadata();
      if (width && height) measured.push(coverPoints({ width, height }, asked));
    }
    // Several pictures may be one version, such as a small one to look at beside the large one.
    const best = measured.toSorted((a, b) => problemsIn(a).length - problemsIn(b).length)[0];
    if (best) points.push(...best);
  }
  if (type === "formatting") {
    const formats = Array.isArray(answers.formats) ? (answers.formats as string[]) : [];
    points.push(...formatPoints(formats, [...before, ...version].map((f) => extensionOf(f.name))));
  }

  let against: { name: string; text: DocumentText } | null = null;
  const main = opened.filter((o) => o.text).at(-1);
  if (main?.text && !PICTURES.includes(type)) {
    const known = await manuscriptBefore(use.db, card, clientId, before);
    let earlier = null;
    if (known) {
      const bytes = await bytesOf(use.db, known.file, use.services).catch(() => null);
      let text: DocumentText | null = null;
      try {
        text = bytes && textOf(known.file, bytes);
      } catch {
        // A file from the client that does not open is no fault of this one.
      }
      if (text) {
        const shared = sharedPart(text.paragraphs, main.text.paragraphs);
        earlier = {
          name: known.file.name,
          paragraphs: text.paragraphs,
          shared,
          diff: diffText(text.paragraphs, main.text.paragraphs),
          // What differs once the tracked changes are taken back out.
          untracked: diffText(text.paragraphs, main.text.before).passages.length,
          fromClient: known.fromClient,
        };
        against = { name: known.file.name, text };
      }
    }
    points.push(
      ...manuscriptPoints({
        paragraphs: main.text.paragraphs,
        tracked: main.text.changes.length,
        earlier,
        bookTitle,
        answers,
        edits: type !== "formatting",
      }),
    );
    // With nothing of the client's to compare it with, the version before it on this card will do.
    if (!earlier || earlier.shared < 0.2) {
      const last = before.filter((f) => TEXT_TYPES.includes(extensionOf(f.name))).at(-1);
      const one = last ? await open(use, last) : null;
      against = one?.text ? { name: one.file.name, text: one.text } : null;
    }
  }
  return { points, opened, against };
}

const FORM_POINTS: Partial<Record<ClientWorkType, string[]>> = {
  editorial_review: ["areasToEdit", "focusAreas", "contentWarnings", "styleGuide", "additionalRequirements"],
  proofreading: ["focusAreas", "areasToEdit", "contentWarnings", "styleGuide", "additionalRequirements"],
  formatting: [
    "title",
    "subtitle",
    "authorName",
    "formattingInstructions",
    "designElements",
    "imagePlacement",
    "specialElements",
    "citationNeeds",
    "footnoteNeeds",
  ],
};

export const FILE_CHECK_PROMPT = `${STAFF_RULES}

You check one piece of finished work against a list of points before the project manager sends it to the client. For each point give its id, a verdict and the evidence.

- "met": you can see in the file that it is so.
- "not_met": you can see in the file that it is not so. Say plainly what is wrong.
- "cant_tell": anything else. Not finding something in a part of a file, or a point about layout when you only have the text, is "cant_tell". When in doubt, it is "cant_tell": a false alarm costs people more than a missed point.
Points under ALREADY FOUND are known. Never give "not_met" for a reason that is already there: judge the rest of the point, or say "cant_tell".
A change asked for everywhere in a text, such as a word to replace, is "met" only when none of the old is left. Read the whole text for it, not only the tracked changes, and quote a place where it is still there.
- "no_request": only for a point under WHAT PEOPLE WROTE that asks for no change to this file, such as a question, a thank you, or a note that the work is done. Someone saying a change was made is not proof: look at the file.

"evidence": one short sentence saying what you saw. "where": the chapter, page or part of the picture. "quote": for a text, a few words copied exactly from the file that show it, or null. Never write a quote that is not in the file.
"seen": for a picture, every word written on the newest one, each line as its own entry, spelled exactly as it is drawn, mistakes included. Never correct it. Empty for a text.

Never judge taste: not whether a cover is beautiful or the writing is good. Files marked EARLIER are only there to compare with.`;

const review = z.object({
  seen: z.array(z.string()).max(40),
  points: z
    .array(
      z.object({
        id: z.string(),
        verdict: z.enum(["met", "not_met", "cant_tell", "no_request"]),
        evidence: z.string(),
        where: z.string().nullable(),
        quote: z.string().nullable(),
      }),
    )
    .max(40),
});

type Wanted = { key: string; name: string; text: string };

/** The points for the AI. They are written here, so that it cannot make up its own. */
function pointsToAsk(work: Work): { form: Wanted[]; asks: Wanted[] } {
  const type = work.card.clientType!;
  const rows = new Map(briefRows(type, work.answers).map((r) => [r.key, r]));
  const form: Wanted[] = [];
  if (PICTURES.includes(type)) {
    const parts = ["concept", "styleCategory", "styleOther"].flatMap((key) => rows.get(key) ?? []);
    if (parts.length > 0) {
      form.push({ key: "form:concept", name: "What the client asked to see", text: parts.map((r) => `${r.label}: ${r.value}`).join(" ") });
    }
    form.push({
      key: "clean",
      name: "Nothing garbled or unfinished",
      text: "The picture has no garbled, cut-off or misspelled words, placeholder text or watermark.",
    });
  } else {
    for (const key of FORM_POINTS[type] ?? []) {
      const row = rows.get(key);
      if (row) form.push({ key: `form:${key}`, name: row.label, text: `The client's form, ${row.label}: ${row.value}` });
    }
  }
  return {
    form,
    asks: work.asks.map((a) => ({ key: `ask:${a.id}`, name: `"${clip(a.text.replace(/\s+/g, " "), 90)}"`, text: a.text })),
  };
}

async function reviewWork(
  use: Use,
  work: Work,
  opened: Opened[],
  against: { name: string; text: DocumentText } | null,
  found: CheckPoint[],
): Promise<CheckPoint[]> {
  const type = work.card.clientType!;
  const { form, asks } = pointsToAsk(work);
  if (form.length + asks.length === 0 || opened.length === 0) return [];
  if (PICTURES.includes(type)) {
    const earlier = await picturesBefore(use, work);
    // The words and the design are judged with only the new picture there. Beside an earlier one, the
    // AI has read the old one's misspelled name as the new one's.
    const [own, compared] = await Promise.all([
      reviewPicture(use, work, opened, [], form, earlier.length > 0 ? [] : asks, found, true),
      earlier.length > 0 && asks.length > 0 ? reviewPicture(use, work, opened, earlier, [], asks, found, false) : [],
    ]);
    return [...own, ...compared];
  }
  const { listed, material } = questionsFor(work, form, asks, found);
  const hash = hashOf(opened.at(-1)!.bytes);

  const main = opened.filter((o) => o.text).at(-1);
  let text = "";
  if (main?.text) {
    text = main.text.paragraphs.join("\n");
    const reviewed = work.earlier.some((c) => c.reviewedAt);
    material.parts.push(`THE NEWEST VERSION: ${main.file.name}`, "<file>");
    // Read whole the first time, and when a change was asked for, as what was missed is not among the
    // changes. Otherwise only what changed is read, unless there is nothing to compare it with.
    if (!reviewed || !against || asks.length > 0) material.parts.push(mask(text.slice(0, WHOLE_TEXT)));
    material.parts.push(mask(markupLines(main.text).join("\n")), "</file>", "");
    if (against) {
      material.parts.push(
        `COMPARED WITH THE EARLIER "${against.name}" (first: the earlier one, second: the newest):`,
        "<file>",
        mask(differenceLines(against.text.paragraphs, main.text.paragraphs).join("\n")),
        "</file>",
      );
    }
  } else {
    for (const { file, bytes } of opened) attach(material, "THE NEWEST VERSION:", await materialOf(file.name, file.contentType, bytes));
  }
  const answer = await ask({ ...use, forStaff: true }, "file_check", hash, FILE_CHECK_PROMPT, material, review);
  return pointsFrom(answer, listed, main?.text ?? null, text);
}

type Listed = Wanted & { id: string };

function attach(material: Material, name: string, one: Material) {
  material.parts.push(name, ...one.parts, "");
  material.files.push(...one.files);
}

/** The questions, numbered, as the start of what the AI is given. */
function questionsFor(work: Work, form: Wanted[], asks: Wanted[], found: CheckPoint[]): { listed: Listed[]; material: Material } {
  const listed = [...form, ...asks].map((p, i) => ({ ...p, id: `p${i + 1}` }));
  const material: Material = { parts: [], files: [], words: null, skipped: [] };
  const lines = (points: typeof listed) => points.map((p) => `${p.id}: ${p.text}`);
  material.parts.push(
    `Book: ${work.bookTitle}. This work: ${work.card.title}.`,
    "",
    "POINTS FROM THE FORM:",
    ...lines(listed.slice(0, form.length)),
    "",
    "WHAT PEOPLE WROTE on the card since the version before. For each: if it asks for a change to this work, was that change made?",
    "<file>",
    ...lines(listed.slice(form.length)),
    "</file>",
    "",
    "ALREADY FOUND:",
    ...(problemsIn(found).length > 0 ? problemsIn(found).map((p) => `- ${mask(p.detail)}`) : ["- Nothing."]),
    "",
  );

  return { listed, material };
}

/** What the new picture may be a version of. Two designs may have gone to the client at once. */
async function picturesBefore(use: Use, work: Work) {
  const pictures = work.before.filter((f) => PICTURE_TYPES.includes(extensionOf(f.name)));
  const lastSent = Math.max(...pictures.map((f) => f.sentToClientAt?.getTime() ?? 0));
  const last = lastSent > 0 ? pictures.filter((f) => f.sentToClientAt?.getTime() === lastSent).slice(-2) : pictures.slice(-1);
  return (await Promise.all(last.map((file) => open(use, file)))).filter((one) => one !== null);
}

/**
 * One look at a picture is not to be trusted: asked twice whether a title grew, the AI has said
 * yes and no. Only what two looks agree on counts.
 */
async function reviewPicture(
  use: Use,
  work: Work,
  opened: Opened[],
  earlier: Opened[],
  form: Wanted[],
  asks: Wanted[],
  found: CheckPoint[],
  readWords: boolean,
): Promise<CheckPoint[]> {
  const { listed, material } = questionsFor(work, form, asks, found);
  // The pictures come apart from these lines, so each is named by its place.
  const total = opened.length + earlier.length;
  let place = 0;
  for (const { file, bytes } of opened) {
    attach(material, `THE NEWEST VERSION, picture ${++place} of ${total}:`, await materialOf(file.name, file.contentType, bytes));
  }
  for (const { file, bytes } of earlier) {
    attach(
      material,
      `EARLIER, only to compare with, picture ${++place} of ${total} (the newest version may follow only one of these):`,
      await materialOf(file.name, file.contentType, bytes),
    );
  }
  const look = async () => {
    const answer = await ask({ ...use, forStaff: true }, "file_check", hashOf(opened.at(-1)!.bytes), FILE_CHECK_PROMPT, material, review);
    return [...(readWords ? spelledPoints(work, answer.seen) : []), ...pointsFrom(answer, listed, null, "")];
  };
  const [first, second] = await Promise.all([look(), look()]);
  return first.map((p) => {
    const other = second.find((q) => q.key === p.key);
    return other?.verdict === p.verdict
      ? p
      : { ...p, verdict: "cant_tell" as const, detail: "Two looks at the picture did not agree, so a person should look.", where: null };
  });
}

/** The words the AI read on a cover, held to the form's spelling. */
function spelledPoints(work: Work, seen: string[]) {
  if (work.card.clientType !== "cover") return [];
  return ([["title", "Title"], ["subtitle", "Subtitle"], ["authorName", "Author"]] as const).flatMap(([key, label]) => {
    const wanted = work.answers[key];
    return typeof wanted === "string" && wanted.trim() ? [spelledPoint(`form:${key}`, label, wanted.trim(), seen)] : [];
  });
}

/** What the answer says of each point, after what it cannot show for itself is taken out. */
function pointsFrom(
  answer: z.infer<typeof review>,
  listed: Listed[],
  document: DocumentText | null,
  text: string,
): CheckPoint[] {
  const points: CheckPoint[] = [];
  const whole = text ? flat(text) : "";
  for (const wanted of listed) {
    const given = answer.points.find((p) => p.id === wanted.id);
    if (given?.verdict === "no_request") {
      if (wanted.key.startsWith("ask:")) continue;
      given.verdict = "cant_tell";
    }
    // A quote that is not in the file, or a verdict without evidence, counts for nothing.
    const madeUp = !!given?.quote && !!whole && !whole.includes(flat(given.quote)) && !inMarkup(document, given.quote);
    const shown = given && given.evidence.trim() && !madeUp;
    points.push({
      key: wanted.key,
      point: wanted.name,
      verdict: shown ? (given.verdict as CheckPoint["verdict"]) : "cant_tell",
      detail: shown ? clip(given.evidence.trim(), 300) : "It could not be told from the file.",
      where: shown ? given.where : null,
      by: "ai",
    });
  }
  return points;
}

/** Words that were taken out, or are in a margin comment, may be quoted too. */
const inMarkup = (text: DocumentText | null, quote: string) =>
  !!text && [...text.changes, ...text.comments].some((c) => flat(c.text).includes(flat(quote)));

/** Whether the AI may write on this book's cards by itself. The checks themselves need no AI. */
async function mayComment(db: Db, env: AgentServices["env"]) {
  return autonomyAllowed(env) && (await getModes(db)).card_changes === "auto" && (await getMaster(db)).enabled;
}

const lineOf = (p: CheckPoint, still: boolean) =>
  mask(`• ${still ? "Still open: " : ""}${p.point}. ${p.detail}${p.where ? ` (${p.where})` : ""}`);

async function tell(use: Use, work: Work, check: Check, pmId: string | null) {
  const { db, now, services } = use;
  const settled = settledOn([check, ...work.earlier]);
  const ofThisFile = work.earlier.filter((c) => c.attachmentId === check.attachmentId && c.commentId);
  const said = new Set(ofThisFile.flatMap((c) => c.points.map((p) => `${p.key}:${p.detail}`)));
  const last = lastRead(work.earlier, check.attachmentId);
  const stillOpen = new Set(problemsIn(last?.points ?? []).map((p) => p.key));
  const problems = problemsIn(check.points, settled).filter((p) => !said.has(`${p.key}:${p.detail}`));
  if (problems.length === 0 || !(await mayComment(db, services.env))) return false;

  const newest = work.version.at(-1)!;
  const lines = problems.map((p) => lineOf(p, stillOpen.has(p.key))).filter((line) => screenText(line).length === 0);
  if (lines.length === 0) return false;
  const message = [
    `File check of ${mask(newest.name)}. Worth a look before it goes to the client:`,
    ...lines.slice(0, 10),
    ...(check.reviewedAt ? [] : ["The AI has not read the file yet, so only its size, type, length and edits were checked."]),
    "This is advice and holds nothing back. If a point is wrong or does not matter, reply here and it is not raised again.",
  ].join("\n");
  const slice = CARD_BRIEF[work.card.clientType!];
  const sources: CommentSource[] =
    slice && Object.keys(work.answers).length > 0 ? [{ kind: "brief", briefType: slice.brief, label: `${BRIEF_TYPE_LABELS[slice.brief]} form` }] : [];

  await db.transaction(async (tx) => {
    const created = await addAiComment(tx, {
      projectId: work.card.projectId,
      taskId: work.card.id,
      message,
      mentionIds: pmId ? [pmId] : [],
      sources,
      now,
      skipRepeats: false,
    });
    await tx.update(fileChecks).set({ commentId: created.id, updatedAt: now }).where(eq(fileChecks.id, check.id));
    await logAiAction(tx, {
      projectId: work.card.projectId,
      kind: "card_changes",
      mode: "auto",
      decision: "executed",
      summary: `Checked the file on "${work.card.title}"`,
      reason: `${problems.length} ${problems.length === 1 ? "point" : "points"} to look at`,
      // Of its own type, so that it does not use up the agent's comments for the day.
      payload: { type: "file_check", cardId: work.card.id, commentId: created.id, checkId: check.id },
      undo: { type: "delete_comment", cardId: work.card.id, commentId: created.id },
      now,
    });
  });
  return true;
}

export const settledOn = (checks: Pick<Check, "settled">[]) => [...new Set(checks.flatMap((c) => c.settled.map((s) => s.key)))];

/** Checks one card's newest version, if it has not been checked. Null when there is nothing to do. */
async function checkCard(use: Use, row: { card: Card; book: typeof projects.$inferSelect }) {
  const { db, now, services } = use;
  const { card, book } = row;
  const files = await db
    .select()
    .from(attachments)
    // The client's own manuscript is what the work starts from, not a version of it.
    .where(and(eq(attachments.taskId, card.id), isNull(attachments.removedAt), isNull(attachments.clientFileId)))
    .orderBy(asc(attachments.createdAt), asc(attachments.id));
  const { version, before } = newestVersion(files);
  const newest = version.at(-1);
  if (!newest || newest.createdAt.getTime() > now.getTime() - SETTLE_MS) return null;

  const [earlier, forms] = await Promise.all([
    db.select().from(fileChecks).where(eq(fileChecks.taskId, card.id)).orderBy(desc(fileChecks.createdAt)),
    db.select({ type: briefs.type, answers: briefs.answers }).from(briefs).where(eq(briefs.projectId, book.id)),
  ]);
  const answersTo = (type: string | undefined) => (forms.find((f) => f.type === type)?.answers ?? {}) as Answers;
  const own = answersTo(CARD_BRIEF[card.clientType!]?.brief);
  // Whether the cover is printed is in the other form.
  const answers: Answers = { ...own, ...(card.clientType === "cover" ? { formats: answersTo("formatting_publishing").formats } : {}) };
  const asks = await asksFor(db, card, version, before, earlier.filter((c) => c.attachmentId !== newest.id));
  const askedHash = createHash("sha256")
    .update(JSON.stringify([briefRows(card.clientType, answers), answers.formats ?? null, asks.map((a) => a.id)]))
    .digest("hex");

  const done = earlier.find((c) => c.attachmentId === newest.id && c.askedHash === askedHash);
  const waited = !done || done.updatedAt.getTime() <= now.getTime() - RETRY_AFTER_MS;
  const canReview = services.ai() !== null;
  if (done && (done.reviewedAt || !canReview || done.reviewTries >= MAX_TRIES || (done.reviewTries > 0 && !waited))) return null;

  const work: Work = {
    card,
    bookTitle: book.bookTitle,
    version,
    before,
    answers,
    asks,
    earlier: earlier.filter((c) => c.id !== done?.id),
  };
  const repeat = (await repeatedFiles([...before, ...version])).get(newest.id);
  let points: CheckPoint[];
  let reviewed = false;
  let tried = false;
  if (repeat && before.some((f) => f.id === repeat.id)) {
    // Nothing new to read: what was found before still holds.
    points = [point("repeat", "A new version", "not_met", `It is exactly the same file as "${repeat.name}", which was already on this card. Was the new version meant?`)];
    reviewed = true;
  } else {
    const plain = await plainChecks(use, work, book.clientId);
    points = plain.points;
    if (canReview) {
      tried = true;
      try {
        points = [...points, ...(await reviewWork(use, work, plain.opened, plain.against, plain.points))];
        reviewed = true;
      } catch {
        // Tried again later. The plain checks stand on their own.
      }
    }
  }

  const values = {
    points: points.map((p) => ({ ...p, point: mask(p.point), detail: mask(p.detail) })),
    reviewedAt: reviewed ? now : null,
    reviewTries: (done?.reviewTries ?? 0) + (tried ? 1 : 0),
    updatedAt: now,
  };
  const [check] = done
    ? await db.update(fileChecks).set(values).where(eq(fileChecks.id, done.id)).returning()
    : await db
        .insert(fileChecks)
        .values({
          taskId: card.id,
          attachmentId: newest.id,
          sha256: hashOf(await bytesOf(db, newest, services).catch(() => new Uint8Array())),
          askedHash,
          createdAt: now,
          ...values,
        })
        .onConflictDoNothing()
        .returning();
  if (!check) return null;
  // A second look adds only what the first did not already say.
  const commented = await tell(use, done ? { ...work, earlier: [done, ...work.earlier] } : work, check, book.pmId);
  return { cardId: card.id, checkId: check.id, problems: problemsIn(check.points).length, reviewed, failed: tried && !reviewed, commented };
}

export type FileCheckOutcome = NonNullable<Awaited<ReturnType<typeof checkCard>>>;

/** For the worker: client work in QA / Review whose newest file has not been checked, a few at a time. */
export async function checkFinishedWork(db: Db, services: AgentServices, { now = new Date(), limit = 3 } = {}) {
  const waiting = await db
    .select({ card: tasks, book: projects })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(
      and(
        eq(tasks.stage, "review"),
        isNull(tasks.archivedAt),
        inArray(tasks.clientType, CHECKED),
        eq(projects.state, "active"),
        isNull(projects.archivedAt),
      ),
    )
    .orderBy(asc(tasks.updatedAt));
  const done: FileCheckOutcome[] = [];
  for (const row of waiting) {
    if (done.length >= limit) break;
    if (await isHandsOff(db, row.book.id)) continue;
    const outcome = await checkCard({ db, services, projectId: row.book.id, now, forStaff: true }, row);
    if (outcome) done.push(outcome);
  }
  return done;
}

/** The last check of each card, as the project agent and the chat are told it. */
export async function lastChecks(db: Db, cardIds: string[]) {
  const found = new Map<string, ReturnType<typeof checkForAi>>();
  if (cardIds.length === 0) return found;
  const rows = await db
    .select({ check: fileChecks, file: attachments })
    .from(fileChecks)
    .innerJoin(attachments, eq(fileChecks.attachmentId, attachments.id))
    .where(inArray(fileChecks.taskId, cardIds))
    .orderBy(desc(fileChecks.createdAt));
  for (const id of new Set(rows.map((r) => r.check.taskId))) {
    const own = rows.filter((r) => r.check.taskId === id);
    found.set(id, checkForAi(own[0], settledOn(own.map((r) => r.check))));
  }
  return found;
}

function checkForAi({ check, file }: { check: Check; file: CardFile }, settled: string[]) {
  const told = (p: CheckPoint) => `${p.point}. ${p.detail}`;
  return {
    checkId: check.id,
    fileId: file.id,
    file: mask(file.name),
    at: check.createdAt.toISOString(),
    readByAi: check.reviewedAt !== null,
    problems: problemsIn(check.points, settled).map((p) => ({ key: p.key, text: told(p) })),
    fine: check.points.filter((p) => p.verdict === "met").map(told),
    notKnown: check.points.filter((p) => p.verdict === "cant_tell").map((p) => p.point),
    saidNotToMatter: problemsIn(check.points).filter((p) => settled.includes(p.key)).map((p) => p.point),
  };
}

/** A person replied that a point is wrong or does not matter, so it is not raised again on this card. */
export async function settleCheckPoints(
  db: Db,
  input: { projectId: string; cardId: string; commentId: string; keys: string[]; now: Date },
): Promise<{ ok: true; settled: string[] } | { ok: false; error: string }> {
  const checks = await db
    .select({ check: fileChecks })
    .from(fileChecks)
    .innerJoin(tasks, eq(fileChecks.taskId, tasks.id))
    .where(and(eq(tasks.id, input.cardId), eq(tasks.projectId, input.projectId)))
    .orderBy(desc(fileChecks.createdAt));
  const check = checks[0];
  if (!check) return { ok: false, error: "There is no file check on that card" };
  const [reply] = await db
    .select({ at: comments.createdAt })
    .from(comments)
    .where(
      and(eq(comments.id, input.commentId), eq(comments.taskId, input.cardId), eq(comments.authorType, "staff"), isNull(comments.deletedAt)),
    );
  // A reply holds for a point from the first time it was raised, though a newer file was checked since.
  const raisedBefore = reply
    ? checks.filter((c) => c.check.createdAt <= reply.at).flatMap((c) => problemsIn(c.check.points).map((p) => p.key))
    : [];
  if (raisedBefore.length === 0) return { ok: false, error: "That is not a person's comment on this card after the check" };
  const open = problemsIn(check.check.points, settledOn(checks.map((c) => c.check))).map((p) => p.key);
  const keys = input.keys.filter((k) => open.includes(k) && raisedBefore.includes(k));
  if (keys.length === 0) return { ok: false, error: "None of those is an open point that was raised before that comment" };
  await db
    .update(fileChecks)
    .set({ settled: [...check.check.settled, ...keys.map((key) => ({ key, commentId: input.commentId }))], updatedAt: input.now })
    .where(eq(fileChecks.id, check.check.id));
  return { ok: true, settled: keys };
}
