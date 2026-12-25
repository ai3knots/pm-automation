import { describe, expect, test } from "vitest";

import { type CommentDoc, lineText, textComment } from "../src/lib/comment-doc";
import { commentForErp, descriptionForErp, descriptionFromErp } from "../src/lib/erp-text";

const text = (t: string, ...marks: ("bold" | "italic" | "underline")[]) => ({
  type: "text" as const,
  text: t,
  ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }),
});
const p = (...content: NonNullable<Extract<CommentDoc["content"][number], { type: "paragraph" }>["content"]>) => ({ type: "paragraph" as const, content });
const list = (...items: string[]) => ({ type: "bulletList" as const, content: items.map((i) => ({ type: "listItem" as const, content: [p(text(i))] })) });
const doc = (...content: CommentDoc["content"]): CommentDoc => ({ type: "doc", content });
const again = (html: string | null) => descriptionForErp(descriptionFromErp(html, 4000));
const same = (_: string, label: string) => label;

describe("a description for the ERP", () => {
  test("keeps headings and lists on their own lines, and comes back the same", () => {
    const html = descriptionForErp(doc(p(text("What matters", "bold")), list("Warm & hand-painted", "Size = 6 x 9"), p(text("a < b", "italic", "bold"))));
    expect(html).toBe(
      "What matters\n• Warm & hand-painted\n• Size = 6 x 9\n\na < b",
    );
    expect(again(html)).toBe(html);
  });

  test("makes a list of lines typed with dashes", () => {
    const typed = "Build a site:\n\n- About page\n• Book page\n\nAgreed by email.";
    const html = "Build a site:\n• About page\n• Book page\n\nAgreed by email.";
    expect(descriptionForErp(textComment([text(typed)]))).toBe(html);
    expect(descriptionForErp(null, typed)).toBe(html);
    // The same words as plain text there are not a change.
    expect(again(typed)).toBe(html);
  });

  test("reads what the ERP's own editor saves", () => {
    const theirs = '<div>First&nbsp;line<br>second</div>\n<ol><li><p>One <b>bold</b></p><ul><li>Under</li></ul></li></ol><p><br></p><p><a href="https://x.test/a">here</a> <span>it is</span> <img src="data:x" alt="Sketch"></p>last';
    const read = descriptionFromErp(theirs, 4000)!;
    expect(read.content.map((b) => b.type)).toEqual(["paragraph", "orderedList", "paragraph", "paragraph"]);
    expect(JSON.stringify(read)).toContain('"text":"bold","marks":[{"type":"bold"}]');
    expect(again(theirs)).toBe(
      "First line\n\nsecond\n1. One bold\n• Under\n\nhere (https://x.test/a) it is [picture: Sketch]\n\nlast",
    );
    expect(again(again(theirs))).toBe(again(theirs));
  });

  test("is nothing when there is nothing in it, and never too long", () => {
    for (const none of [null, "", "None", "<p><br></p>", "<ul><li></li></ul>"]) expect(again(none)).toBeNull();
    // Their API would take the word out with the tag.
    expect(descriptionForErp(textComment([text("Dear <name>, 2 < 3")]))).toBe("Dear < name>, 2 < 3");
    expect(lineText(descriptionFromErp(`<p>${"a".repeat(9000)}</p>`, 4000)!)).toHaveLength(4000);
  });
});

describe("a comment for the ERP", () => {
  test("is Markdown, with what a person typed left as typed", () => {
    const said = commentForErp(doc(p(text("Two things", "bold"), text(" for a_b *now*")), p(text("- https://x.test/a_b_c")), p(text("- second")), p(text("1. not a list"))), same);
    expect(said).toEqual({ format: "markdown", comment: "**Two things** for a\\_b \\*now\\*\n\n- https://x.test/a_b_c\n- second\n\n1\\. not a list" });
  });

  test("puts the writer in front, and the ERP's name in a mention", () => {
    const mention = { type: "mention" as const, attrs: { id: "s1", label: "Nora" } };
    expect(commentForErp(doc(p(mention, text(" see"))), () => "Nora Ames", "Leo: ").comment).toBe("Leo: @Nora Ames see");
    expect(commentForErp(doc(list("one")), same, "Leo: ").comment).toBe("Leo:\n\n- one");
    // Their Markdown would name this person twice.
    expect(commentForErp(doc(p(mention, text(" *see*"))), () => "Pat O'Neil")).toEqual({ format: "plain", comment: "@Pat O'Neil *see*" });
  });
});
