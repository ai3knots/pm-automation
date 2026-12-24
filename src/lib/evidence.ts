// Where the AI says it noticed something, as a person should read it.

const RECORD_ID = /\s*[([]?\b(?:id:?\s*)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b[)\]]?/gi;

/** The evidence without our record numbers, which mean nothing to anyone reading it. */
export const plainEvidence = (evidence: string[]) =>
  evidence.map((e) => e.replace(RECORD_ID, "").replace(/\s+([:;,.])/g, "$1").trim()).filter((e) => /\w/.test(e));

export const noticedFrom = (evidence: string[]) =>
  `Noticed from: ${plainEvidence(evidence).join("; ") || "the project record"}`;
