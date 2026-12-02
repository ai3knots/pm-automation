"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { CheckboxGroup, SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { SaveBar } from "@/components/layout/save-bar";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { api } from "@/lib/api";
import { optionsFrom } from "@/lib/brief-fields";
import { useDraft } from "@/lib/draft";
import {
  BOOK_CATEGORIES,
  BOOK_CATEGORY_LABELS,
  BOOK_FORMATS,
  BOOK_FORMAT_LABELS,
  PUBLISHING_PLATFORMS,
  PUBLISHING_PLATFORM_LABELS,
  TRIM_SIZES,
  trimSizeLabel,
} from "@/lib/intake";
import type { BookDetailsDto } from "@/lib/intake-types";
import { parseDollars, toDollars } from "@/lib/money";
import { useUnsavedWarning } from "@/lib/unsaved";
import { cn } from "@/lib/utils";

const TEXT = [
  "subtitle",
  "authorName",
  "contributors",
  "description",
  "trimSizeOther",
  "isbnEbook",
  "isbnPaperback",
  "isbnHardcover",
  "imprintName",
] as const;
const LINES = ["keywords", "publishingCategories"] as const;
const CHOICES = ["formats", "platforms", "trimSizes"] as const;
const PRICES = ["ebookPriceCents", "paperbackPriceCents", "hardcoverPriceCents"] as const;

type Values = Record<
  (typeof TEXT)[number] | (typeof LINES)[number] | (typeof PRICES)[number] | "category" | "rights",
  string
> &
  Record<(typeof CHOICES)[number], string[]>;

function toValues(details: BookDetailsDto | null): Values {
  return Object.fromEntries([
    ...TEXT.map((key) => [key, details?.[key] ?? ""]),
    ...LINES.map((key) => [key, details?.[key]?.join("\n") ?? ""]),
    ...CHOICES.map((key) => [key, details?.[key] ?? []]),
    ...PRICES.map((key) => [key, toDollars(details?.[key])]),
    ["category", details?.category ?? ""],
    [
      "rights",
      details?.ownsPublishingRights == null ? "" : details.ownsPublishingRights ? "yes" : "no",
    ],
  ]) as Values;
}

/** Only the fields that changed, in the shape the API expects. */
function toChanges(values: Values, saved: Values) {
  const changed = (key: keyof Values) => String(values[key]) !== String(saved[key]);
  const lines = (text: string, separator: RegExp) => {
    const list = text
      .split(separator)
      .map((line) => line.trim())
      .filter(Boolean);
    return list.length > 0 ? list : null;
  };
  return Object.fromEntries([
    ...TEXT.filter(changed).map((key) => [key, values[key] || null]),
    ...LINES.filter(changed).map((key) => [
      key,
      lines(values[key], key === "keywords" ? /[\n,]/ : /\n/),
    ]),
    ...CHOICES.filter(changed).map((key) => [key, values[key].length ? values[key] : null]),
    ...PRICES.filter(changed).map((key) => [key, parseDollars(values[key])]),
    ...(changed("category") ? [["category", values.category || null]] : []),
    ...(changed("rights")
      ? [["ownsPublishingRights", values.rights ? values.rights === "yes" : null]]
      : []),
  ]);
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <FieldSet className="gap-4 border-t pt-4">
      <FieldLegend className="float-left w-full font-heading font-semibold">{title}</FieldLegend>
      {children}
    </FieldSet>
  );
}

/** Points out a detail a brief has just filled. */
function Detail({ filled, children }: { filled: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("min-w-0", filled && "rounded-lg bg-done-surface p-3")}>
      {children}
      {filled && <p className="mt-1.5 text-xs text-done">Filled from the brief</p>}
    </div>
  );
}

