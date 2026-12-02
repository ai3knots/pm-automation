"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  CheckboxGroup,
  FormError,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { optionsFrom } from "@/lib/brief-fields";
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
function toChanges(values: Values, initial: Values) {
  const changed = (key: keyof Values) => String(values[key]) !== String(initial[key]);
  const lines = (text: string, separator: RegExp) => {
    const list = text.split(separator).map((line) => line.trim()).filter(Boolean);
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

export function BookDetailsForm({
  projectId,
  details,
}: {
  projectId: string;
  details: BookDetailsDto | null;
}) {
  const queryClient = useQueryClient();
  // What was last saved, to tell which fields this person changed.
  const [initial, setInitial] = useState(() => toValues(details));
  const [values, setValues] = useState(initial);

  // When the saved details change (a brief was copied in, say), show the new
  // values, but keep anything typed here and not yet saved.
  const latest = toValues(details);
  const [seen, setSeen] = useState(() => JSON.stringify(latest));
  if (JSON.stringify(latest) !== seen) {
    setSeen(JSON.stringify(latest));
    setValues(
      Object.fromEntries(
        Object.entries(values).map(([key, value]) => {
          const name = key as keyof Values;
          return [key, String(value) === String(initial[name]) ? latest[name] : value];
        }),
      ) as Values,
    );
    setInitial(latest);
  }

  const save = useMutation({
    mutationFn: async () =>
      api(`/projects/${projectId}/book-details`, {
        method: "PATCH",
        body: toChanges(values, initial),
      }),
    onSuccess: async () => {
      setInitial(values);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    save.reset();
    setValues((current) => ({ ...current, [key]: value }));
  }
  const text = (key: Exclude<keyof Values, (typeof CHOICES)[number]>) => ({
    value: values[key],
    onChange: (value: string) => set(key, value),
  });
  const choices = (key: (typeof CHOICES)[number]) => ({
    value: values[key],
    onChange: (value: string[]) => set(key, value),
  });

  return (
    <form
      className="grid max-w-2xl gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Subtitle" {...text("subtitle")} />
        <TextField label="Author or pen name" {...text("authorName")} />
      </div>
      <TextAreaField label="Other contributors" {...text("contributors")} />
      <SelectField
        label="Category"
        noneLabel="Not confirmed"
        options={optionsFrom(BOOK_CATEGORIES, BOOK_CATEGORY_LABELS)}
        {...text("category")}
      />
      <TextAreaField label="Book description" {...text("description")} />
      <TextAreaField label="Keywords (one per line)" {...text("keywords")} />
      <TextAreaField
        label="Publishing categories (up to 3, one per line)"
        {...text("publishingCategories")}
      />
      <CheckboxGroup
        label="Formats"
        options={optionsFrom(BOOK_FORMATS, BOOK_FORMAT_LABELS)}
        {...choices("formats")}
      />
      <CheckboxGroup
        label="Target platforms"
        options={optionsFrom(PUBLISHING_PLATFORMS, PUBLISHING_PLATFORM_LABELS)}
        {...choices("platforms")}
      />
      <CheckboxGroup
        label="Trim sizes"
        options={optionsFrom(TRIM_SIZES, trimSizeLabel)}
        {...choices("trimSizes")}
      />
      <TextField label="Other trim size" {...text("trimSizeOther")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="ISBN: eBook" {...text("isbnEbook")} />
        <TextField label="ISBN: paperback" {...text("isbnPaperback")} />
        <TextField label="ISBN: hardcover" {...text("isbnHardcover")} />
        <TextField label="Imprint name" {...text("imprintName")} />
        <TextField label="eBook price in dollars" inputMode="decimal" {...text("ebookPriceCents")} />
        <TextField
          label="Paperback price in dollars"
          inputMode="decimal"
          {...text("paperbackPriceCents")}
        />
        <TextField
          label="Hardcover price in dollars"
          inputMode="decimal"
          {...text("hardcoverPriceCents")}
        />
      </div>
      <SelectField
        label="Client owns copyright and publishing rights?"
        noneLabel="Not confirmed"
        options={[
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ]}
        {...text("rights")}
      />
      <SensitiveWarning />
      <FormError error={save.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save book details"}
        </Button>
        {save.isSuccess && (
          <span role="status" className="text-sm text-muted-foreground">
            Book details saved
          </span>
        )}
      </div>
    </form>
  );
}
