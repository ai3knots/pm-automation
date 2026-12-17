# Playbook: Client Audit — Comms, Voice QA & Sentiment

Use this SOP when auditing client communications, email response SLAs, voice calls, mood/health drops, or open concerns.

## Verification Sequence
1. Call `get_client_audit_signals` and `get_concerns_and_health` first to see `effectiveRating`, `pitchBlocks`, open/resolved concerns, health timeline drops, and `projectBriefings` (`risks`, `nextSteps`).
2. Call `list_client_calls` to inspect all voice sessions (`digest.mood`, `digest.summary`, `digest.weSaidWeWould`, `report.checks` pass/fail).
   - For any call with failed `CallReport` checks (`no_selling`, `no_claims`, `escalations`, `both_roles`), failed verification, or `worried`/`upset` mood, call `get_call_transcript(sessionId)` to inspect the exact exchange.
3. Call `list_client_emails` to check inbound vs outbound cadence, unanswered inbound emails, `senderVerified === false`, bounced/failed deliveries, or `heldBack` flags. Read full bodies with `read_email(emailId)` before quoting.
4. Call `get_client_memory_ledger` and `get_ai_autopilot_activity` to check `openRequests`, `ai_hands_off`, pending `agent_proposals`, and dropped/failed `ai_actions`.
5. Cite all relevant `call`, `email`, `concern`, `proposal`, `memory`, and `lead_note` IDs via `cite_sources`.
