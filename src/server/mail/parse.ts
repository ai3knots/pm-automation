// What an incoming message says, and how far it can be believed. Pure, apart from
// the parsing library.
import PostalMime from "postal-mime";

export type IncomingMail = {
  messageId: string;
  from: string;
  subject: string;
  /** Only what was newly written, without the message being replied to. */
  text: string;
  inReplyTo: string | null;
  /** The earlier messages of the thread, from its References header. */
  references?: string[];
  date: Date | null;
  senderVerified: boolean | null;
  automatic: boolean;
  /** Set when this is a notice that mail of ours could not be delivered. */
  bounce: { failed: string | null; originalId: string | null } | null;
  /** Files sent with it. Small pictures inside the text, such as signature logos, are left out. */
  attachments: { name: string; contentType: string; bytes: Uint8Array }[];
};

/** Inline pictures under this size are taken to be logos and signatures. */
const INLINE_PICTURE_BYTES = 20_000;

/** The new part of a reply: quoted lines and the "On ... wrote:" tail are left off. */
export function newText(text: string) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // The introduction to a quote is sometimes wrapped onto a second line.
    if (/^On .+wrote:\s*$/.test(line) || /^On .+$/.test(line) && /^.*wrote:\s*$/.test(lines[i + 1] ?? "")) {
      break;
    }
    if (/^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}/i.test(line)) break;
    if (!line.startsWith(">")) kept.push(line);
  }
  return kept.join("\n").trim();
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * What the mail server concluded about the sender. Only its own header is believed,
 * which it puts above any the sender wrote.
 */
export function verdict(header: string | undefined, trustedAuthHost = "mx.google.com"): boolean | null {
  const host = trustedAuthHost.trim();
  if (!header || !host) return null;
  const hostPattern = new RegExp(`^\\s*${escapeRegex(host)}\\s*;`, "i");
  if (!hostPattern.test(header)) return null;
  if (/\bdmarc=pass\b/i.test(header)) return true;
  if (/\bdmarc=fail\b/i.test(header)) return false;
  return null;
}

export async function parseMail(
  raw: Uint8Array | string,
  options?: { trustedAuthHost?: string },
): Promise<IncomingMail> {
  const mail = await PostalMime.parse(raw);
  const header = (name: string) => mail.headers.find((h) => h.key === name)?.value;
  const from = (mail.from?.address ?? "").trim().toLowerCase();
  const isNotice = /^(mailer-daemon|postmaster)@/.test(from);
  const auto = header("auto-submitted");
  const date = mail.date ? new Date(mail.date) : null;
  return {
    // A message without one still has to be recognised the next time it is read.
    messageId: mail.messageId ?? `<no-id ${from} ${mail.date ?? ""} ${mail.subject ?? ""}>`,
    from,
    subject: (mail.subject ?? "").trim() || "(no subject)",
    text: newText((mail.text ?? "").replaceAll("\u0000", "")),
    inReplyTo: mail.inReplyTo ?? null,
    references: (header("references") ?? "").match(/<[^<>\s]+>/g) ?? [],
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    senderVerified: verdict(header("authentication-results"), options?.trustedAuthHost),
    automatic:
      isNotice ||
      (auto !== undefined && auto.toLowerCase() !== "no") ||
      header("x-autoreply") !== undefined,
    bounce: isNotice
      ? {
          failed: header("x-failed-recipients")?.split(",")[0].trim().toLowerCase() ?? null,
          originalId: mail.inReplyTo ?? null,
        }
      : null,
    attachments: isNotice
      ? []
      : (mail.attachments ?? []).flatMap((a) => {
          const bytes =
            typeof a.content === "string" ? new TextEncoder().encode(a.content) : new Uint8Array(a.content);
          const contentType = (a.mimeType || "application/octet-stream").toLowerCase();
          const logo = a.disposition === "inline" && contentType.startsWith("image/") && bytes.length < INLINE_PICTURE_BYTES;
          if (logo || bytes.length === 0) return [];
          return [{ name: (a.filename || "attachment").slice(0, 200), contentType, bytes }];
        }),
  };
}
