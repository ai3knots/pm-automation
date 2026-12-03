// The last check on free text before a voice agent may see it.
import { describe, expect, it } from "vitest";

import { screenText } from "../src/lib/screen";

describe("text kept from a voice agent", () => {
  it.each([
    ["credential", "KDP password is hunter2"],
    ["credential", "Her login details are in the email"],
    ["credential", "Account username: jsmith"],
    ["credential", "Door PIN: 4412"],
    ["id_or_payment", "SSN 123-45-6789"],
    ["id_or_payment", "Number on file 123-45-6789"],
    ["id_or_payment", "Paid with 4111 1111 1111 1111"],
    ["id_or_payment", "Routing number to follow"],
    ["id_or_payment", "Sent a photo of the passport"],
    ["birth_date", "DOB 4 May 1980"],
    ["birth_date", "Her date of birth is on the form"],
    ["address", "Ship proofs to 12 Oak Street"],
    ["address", "Their home address changed"],
    ["claim", "Guaranteed Amazon Best Seller tag"],
    ["claim", "Amazon bestseller campaign and management"],
    ["claim", "We guarantee results"],
    ["claim", "This book will definitely sell"],
    ["claim", "Hit #1 in the charts"],
    ["claim", "Coverage on Fox News"],
    ["price", "The extra round costs $150"],
    ["price", "Agreed 200 dollars"],
  ])("recognises %s in %j", (reason, text) => {
    expect(screenText(text)).toContain(reason);
  });

  it.each([
    "Cover concept coming for your approval",
    "Log in to the portal and approve the proof",
    "ISBN 979-0-000000-01-1 and 9780306406157 assigned",
    "Due on 14 March 2027, about 3 weeks from now",
    "Read chapters 9 to 11 and tell us which route you prefer",
    "Pin down a date for the next call",
    "Number one priority is the interior",
    "Publication on 10 platforms",
    "Call back on +1 202 555 0114",
  ])("lets ordinary wording through: %j", (text) => {
    expect(screenText(text)).toEqual([]);
  });
});
