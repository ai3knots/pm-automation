"use client";

// The questions front sales answers about a sale. Shared by the handoff page and the
// close-deal dialog, so both ask and save exactly the same things.
import { CheckboxGroup, CheckField, SelectField, TextAreaField, TextField, ToggleField } from "@/components/form-fields";
import { optionsFrom } from "@/lib/brief-fields";
import {
  DATE_FLEXIBILITIES,
  DATE_FLEXIBILITY_LABELS,
  DEADLINE_REASON_LABELS,
  DEADLINE_REASONS,
  DECISION_MAKER_LABELS,
  DECISION_MAKERS,
  GOAL_LABELS,
  GOALS,
  type InterestLevel,
  NEXT_MOVE_LABELS,
  NEXT_MOVES,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUSES,
  REVISION_TERMS,
  REVISION_TERMS_LABELS,
  RISK_FLAG_LABELS,
  RISK_FLAGS,
  SALES_FORM_STATE_LABELS,
  SALES_FORM_STATES,
  SALES_FORM_TYPES,
  SPECIAL_REQUEST_SUGGESTIONS,
  WEEKDAYS,
} from "@/lib/handoff";
import { BRIEF_TYPE_LABELS, type BriefType, MANUSCRIPT_STATUS_LABELS, MANUSCRIPT_STATUSES } from "@/lib/intake";
import type { HandoffDto } from "@/lib/intake-types";

export type HandoffValues = {
  manuscriptStatus: string;
  manuscriptWordCount: string;
  manuscriptNotes: string;
  manuscriptArrivesOn: string;
  manuscriptNextMove: string;
  forms: Record<BriefType, string>;
  deadlineReason: string;
  targetDate: string;
  dateFlexibility: string;
  /** Plan lines ticked, then anything else sales promised, one per line. */
  deliverablesTicked: string[];
  deliverablesOther: string;
  noDeliverables: boolean;
  revisionTerms: string;
  extrasGiven: string;
  hotAddons: string;
  warmAddons: string;
  promises: string;
  noPromises: boolean;
  paymentStatus: string;
  workMayStartUnpaid: string;
  riskFlags: string[];
  noRisk: boolean;
  riskNote: string;
  needsSignoff: boolean;
  signoffNote: string;
  decisionMaker: string;
  decisionMakerNote: string;
  contactDays: string[];
  contactHours: string;
  language: string;
  goal: string;
  successNote: string;
  comparables: string;
  specialRequests: string;
  clientExpectations: string;
};

export const WEEKDAY_LABELS = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
const addonLines = (details: HandoffDto["details"], level: InterestLevel) =>
  details?.addons?.filter((a) => a.interest === level).map((a) => a.name).join("\n") ?? "";

export function toValues(
  details: HandoffDto["details"],
  forms?: HandoffDto["forms"],
  planLines: string[] = [],
): HandoffValues {
  const promised = details?.deliverablesPromised ?? null;
  const bought = new Set(planLines);
  return {
    manuscriptStatus: details?.manuscriptStatus ?? "",
    manuscriptWordCount: String(details?.manuscriptWordCount ?? ""),
    manuscriptNotes: details?.manuscriptNotes ?? "",
    manuscriptArrivesOn: details?.manuscriptArrivesOn ?? "",
    manuscriptNextMove: details?.manuscriptNextMove ?? "",
    forms: Object.fromEntries(
      SALES_FORM_TYPES.map((type) => [type, forms?.[type] ?? ""]),
    ) as HandoffValues["forms"],
    deadlineReason: details?.deadlineReason ?? "",
    targetDate: details?.targetDate ?? "",
    dateFlexibility: details?.dateFlexibility ?? "",
    deliverablesTicked: promised?.filter((p) => bought.has(p)) ?? [],
    deliverablesOther: promised?.filter((p) => !bought.has(p)).join("\n") ?? "",
    noDeliverables: promised?.length === 0,
    revisionTerms: details?.revisionTerms ?? "",
    extrasGiven: details?.extrasGiven ?? "",
    hotAddons: addonLines(details, "hot"),
    warmAddons: addonLines(details, "warm"),
    promises: details?.promises?.join("\n") ?? "",
    noPromises: details?.promises?.length === 0,
    paymentStatus: details?.paymentStatus ?? "",
    workMayStartUnpaid:
      details?.workMayStartUnpaid === null || details?.workMayStartUnpaid === undefined
        ? ""
        : details.workMayStartUnpaid
          ? "yes"
          : "no",
    riskFlags: details?.riskFlags ?? [],
    noRisk: details?.riskFlags?.length === 0,
    riskNote: details?.riskNote ?? "",
    needsSignoff: details?.needsSignoff ?? false,
    signoffNote: details?.signoffNote ?? "",
    decisionMaker: details?.decisionMaker ?? "",
    decisionMakerNote: details?.decisionMakerNote ?? "",
    contactDays: details?.contactDays ?? [],
    contactHours: details?.contactHours ?? "",
    language: details?.language ?? "",
    goal: details?.goal ?? "",
    successNote: details?.successNote ?? "",
    comparables: details?.comparables ?? "",
    specialRequests: details?.specialRequests?.join("\n") ?? "",
    clientExpectations: details?.clientExpectations ?? "",
  };
}

