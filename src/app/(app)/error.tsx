"use client";

import { CircleAlert } from "lucide-react";
import { useEffect } from "react";

import { EmptyState } from "@/components/layout/empty-state";
import { Button } from "@/components/ui/button";

export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <EmptyState
      icon={CircleAlert}
      title="This page could not be loaded"
      description="Nothing was changed. Try again in a moment, or contact an admin if this keeps happening."
    >
      <Button onClick={() => retry()}>Try again</Button>
    </EmptyState>
  );
}
