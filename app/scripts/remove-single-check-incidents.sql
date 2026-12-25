-- Removes the automatic incidents raised by a single failed check. Safe to rerun.
-- Run after the app has been restarted on the new code, or the old code can add more.
BEGIN;
DELETE FROM incidents
WHERE starts_with(id, 'check-') AND title LIKE '% failed one check'
RETURNING started_at, title, status;
COMMIT;
