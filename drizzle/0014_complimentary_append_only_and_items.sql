-- Complimentary approvals are never edited or deleted.
CREATE TRIGGER complimentary_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON complimentary_events
  FOR EACH ROW EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
CREATE TRIGGER complimentary_events_no_truncate
  BEFORE TRUNCATE ON complimentary_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
-- Change requests recorded before rounds had item lists get one item per line.
-- The kind is compared as text, because an enum value added earlier in the same
-- transaction cannot be used directly.
INSERT INTO revision_items (event_id, description)
SELECT e.id, trim(line.text)
FROM version_events e
CROSS JOIN LATERAL regexp_split_to_table(e.comment, E'\n') WITH ORDINALITY AS line(text, n)
WHERE e.kind::text = 'client_changes_requested' AND trim(line.text) <> ''
ORDER BY e.sequence, line.n;
