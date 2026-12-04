"use client";

// The picture and colour that tell one project from another at a glance. They
// say nothing about how it is doing: the status colours are used for that.
import {
  BookOpen,
  Compass,
  Feather,
  Globe,
  GraduationCap,
  Heart,
  Leaf,
  type LucideIcon,
  Moon,
  Mountain,
  PawPrint,
  Sparkles,
  Star,
} from "lucide-react";

import { useMarkDirty } from "@/components/form-dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  PROJECT_COLOR_LABELS,
  PROJECT_COLORS,
  PROJECT_ICON_LABELS,
  PROJECT_ICONS,
  type ProjectColor,
  type ProjectIcon,
} from "@/lib/domain";
import { cn } from "@/lib/utils";

const PICTURES: Record<ProjectIcon, LucideIcon> = {
  book: BookOpen,
  feather: Feather,
  leaf: Leaf,
  compass: Compass,
  heart: Heart,
  star: Star,
  moon: Moon,
  mountain: Mountain,
  globe: Globe,
  sparkles: Sparkles,
  school: GraduationCap,
  paw: PawPrint,
};

const TINTS: Record<ProjectColor, string> = {
  blue: "bg-tint-blue-surface text-tint-blue",
  violet: "bg-tint-violet-surface text-tint-violet",
  plum: "bg-tint-plum-surface text-tint-plum",
  teal: "bg-tint-teal-surface text-tint-teal",
  brown: "bg-tint-brown-surface text-tint-brown",
  slate: "bg-tint-slate-surface text-tint-slate",
};

/** Decoration beside a book's title, which is what names the project. */
export function ProjectMark({
  icon,
  color,
  className,
}: {
  icon: ProjectIcon;
  color: ProjectColor;
  className?: string;
}) {
  const Picture = PICTURES[icon];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg",
        TINTS[color],
        className,
      )}
    >
      <Picture className="size-5" />
    </span>
  );
}

function Choices<T extends string>({
  label,
  values,
  names,
  value,
  onChange,
  children,
}: {
  label: string;
  values: readonly T[];
  names: Record<T, string>;
  value: string;
  onChange: (value: string) => void;
  children: (value: T) => React.ReactNode;
}) {
  const markDirty = useMarkDirty();
  return (
    <FieldSet className="gap-1.5">
      <FieldLegend variant="label">{label}</FieldLegend>
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={2}
        className="w-full flex-wrap"
        value={value}
        onValueChange={(next) => {
          if (!next) return;
          markDirty();
          onChange(next);
        }}
      >
        {values.map((item) => (
          <ToggleGroupItem
            key={item}
            value={item}
            aria-label={names[item]}
            title={names[item]}
            className="size-10 bg-card p-0 data-[state=on]:border-2 data-[state=on]:border-primary"
          >
            {children(item)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldSet>
  );
}

/** Choosing a project's picture and colour. */
export function MarkFields({
  icon,
  color,
  onIcon,
  onColor,
}: {
  icon: ProjectIcon;
  color: ProjectColor;
  onIcon: (value: string) => void;
  onColor: (value: string) => void;
}) {
  return (
    <>
      <Choices
        label="Icon"
        values={PROJECT_ICONS}
        names={PROJECT_ICON_LABELS}
        value={icon}
        onChange={onIcon}
      >
        {(item) => <ProjectMark icon={item} color={color} className="size-7 rounded-md" />}
      </Choices>
      <Choices
        label="Icon colour"
        values={PROJECT_COLORS}
        names={PROJECT_COLOR_LABELS}
        value={color}
        onChange={onColor}
      >
        {(item) => (
          <span aria-hidden="true" className={cn("size-6 rounded-full border-2 border-current", TINTS[item])} />
        )}
      </Choices>
    </>
  );
}
