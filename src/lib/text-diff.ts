// Exactly which words changed between two versions of a text. Pure and without the AI, which
// would miss things in a whole book. Paragraphs are lined up first, then the words in them.

export type Passage = { before: string; after: string; around: string };
export type TextDiff = {
  added: number;
  removed: number;
  /** Each place that changed, in order. */
  passages: Passage[];
};

type Region = { a: [number, number]; b: [number, number] };
/** Two stretches this large with nothing unique in common count as replaced whole. */
const TABLE_MAX = 400_000;

/** The stretches that differ. Lines up what is unique to both sides, and works inward from there. */
function regions(a: string[], b: string[]): Region[] {
  const out: Region[] = [];
  const todo: Region[] = [{ a: [0, a.length], b: [0, b.length] }];
  while (todo.length > 0) {
    let { a: [a0, a1], b: [b0, b1] } = todo.pop()!;
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) {
      a0++;
      b0++;
    }
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) {
      a1--;
      b1--;
    }
    if (a0 === a1 && b0 === b1) continue;
    if (a0 === a1 || b0 === b1) {
      out.push({ a: [a0, a1], b: [b0, b1] });
      continue;
    }
    const anchors = commonAnchors(a, b, a0, a1, b0, b1) ?? table(a, b, a0, a1, b0, b1);
    if (anchors.length === 0) {
      out.push({ a: [a0, a1], b: [b0, b1] });
      continue;
    }
    let [x, y] = [a0, b0];
    for (const [i, j] of anchors) {
      todo.push({ a: [x, i], b: [y, j] });
      [x, y] = [i + 1, j + 1];
    }
    todo.push({ a: [x, a1], b: [y, b1] });
  }
  return out.toSorted((p, q) => p.a[0] - q.a[0] || p.b[0] - q.b[0]);
}

/** Items found once on each side, in the longest run that keeps their order. Null when there are none. */
function commonAnchors(a: string[], b: string[], a0: number, a1: number, b0: number, b1: number) {
  const places = (list: string[], from: number, to: number) => {
    const found = new Map<string, number>();
    for (let i = from; i < to; i++) found.set(list[i], found.has(list[i]) ? -1 : i);
    return found;
  };
  const inB = places(b, b0, b1);
  const pairs: [number, number][] = [];
  for (const [item, i] of places(a, a0, a1)) {
    const j = inB.get(item);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  if (pairs.length === 0) return null;
  // The longest rising run of places in b.
  const tails: number[] = [];
  const previous: number[] = [];
  pairs.forEach(([, j], n) => {
    let [low, high] = [0, tails.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[tails[middle]][1] < j) low = middle + 1;
      else high = middle;
    }
    previous[n] = low > 0 ? tails[low - 1] : -1;
    tails[low] = n;
  });
  const run: [number, number][] = [];
  for (let n = tails.at(-1)!; n >= 0; n = previous[n]) run.push(pairs[n]);
  return run.reverse();
}

/** The longest common run by comparing everything with everything, for stretches small enough. */
function table(a: string[], b: string[], a0: number, a1: number, b0: number, b1: number): [number, number][] {
  const [n, m] = [a1 - a0, b1 - b0];
  if (n * m > TABLE_MAX) return [];
  const width = m + 1;
  const best = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i * width + j] =
        a[a0 + i] === b[b0 + j]
          ? best[(i + 1) * width + j + 1] + 1
          : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }
  const run: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[a0 + i] === b[b0 + j]) run.push([a0 + i++, b0 + j++]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  return run;
}

/** Quotes and spaces that only look different are the same. */
const plain = (text: string) =>
  text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim();
export const wordsOf = (text: string) => plain(text).split(" ").filter(Boolean);
export const countWords = (paragraphs: string[]) => paragraphs.reduce((n, p) => n + wordsOf(p).length, 0);

const AROUND = 6;
/** Changes this close together read as one. */
const JOIN = 2;

export function diffText(before: string[], after: string[]): TextDiff {
  const a = before.map(plain).filter(Boolean);
  const b = after.map(plain).filter(Boolean);
  const diff: TextDiff = { added: 0, removed: 0, passages: [] };
  for (const part of regions(a, b)) {
    const was = a.slice(...part.a).flatMap(wordsOf);
    const now = b.slice(...part.b).flatMap(wordsOf);
    const joined: Region[] = [];
    for (const next of regions(was, now)) {
      const last = joined.at(-1);
      if (last && next.a[0] - last.a[1] <= JOIN && next.b[0] - last.b[1] <= JOIN) {
        last.a[1] = next.a[1];
        last.b[1] = next.b[1];
      } else joined.push({ a: [...next.a], b: [...next.b] });
      diff.removed += next.a[1] - next.a[0];
      diff.added += next.b[1] - next.b[0];
    }
    for (const { a: [a0, a1], b: [b0, b1] } of joined) {
      diff.passages.push({
        before: was.slice(a0, a1).join(" "),
        after: now.slice(b0, b1).join(" "),
        around: [...now.slice(Math.max(0, b0 - AROUND), b0), "[...]", ...now.slice(b1, b1 + AROUND)].join(" "),
      });
    }
  }
  return diff;
}

const RUN = 4;
/** How much of the shorter text is also in the other, from 0 to 1, by runs of four words. */
export function sharedPart(first: string[], second: string[]) {
  const runs = (paragraphs: string[]) => {
    const words = paragraphs.flatMap(wordsOf).map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
    const found = new Set<string>();
    for (let i = 0; i + RUN <= words.length; i++) found.add(words.slice(i, i + RUN).join(" "));
    return found;
  };
  const [small, large] = [runs(first), runs(second)].toSorted((x, y) => x.size - y.size);
  if (small.size === 0) return 0;
  let same = 0;
  for (const run of small) if (large.has(run)) same++;
  return same / small.size;
}
