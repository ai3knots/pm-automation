"use client";

import { createContext, useCallback, useContext, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useUnsavedWarning } from "@/lib/unsaved";
import { cn } from "@/lib/utils";

const DirtyContext = createContext<() => void>(() => {});
/** For controls that do not fire the browser's input event, such as selects. */
export const useMarkDirty = () => useContext(DirtyContext);

type PanelProps = {
  title: string;
  description?: React.ReactNode;
  /** Opens from the side with more room, for longer forms. */
  side?: boolean;
  wide?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: React.ReactNode;
  children: (close: () => void) => React.ReactNode;
};

/**
 * A form in a dialog or side panel, which closes when the form reports it is
 * done. Closing it any other way after typing asks first.
 */
export function FormPanel({
  title,
  description,
  side,
  wide,
  open,
  onOpenChange,
  trigger,
  children,
}: PanelProps) {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const markDirty = useCallback(() => setDirty(true), []);
  // Also covers reloading or closing the tab while the form is open.
  useUnsavedWarning(open && dirty);

  function close() {
    setDirty(false);
    setAsking(false);
    onOpenChange(false);
  }
  function change(next: boolean) {
    if (next) {
      setDirty(false);
      onOpenChange(true);
    } else if (dirty) setAsking(true);
    else close();
  }

  const body = (
    <DirtyContext.Provider value={markDirty}>
      <div className="min-w-0" onInput={markDirty}>
        {open && children(close)}
      </div>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard what you entered?</AlertDialogTitle>
            <AlertDialogDescription>It has not been saved.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={close}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DirtyContext.Provider>
  );
  // Radix warns about a missing description unless told there is none.
  const noDescription = description ? {} : { "aria-describedby": undefined };

  if (side) {
    return (
      <Sheet open={open} onOpenChange={change}>
        {trigger && <SheetTrigger asChild>{trigger}</SheetTrigger>}
        <SheetContent
          className={cn(
            "w-full gap-0 overflow-y-auto overscroll-contain data-[side=right]:w-full",
            wide ? "data-[side=right]:sm:max-w-2xl" : "data-[side=right]:sm:max-w-lg",
          )}
          {...noDescription}
        >
          <SheetHeader>
            <SheetTitle className="font-heading text-lg">{title}</SheetTitle>
            {description && <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          <div className="px-4 pb-6">{body}</div>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        className={cn(
          "max-h-[90vh] overflow-y-auto overscroll-contain",
          wide ? "sm:max-w-2xl" : "sm:max-w-lg",
        )}
        {...noDescription}
      >
        <DialogHeader>
          <DialogTitle className="font-heading text-lg">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}

/** A button that opens a form. */
export function FormDialog({
  title,
  trigger = title,
  triggerLabel,
  variant,
  size,
  icon,
  ...panel
}: Pick<PanelProps, "title" | "description" | "side" | "wide" | "children"> & {
  /** Button text, if different from the title. */
  trigger?: string;
  /** What the button is called aloud, where its text repeats down a list. */
  triggerLabel?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
  icon?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <FormPanel
      title={title}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant={variant} size={size} aria-label={triggerLabel}>
          {icon}
          {trigger}
        </Button>
      }
      {...panel}
    />
  );
}

/** Asks before doing something that takes work out of use or removes access. */
export function ConfirmButton({
  title,
  description,
  confirm,
  onConfirm,
  children,
  ...button
}: React.ComponentProps<typeof Button> & {
  title: string;
  description: React.ReactNode;
  /** The label of the button that goes ahead. */
  confirm: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" {...button}>
          {children}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Go back</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
