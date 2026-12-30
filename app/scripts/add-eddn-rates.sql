-- Stores the EDDN readings, so the graph and the drop detector survive a restart. Safe to rerun.
-- The app deletes readings older than a week.
-- Run as the app's own database user, so that it owns the table.
BEGIN;
CREATE TABLE IF NOT EXISTS eddn_rates (
  at timestamptz PRIMARY KEY,
  rate real NOT NULL,                -- messages per second over the 30 seconds ending here
  maintenance boolean NOT NULL       -- whether the game was in announced maintenance
);
COMMIT;
