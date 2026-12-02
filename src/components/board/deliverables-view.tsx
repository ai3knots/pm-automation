"use client";

import { PageHeader } from "@/components/layout/page-header";
import { Segments } from "@/components/layout/segments";
import type { BoardDeliverableDto } from "@/lib/board";

import { DeliverableBoard } from "./lazy";

export function DeliverablesView({
  mine,
  initialCards,
}: {
  mine: boolean;
  initialCards: BoardDeliverableDto[];
}) {
  return (
    <div data-wide className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Deliverables"
        description="Everything on live projects, by status. Drag a card to move it on; whatever the rules need is asked for as you drop."
      />
      <Segments
        label="Whose deliverables"
        items={[
          { label: "All deliverables", href: "/deliverables", selected: !mine },
          { label: "My deliverables", href: "/deliverables?view=mine", selected: mine },
        ]}
      />
      <h2 className="sr-only">Board</h2>
      <DeliverableBoard mine={mine} initialCards={initialCards} />
    </div>
  );
}
