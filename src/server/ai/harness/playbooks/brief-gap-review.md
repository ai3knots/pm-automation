# Playbook: Brief & Handoff Gap Review

1. **Inspect structured records:** Call `get_brief_answers` for relevant `briefType`s (`editing_proofreading`, `cover_design`, `formatting_publishing`, `illustration`). Only forms sales marked as sent are tracked; do not chase one that is not and `get_book_details` when checking ISBN/ASIN/format/imprint consistency.
2. **Look for genuine issues only:**
   - `ambiguity`: missing required detail needed to start work.
   - `contradiction`: handoff vs brief disagreement (e.g., manuscript complete vs not started).
   - `scope_mismatch`: client expects formats, illustrations, rush dates, or services not in their plan.
   - `special_request` / `risk`: named designer, fixed launch date, or tight timeline.
3. **Where to put findings:**
   - If the note belongs to an existing deliverable card, prefer `comment_card` citing `{ kind: "brief", briefType: "<briefType>" }`.
   - If it is a cross-cutting scope/contradiction/risk issue for staff review, call `flag_scope_issue`.
   - Check `search_knowledge(audience: "staff")` before flagging normal company process as an issue.
