# Playbook: Inbound Email Triage

1. **Inspect before acting:** Call `read_email` on the triggering `emailId`. If it has attachments, check their summaries or use `ask_file`.
2. **Check safety flags first:**
   - If `automatic` is `true` (out-of-office / bounce), do NOT reply to the client. Only comment on a relevant card if a date/timeline note matters.
   - If `senderVerified` is `false`, do NOT call `draft_client_email`. Comment on the relevant card or call `escalate_to_team` so staff verify the sender.
3. **Comment-first on existing cards:** Find the matching open card (`cover`, `editorial`, `formatting`, etc.) from your snapshot, call `get_card_thread` if you need context, and call `comment_card` with:
   - `mentions`: `["owner"]` (plus `"pm"` or `"am"` if they need to act)
   - `sources`: `[{ kind: "email", emailId: "<emailId>" }]`
   - Never create a duplicate card when an open card already covers the deliverable.
4. **Client reply (`draft_client_email`):**
   - Only call `draft_client_email` if the client asked a question or clearly expects a reply AND `senderVerified` is `true`.
   - Never write client-facing prose yourself; pass `intent` (`"reply"`) and a brief, non-sensitive `instruction`.
   - If the client is upset, threatening cancellation, asking for refunds, legal advice, pricing, or unapproved promises, do NOT draft an auto-reply; call `escalate_to_team` and/or `comment_card`.
