import { SearchX } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/layout/empty-state";
import { Button } from "@/components/ui/button";

export function Missing() {
  return (
    <EmptyState
      icon={SearchX}
      title="Page not found"
      description="It may not exist, or your role may not include it."
    >
      <Button asChild>
        <Link href="/my-work">Go to My work</Link>
      </Button>
    </EmptyState>
  );
}
