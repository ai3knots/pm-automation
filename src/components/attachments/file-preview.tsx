"use client";

import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { extensionOf, hasPreview } from "@/lib/attachments";

const TILE = "flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted";

/** A small picture of the file, or its kind when it has none. No `href`: we do not hold the file yet. */
export function FileThumb({ name, href }: { name: string; href: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={TILE}>
      {href && hasPreview(name) && !failed ? (
        // Behind sign-in, so the image optimiser cannot fetch it. The server already makes it small.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`${href}?preview=small`}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="text-xs font-medium text-muted-foreground">
          {extensionOf(name).toUpperCase() || "FILE"}
        </span>
      )}
    </span>
  );
}

/** The small picture, which opens larger. Files without one only show their kind. */
export function FilePreview({ name, href }: { name: string; href: string }) {
  if (!hasPreview(name)) return <FileThumb name={name} href={href} />;
  return (
    <Dialog>
      <DialogTrigger
        className="shrink-0 cursor-zoom-in rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        aria-label={`Preview ${name}`}
      >
        <FileThumb name={name} href={href} />
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="wrap-anywhere">{name}</DialogTitle>
          <DialogDescription>Download the file to see it at full size.</DialogDescription>
        </DialogHeader>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`${href}?preview=large`}
          alt={`Preview of ${name}`}
          className="mx-auto max-h-[70vh] max-w-full rounded-md object-contain"
        />
      </DialogContent>
    </Dialog>
  );
}
