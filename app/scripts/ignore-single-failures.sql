-- Stops a single failed check from colouring a day on the uptime bars. Safe to rerun.
BEGIN;
CREATE OR REPLACE VIEW v_daily_uptime AS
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
COMMIT;
