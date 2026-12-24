// What was agreed with the client for one book. A plan is our fixed-price starting point, and
// clients often take less or more than it lists. Only the differences are stored, so a project
// nobody changed has everything its plans list. Pure, so the screens and the server share it.
import type { ClientWorkType } from "./domain";
import { type BriefType, PUBLISHING_PLATFORM_LABELS, PUBLISHING_PLATFORMS, type PublishingPlatform } from "./intake";
import { PLAN_CATALOG, type PlanCode } from "./catalog";

/** The kinds of client work that can be agreed, in the order the work is done. */
export const SERVICES = [
  "manuscript",
  "editorial_review",
  "proofreading",
  "cover",
  "illustrations",
  "formatting",
  "publishing",
] as const satisfies readonly ClientWorkType[];
export type Service = (typeof SERVICES)[number];

export const SERVICE_LABELS: Record<Service, string> = {
  manuscript: "Ghostwriting",
  editorial_review: "Editorial review",
  proofreading: "Proofreading",
  cover: "Cover design",
  illustrations: "Illustrations",
  formatting: "Formatting",
  publishing: "Publishing",
};

/** The work each brief form is for. A form with none of its work agreed is not needed. */
export const FORM_SERVICES: Record<BriefType, readonly Service[]> = {
  editing_proofreading: ["editorial_review", "proofreading"],
  formatting_publishing: ["formatting", "publishing"],
  cover_design: ["cover"],
  illustration: ["illustrations"],
};

/** The plan lines that stand for a service. A line that is not here is agreed on its own. */
const LINE_SERVICES: Record<string, readonly Service[]> = {
  "Professional editing": ["editorial_review"],
  "Expert feedback on the manuscript": ["editorial_review"],
  "Story editing and refinement": ["editorial_review"],
  "Editing and proofreading": ["editorial_review", "proofreading"],
  "Proofreading and final revision": ["proofreading"],
  "Professional proofreading and final revision": ["proofreading"],
  "Professional proofreading": ["proofreading"],
  "Professional formatting to international publishing standards": ["formatting"],
  "Typesetting: eBook, paperback and hardcover": ["formatting"],
  "Formatting for eBook, paperback and hardcover": ["formatting"],
  "Page layout and design": ["formatting"],
  "Interior formatting and typesetting": ["formatting"],
  "Customized cover design (front, spine and back)": ["cover"],
  "Custom cover design": ["cover"],
  "Writing, up to 70-80 pages": ["manuscript"],
  "Meetings and storyline discussions": ["manuscript"],
  "Chapter drafting and review": ["manuscript"],
  "Publication on 10 platforms": ["publishing"],
  "Publication on 5 platforms": ["publishing"],
  "Publication on Amazon": ["publishing"],
  "eBook and paperback publishing on Amazon KDP, Barnes & Noble, Apple Books and Google Books": ["publishing"],
};

export type ListedPlan = {
  id: string;
  name: string;
  planCode: PlanCode | null;
  inclusions: readonly string[];
  platforms: readonly PublishingPlatform[] | null;
  platformCount: number | null;
};

/** How a project's list differs from its plans, as keys: "service:cover", "platform:kobo", "item:…". */
export type Differences = { removed: readonly string[]; added: readonly string[] };
export const NO_DIFFERENCES: Differences = { removed: [], added: [] };

export const serviceKey = (service: Service) => `service:${service}`;
export const platformKey = (platform: PublishingPlatform) => `platform:${platform}`;
export const itemKey = (text: string) => `item:${text.trim()}`;

/** Where an item came from. What sales promised is said to a client only once the PM clears it. */
export type ItemSource = "plan" | "sale" | "added";
type Entry<K> = { key: K; label: string; agreed: boolean; inPlan: boolean };

export type AgreedList = {
  /** False when no plan is on record and nobody wrote a list: nothing is known to be agreed. */
  known: boolean;
  services: Entry<Service>[];
  platforms: Entry<PublishingPlatform>[];
  /** For a plan that only gives a number of platforms. */
  unnamedPlatforms: number | null;
  items: { text: string; agreed: boolean; source: ItemSource }[];
  /** Whether anything in the plans was left out, or anything added. */
  differs: boolean;
};

