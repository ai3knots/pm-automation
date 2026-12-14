// What an agent tool may reach outside the database: the mailbox, texts, the AI, and a
// way to keep background work going after the reply. Tests hand in their own.
import { type AiConfig, aiConfig, type AiProvider, geminiProvider } from "../ai/provider";
import { type FormSource, googleForms } from "../forms/google";
import type { Mailbox } from "../mail";
import { gmailMailbox } from "../mail/gmail";
import { type TextSender, textSender } from "../sms";

export type AgentServices = {
  env: Record<string, string | undefined>;
  /** Null when email is not set up. */
  mailbox: () => Mailbox | null;
  texts: () => TextSender;
  /** Null when the AI is switched off or not set up. */
  ai: () => { provider: AiProvider; config: AiConfig } | null;
  /** The Google Forms (and the files uploaded on them). Null when Google is not set up. */
  forms: () => FormSource | null;
  /** Work that carries on after the tool has answered. */
  keepAlive: (work: Promise<unknown>) => void;
};

function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
}

export function defaultServices(
  env: Record<string, string | undefined> = process.env,
  keepAlive: (work: Promise<unknown>) => void = (work) => void work.catch(() => {}),
): AgentServices {
  return {
    env,
    mailbox: once(() => {
      try {
        return gmailMailbox(env);
      } catch {
        return null;
      }
    }),
    texts: once(() => textSender()),
    ai: once(() => {
      const config = aiConfig(env);
      if (!config.enabled) return null;
      try {
        return { provider: geminiProvider(env), config };
      } catch {
        return null;
      }
    }),
    forms: once(() => {
      try {
        return googleForms(env);
      } catch {
        return null;
      }
    }),
    keepAlive,
  };
}
