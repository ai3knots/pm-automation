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
      description="Nothing was changed. Check that the database is running, then try again."
    >
      <Button onClick={() => retry()}>Try again</Button>
    </EmptyState>
  );
}