/** Everything a purchase brings with it, as keys. */
export function planKeys(plan: ListedPlan) {
  return [
    ...servicesIn(plan).map(serviceKey),
    ...(plan.platforms ?? []).map(platformKey),
    ...plan.inclusions.filter((line) => !LINE_SERVICES[line]).map(itemKey),
  ];
}

function servicesIn(plan: ListedPlan): Service[] {
  const work = plan.planCode ? PLAN_CATALOG[plan.planCode].clientWork.map((w) => w.type) : [];
  return SERVICES.filter((s) => work.includes(s));
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The list as it stands. `promised` is what sales promised beyond the plans, from an accepted handoff. */
export function agreedList(
  plans: readonly ListedPlan[],
  differences: Differences,
  promised: readonly string[] = [],
): AgreedList {
  const removed = new Set(differences.removed);
  const added = new Set(differences.added);
  const planned = new Set(plans.flatMap(planKeys));
  const entry = <K extends string>(value: K, key: string, label: string): Entry<K> => ({
    key: value,
    label,
    inPlan: planned.has(key),
    agreed: (planned.has(key) && !removed.has(key)) || added.has(key),
  });

  const planLines = plans.flatMap((p) => p.inclusions);
  const texts: { text: string; source: ItemSource }[] = [
    ...planLines.filter((line) => !LINE_SERVICES[line]).map((text) => ({ text, source: "plan" as const })),
    // Sales often write a promise in the plan's own words: that is the plan's line, not another one.
    ...promised.filter((p) => p.trim() && !planLines.some((l) => same(l, p))).map((text) => ({ text: text.trim(), source: "sale" as const })),
    ...differences.added.filter((k) => k.startsWith("item:")).map((k) => ({ text: k.slice(5), source: "added" as const })),
  ];
  const items = texts
    .filter(({ text }, i) => texts.findIndex((t) => same(t.text, text)) === i)
    .map(({ text, source }) => ({ text, source, agreed: source === "added" || !removed.has(itemKey(text)) }));

  return {
    known: plans.length > 0 || removed.size > 0 || added.size > 0,
    services: SERVICES.map((s) => entry(s, serviceKey(s), SERVICE_LABELS[s])),
    platforms: PUBLISHING_PLATFORMS.map((p) => entry(p, platformKey(p), PUBLISHING_PLATFORM_LABELS[p])),
    unnamedPlatforms: plans.find((p) => !p.platforms && p.platformCount)?.platformCount ?? null,
    items,
    differs: removed.size > 0 || added.size > 0,
  };
}

export const agreedServices = (list: AgreedList) => list.services.filter((s) => s.agreed);
export const agreedPlatforms = (list: AgreedList) => list.platforms.filter((p) => p.agreed);

/** What the plans list that this client did not take. */
export const leftOut = (list: AgreedList) => [
  ...list.services.filter((s) => s.inPlan && !s.agreed).map((s) => s.label),
  ...list.platforms.filter((p) => p.inPlan && !p.agreed).map((p) => `Publishing on ${p.label}`),
  ...list.items.filter((i) => !i.agreed).map((i) => i.text),
];

/**
 * The plans' own wording for what was agreed, line by line, for call preparation and emails.
 * A line whose service was left out is gone; one that counts platforms names the agreed ones when
 * they are not the plan's; a service that no line covers any more is named by itself.
 */
export function agreedLines(plans: readonly ListedPlan[], list: AgreedList): { planId: string | null; text: string }[] {
  const has = new Set<string>(agreedServices(list).map((s) => s.key));
  const platforms = agreedPlatforms(list);
  const changed = list.platforms.some((p) => p.agreed !== p.inPlan);
  const covered = new Set<string>();
  const lines: { planId: string | null; text: string }[] = [];
  const push = (planId: string | null, text: string) => {
    if (!lines.some((l) => same(l.text, text))) lines.push({ planId, text });
  };
  const publishing =
    platforms.length > 0
      ? `Publication on ${platforms.length === 1 ? "" : `${platforms.length} platforms: `}${platforms.map((p) => p.label).join(", ")}`
      : "Publication, platforms to be confirmed";

  for (const plan of plans) {
    for (const line of plan.inclusions) {
      const services = LINE_SERVICES[line];
      if (!services) {
        if (list.items.some((i) => i.agreed && same(i.text, line))) push(plan.id, line);
        continue;
      }
      if (!services.every((s) => has.has(s))) continue;
      services.forEach((s) => covered.add(s));
      push(plan.id, changed && services.includes("publishing") ? publishing : line);
    }
  }
  for (const service of agreedServices(list)) {
    if (covered.has(service.key)) continue;
    push(null, service.key === "publishing" ? publishing : service.label);
  }
  for (const item of list.items) if (item.agreed && item.source === "added") push(null, item.text);
  return lines;
}

const SERVICE_WORDS: Record<Service, RegExp> = {
  manuscript: /\bghost-?writ/i,
  editorial_review: /\b(editorial review|copy-?edit|line edit|manuscript edit)/i,
  proofreading: /\bproof-?read/i,
  cover: /\b(book|front|back) cover\b|\bcover (design|art)\b|^cover$/i,
  illustrations: /\billustrat/i,
  formatting: /\b(format|typeset)/i,
  publishing: /\bpublish(ing)? (on|to|the book)\b/i,
};

/** The service a card's title is about, when the plans or the client left that service out. */
export const outsideAgreed = (list: AgreedList, title: string) =>
  list.known ? (list.services.find((s) => !s.agreed && SERVICE_WORDS[s.key].test(title)) ?? null) : null;

/** The list as the agent and June read it. */
export const agreedFacts = (list: AgreedList) => ({
  services: agreedServices(list).map((s) => s.label),
  platforms: agreedPlatforms(list).map((p) => p.label),
  notAgreed: leftOut(list),
});

/** What a person sends to change the list: exactly what is agreed. */
export type AgreedChoice = { services: Service[]; platforms: PublishingPlatform[]; items: string[] };

/** The differences to store so that the list becomes exactly this. */
export function differencesFor(plans: readonly ListedPlan[], promised: readonly string[], choice: AgreedChoice): Differences {
  const base = agreedList(plans, NO_DIFFERENCES, promised);
  const baseKeys = [
    ...base.services.filter((s) => s.agreed).map((s) => serviceKey(s.key)),
    ...base.platforms.filter((p) => p.agreed).map((p) => platformKey(p.key)),
    ...base.items.map((i) => itemKey(i.text)),
  ];
  const wanted = [
    ...choice.services.map(serviceKey),
    ...choice.platforms.map(platformKey),
    ...choice.items.map(itemKey),
  ];
  const has = (keys: string[], key: string) => keys.some((k) => same(k, key));
  return {
    removed: baseKeys.filter((k) => !has(wanted, k)),
    added: wanted.filter((k, i) => !has(baseKeys, k) && wanted.findIndex((w) => same(w, k)) === i),
  };
}

/** Said in the timeline: "Proofreading" or "Publishing on Kobo". */
export function keyLabel(key: string) {
  const [kind, value] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (kind === "service") return SERVICE_LABELS[value as Service];
  if (kind === "platform") return `Publishing on ${PUBLISHING_PLATFORM_LABELS[value as PublishingPlatform]}`;
  return value;
}

export type AgreedServicesDto = AgreedList & {
  planNames: string[];
  /** Open cards for each service, so that whoever takes one off the list sees what it stops. */
  cards: { id: string; title: string; service: Service; stage: string; started: boolean }[];
  lastChange: { by: string | null; at: string; reason: string } | null;
  /** Sent back with a change, so that one made meanwhile is never lost. */
  version: string;
  canEdit: boolean;
};
