// What a finished file is checked for before the PM sends it, without the AI: the same file
// always gives the same answer. It is checked against what the client asked for in their form,
// never against what their plan lists: a client may have agreed to less, or to something else.
import { countWords, type TextDiff, wordsOf } from "./text-diff";

export type CheckVerdict = "met" | "not_met" | "cant_tell";
export type CheckPoint = {
  /** The same point keeps its key from one version to the next. */
  key: string;
  point: string;
  verdict: CheckVerdict;
  /** What was seen, in a sentence. */
  detail: string;
  where?: string | null;
  by: "code" | "ai";
};

export const point = (key: string, name: string, verdict: CheckVerdict, detail: string): CheckPoint => ({
  key,
  point: name,
  verdict,
  detail,
  by: "code",
});

const PRINT_DPI = 300;
/** A little under still prints well. */
const LOWEST_DPI = 285;
/** A cover may be this much off the page's shape, for bleed. */
const SHAPE_SLACK = 0.05;
/** Amazon turns away an ebook cover smaller than this. */
const EBOOK_COVER = { width: 625, height: 1000 };

/** Trim sizes as the forms hold them ("5.5x8.5"), in inches. */
export const inchesOf = (sizes: string[]) =>
  sizes.flatMap((size) => {
    const found = size.match(/(\d+(?:\.\d+)?)\s*(?:"|in(?:ch(?:es)?)?)?\s*[x×]\s*(\d+(?:\.\d+)?)/i);
    return found ? [{ width: Number(found[1]), height: Number(found[2]) }] : [];
  });

export function coverPoints(
  picture: { width: number; height: number },
  asked: { trims: { width: number; height: number }[]; print: boolean },
): CheckPoint[] {
  const { width, height } = picture;
  const size = `${width} × ${height} pixels`;
  if (!asked.print) {
    const small = width < EBOOK_COVER.width || height < EBOOK_COVER.height;
    return [
      point(
        "size",
        "Large enough for an ebook",
        small ? "not_met" : "met",
        small ? `It is ${size}. Amazon needs at least ${EBOOK_COVER.width} × ${EBOOK_COVER.height}.` : `It is ${size}.`,
      ),
    ];
  }
  if (asked.trims.length === 0) return [point("size", "Large enough to print", "cant_tell", "The form gives no trim size.")];

  const shape = width / height;
  const near = (wanted: number) => Math.abs(shape / wanted - 1) <= SHAPE_SLACK;
  // A full jacket is the back, the spine and the front in one picture.
  const jacket = (t: { width: number; height: number }) =>
    shape >= (2 * t.width) / t.height / (1 + SHAPE_SLACK) && shape <= (2 * t.width + 3) / t.height;
  const fits = asked.trims.find((t) => near(t.width / t.height) || jacket(t));
  const named = asked.trims.map((t) => `${t.width} × ${t.height}`).join(" or ");
  const points = [
    point(
      "shape",
      "The shape of the book's page",
      fits ? "met" : "not_met",
      fits ? `It fits ${fits.width} × ${fits.height} inches.` : `It is ${size}, which is not the shape of a ${named} inch page.`,
    ),
  ];
  const trim = fits ?? asked.trims[0];
  const dpi = Math.floor(fits && !jacket(trim) ? Math.min(width / trim.width, height / trim.height) : height / trim.height);
  const need = `${Math.round(trim.width * PRINT_DPI)} × ${Math.round(trim.height * PRINT_DPI)}`;
  points.push(
    dpi >= LOWEST_DPI
      ? point("size", "Large enough to print", "met", `It is ${size}, about ${dpi} dots per inch.`)
      : point(
          "size",
          "Large enough to print",
          "not_met",
          `It is ${size}, about ${dpi} dots per inch on a ${trim.width} × ${trim.height} inch page. Print needs ${PRINT_DPI}, so the front needs about ${need} pixels.`,
        ),
  );
  return points;
}

const NUMBER_WORDS = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");

function numberOf(text: string): number | null {
  const word = text.toLowerCase();
  if (/^\d+$/.test(word)) return Number(word);
  const small = NUMBER_WORDS.indexOf(word);
  if (small >= 0) return small + 1;
  const [ten, one] = word.split(/[-\s]/);
  if (TENS.includes(ten)) return (TENS.indexOf(ten) + 2) * 10 + (one ? NUMBER_WORDS.indexOf(one) + 1 : 0);
  if (/^[ivxlc]+$/.test(word)) {
    const value: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
    return [...word].reduce((n, c, i, all) => n + (value[c] < (value[all[i + 1]] ?? 0) ? -value[c] : value[c]), 0);
  }
  return null;
}

/** Longer than this, "Chapter 12: Thomas has been in the house..." is a note about it, not its heading. */
const HEADING_MAX = 80;

/** The chapter numbers, in the order their headings come. Lines of a table of contents are left out. */
export function chaptersIn(paragraphs: string[]) {
  const word = `${[...NUMBER_WORDS].reverse().join("|")}`;
  const heading = new RegExp(`^chapter\\s+(\\d+|(?:${TENS.join("|")})(?:[-\\s](?:${word}))?|${word}|[ivxlc]+)\\b(.*)$`, "i");
  const found = paragraphs.flatMap((line) => {
    const match = line.length <= HEADING_MAX ? line.match(heading) : null;
    // A line that ends in a page number is a contents entry, and one that runs on is a sentence.
    if (!match || /(\t|\.{2,}|\s{2,})\s*\d+$/.test(match[2]) || /^\s+[a-z]/.test(match[2])) return [];
    const n = numberOf(match[1]);
    return n ? [n] : [];
  });
  // A contents list without page numbers runs through every chapter before the book does.
  const again = found.indexOf(found[0], 1);
  const first = found.slice(0, again);
  const contents = again >= 3 && first.every((n) => found.slice(again).includes(n));
  return contents ? found.slice(again) : found;
}

function chapterPoint(chapters: number[], earlier: number[]): CheckPoint | null {
  const problems: string[] = [];
  for (let i = 1; i < chapters.length; i++) {
    const [was, now] = [chapters[i - 1], chapters[i]];
    // A new part of the book may start again at chapter 1.
    if (now === was) problems.push(`Chapter ${now} comes twice`);
    else if (now > was + 1) {
      problems.push(now === was + 2 ? `Chapter ${was + 1} is missing` : `Chapters ${was + 1} to ${now - 1} are missing`);
    } else if (now < was && now !== 1) problems.push(`Chapter ${now} comes after chapter ${was}`);
  }
  const lost = [...new Set(earlier)].filter((n) => !chapters.includes(n));
  if (problems.length === 0 && lost.length > 0) {
    problems.push(`${lost.length === 1 ? "Chapter" : "Chapters"} ${lost.slice(0, 10).join(", ")} ${lost.length === 1 ? "was" : "were"} in the earlier file and ${lost.length === 1 ? "is" : "are"} not in this one`);
  }
  if (chapters.length === 0 && problems.length === 0) return null;
  return problems.length > 0
    ? point("chapters", "Every chapter once, in order", "not_met", `${problems.slice(0, 4).join(". ")}.`)
    : point("chapters", "Every chapter once, in order", "met", `${chapters.length} chapters, in order.`);
}

/** Below this, two files are not versions of the same text. */
const SAME_TEXT = 0.2;
/** How far the length may be from what the client said, before it is worth a look. */
const LENGTH_SLACK = 0.25;
const TRACKED = /\btrack(?:ed)?[\s-]+changes?\b|\bsee (?:every|each|all|the) (?:edit|change)/i;
const n = (value: number) => value.toLocaleString("en-US");

export function manuscriptPoints(input: {
  paragraphs: string[];
  tracked: number;
  /** The file it is compared with, if there is one. */
  earlier: { name: string; paragraphs: string[]; shared: number; diff: TextDiff; untracked: number; fromClient: boolean } | null;
  bookTitle: string;
  answers: Record<string, unknown>;
  /** Editing changes the words. Formatting must not. */
  edits: boolean;
}): CheckPoint[] {
  const { paragraphs, tracked, earlier, bookTitle, answers, edits } = input;
  const words = countWords(paragraphs);
  if (words === 0) return [point("opens", "The file has text in it", "not_met", "There is no text in it.")];
  const points: CheckPoint[] = [];

  const sameText = !earlier || earlier.shared >= SAME_TEXT;
  if (earlier) {
    if (sameText) points.push(point("same_book", "The right manuscript", "met", `It is a version of "${earlier.name}".`));
    else {
      const names = (list: string[]) => list.slice(0, 60).join(" ").toLowerCase().includes(bookTitle.toLowerCase());
      // The earlier file is the odd one out when only this one carries the book's title.
      const odd = names(paragraphs) && !names(earlier.paragraphs);
      points.push(
        odd
          ? point(
              "earlier_file",
              "An earlier version to compare with",
              "not_met",
              `"${earlier.name}"${earlier.fromClient ? ", the manuscript we have from the client," : ""} is a different text, so what changed can't be checked. Is the right manuscript on file?`,
            )
          : point(
              "same_book",
              "The right manuscript",
              "not_met",
              `Hardly any of its text is in "${earlier.name}". One of the two may be the wrong file.`,
            ),
      );
    }
  }

  const said = typeof answers.wordCount === "number" ? answers.wordCount : null;
  if (edits && said) {
    const off = Math.abs(words - said) / said > LENGTH_SLACK;
    points.push(
      point(
        "length",
        "The length the client gave",
        off ? "not_met" : "met",
        off
          ? `It has ${n(words)} words and the client's form says ${n(said)}. ${words < said ? "Is this the whole book?" : "Is this the right file?"}`
          : `${n(words)} words.`,
      ),
    );
  }

  const chapters = chapterPoint(chaptersIn(paragraphs), earlier && sameText ? chaptersIn(earlier.paragraphs) : []);
  if (chapters) points.push(chapters);

  if (edits) {
    const wantsTracked = Object.values(answers).some((a) => typeof a === "string" && TRACKED.test(a));
    if (wantsTracked) {
      points.push(
        tracked > 0
          ? point("tracked_changes", "Edits shown as tracked changes", "met", `${n(tracked)} tracked changes.`)
          : point("tracked_changes", "Edits shown as tracked changes", "not_met", "It has none, and the client asked to see every edit."),
      );
    }
    if (wantsTracked && tracked > 0 && earlier && sameText && earlier.untracked > 0) {
      points.push(
        point(
          "untracked",
          "No edits outside the tracked changes",
          "not_met",
          `${n(earlier.untracked)} ${earlier.untracked === 1 ? "place differs" : "places differ"} from "${earlier.name}" without a tracked change, and the client asked to see every edit.`,
        ),
      );
    }
    if (earlier && sameText && tracked === 0 && earlier.diff.passages.length === 0) {
      points.push(point("edited", "The text was worked on", "not_met", `Every word is the same as in "${earlier.name}".`));
    }
  } else if (earlier && sameText) {
    const { added, removed } = earlier.diff;
    const share = (added + removed) / Math.max(1, countWords(earlier.paragraphs));
    points.push(
      share > 0.05
        ? point("same_words", "The approved words, unchanged", "not_met", `${n(removed)} words of "${earlier.name}" are gone and ${n(added)} are new.`)
        : point("same_words", "The approved words, unchanged", "met", `It matches "${earlier.name}".`),
    );
  }
  return points;
}

/** What each format the client chose is delivered as. */
export function formatPoints(formats: string[], extensions: string[]): CheckPoint[] {
  const points: CheckPoint[] = [];
  if (formats.includes("ebook")) {
    const there = extensions.includes("epub");
    points.push(point("ebook_file", "An EPUB for the ebook", there ? "met" : "not_met", there ? "It is on the card." : "There is no EPUB on the card."));
  }
  const print = formats.filter((f) => f === "paperback" || f === "hardcover");
  if (print.length > 0) {
    const there = extensions.includes("pdf");
    points.push(
      point("print_file", `A PDF for the ${print.join(" and ")}`, there ? "met" : "not_met", there ? "It is on the card." : "There is no PDF on the card."),
    );
  }
  return points;
}

const bare = (text: string) =>
  wordsOf(text.normalize("NFKC").toLowerCase()).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);

/** Whether the words on a cover carry this title or name exactly. The AI only says what it reads. */
export function spelledPoint(key: string, label: string, wanted: string, seen: string[]): CheckPoint {
  const name = `${label} spelled as in the form`;
  if (seen.length === 0) return point(key, name, "cant_tell", "No words could be read on the cover.");
  const read = bare(seen.join(" "));
  const want = bare(wanted);
  const left = [...read];
  const missing = want.filter((word) => {
    const at = left.indexOf(word);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  if (missing.length === 0) return point(key, name, "met", `It reads "${wanted}".`);
  return point(key, name, "not_met", `The form says "${wanted}". The cover reads: ${seen.slice(0, 6).map((s) => `"${s}"`).join(", ")}.`);
}

export const problemsIn = (points: CheckPoint[], settled: string[] = []) =>
  points.filter((p) => p.verdict === "not_met" && !settled.includes(p.key));
