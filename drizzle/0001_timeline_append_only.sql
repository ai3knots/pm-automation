-- Timeline entries are never edited or deleted. A correction is a new entry.
CREATE FUNCTION reject_timeline_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'timeline_entries is append-only: % is not allowed', TG_OP;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER timeline_entries_no_update_or_delete
  BEFORE UPDATE OR DELETE ON timeline_entries
  FOR EACH ROW EXECUTE FUNCTION reject_timeline_change();
--> statement-breakpoint
CREATE TRIGGER timeline_entries_no_truncate
  BEFORE TRUNCATE ON timeline_entries
  FOR EACH STATEMENT EXECUTE FUNCTION reject_timeline_change();
