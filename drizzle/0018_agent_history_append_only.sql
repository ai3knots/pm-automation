-- What an agent did, and what a client agreed to, are never edited or deleted.
-- reject_history_change() was created with the review decisions (0011).
CREATE TRIGGER agent_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON agent_events
  FOR EACH ROW EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
CREATE TRIGGER agent_events_no_truncate
  BEFORE TRUNCATE ON agent_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
CREATE TRIGGER consent_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
CREATE TRIGGER consent_events_no_truncate
  BEFORE TRUNCATE ON consent_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_history_change();
