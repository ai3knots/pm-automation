# Playbook: Client Audit — Promises & Scope Compliance

Use this SOP when auditing whether sales promises, handoff expectations, or voice-call commitments match delivery.

## Verification Sequence
1. Call `get_handoff_and_briefs` for each book in scope.
   - Check `status` (`draft`, `submitted`, `returned` or `confirmed`), `deliverablesPromised` against the delivered cards, `revisionTerms`, `goalDate` with `dateFlexibility`, any `openItems` the PM accepted with, `promises`, `spokenPromises`, `promisesReviewedAt`, `clientExpectations`, and `manuscriptNotes`.
   - Flag any book past onboarding where `promises` exist but `promisesReviewedAt` is null or `status` is still `draft`.
   - Check `heldResponses` and `unread` form answers (answers the client submitted that did not map into brief fields).
2. Call `get_client_memory_ledger` to inspect `commitments` (`weSaidWeWould` from June calls) and `openRequests`.
3. Cross-check against `list_client_tasks` / `get_card_thread` and `list_client_emails` / `read_email` to verify whether promised deliverables are scheduled, completed, overdue, or contradicted.
4. Cite every promise, brief, task card, call, and email via `cite_sources`.

## Guardrails
- Never invent or extrapolate promised dates or scope items not present in `handoffs`, `briefs`, `emails`, or `calls`.
- If `spokenPromises` has not been cleared (`promisesReviewedAt` is null), explicitly state that it is unconfirmed by PM/Admin.
