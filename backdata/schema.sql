BEGIN;

DROP VIEW IF EXISTS v_source_state_intervals;
DROP VIEW IF EXISTS v_daily_uptime;
DROP VIEW IF EXISTS v_latest_status;
DROP TABLE IF EXISTS eddn_rates, incident_updates, incidents, maintenance_windows, status_samples, sources CASCADE;

CREATE TABLE sources (
  source text PRIMARY KEY,
  label text NOT NULL,
  category text NOT NULL CHECK (category IN ('official', 'official_capi', 'community_mirror')),
  probe_url text NOT NULL,
  probe_method text NOT NULL DEFAULT 'GET',
  auth_required boolean NOT NULL DEFAULT false,
  expected_http int[] NOT NULL,
  healthy_rule text NOT NULL,
  notes text
);

CREATE TABLE status_samples (
  sampled_at timestamptz NOT NULL,
  source text NOT NULL REFERENCES sources(source) ON DELETE CASCADE,
  http_status int,
  reachable boolean NOT NULL,
  api_status text,
  api_code int,
  message text,
  latency_ms int CHECK (latency_ms IS NULL OR latency_ms >= 0),
  error_code text,
  raw jsonb,
  origin text NOT NULL DEFAULT 'observed' CHECK (origin IN ('observed', 'modelled')),
  PRIMARY KEY (source, sampled_at)
);

CREATE INDEX status_samples_sampled_at_idx ON status_samples (sampled_at);
CREATE INDEX status_samples_source_sampled_at_desc_idx
  ON status_samples (source, sampled_at DESC)
  INCLUDE (http_status, reachable, api_status, api_code, message, error_code);

CREATE TABLE maintenance_windows (
  id bigserial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('routine_weekly', 'update', 'emergency', 'hotfix', 'restart', 'other')),
  services text[] NOT NULL DEFAULT ARRAY['live'],
  announced_at timestamptz,
  planned_start timestamptz,
  planned_end timestamptz,
  actual_start timestamptz,
  actual_end timestamptz,
  actual_start_estimated boolean NOT NULL DEFAULT false,
  actual_end_estimated boolean NOT NULL DEFAULT false,
  time_confidence text NOT NULL CHECK (time_confidence IN ('announced', 'inferred', 'modelled')),
  summary text,
  announcement_url text,
  notes text,
  CHECK (actual_end IS NULL OR actual_start IS NULL OR actual_end >= actual_start)
);

CREATE INDEX maintenance_windows_actual_start_idx ON maintenance_windows (actual_start);
CREATE INDEX maintenance_windows_kind_idx ON maintenance_windows (kind);

CREATE TABLE incidents (
  id text PRIMARY KEY,
  service text NOT NULL CHECK (service IN ('live', 'legacy', 'capi', 'launcher', 'auth', 'all')),
  kind text NOT NULL CHECK (kind IN ('planned', 'unplanned')),
  severity text NOT NULL CHECK (severity IN ('minor', 'major', 'critical')),
  status text NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  title text NOT NULL,
  summary text NOT NULL,
  started_at timestamptz NOT NULL,
  resolved_at timestamptz,
  started_estimated boolean NOT NULL DEFAULT false,
  resolved_estimated boolean NOT NULL DEFAULT false,
  source_url text,
  maintenance_id bigint REFERENCES maintenance_windows(id) ON DELETE SET NULL,
  CHECK (resolved_at IS NULL OR resolved_at >= started_at)
);

CREATE INDEX incidents_started_at_idx ON incidents (started_at DESC);
CREATE INDEX incidents_maintenance_id_idx ON incidents (maintenance_id);

CREATE TABLE incident_updates (
  id bigserial PRIMARY KEY,
  incident_id text REFERENCES incidents(id) ON DELETE CASCADE,
  maintenance_id bigint REFERENCES maintenance_windows(id) ON DELETE SET NULL,
  posted_at timestamptz NOT NULL,
  author text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('forum', 'issue_tracker', 'status_api', 'other')),
  kind text NOT NULL CHECK (kind IN ('announcement', 'update', 'resolution', 'issue_report', 'note')),
  body text NOT NULL,
  source_url text,
  CHECK (incident_id IS NOT NULL OR maintenance_id IS NOT NULL)
);

CREATE INDEX incident_updates_posted_at_idx ON incident_updates (posted_at DESC);
CREATE INDEX incident_updates_incident_idx ON incident_updates (incident_id);
CREATE INDEX incident_updates_maintenance_idx ON incident_updates (maintenance_id);

CREATE TABLE eddn_rates (
  at timestamptz PRIMARY KEY,
  rate real NOT NULL,
  maintenance boolean NOT NULL
);

CREATE VIEW v_latest_status AS
SELECT DISTINCT ON (s.source)
  s.source,
  src.label,
  src.category,
  s.sampled_at,
  s.http_status,
  s.reachable,
  s.api_status,
  s.api_code,
  s.message,
  s.latency_ms,
  s.error_code,
  s.origin
