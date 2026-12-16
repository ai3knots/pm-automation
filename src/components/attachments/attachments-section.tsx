import { Section } from "@/components/layout/section";
import type { CardPageDto } from "@/lib/domain";

import { AttachmentList } from "./attachment-list";
import { AttachButton } from "./upload";

export function AttachmentsSection({ card }: { card: CardPageDto }) {
  const count = card.attachments.length;
  return (
    <Section
      title={count > 0 ? `Attachments (${count})` : "Attachments"}
      description="Staff only, up to 20 MB each. Never add passwords, ID or payment details."
      actions={<AttachButton taskId={card.task.id} label="Add files" size="sm" />}
    >
      {count === 0 ? (
        <p className="text-sm text-muted-foreground">No files yet.</p>
      ) : (
        <AttachmentList files={card.attachments} timeZone={card.timeZone} card={card} />
      )}
    </Section>
  );
}