/** The form as the API expects it. For the lists, empty means "none" and null "not asked". */
export function toBody(v: HandoffValues) {
  const text = (value: string) => value.trim() || null;
  const list = (items: string[], none: boolean) => (none ? [] : items.length > 0 ? items : null);
  const addons = [
    ...lines(v.hotAddons).map((name) => ({ name, interest: "hot" as const })),
    ...lines(v.warmAddons).map((name) => ({ name, interest: "warm" as const })),
  ];
  return {
    manuscriptStatus: text(v.manuscriptStatus),
    manuscriptWordCount: text(v.manuscriptWordCount) && Number(v.manuscriptWordCount),
    manuscriptNotes: text(v.manuscriptNotes),
    manuscriptArrivesOn: text(v.manuscriptArrivesOn),
    manuscriptNextMove: text(v.manuscriptNextMove),
    forms: Object.fromEntries(Object.entries(v.forms).filter(([, state]) => state)),
    deadlineReason: text(v.deadlineReason),
    targetDate: v.deadlineReason === "none" ? null : text(v.targetDate),
    dateFlexibility: v.deadlineReason === "none" ? null : text(v.dateFlexibility),
    deliverablesPromised: list([...v.deliverablesTicked, ...lines(v.deliverablesOther)], v.noDeliverables),
    revisionTerms: text(v.revisionTerms),
    extrasGiven: text(v.extrasGiven),
    addons: addons.length > 0 ? addons : null,
    promises: list(lines(v.promises), v.noPromises),
    paymentStatus: text(v.paymentStatus),
    workMayStartUnpaid: v.workMayStartUnpaid ? v.workMayStartUnpaid === "yes" : null,
    riskFlags: list(v.riskFlags, v.noRisk),
    riskNote: text(v.riskNote),
    needsSignoff: v.needsSignoff,
    signoffNote: v.needsSignoff ? text(v.signoffNote) : null,
    decisionMaker: text(v.decisionMaker),
    decisionMakerNote: text(v.decisionMakerNote),
    contactDays: v.contactDays.length > 0 ? v.contactDays : null,
    contactHours: text(v.contactHours),
    language: text(v.language),
    goal: text(v.goal),
    successNote: text(v.successNote),
    comparables: text(v.comparables),
    specialRequests: list(lines(v.specialRequests), false),
    clientExpectations: text(v.clientExpectations),
  };
}

function Group({ id, title, hint, children }: { id?: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset id={id} className="flex scroll-mt-6 flex-col gap-4 border-t pt-5 first:border-t-0 first:pt-0">
      <legend className="float-left mb-0 w-full text-base font-semibold">{title}</legend>
      {hint && <p className="-mt-2 text-sm text-muted-foreground">{hint}</p>}
      {children}
    </fieldset>
  );
}

