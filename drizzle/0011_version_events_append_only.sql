-- Review decisions are never edited or deleted. A mistake is followed by a new decision.
CREATE FUNCTION reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER version_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON version_events
  FOR EACH ROW EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
CREATE TRIGGER version_events_no_truncate
  BEFORE TRUNCATE ON version_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_history_change();
