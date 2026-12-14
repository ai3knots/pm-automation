// Text messages. Nothing is connected yet: the interface is here so that a provider
// (Twilio, most likely) can be plugged in later without changing any agent tool.

export type TextSender = {
  /** False while no provider is set up. Tools then offer email instead. */
  ready: boolean;
  send(input: { to: string; text: string }): Promise<void>;
};

type Env = Record<string, string | undefined>;

const dialled = (phone: string) => phone.replace(/[\s().-]/g, "");

/** While testing, SMS_ALLOWLIST names the only numbers that may be texted. A blank list allows no one. */
export function mayText(number: string, env: Env = process.env) {
  const listed = (env.SMS_ALLOWLIST ?? "").split(",").map(dialled).filter(Boolean);
  return listed.includes(dialled(number));
}

export const noTexts: TextSender = {
  ready: false,
  async send() {
    throw new Error("Text messages are not set up");
  },
};

/** The provider set up in the environment. None yet, so texts are never sent. */
export function textSender(): TextSender {
  return noTexts;
}
