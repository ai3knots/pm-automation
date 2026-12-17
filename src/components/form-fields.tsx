"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { useMarkDirty } from "@/components/form-dialog";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

const nameFrom = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-");

function Hint({ id, children }: { id: string; children?: React.ReactNode }) {
  return children ? <FieldDescription id={id}>{children}</FieldDescription> : null;
}

type TextFieldProps = Omit<React.ComponentProps<typeof Input>, "onChange"> & {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  onChange: (value: string) => void;
};

export function TextField({ label, hint, error, onChange, className, ...props }: TextFieldProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <Field
      className={cn("gap-1.5", className)}
      data-invalid={error ? true : undefined}
      data-disabled={props.disabled ? true : undefined}
    >
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        name={nameFrom(label)}
        autoComplete="off"
        spellCheck={props.type === "email" || props.type === "url" ? false : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
        onChange={(event) => onChange(event.target.value)}
      />
      <Hint id={`${id}-hint`}>{hint}</Hint>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

type TextAreaFieldProps = Omit<React.ComponentProps<typeof Textarea>, "onChange"> & {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  onChange: (value: string) => void;
};

export function TextAreaField({ label, hint, error, onChange, className, ...props }: TextAreaFieldProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <Field
      className={cn("gap-1.5", className)}
      data-invalid={error ? true : undefined}
      data-disabled={props.disabled ? true : undefined}
    >
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        id={id}
        name={nameFrom(label)}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
        onChange={(event) => onChange(event.target.value)}
      />
      <Hint id={`${id}-hint`}>{hint}</Hint>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

// The select component does not allow an empty value, so "no value" needs a stand-in.
const NONE = "__none__";

type Choice = { value: string; label: string };

type SelectFieldProps = {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  value: string;
  onChange: (value: string) => void;
  options: Choice[];
  placeholder?: string;
  /** Label for choosing no value. Leave out if a value is required. */
  noneLabel?: string;
  disabled?: boolean;
};

export function SelectField(props: SelectFieldProps) {
  const id = useId();
  const markDirty = useMarkDirty();
  const describedBy =
    [props.hint ? `${id}-hint` : null, props.error ? `${id}-error` : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <Field
      className="gap-1.5"
      data-invalid={props.error ? true : undefined}
      data-disabled={props.disabled ? true : undefined}
    >
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <Select
        value={props.value || (props.noneLabel ? NONE : "")}
        disabled={props.disabled}
        onValueChange={(value) => {
          markDirty();
          props.onChange(value === NONE ? "" : value);
        }}
      >
        <SelectTrigger
          id={id}
          className="w-full"
          aria-invalid={props.error ? true : undefined}
          aria-describedby={describedBy}
        >
          <SelectValue placeholder={props.placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {props.noneLabel && <SelectItem value={NONE}>{props.noneLabel}</SelectItem>}
            {props.options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Hint id={`${id}-hint`}>{props.hint}</Hint>
      {props.error && <FieldError id={`${id}-error`}>{props.error}</FieldError>}
    </Field>
  );
}

/** One of a few choices, all in view. */
export function ToggleField({
  label,
  options,
  value,
  error,
  onChange,
}: {
  label: string;
  options: Choice[];
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const markDirty = useMarkDirty();
  return (
    <FieldSet className="gap-1.5" data-invalid={error ? true : undefined}>
      <FieldLegend variant="label">{label}</FieldLegend>
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={2}
        className="w-full flex-wrap"
        value={value}
        // Choosing the chosen one again would clear it, which is never wanted here.
        onValueChange={(next) => {
          if (!next) return;
          markDirty();
          onChange(next);
        }}
      >
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            className="bg-card data-[state=on]:border-primary data-[state=on]:bg-accent data-[state=on]:text-accent-foreground"
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {error && <FieldError>{error}</FieldError>}
    </FieldSet>
  );
}

/** A single yes or no. */
export function CheckField({
  label,
  checked,
  onChange,
  disabled,
  error,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  error?: string;
}) {
  const id = useId();
  const markDirty = useMarkDirty();
  return (
    <Field
      orientation="horizontal"
      className="gap-0"
      data-invalid={error ? true : undefined}
      data-disabled={disabled ? true : undefined}
    >
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onCheckedChange={(value) => {
          markDirty();
          onChange(value === true);
        }}
      />
      <FieldLabel htmlFor={id} className="pl-2.5 font-normal">
        {label}
      </FieldLabel>
      {error && <FieldError className="pl-2">{error}</FieldError>}
    </Field>
  );
}

/** Several choices from a list. */
export function CheckboxGroup({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string;
  hint?: React.ReactNode;
  options: Choice[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const id = useId();
  const markDirty = useMarkDirty();
  return (
    <FieldSet className="gap-2" aria-describedby={hint ? `${id}-hint` : undefined}>
      <FieldLegend variant="label">{label}</FieldLegend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-2.5">
        {options.map((option) => (
          <div key={option.value} className="flex items-start">
            <Checkbox
              id={`${id}-${option.value}`}
              className="mt-0.5"
              checked={value.includes(option.value)}
              onCheckedChange={(checked) => {
                markDirty();
                // Kept in the list's own order, so unchanged choices compare as equal.
                onChange(
                  options
                    .map((o) => o.value)
                    .filter((v) => (v === option.value ? checked === true : value.includes(v))),
                );
              }}
            />
            <FieldLabel htmlFor={`${id}-${option.value}`} className="grow pl-2.5 font-normal">
              {option.label}
            </FieldLabel>
          </div>
        ))}
      </div>
      <Hint id={`${id}-hint`}>{hint}</Hint>
    </FieldSet>
  );
}

export function FormError({ error }: { error: Error | string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const message = !error ? null : typeof error === "string" ? error : error.message;
  // After a refused save, bring the reason into view and to screen readers.
  useEffect(() => {
    if (message && ref.current?.closest("form")) ref.current.focus();
  }, [message]);
  if (!message) return null;
  return (
    <Alert ref={ref} tabIndex={-1} variant="destructive" className="border-destructive/30 bg-alert-surface">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{message}</AlertTitle>
    </Alert>
  );
}

export function SubmitButton({
  pending,
  pendingLabel = "Saving…",
  children,
  disabled,
  ...props
}: React.ComponentProps<typeof Button> & { pending: boolean; pendingLabel?: string }) {
  return (
    <Button type="submit" disabled={pending || disabled} {...props}>
      {pending && <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />}
      {pending ? pendingLabel : children}
    </Button>
  );
}
