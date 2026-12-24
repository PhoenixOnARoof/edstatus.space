-- Lets automatically detected incidents name the EDSM mirror. Safe to rerun.
BEGIN;
ALTER TABLE incidents DROP CONSTRAINT IF EXISTS incidents_service_check;
ALTER TABLE incidents ADD CONSTRAINT incidents_service_check
  CHECK (service IN ('live','legacy','capi','launcher','auth','all','edsm'));
COMMIT;
