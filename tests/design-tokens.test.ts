import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const root = css.match(/:root\s*\{([^}]*)\}/)![1];
const tokens = new Map(
  [...root.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\s*;/g)].map((m) => [m[1], m[2]]),
);

function luminance(name: string): number {
  const hex = tokens.get(name);
  if (!hex) throw new Error(`No hex token --${name}`);
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Text token, then every surface it is written on. */
const TEXT: [string, string[]][] = [
  ["foreground", ["background", "card", "muted"]],
  ["muted-foreground", ["background", "card", "muted"]],
  ["primary-foreground", ["primary"]],
  ["primary", ["background", "card"]],
  ["accent-foreground", ["accent"]],
  ["secondary-foreground", ["secondary"]],
  ["destructive", ["background", "card", "alert-surface"]],
  ["idle", ["idle-surface", "card"]],
  ["ours", ["ours-surface", "card"]],
  ["theirs", ["theirs-surface", "card"]],
  ["done", ["done-surface", "card"]],
  ["tint-blue", ["tint-blue-surface"]],
  ["tint-violet", ["tint-violet-surface"]],
  ["tint-plum", ["tint-plum-surface"]],
  ["tint-teal", ["tint-teal-surface"]],
  ["tint-brown", ["tint-brown-surface"]],
  ["tint-slate", ["tint-slate-surface"]],
  ["sidebar-foreground", ["sidebar"]],
  ["sidebar-accent-foreground", ["sidebar-accent"]],
];

describe("design tokens", () => {
  it.each(TEXT.flatMap(([text, surfaces]) => surfaces.map((surface) => [text, surface])))(
    "%s text is readable on %s",
    (text, surface) => {
      expect(contrast(text, surface)).toBeGreaterThanOrEqual(4.5);
    },
  );

  // Control outlines and focus rings need to be seen, not read.
  it.each([
    ["input", "card"],
    ["ring", "card"],
    ["ring", "background"],
  ])("%s stands out from %s", (line, surface) => {
    expect(contrast(line, surface)).toBeGreaterThanOrEqual(3);
  });
});
