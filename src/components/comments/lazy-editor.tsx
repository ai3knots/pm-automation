"use client";

import dynamic from "next/dynamic";

import { Skeleton } from "@/components/ui/skeleton";

// The rich-text editor is loaded only when someone starts writing.
export const LazyCommentEditor = dynamic(
  () => import("./comment-editor").then((module) => module.CommentEditor),
  { ssr: false, loading: () => <Skeleton className="h-32 w-full" /> },
);
