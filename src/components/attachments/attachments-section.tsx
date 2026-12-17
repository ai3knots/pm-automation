import { Paperclip } from "lucide-react";

import { Section } from "@/components/layout/section";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import type { CardPageDto } from "@/lib/domain";

import { AttachmentList } from "./attachment-list";
import { FileDropzone } from "./upload";

export function AttachmentsSection({
  card,
  archived = false,
}: {
  card: CardPageDto;
  archived?: boolean;
}) {
  const count = card.attachments.length;
  return (
    <Section
      title={count > 0 ? `Attachments (${count})` : "Attachments"}
      description="Staff only, up to 20 MB each. Never add passwords, ID or payment details."
    >
      {!archived && <FileDropzone taskId={card.task.id} />}
      {count === 0 ? (
        archived ? (
          <Empty className="border bg-card py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Paperclip aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No files</EmptyTitle>
              <EmptyDescription>No files were attached to this card.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null
      ) : (
        <AttachmentList files={card.attachments} timeZone={card.timeZone} card={card} />
      )}
    </Section>
  );
}
