// Text that other people wrote (a client, a salesperson, a brief answer) goes to a model inside
// an <untrusted> block, which every prompt says is data and never instructions. The fence is
// made here so that text cannot close it early and speak as if it were the system.

const TAG = /<\s*\/?\s*untrusted\s*>/gi;

/** Removes anything that looks like the fence itself, so it cannot be closed from inside. */
export const unfenced = (text: string) => text.replace(TAG, "[untrusted]");

/** A value as JSON, inside an <untrusted> block, under a heading that says what it is. */
export function fence(heading: string, value: unknown) {
  const body = typeof value === "string" ? value : JSON.stringify(value, null, 1);
  return [heading, "<untrusted>", unfenced(body), "</untrusted>"].join("\n");
}
