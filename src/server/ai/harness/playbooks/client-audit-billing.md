# Playbook: Client Audit — Billing, Installments & Variance

Use this SOP when auditing payments, deals, installment arrears, refunds/chargebacks, or billing discrepancies.

## Verification Sequence
1. Verify financial access: only call `get_client_financials` when it is available in your tool list. If not available, state clearly that financial records are outside your current permission scope.
2. Call `get_client_audit_signals` and `get_client_financials` together:
   - Reconcile `contractedCents` (closed_won deals) vs `plansContractedCents` (active project plans).
   - Check `arrearsCents` and `overdueInstallmentCount` (`installment_scheduled` with `dueDate < today` and no fulfilling approved payment).
   - Separate `refunds` from `chargebacks` (chargebacks are always critical) and `expenses`.
   - Check `pendingCents` (unapproved payments) and `rejectedCount`.
   - Flag any deal with `pitchBlockOverrideReason` (upsell closed despite red rating or open major concern) or `handoffStatus = 'pending_pm'` (paid deal not yet provisioned to a PM).
3. Cross-check billing disputes or payment promises in `list_client_emails` / `read_email`, `list_client_calls`, and `get_concerns_and_health`.
4. Cite specific `deal`, `payment`, `email`, `call`, and `concern` IDs via `cite_sources`.

## Guardrails
- Never compute or guess currency figures from memory — report exact cents/dollars returned by `get_client_financials` and `get_client_audit_signals`.
