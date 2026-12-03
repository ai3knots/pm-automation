-- Health ratings are never edited or deleted. A change of mind is a new rating.
-- reject_history_change() was created with the review decisions (0011).
CREATE TRIGGER health_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON health_events
  FOR EACH ROW EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
CREATE TRIGGER health_events_no_truncate
  BEFORE TRUNCATE ON health_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_history_change();
