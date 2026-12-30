import pg from 'pg';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
  statement_timeout: 20_000,
});
pool.on('error', (err) => console.error('idle db client:', err.message));

const q = async (text, params) => (await pool.query(text, params)).rows;

export const insertSample = (s) => q(
  `INSERT INTO status_samples
     (sampled_at, source, http_status, reachable, api_status, api_code, message, latency_ms, error_code, raw, origin)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'observed') ON CONFLICT DO NOTHING`,
  [s.sampled_at, s.source, s.http_status, s.reachable, s.api_status, s.api_code, s.message,
    s.latency_ms, s.error_code, s.raw && JSON.stringify(s.raw)]);

export const saveIncident = (i) => q(
  `INSERT INTO incidents (id, service, kind, severity, status, title, summary, started_at, resolved_at)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
   ON CONFLICT (id) DO UPDATE SET severity = EXCLUDED.severity, status = EXCLUDED.status, title = EXCLUDED.title,
     summary = EXCLUDED.summary, resolved_at = EXCLUDED.resolved_at`,
  [i.id, i.service, i.kind, i.severity, i.status, i.title, i.summary, i.started_at, i.resolved_at]);

// This site's own readings from the last two days, reaching back further if an incident is still open.
export const replaySamples = (source) => q(
  `SELECT * FROM status_samples
   WHERE source = $1 AND origin = 'observed' AND sampled_at >= LEAST(now() - interval '2 days',
     (SELECT min(started_at) FROM incidents WHERE status <> 'resolved' AND starts_with(id, 'check-' || $1 || '-')))
   ORDER BY sampled_at`, [source]);

export const openCheckIds = async (source) => (await q(
  `SELECT id FROM incidents WHERE status <> 'resolved' AND starts_with(id, 'check-' || $1 || '-')`, [source])).map((r) => r.id);

export const openActivityIncident = async () => (await q(
  `SELECT * FROM incidents WHERE status <> 'resolved' AND starts_with(id, 'check-eddn-')
   ORDER BY started_at DESC LIMIT 1`))[0];

// Readings are kept for a week, so the chart can be widened later.
export const saveRate = async (p, maintenance) => {
  await q(`INSERT INTO eddn_rates (at, rate, maintenance) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
    [new Date(p.at), p.rate, maintenance]);
  await q(`DELETE FROM eddn_rates WHERE at < now() - interval '7 days'`);
};

export const recentRates = async () => (await q(
  `SELECT * FROM eddn_rates WHERE at > now() - interval '1 hour' ORDER BY at`)).map((r) => ({ ...r, at: +r.at }));

export const recentSamples = () => q(
  `SELECT src.label, s.* FROM sources src
   CROSS JOIN LATERAL (SELECT * FROM status_samples WHERE source = src.source
                       ORDER BY sampled_at DESC LIMIT 2) s
   ORDER BY s.source, s.sampled_at DESC`);

export const openEvents = async () => ({
  maintenance: await q(
    `SELECT * FROM maintenance_windows
     WHERE time_confidence <> 'modelled' AND COALESCE(actual_start, planned_start) <= now()
       AND COALESCE(actual_end, planned_end) > now()
     ORDER BY COALESCE(actual_start, planned_start)`),
  incidents: await q(`SELECT * FROM incidents WHERE status <> 'resolved' ORDER BY started_at DESC`),
});

export const incidents = (days) => q(
  `SELECT i.*, COALESCE((SELECT json_agg(u ORDER BY u.posted_at) FROM incident_updates u
                         WHERE u.incident_id = i.id), '[]') AS updates
   FROM incidents i WHERE COALESCE(resolved_at, now()) >= now() - make_interval(days => $1)
   ORDER BY started_at DESC`, [days]);

export const maintenance = (days) => q(
  `SELECT * FROM maintenance_windows
   WHERE COALESCE(actual_end, planned_end, actual_start, planned_start) >= now() - make_interval(days => $1)
   ORDER BY COALESCE(actual_start, planned_start) DESC`, [days]);

export const messages = (limit) => q(
  `SELECT u.*, m.title AS maintenance_title, i.title AS incident_title
   FROM incident_updates u
   LEFT JOIN maintenance_windows m ON m.id = u.maintenance_id
   LEFT JOIN incidents i ON i.id = u.incident_id
   ORDER BY u.posted_at DESC, u.id DESC LIMIT $1`, [limit]);

export const samples = (source, from, to, bucketSeconds) => bucketSeconds
  ? q(
    `SELECT date_bin(make_interval(secs => $4), sampled_at, 'epoch') AS bucket, source,
            count(*)::int AS samples, count(*) FILTER (WHERE NOT reachable)::int AS unreachable,
            round(avg(latency_ms))::int AS avg_latency_ms,
            array_agg(DISTINCT http_status) FILTER (WHERE http_status IS NOT NULL) AS http_statuses,
            array_agg(DISTINCT api_status) FILTER (WHERE api_status IS NOT NULL) AS api_statuses,
            array_agg(DISTINCT origin) AS origins
     FROM status_samples WHERE source = $1 AND sampled_at >= $2 AND sampled_at < $3
     GROUP BY 1, 2 ORDER BY 1`, [source, from, to, bucketSeconds])
  : q(
    `SELECT sampled_at, source, http_status, reachable, api_status, api_code, message, latency_ms, error_code, origin
     FROM status_samples WHERE source = $1 AND sampled_at >= $2 AND sampled_at < $3
     ORDER BY sampled_at`, [source, from, to]);

export const dailyHistory = (days) => q(
  `SELECT day::text, source, uptime_pct::float, up_minutes::float, maintenance_minutes::float,
          degraded_or_down_minutes::float, unknown_minutes::float, inferred
   FROM v_daily_history WHERE day > (now() AT TIME ZONE 'UTC')::date - $1::int ORDER BY day, source`, [days]);
