// How reminder days are counted, with no database.
import { describe, expect, it } from "vitest";

import {
  businessDaysSince,
  inBusinessHours,
  isWeekday,
  parseBusinessHours,
  reminderLevel,
} from "../src/lib/reminders";

// 2031-03-03 is a Monday.
describe("business days", () => {
  it("count weekdays after the day it started, and skip weekends", () => {
    expect(businessDaysSince("2031-03-03", "2031-03-03")).toBe(0);
    expect(businessDaysSince("2031-03-03", "2031-03-06")).toBe(3);
    // Friday to Monday is one business day.
    expect(businessDaysSince("2031-03-07", "2031-03-10")).toBe(1);
    // A whole week is five.
    expect(businessDaysSince("2031-03-03", "2031-03-10")).toBe(5);
    expect(businessDaysSince("2031-03-08", "2031-03-09")).toBe(0);
  });

  it("know a weekend", () => {
    expect(isWeekday("2031-03-07")).toBe(true);
    expect(isWeekday("2031-03-08")).toBe(false);
    expect(isWeekday("2031-03-09")).toBe(false);
  });
});

describe("the level of a reminder", () => {
  it("is a nudge at the limit and an escalation at twice the limit", () => {
    // Forms: a reminder the next business day, escalated at three. Sent Monday.
    expect(reminderLevel("forms_unreturned", "2031-03-03", "2031-03-03")).toBe(0);
    expect(reminderLevel("forms_unreturned", "2031-03-03", "2031-03-04")).toBe(1);
    expect(reminderLevel("forms_unreturned", "2031-03-03", "2031-03-05")).toBe(1);
    expect(reminderLevel("forms_unreturned", "2031-03-03", "2031-03-06")).toBe(2);
    // Still not back after three business days, June is lined up to ring; escalated at six.
    expect(reminderLevel("forms_call", "2031-03-03", "2031-03-05")).toBe(0);
    expect(reminderLevel("forms_call", "2031-03-03", "2031-03-06")).toBe(1);
    expect(reminderLevel("forms_call", "2031-03-03", "2031-03-10")).toBe(1);
    expect(reminderLevel("forms_call", "2031-03-03", "2031-03-11")).toBe(2);
    // Dates owed after a form came back: the next business day.
    expect(reminderLevel("dates_unconfirmed", "2031-03-03", "2031-03-03")).toBe(0);
    expect(reminderLevel("dates_unconfirmed", "2031-03-03", "2031-03-04")).toBe(1);
    // The 1 day review limit is a nudge the next working day.
    expect(reminderLevel("review_waiting", "2031-03-07", "2031-03-07")).toBe(0);
    expect(reminderLevel("review_waiting", "2031-03-07", "2031-03-10")).toBe(1);
    expect(reminderLevel("review_waiting", "2031-03-07", "2031-03-11")).toBe(2);
    // Work waiting on the client: 5.
    expect(reminderLevel("client_waiting", "2031-03-03", "2031-03-07")).toBe(0);
    expect(reminderLevel("client_waiting", "2031-03-03", "2031-03-10")).toBe(1);
    expect(reminderLevel("client_waiting", "2031-03-03", "2031-03-17")).toBe(2);
  });

  it("does not count a weekend against anyone", () => {
    expect(reminderLevel("review_waiting", "2031-03-07", "2031-03-09")).toBe(0);
  });
});

describe("business hours", () => {
  const hours = parseBusinessHours("09:00-18:00");
  it("are a weekday between the hours, in the business zone", () => {
    // In January, Chicago is six hours behind UTC, so 15:00 UTC is 09:00 there.
    expect(inBusinessHours(new Date("2031-01-06T15:00:00Z"), "America/Chicago", hours)).toBe(true);
    expect(inBusinessHours(new Date("2031-01-06T14:59:00Z"), "America/Chicago", hours)).toBe(false);
    expect(inBusinessHours(new Date("2031-01-07T00:00:00Z"), "America/Chicago", hours)).toBe(false);
    // 18:00 is out. A Saturday is out.
    expect(inBusinessHours(new Date("2031-01-07T00:00:00Z"), "America/Chicago", hours)).toBe(false);
    expect(inBusinessHours(new Date("2031-01-11T17:00:00Z"), "America/Chicago", hours)).toBe(false);
  });

  it("are read strictly", () => {
    expect(parseBusinessHours()).toEqual({ start: 540, end: 1080 });
    expect(() => parseBusinessHours("late")).toThrow();
    expect(() => parseBusinessHours("18:00-09:00")).toThrow();
  });
});