export function BookDetailsForm({
  projectId,
  details,
  filled,
}: {
  projectId: string;
  details: BookDetailsDto | null;
  /** Details a brief has just filled. */
  filled: string[];
}) {
  const queryClient = useQueryClient();
  const draft = useDraft(toValues(details));
  useUnsavedWarning(draft.dirty);

  const save = useMutation({
    mutationFn: async (values: Values) =>
      api(`/projects/${projectId}/book-details`, {
        method: "PATCH",
        body: toChanges(values, draft.saved),
      }),
    onSuccess: async (_data, sent) => {
      draft.accept(sent);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    save.reset();
    draft.set(key, value);
  }
  const text = (key: Exclude<keyof Values, (typeof CHOICES)[number]>) => ({
    value: draft.values[key],
    onChange: (value: string) => set(key, value),
  });
  const choices = (key: (typeof CHOICES)[number]) => ({
    value: draft.values[key],
    onChange: (value: string[]) => set(key, value),
  });
  const was = (name: keyof BookDetailsDto) => filled.includes(name);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(draft.values);
      }}
    >
      <SensitiveWarning />
      <Group title="The book">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Detail filled={was("subtitle")}>
            <TextField label="Subtitle" {...text("subtitle")} />
          </Detail>
          <Detail filled={was("authorName")}>
            <TextField label="Author or pen name" {...text("authorName")} />
          </Detail>
        </div>
        <Detail filled={was("contributors")}>
          <TextAreaField label="Other contributors" {...text("contributors")} />
        </Detail>
        <Detail filled={was("category")}>
          <SelectField
            label="Category"
            noneLabel="Not confirmed"
            options={optionsFrom(BOOK_CATEGORIES, BOOK_CATEGORY_LABELS)}
            {...text("category")}
          />
        </Detail>
        <Detail filled={was("description")}>
          <TextAreaField label="Book description" {...text("description")} />
        </Detail>
      </Group>

      <Group title="How readers find it">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Detail filled={was("keywords")}>
            <TextAreaField label="Keywords (one per line)" {...text("keywords")} />
          </Detail>
          <Detail filled={was("publishingCategories")}>
            <TextAreaField
              label="Publishing categories (up to 3, one per line)"
              {...text("publishingCategories")}
            />
          </Detail>
        </div>
      </Group>

      <Group title="Formats and where it sells">
        <Detail filled={was("formats")}>
          <CheckboxGroup
            label="Formats"
            options={optionsFrom(BOOK_FORMATS, BOOK_FORMAT_LABELS)}
            {...choices("formats")}
          />
        </Detail>
        <Detail filled={was("platforms")}>
          <CheckboxGroup
            label="Target platforms"
            options={optionsFrom(PUBLISHING_PLATFORMS, PUBLISHING_PLATFORM_LABELS)}
            {...choices("platforms")}
          />
        </Detail>
        <Detail filled={was("trimSizes")}>
          <CheckboxGroup
            label="Trim sizes"
            options={optionsFrom(TRIM_SIZES, trimSizeLabel)}
            {...choices("trimSizes")}
          />
        </Detail>
        <Detail filled={was("trimSizeOther")}>
          <TextField label="Other trim size" {...text("trimSizeOther")} />
        </Detail>
      </Group>

      <Group title="ISBNs, imprint and prices">
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Detail filled={was("isbnEbook")}>
            <TextField label="ISBN: eBook" {...text("isbnEbook")} />
          </Detail>
          <Detail filled={was("isbnPaperback")}>
            <TextField label="ISBN: paperback" {...text("isbnPaperback")} />
          </Detail>
          <Detail filled={was("isbnHardcover")}>
            <TextField label="ISBN: hardcover" {...text("isbnHardcover")} />
          </Detail>
          <Detail filled={was("ebookPriceCents")}>
            <TextField
              label="eBook price in dollars"
              inputMode="decimal"
              {...text("ebookPriceCents")}
            />
          </Detail>
          <Detail filled={was("paperbackPriceCents")}>
            <TextField
              label="Paperback price in dollars"
              inputMode="decimal"
              {...text("paperbackPriceCents")}
            />
          </Detail>
          <Detail filled={was("hardcoverPriceCents")}>
            <TextField
              label="Hardcover price in dollars"
              inputMode="decimal"
              {...text("hardcoverPriceCents")}
            />
          </Detail>
          <Detail filled={was("imprintName")}>
            <TextField label="Imprint name" {...text("imprintName")} />
          </Detail>
        </div>
      </Group>

      <Group title="Rights">
        <Detail filled={was("ownsPublishingRights")}>
          <SelectField
            label="Client owns copyright and publishing rights?"
            noneLabel="Not confirmed"
            options={[
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" },
            ]}
            {...text("rights")}
          />
        </Detail>
      </Group>

      <SaveBar
        label="Save book details"
        dirty={draft.dirty}
        pending={save.isPending}
        error={save.error}
        saved={save.isSuccess ? "Book details saved" : null}
      />
    </form>
  );
}
