# Playbook: Overdue or Stalled Deliverables

1. **Check the thread before nudging:** Call `get_card_thread` on any overdue or stalled open card to see if the team or client already explained the blocker.
2. **Check missing brief info:** If the deliverable depends on an incomplete brief, call `get_brief_answers` for that `briefType`.
3. **Act proportionally:**
   - If work has clearly started on a `todo` card, move it to `in_progress` via `update_card`.
   - If an update or blocker is missing from the thread, leave one concise `comment_card` tagging `["owner", "pm"]` with verified `sources`.
   - Do NOT create extra follow-up cards for an already-tracked deliverable.
4. **Consider a status call only if needed:** Check `get_call_options` if the book has gone quiet or an email went unanswered for days. Only call `queue_call` when a call will genuinely unblock progress.
