"use client";

import { useId } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type TextFieldProps = Omit<React.ComponentProps<typeof Input>, "onChange"> & {
  label: string;
  onChange: (value: string) => void;
};

export function TextField({ label, onChange, ...props }: TextFieldProps) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...props} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

type TextAreaFieldProps = Omit<React.ComponentProps<typeof Textarea>, "onChange"> & {
  label: string;
  onChange: (value: string) => void;
};

export function TextAreaField({ label, onChange, ...props }: TextAreaFieldProps) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} {...props} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

// The select component does not allow an empty value, so "no value" needs a stand-in.
const NONE = "__none__";

type SelectFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  /** Label for choosing no value. Leave out if a value is required. */
  noneLabel?: string;
};

export function SelectField(props: SelectFieldProps) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <Select
        value={props.value || (props.noneLabel ? NONE : "")}
        onValueChange={(value) => props.onChange(value === NONE ? "" : value)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={props.placeholder} />
        </SelectTrigger>
        <SelectContent>
          {props.noneLabel && <SelectItem value={NONE}>{props.noneLabel}</SelectItem>}
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Several choices from a list. */
export function CheckboxGroup({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const id = useId();
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {options.map((option) => (
          <div key={option.value} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${option.value}`}
              checked={value.includes(option.value)}
              onCheckedChange={(checked) =>
                // Kept in the list's own order, so unchanged choices compare as equal.
                onChange(
                  options
                    .map((o) => o.value)
                    .filter((v) => (v === option.value ? checked === true : value.includes(v))),
                )
              }
            />
            <Label htmlFor={`${id}-${option.value}`} className="font-normal">
              {option.label}
            </Label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function FormError({ error }: { error: Error | string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {typeof error === "string" ? error : error.message}
    </p>
  );
}