FROM status_samples s
JOIN sources src USING (source)
ORDER BY s.source, s.sampled_at DESC;

CREATE VIEW v_daily_uptime AS
WITH classified AS (
  SELECT
    source,
    sampled_at,
    CASE
      WHEN source = 'frontier_status' AND reachable AND api_status = 'Good' THEN 'up'
      WHEN source = 'frontier_status' AND reachable AND api_status = 'Maintenance' THEN 'maintenance'
      WHEN source = 'frontier_status' AND reachable THEN 'unknown'
      WHEN source = 'frontier_status' THEN 'down'
      WHEN source IN ('capi_live', 'capi_legacy') AND reachable AND http_status = 401 THEN 'up'
      WHEN source IN ('capi_live', 'capi_legacy') AND reachable AND http_status = 418 THEN 'maintenance'
      WHEN source IN ('capi_live', 'capi_legacy') AND reachable AND http_status >= 500 THEN 'degraded'
      WHEN source IN ('capi_live', 'capi_legacy') AND reachable THEN 'unknown'
      WHEN source IN ('capi_live', 'capi_legacy') THEN 'down'
      WHEN source = 'edsm' AND reachable AND api_code = 1 THEN 'up'
      WHEN source = 'edsm' AND reachable AND api_code = 0 THEN 'maintenance'
      WHEN source = 'edsm' THEN 'unknown'
      ELSE 'unknown'
    END AS state,
    lead(sampled_at) OVER (PARTITION BY source ORDER BY sampled_at) AS next_at
  FROM status_samples
),
neighbours AS (
  SELECT *,
    lag(state) OVER (PARTITION BY source ORDER BY sampled_at) AS previous_state,
    lead(state) OVER (PARTITION BY source ORDER BY sampled_at) AS next_state
  FROM classified
),
spans AS (
  SELECT
    (sampled_at AT TIME ZONE 'UTC')::date AS day,
    source,
    state,
    extract(epoch FROM (
      LEAST(COALESCE(next_at, sampled_at + interval '1 minute'), sampled_at + interval '1 hour')
      - sampled_at
    )) AS seconds
  FROM neighbours
  -- A single failed check, with a good one either side, is not counted.
  WHERE NOT (state IN ('down', 'degraded')
    AND COALESCE(previous_state, 'up') IN ('up', 'maintenance')
    AND COALESCE(next_state, 'up') IN ('up', 'maintenance'))
)
SELECT
  day,
  source,
  round(sum(seconds) FILTER (WHERE state = 'up') / 60.0, 1) AS up_minutes,
  round(sum(seconds) FILTER (WHERE state = 'maintenance') / 60.0, 1) AS maintenance_minutes,
  round(sum(seconds) FILTER (WHERE state IN ('down', 'degraded')) / 60.0, 1) AS degraded_or_down_minutes,
  round(sum(seconds) FILTER (WHERE state = 'unknown') / 60.0, 1) AS unknown_minutes,
  round(100.0 * sum(seconds) FILTER (WHERE state = 'up') / NULLIF(sum(seconds), 0), 2) AS uptime_pct
FROM spans
WHERE seconds > 0
GROUP BY day, source;

CREATE VIEW v_source_state_intervals AS
WITH states AS (
  SELECT
    source,
    sampled_at,
    CASE
      WHEN NOT reachable AND source = 'edsm' THEN 'unknown'
      WHEN NOT reachable THEN 'down'
      WHEN source = 'frontier_status' AND api_status = 'Good' THEN 'up'
      WHEN source = 'frontier_status' AND api_status = 'Maintenance' THEN 'maintenance'
      WHEN source = 'frontier_status' THEN 'unknown'
      WHEN source IN ('capi_live', 'capi_legacy') AND http_status = 401 THEN 'up'
      WHEN source IN ('capi_live', 'capi_legacy') AND http_status = 418 THEN 'maintenance'
      WHEN source IN ('capi_live', 'capi_legacy') AND http_status >= 500 THEN 'degraded'
      WHEN source IN ('capi_live', 'capi_legacy') THEN 'unknown'
      WHEN source = 'edsm' AND api_code = 1 THEN 'up'
      WHEN source = 'edsm' AND api_code = 0 THEN 'maintenance'
      ELSE 'unknown'
    END AS state
  FROM status_samples
),
markers AS (
  SELECT
    source,
    sampled_at,
    state,
    CASE
      WHEN state IS DISTINCT FROM lag(state) OVER (PARTITION BY source ORDER BY sampled_at)
        THEN 1 ELSE 0
    END AS new_run
  FROM states
),
runs AS (
  SELECT
    *,
    sum(new_run) OVER (PARTITION BY source ORDER BY sampled_at) AS run_id
  FROM markers
)
SELECT
  source,
  state,
  min(sampled_at) AS starts_at,
  max(sampled_at) AS last_seen_at,
  count(*) AS samples
FROM runs
GROUP BY source, state, run_id;

COMMIT;