export function HandoffFields({
  values,
  set,
  planLines,
  sectionId,
}: {
  values: HandoffValues;
  set: <K extends keyof HandoffValues>(key: K, value: HandoffValues[K]) => void;
  /** What the plans include, to tick promised deliverables from. */
  planLines: string[];
  /** Where each checklist field sits, for jumping to it. */
  sectionId?: (key: string) => string;
}) {
  const id = (key: string) => sectionId?.(key);
  const text = (key: "manuscriptStatus" | "manuscriptWordCount" | "manuscriptNotes" | "manuscriptArrivesOn" | "targetDate" | "extrasGiven" | "hotAddons" | "warmAddons" | "promises" | "riskNote" | "signoffNote" | "decisionMakerNote" | "contactHours" | "language" | "successNote" | "comparables" | "specialRequests" | "clientExpectations" | "deliverablesOther") => ({
    value: values[key],
    onChange: (value: string) => set(key, value),
  });
  const choice = (key: "manuscriptNextMove" | "deadlineReason" | "dateFlexibility" | "revisionTerms" | "paymentStatus" | "workMayStartUnpaid" | "decisionMaker" | "goal") => ({
    value: values[key],
    onChange: (value: string) => set(key, value),
  });
  const hasDate = values.deadlineReason !== "" && values.deadlineReason !== "none";

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Group
        id={id("briefForms")}
        title="Brief forms you sent"
        hint="Say which forms went to the client. Only these are tracked, and the project waits on them."
      >
        <div className="flex flex-col gap-3">
          {SALES_FORM_TYPES.map((type) => (
            <ToggleField
              key={type}
              label={BRIEF_TYPE_LABELS[type]}
              options={optionsFrom(SALES_FORM_STATES, SALES_FORM_STATE_LABELS)}
              value={values.forms[type]}
              onChange={(state) => set("forms", { ...values.forms, [type]: state })}
            />
          ))}
        </div>
      </Group>

      <Group id={id("manuscriptStatus")} title="Manuscript">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <SelectField
            label="Manuscript status"
            noneLabel="Not confirmed"
            options={optionsFrom(MANUSCRIPT_STATUSES, MANUSCRIPT_STATUS_LABELS)}
            value={values.manuscriptStatus}
            onChange={(value) => set("manuscriptStatus", value)}
          />
          <TextField label="Word count" type="number" min={0} {...text("manuscriptWordCount")} />
          <TextField label="Manuscript arrives on" type="date" {...text("manuscriptArrivesOn")} />
          <SelectField
            label="Who has the next move"
            noneLabel="Not said"
            options={optionsFrom(NEXT_MOVES, NEXT_MOVE_LABELS)}
            {...choice("manuscriptNextMove")}
          />
        </div>
        <TextAreaField label="Manuscript notes" {...text("manuscriptNotes")} />
      </Group>

      <Group id={id("deadline")} title="Deadline">
        <div className="grid items-start gap-4 sm:grid-cols-3">
          <SelectField
            label="Why a date matters"
            noneLabel="Not asked"
            options={optionsFrom(DEADLINE_REASONS, DEADLINE_REASON_LABELS)}
            {...choice("deadlineReason")}
          />
          <TextField label="Target date" type="date" disabled={!hasDate} {...text("targetDate")} />
          <SelectField
            label="How firm"
            noneLabel="Not asked"
            disabled={!hasDate}
            options={optionsFrom(DATE_FLEXIBILITIES, DATE_FLEXIBILITY_LABELS)}
            {...choice("dateFlexibility")}
          />
        </div>
      </Group>

      <Group id={id("deliverables")} title="What was promised" hint="Tick what the client was told they would get.">
        {planLines.length > 0 && (
          <CheckboxGroup
            label="From the plan"
            options={planLines.map((line) => ({ value: line, label: line }))}
            value={values.deliverablesTicked}
            onChange={(next) => set("deliverablesTicked", next)}
          />
        )}
        <TextAreaField
          label="Anything else promised (one per line)"
          disabled={values.noDeliverables}
          {...text("deliverablesOther")}
        />
        <CheckField
          label="Nothing was promised"
          checked={values.noDeliverables}
          onChange={(checked) => set("noDeliverables", checked)}
        />
        <div id={id("revisionTerms")} className="scroll-mt-6">
          <SelectField
            label="Revision terms"
            noneLabel="Not said"
            options={optionsFrom(REVISION_TERMS, REVISION_TERMS_LABELS)}
            {...choice("revisionTerms")}
          />
        </div>
        <TextAreaField label="Free items, discounts or bonuses given" {...text("extrasGiven")} />
        <div id={id("promisesMade")} className="flex scroll-mt-6 flex-col gap-2">
          <TextAreaField
            label="Other promises made during the sale (one per line)"
            disabled={values.noPromises}
            {...text("promises")}
          />
          <CheckField
            label="No other promises were made"
            checked={values.noPromises}
            onChange={(checked) => set("noPromises", checked)}
          />
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <TextAreaField label="Add-ons they are keen on (one per line)" {...text("hotAddons")} />
          <TextAreaField label="Add-ons they might want later (one per line)" {...text("warmAddons")} />
        </div>
      </Group>

      <Group id={id("paymentStatus")} title="Payment">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <SelectField
            label="Payment status"
            noneLabel="Not said"
            options={optionsFrom(PAYMENT_STATUSES, PAYMENT_STATUS_LABELS)}
            {...choice("paymentStatus")}
          />
          <ToggleField
            label="Work may start before the final payment"
            options={[
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" },
            ]}
            {...choice("workMayStartUnpaid")}
          />
        </div>
      </Group>

      <Group
        id={id("riskFlags")}
        title="Risks"
        hint="For the team only. Never shown to the client or given to a voice agent."
      >
        <CheckboxGroup
          label="Anything to know before we speak to them"
          options={optionsFrom(RISK_FLAGS, RISK_FLAG_LABELS)}
          value={values.riskFlags}
          onChange={(next) => set("riskFlags", next)}
        />
        <CheckField
          label="No risks to flag"
          checked={values.noRisk}
          onChange={(checked) => set("noRisk", checked)}
        />
        <TextAreaField label="Risk note" {...text("riskNote")} />
        <CheckField
          label="The PM should approve before the client hears about this"
          checked={values.needsSignoff}
          onChange={(checked) => set("needsSignoff", checked)}
        />
        {values.needsSignoff && <TextAreaField label="What needs approving" {...text("signoffNote")} />}
      </Group>

      <Group title="The client">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <SelectField
            label="Who decides"
            noneLabel="Not asked"
            options={optionsFrom(DECISION_MAKERS, DECISION_MAKER_LABELS)}
            {...choice("decisionMaker")}
          />
          <TextField label="Their name, if someone else" {...text("decisionMakerNote")} />
          <TextField label="Best contact hours" {...text("contactHours")} />
          <TextField label="Language" {...text("language")} />
          <SelectField
            label="Their goal"
            noneLabel="Not asked"
            options={optionsFrom(GOALS, GOAL_LABELS)}
            {...choice("goal")}
          />
          <TextField label="What success looks like" {...text("successNote")} />
        </div>
        <CheckboxGroup
          label="Best days to reach them"
          options={WEEKDAYS.map((day) => ({ value: day, label: WEEKDAY_LABELS[day] }))}
          value={values.contactDays}
          onChange={(next) => set("contactDays", next)}
        />
        <TextAreaField label="Books they compare theirs to" {...text("comparables")} />
        <TextAreaField
          label="Special requests (one per line)"
          hint={`For example: ${SPECIAL_REQUEST_SUGGESTIONS.join("; ")}`}
          {...text("specialRequests")}
        />
        <TextAreaField label="What they expect (optional)" {...text("clientExpectations")} />
      </Group>
    </div>
  );
}

/** What the handoff still lacks before the PM can accept it, in the checklist's words. */
export function missingFrom(v: HandoffValues): string[] {
  const body = toBody(v);
  const missing: string[] = [];
  if (!body.manuscriptStatus) missing.push("Manuscript status");
  if (SALES_FORM_TYPES.some((type) => !v.forms[type])) missing.push("Brief forms sent");
  if (!body.deadlineReason || (body.deadlineReason !== "none" && !body.targetDate)) missing.push("Deadline");
  if (!body.deliverablesPromised) missing.push("Promised deliverables");
  if (!body.revisionTerms) missing.push("Revision terms");
  if (!body.promises) missing.push("Promises made during sale");
  if (!body.paymentStatus) missing.push("Payment status");
  if (!body.riskFlags) missing.push("Risk flags");
  return missing;
}
