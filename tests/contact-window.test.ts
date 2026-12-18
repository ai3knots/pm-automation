import { describe, expect, it } from "vitest";

import { callbackSlots } from "../src/lib/call-slots";
import { inCallWindow, mayCallOn, parseContactHours, partOfDay, weekdayOf } from "../src/lib/contact-window";

const h = (s: string, e: string) => ({ start: Number(s.slice(0, 2)) * 60 + Number(s.slice(3)), end: Number(e.slice(0, 2)) * 60 + Number(e.slice(3)) });

describe("what hours a client asked for", () => {
  it("reads 'after 5' as the evening", () => {
    expect(parseContactHours("after 5")).toEqual(h("17:00", "21:00"));
    expect(parseContactHours("After 5pm please")).toEqual(h("17:00", "21:00"));
    expect(parseContactHours("after 9")).toEqual(h("09:00", "21:00"));
  });
  it("reads ranges with and without am or pm", () => {
    expect(parseContactHours("5-8")).toEqual(h("17:00", "20:00"));
    expect(parseContactHours("9-5")).toEqual(h("09:00", "17:00"));
    expect(parseContactHours("9am - 12pm")).toEqual(h("09:00", "12:00"));
    expect(parseContactHours("11 to 2pm")).toEqual(h("11:00", "14:00"));
    expect(parseContactHours("6:30pm to 8:30pm")).toEqual(h("18:30", "20:30"));
  });
  it("reads before and parts of the day", () => {
    expect(parseContactHours("before 10am")).toEqual(h("08:00", "10:00"));
    expect(parseContactHours("mornings")).toEqual(h("09:00", "12:00"));
    expect(parseContactHours("weekday evenings")).toEqual(h("17:00", "21:00"));
    expect(parseContactHours("mornings and evenings")).toEqual(h("09:00", "12:00"));
  });
  it("leaves it open when nothing useful was said, and never goes outside safe hours", () => {
    expect(parseContactHours("anytime")).toBeNull();
    expect(parseContactHours("")).toBeNull();
    expect(parseContactHours(null)).toBeNull();
    expect(parseContactHours("text me first")).toBeNull();
    expect(parseContactHours("after 11pm")).toBeNull();
    expect(parseContactHours("6am to 10pm")).toEqual(h("08:00", "21:00"));
  });
});

describe("which days and moments may be rung", () => {
  it("names the weekday", () => {
    expect(weekdayOf("2026-12-18")).toBe("fri");
    expect(weekdayOf("2026-12-20")).toBe("sun");
  });
  it("uses weekdays when the client named no days, and only their days when they did", () => {
    expect(mayCallOn("2026-12-19", null)).toBe(false);
    expect(mayCallOn("2026-12-18", [])).toBe(true);
    expect(mayCallOn("2026-12-18", ["tue", "thu"])).toBe(false);
    expect(mayCallOn("2026-12-19", ["sat"])).toBe(true);
  });
  it("checks the hour in the client's own zone", () => {
    const evening = h("17:00", "21:00");
    // 22:30 UTC on a Friday is 17:30 in New York.
    expect(inCallWindow(new Date("2026-12-18T22:30:00Z"), "America/New_York", evening, null)).toBe(true);
    expect(inCallWindow(new Date("2026-12-18T20:30:00Z"), "America/New_York", evening, null)).toBe(false);
    expect(inCallWindow(new Date("2026-12-18T22:30:00Z"), "America/New_York", evening, ["mon"])).toBe(false);
  });
  it("offers call backs in the part of the day the client prefers", () => {
    expect(partOfDay(h("17:00", "21:00"))).toBe("evening");
    expect(partOfDay(h("09:00", "12:00"))).toBe("morning");
    expect(callbackSlots("2026-12-17", { hours: h("17:00", "21:00"), days: null })).toEqual(["tomorrow evening", "Monday evening"]);
    expect(callbackSlots("2026-12-17", { hours: null, days: ["tue", "thu"] })).toEqual(["Tuesday morning", "Thursday afternoon"]);
    expect(callbackSlots("2026-12-17")).toEqual(["tomorrow morning", "Monday afternoon"]);
  });
});
