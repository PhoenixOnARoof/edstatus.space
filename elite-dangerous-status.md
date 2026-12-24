# Elite Dangerous server status: how to tell what is up, and backdata for a status page

Reference date: **2026-12-24**. All times are UTC unless noted. Live probes below were taken around 09:27 UTC on that date. The game JSON and CAPI behaviour are not versioned official contracts; parse defensively.

## TL;DR

| Question | Source | Healthy looks like | Down / maintenance looks like |
|---|---|---|---|
| Are the game servers up? | `https://ed-server-status.orerve.net/` | `200` + `{"status":"Good","message":"","code":1,"product":"FORC-FDEV-DO-1000"}` | `status:"Maintenance"`, `code:0`; transport failure or non-`Good` value means not confirmed up |
| Is the Companion API (Live) up? | unauthenticated `GET https://companion.orerve.net/` | `401` + `{"status":401,"message":"OAuth Authentication Required",...}` | `418` = maintenance; `5xx` = degraded; DNS/TLS/timeout = outage |
| Is the Companion API (Legacy) up? | unauthenticated `GET https://legacy-companion.orerve.net/` | same as Live | same as Live |
| Independent corroboration? | `https://www.edsm.net/api-status-v1/elite-server` | HTTP 200, `{"type":"success","message":"Good","status":1,"lastUpdate":...}` | `status:0`, `type:"danger"`, `message:"Maintenance"`; mirror lag possible |

Key facts:

- The Frontier status JSON covers **game servers only**. It does **not** cover the Companion API (CAPI), auth, store or launcher. CAPI can be broken while the status JSON says `Good` — this happened in December 2026.
- `418 I'm a teapot` from CAPI means **down for maintenance**, not a bot block. An unauthenticated `401` is the **healthy** CAPI signal.
- The status JSON sits behind CloudFront with a **30-second cache** (`Age` cycles 0–30). Add a unique query parameter to force a fresh origin response when fast detection matters.
- Neither the status API nor CAPI sends CORS headers. A browser page cannot read them cross-origin: **proxy through the backend**.
- Weekly maintenance slots are Thursdays **07:00 UTC** when Frontier schedules them; emergency maintenance is announced on the Frontier forums and issue tracker, not via a machine-readable feed.

## Observed live probes (2026-12-24 09:27 UTC)

```
GET https://ed-server-status.orerve.net/            -> 200  {"status":"Good","message":"","code":1,"product":"FORC-FDEV-DO-1000"}
GET https://companion.orerve.net/                   -> 401  {"status":401,"message":"OAuth Authentication Required","tag":"..."}
GET https://legacy-companion.orerve.net/            -> 401  {"status":401,"message":"OAuth Authentication Required","tag":"..."}
GET https://www.edsm.net/api-status-v1/elite-server -> 200  {"lastUpdate":"2026-12-24 09:23:16","type":"success","message":"Good","status":1}
```

The `Maintenance` game-status body (`{"status":"Maintenance","message":"Elite is currently updating and will be back online soon.","code":0,"product":"FORC-FDEV-DO-1000"}`) is the well-known Frontier/community example; it was not observed live on this date. The exact body of a `418` response is not documented anywhere reliable; treat the status code as the signal.

## Frontier game status API

- URL: `https://ed-server-status.orerve.net/`
- Method: `GET`, no auth, no meaningful request body.
- Any path returns the status JSON (paths are ignored).
- Response fields:

| Field | Meaning |
|---|---|
| `status` | `Good` or `Maintenance` are the widely seen values. Parse any other value defensively. |
| `message` | Empty for `Good`; a human message for `Maintenance`. |
| `code` | `1` for `Good`, `0` for `Maintenance` in observations. |
| `product` | Echo of the product queried; defaults to `FORC-FDEV-DO-1000`. |

- `?product=`: observed on 2026-12-24:
  - `FORC-FDEV-DO-1000` (Odyssey / current Live product) is the default and is echoed.
  - `FORC-FDEV-DO-38-IN-40` (Horizons 4.0 Live) is accepted and echoed.
  - Unknown values and `FORC-FDEV-DO-38` fall back to `FORC-FDEV-DO-1000` without an error.
  - No separate Legacy product value is known to work; Legacy server state is inferred from CAPI Legacy and announcements.
- Caching: CloudFront. Edge TTL is 30 s; adding `?cb=<unique>` bypasses the edge cache (`X-Cache: Miss`). Polling every 30–60 s is normal; use a cachebuster on every poll only during time-critical maintenance windows.
- Headers: no `Access-Control-Allow-Origin`. Server-side proxy required for a web frontend.

## Companion API (CAPI)

Hosts:

- Live: `https://companion.orerve.net/`
- Legacy: `https://legacy-companion.orerve.net/`
- Beta: `https://pts-companion.orerve.net/` (no longer resolves)

Probe by sending **no Authorization header** to `GET /` (any path works while healthy). The Companion API is not a real-time API; one lightweight unauthenticated request per minute is plenty, and do not poll authenticated endpoints for status.

Response codes seen or documented for CAPI:

| HTTP | Body/message | Interpretation for a health probe |
|---|---|---|
| `401` | `OAuth Authentication Required` | **Up.** Expected healthy unauthenticated response. |
| `418` | (body not documented) | **Down for maintenance** ("I'm a teapot"). |
| `500` | `Internal Server Error` | **Degraded.** Backend error; can affect all accounts or a subset (`/profile` in Dec 2026). |
| `401` | `JWT has incorrect/unexpected fields` | You sent a malformed token. Do not send tokens for health checks. |
| `403` | (token expired) | Seen on authenticated endpoints with expired tokens; not relevant to a no-auth probe. |
| `404` | `Not Found` | Wrong path (e.g. `/community/goals`; correct endpoint is `/communitygoals`). The root probe should not return this. |
| `422` | invalid token | Historical behaviour (pre-Sept 2019) on authenticated requests; not a health state. |
| transport failure | DNS `NXDOMAIN`, TLS, timeout | **Outage.** `companion.orerve.net` returned `NXDOMAIN` for a period during the Dec 2026 incident. |

`418` is explicitly relied on by community tools (EDMarketConnector's `companion.py` treats it as CAPI down for maintenance). CAPI is separate from the game servers: during 9–15 Dec 2026 the game status endpoint returned `Good` while CAPI was first unreachable (DNS), then returning `500` for a subset of accounts on `/profile` (Frontier issue 94777). Always show Companion API as its own component.

## EDSM mirror

`GET https://www.edsm.net/api-status-v1/elite-server` returns:

```json
{"lastUpdate":"2026-12-24 09:23:16","type":"success","message":"Good","status":1}
```

- `status` mirrors Frontier's numeric code (`1` Good, `0` Maintenance in observed data).
- `type` was `success` for Good and `danger` for Maintenance in community reports; `info` with `message:"Unknown"` and no `status` has also been seen (Dec 2023).
- `lastUpdate` is EDSM's check time (space-separated UTC, not ISO 8601), not Frontier's.
- EDSM is an unofficial mirror and can lag. Use it for corroboration and cross-checks, not as the sole source of an outage.
- Unlike Frontier endpoints, EDSM sends `Access-Control-Allow-Origin: *`.

## Dead ends and misleading sources

- `https://hosting.zaonce.net/launcher-status/status.json` redirects to `https://launcher-4586754895.elitedangerous.com/launcher-status/status.json`, which returned `200` with an empty body (2026-12-24). Not usable.
- `https://www.elitedangerous.com/status` returns a `404` JSON error.
- The launcher's "SERVER STATUS" display and the forum sticky "Elite Dangerous Server Status and Maintenance" are not automated real-time indicators and are not reliably updated during maintenance.
- Uptime aggregator pages are not authoritative; at least one third-party page was observed mixing unrelated incidents into its timeline.

## Announcements (why and when maintenance happens)

- Frontier announces planned, extended and emergency downtime in the official forums **News & Bulletins**; weekly maintenance is historically **Thursday 07:00 UTC**, but it is not every week and durations vary from ~30 minutes to ~13 hours.
- The Frontier Issue Tracker (`https://issues.frontierstore.net/`) is the place to check for "Companion API down" reports and resolution notes. Issue 94777 is the Dec 2026 CAPI incident.
- Recent examples worth knowing (all in `backdata/seed.sql` with timestamps and excerpts):
  - `https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june.647986/` — Operations & Nomad release, planned 07:00–14:00 UTC, reopened around 20:15 UTC with Operations disabled (follow-up `.../elite-dangerous-server-maintenance-30-june-update.648019/`). Extension post is on `page-8`.
  - `https://forums.frontier.co.uk/threads/server-maintenance.651237/` — Law & Disorder, 9 Dec 2026, 07:00–14:24 UTC.
  - `https://forums.frontier.co.uk/threads/server-maintenance-15th-december-2026.651402/` — Update 1, 15 Dec 2026, extended to 10:30 UTC, live at 10:37 UTC.
  - `https://forums.frontier.co.uk/threads/emergency-downtime.650414/` — 21 Oct 2026 security update, short notice.
  - `https://forums.frontier.co.uk/threads/elite-dangerous-servers-offline-resolved-emergency-maintenance-update-post-updated-16-43-utc.598336/` — 31 Jan 2022 emergency maintenance.
- Forum pages are behind Cloudflare bot checks for simple HTTP clients (direct `curl` returned HTTP 202 and zero bytes); normal browsers load them fine. Do not put forum scraping on a status poller.

## Normalising into a status-page state model

Suggested states per component: `operational`, `maintenance`, `degraded`, `outage`, `unknown`.

| Raw result | State |
|---|---|
| Frontier status HTTP 200, `status:"Good"`, `code:1` | `operational` |
| Frontier status HTTP 200, `status:"Maintenance"`, `code:0` | `maintenance` |
| Frontier status HTTP 200 with some other `status` | `degraded` |
| Frontier status non-200, unparseable body, or transport error | `outage` (after two consecutive failures) |
| CAPI `401` with `OAuth Authentication Required` | `operational` |
| CAPI `418` | `maintenance` |
| CAPI `5xx` (especially `500`) | `degraded` |
| CAPI unreachable (DNS, TLS, timeout) | `outage` |
| CAPI other 4xx | `unknown` (misconfiguration or unexpected change) |
| EDSM `type:"success"`, `status:1` | `operational` |
| EDSM `type:"danger"`, `status:0` | `maintenance` |
| EDSM `type:"info"` / `message:"Unknown"` / stale `lastUpdate` / transport error | `unknown` |

Rules that prevent wrong answers:

1. **Keep components separate.** `game` (Frontier status, corroborated by EDSM), `companion_live`, `companion_legacy`. Overall banner: any `maintenance` component → "Maintenance"; game `outage` → "Game servers down"; CAPI-only outage → "Game online, Companion API unavailable" (not "game down").
2. **Debounce transport failures, not explicit states.** One timeout can be local network noise; require 2 consecutive failed probes (per source) before flipping to `outage`. `Maintenance` and `418` are deliberate signals and can be applied immediately.
3. **Never let `Good` mask CAPI.** CAPI health comes only from CAPI probes. A `Good` status JSON plus CAPI `500`/`NXDOMAIN` is a real, observed state (Dec 2026).
4. **Bound cache and mirror staleness.** Frontier status responses can be up to 30 s old; EDSM's `lastUpdate` can lag by minutes. Ignore EDSM if `lastUpdate` is older than ~15 minutes.
5. **Do not use templates that assume CAPI `401` is an error.** A monitor that alerts on every non-2xx from CAPI will alarm continuously while everything is fine.

## Poller design and reference probe code

Suggested cadence:

| Source | Interval | Notes |
|---|---|---|
| Frontier status | 30 s (15 s during a maintenance window with cachebuster) | One request; no auth; 5–8 s timeout |
| CAPI Live | 60 s | Unauthenticated root `GET`; never a token |
| CAPI Legacy | 60 s (or 5 min) | Same |
| EDSM | 5 min | Corroboration only |

- Store every probe in `status_samples` (HTTP code, reachability, parsed status/code, message, latency, error code, truncated raw JSON, `origin='observed'`). Let the UI or a debouncer interpret consecutive failures rather than dropping raw samples.
- Use a descriptive `User-Agent` and `Accept: application/json`. Keep connections alive.
- On failure, do not immediately retry in a tight loop; wait for the next scheduled tick. If DNS fails, catch and record the resolver error (`ENOTFOUND`/`NXDOMAIN`) instead of crashing the poller.
- If Frontier ever returns `429`, honour `Retry-After`.
- Log bodies only up to a sensible size; never store CAPI tokens, because the status probe never needs one.

Minimal Node 24 probe sketch:

```js
const PROBES = {
  frontier_status: 'https://ed-server-status.orerve.net/',
  capi_live: 'https://companion.orerve.net/',
  capi_legacy: 'https://legacy-companion.orerve.net/',
  edsm: 'https://www.edsm.net/api-status-v1/elite-server',
};

async function probe(source) {
  const url = source === 'frontier_status'
    ? `${PROBES[source]}?cb=${Date.now()}`
    : PROBES[source];
  const started = performance.now();
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'ed-status-page/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return {
      source,
      sampled_at: new Date().toISOString(),
      http_status: res.status,
      reachable: true,
      latency_ms: Math.round(performance.now() - started),
      body,
      error_code: null,
      raw: body ?? text.slice(0, 2048),
    };
  } catch (err) {
    return {
      source,
      sampled_at: new Date().toISOString(),
      http_status: null,
      reachable: false,
      latency_ms: Math.round(performance.now() - started),
      body: null,
      error_code: err.cause?.code ?? err.name,
      raw: null,
    };
  }
}

function frontierState(s) {
  if (!s.reachable || s.http_status !== 200 || !s.body) return 'outage';
  if (s.body.status === 'Good') return 'operational';
  if (s.body.status === 'Maintenance') return 'maintenance';
  return 'degraded';
}

function capiState(s) {
  if (!s.reachable) return 'outage';
  if (s.http_status === 418) return 'maintenance';
  if (s.http_status === 401) {
    return /OAuth Authentication Required/i.test(String(s.body?.message ?? ''))
      ? 'operational'
      : 'unknown';
  }
  if (s.http_status >= 500) return 'degraded';
  return 'unknown';
}
```

Pass this into a `status_samples` insert, and apply the two-failure debounce when deriving `outage` (or keep raw samples in the table and debounce in the presenter).

## Backdata for a future Postgres-backed status page

Everything for seeding a database lives in `backdata/`:

| File | Purpose | Size |
|---|---|---|
| `backdata/schema.sql` | Tables `sources`, `status_samples`, `maintenance_windows`, `incidents`, `incident_updates`, indexes and views `v_latest_status`, `v_daily_uptime`, `v_source_state_intervals`. Drops and recreates those objects (view order safe). | 7.6 KB |
| `backdata/seed.sql` | Real metadata: 4 sources, 4 observed samples from 2026-12-24, 15 real maintenance windows, 14 modelled routine-maintenance rows, 7 incidents, 36 update/message rows. Truncates the five tables first. | 37 KB |
| `backdata/status_samples.csv` | Synthetic telemetry, 23,652 rows, all `origin='modelled'` (see below). | 1.8 MB |
| `backdata/build_backdata.py` | Regenerates `seed.sql` and `status_samples.csv` from the embedded constants; deterministic RNG seed `20261224`. Only needed if you edit the data. | 49 KB |

### Loading

```bash
createdb ed_status
psql -d ed_status -v ON_ERROR_STOP=1 -f backdata/schema.sql
psql -d ed_status -v ON_ERROR_STOP=1 -f backdata/seed.sql
psql -d ed_status -v ON_ERROR_STOP=1 -c "\copy status_samples (sampled_at,source,http_status,reachable,api_status,api_code,message,latency_ms,error_code,origin) FROM 'backdata/status_samples.csv' WITH (FORMAT csv, HEADER true)"
```

Run in that order. `schema.sql` drops/recreates objects; `seed.sql` truncates all five tables, so re-running it after the CSV load removes the modelled samples until the `\copy` is re-run. Verified on PostgreSQL 18: 23,656 rows total (4 observed + 23,652 modelled), all views queryable. Timestamps are `timestamptz`; use UTC sessions (`PGTZ=UTC` or `SET TIME ZONE 'UTC'`) if you want UTC display in `psql`.

Optional sanity checks:

```sql
SELECT origin, count(*) FROM status_samples GROUP BY origin;
SELECT * FROM v_latest_status ORDER BY source;
SELECT * FROM v_source_state_intervals WHERE source = 'capi_live' AND state <> 'up' ORDER BY starts_at;
SELECT * FROM v_daily_uptime WHERE source = 'frontier_status' ORDER BY day;
```

### What is real and what is modelled

**Real (sourced from public pages):**

- Four source definitions and their observed 2026-12-24 probe responses (the observed rows have `latency_ms = NULL` because latency was not measured).
- 15 maintenance windows from Frontier announcements, with real timestamps and source URLs: 23 Jan 2024, 5 Dec 2024, 13 Dec 2024, 19 Dec 2024, 13 Mar 2025, 24 Feb 2026, 28 Apr 2026, 30 Jun 2026, 1 Jul 2026, 14 Jul 2026, 21 Oct 2026, 23 Oct 2026, 9 Dec 2026, 15 Dec 2026, 17 Dec 2026.
- 7 incidents and 36 messages/updates. Timestamps are from the forum post metadata, Frontier issue tracker and announcement text. Bodies are verbatim excerpts where quoted directly from the stored post text; some are shortened or paraphrased summaries, and the 2022/2026-07-14 emergency posts are paraphrased — treat `body` as a display message, not an academic quote. Frontier forum "Posted" times shown in local UK time were converted to UTC (BST = UTC+1).
- Estimate flags are explicit: `actual_start_estimated`, `actual_end_estimated`, and `time_confidence` (`announced`, `inferred`, `modelled`). `2026-10-21` is `inferred` (only "offline momentarily" at 13:35 and "around one hour" were announced). `2026-07-14` end, `2026-04-28` end, `2026-02-24` end, `2026-06-30` end and similar are estimated between the extension/release posts and are flagged.
- CAPI incident detail comes from Frontier issue 94777 (`https://issues.frontierstore.net/issue-detail/94777`) and the 17 Dec 2026 Update 2 notes, which explicitly list "Resolved server errors from the Companion API's /profile. (Issue ID: 94777)".

**Modelled (demo data, clearly labelled):**

- The 14 `routine-modelled` maintenance windows: every Thursday 07:00 UTC from 2026-09-24 to 2026-12-24, with generated durations of 38–74 minutes. They exist to exercise graphs and date logic; they are not claims that those outages happened.
- The entire `status_samples.csv`: 4 sources sampled every 30 minutes from 2026-09-24 00:00 to 2026-12-24 09:00 UTC, plus 1-minute samples from 3 minutes before to 3 minutes after every in-range event window (14 modelled routine rows plus 5 real in-range windows: 21 Oct, 23 Oct, 9 Dec, 15 Dec, 17 Dec). All rows have `origin='modelled'`.
  - Frontier status: `Good`/`1` normally, `Maintenance`/`0` with the documented message during windows; latency is synthetic (55–420 ms).
  - CAPI Live/Legacy: `401 OAuth Authentication Required` normally, `418` during windows.
  - CAPI Live incident overlay: `reachable=false`, `error_code='NXDOMAIN'` from 2026-12-09 14:25 to 2026-12-11 02:30 UTC; then HTTP `500 Internal Server Error` from 2026-12-11 02:30 to 2026-12-15 08:00 UTC as a **modelled stand-in for the authenticated `/profile` failure** (a real unauthenticated root probe would still return `401` during most of that period; during the 15 Dec 08:00–10:30 maintenance window the model returns `418`). `418` response bodies/messages are left empty, as they are undocumented.
  - EDSM mirrors the game state with a 2-minute lag (including at window boundaries), using `status:1`/`type:success` and `status:0`/`type:danger`.
  - The last day (2026-12-24) ends at 09:00 UTC in the baseline plus the four observed 09:27 UTC rows, so `v_daily_uptime` for that date is partial.
- `v_daily_uptime` is duration-weighted from consecutive sample spans (gaps capped at 1 hour, last span at 1 minute), not a raw row count. Dense 1-minute windows therefore do not inflate downtime or uptime. Whole-day percentages are only meaningful for complete days.

### Schema and view overview

- `sources`: one row per probe target (`frontier_status`, `capi_live`, `capi_legacy`, `edsm`) with probe URL, expected HTTP codes and parsing rules.
- `status_samples`: primary key `(source, sampled_at)`; raw observations or modelled rows. `raw` is `jsonb` and only populated for observed rows in the seed.
- `maintenance_windows`: `kind` (`routine_weekly`, `update`, `emergency`, `hotfix`, `restart`, `other`), `services text[]`, announced/planned/actual timestamps with estimate flags, `time_confidence`, summary, announcement URL, notes.
- `incidents`: incident record with service, severity, lifecycle status, start/end (+estimate flags), optional link to a maintenance window.
- `incident_updates`: chronological messages, optionally linked to an incident and/or a maintenance window; `channel` (`forum`, `issue_tracker`, `status_api`, `other`), `kind` (`announcement`, `update`, `resolution`, `issue_report`, `note`).
- `v_latest_status`: latest sample per source with label/category.
- `v_source_state_intervals`: contiguous runs of normalised state per source (`up`, `maintenance`, `degraded`, `down`, `unknown`) for step graphs and downtime lists.
- `v_daily_uptime`: per UTC day and source: `up_minutes`, `maintenance_minutes`, `degraded_or_down_minutes`, `unknown_minutes`, `uptime_pct`.

Real maintenance windows included (UTC):

| Start date | Kind | Announced | Planned | Actual | Notes |
|---|---|---|---|---|---|
| 2024-01-23 | update | 01-19 14:02 | 09:00–12:00 | 09:00–16:20 | Live back ~12:02; Legacy delayed to 16:20 |
| 2024-12-05 | update | 12-04 16:04 | 07:00–11:00 | 07:00–11:00 (end est.) | Extended weekly maintenance |
| 2024-12-13 | hotfix | 12-12 17:17 | 10:00–10:30 | 10:00–10:30 (end est.) | Temporary downtime to resolve an issue |
| 2024-12-19 | other | 12-18 17:04 | 07:00–08:00 | 07:00–08:00 (end est.) | Slightly extended weekly maintenance |
| 2025-03-13 | other | 03-12 16:02 | 07:00–~10:00 | 07:00–09:47 | Extended after colonisation launch; completion post 09:47 |
| 2026-02-24 | update | 02-23 15:59 | 08:00–11:00 | 08:00–~12:20 (end est.) | Kestrel Mk II; extended 10:57, live 12:22 |
| 2026-04-28 | update | 04-27 13:30 | 06:00–10:00 | 06:00–~13:00 (end est.) | Lynx Highliner; extended 09:49, live 13:11 |
| 2026-06-30 | update | 06-29 13:23 | 07:00–14:00 | 07:00–~20:15 (end est.) | Operations & Nomad; extension 14:04, reopen "shortly" 20:00 |
| 2026-07-01 | hotfix | 07-01 12:54 | 13:00–14:00 | ~13:00–~14:00 (est.) | Operations enablement; announced minutes before |
| 2026-07-14 | emergency | 14:50 | — | 15:00–~17:00 (est.) | Connection/latency emergency maintenance |
| 2026-10-21 | emergency | 13:35 | — | 14:00–15:00 (inferred) | Security update; ~1 h expected |
| 2026-10-23 | hotfix | 12:13 | 12:30–13:00 | 12:30–13:00 (end est.) | Update 4.4.2.1 |
| 2026-12-09 | update | 12-08 16:57 | 07:00–14:30 | 07:00–14:24:21 | Law & Disorder |
| 2026-12-15 | update | 12-14 17:02 | 08:00–10:00 | 08:00–10:30 (end est.) | Update 1; extension 10:18, live 10:37 |
| 2026-12-17 | restart | 11:50 | 12:40–? | 12:40–12:50 (end est.) | Update 2; notes posted 12:45, downtime "minimal" |

Incidents included: `inc-2022-01-31-emergency` (31 Jan 2022 emergency maintenance, 13:10–16:42), `inc-2024-01-23-legacy-delay`, `inc-2026-06-30-operations-overrun`, `inc-2026-07-14-latency`, `inc-2026-10-21-security`, `inc-2026-12-09-capi-outage` (NXDOMAIN, 9–11 Dec), `inc-2026-12-11-capi-profile-500` (11–15 Dec).

## Blueprint for the future app (Express + generated HTML)

Not built here; this is the intended shape so the backdata fits directly.

- **Poller (Node):** runs the four probes on the cadence above, inserts into `status_samples`, debounces transport failures, refreshes the rendered status page when a component's state changes or on every poll.
- **Express API:**
  - `GET /api/status` — latest per source + combined component view (`game`, `companion_live`, `companion_legacy`) and current maintenance/incident banner. Read `v_latest_status`, plus any open incident/maintenance window.
  - `GET /api/samples?source=&from=&to=&bucket=` — time series for charts (raw samples for ≤ 24 h, bucketed/aggregated for longer ranges).
  - `GET /api/incidents?days=90` — incidents with nested updates.
  - `GET /api/maintenance?days=180` — windows with estimate flags.
  - `GET /api/messages?limit=50` — recent updates from `incident_updates`.
- **Generated HTML:** static status page written by the poller (or rendered by Express) with:
  - overall banner and separate component cards: game servers, Companion API Live, Companion API Legacy, EDSM mirror;
  - a state timeline / step chart for the last 30/90 days, using `v_source_state_intervals` or bucketed samples;
  - daily uptime bars from `v_daily_uptime` (duration-weighted);
  - a maintenance and incident timeline with messages (`maintenance_windows`, `incidents`, `incident_updates`);
  - a data-provenance note distinguishing observed samples from any modelled/demo rows.
- **Useful queries:**

```sql
SELECT source, label, sampled_at, reachable, http_status, api_status, api_code, message
FROM v_latest_status
ORDER BY source;

SELECT source, state, starts_at, last_seen_at, samples
FROM v_source_state_intervals
WHERE source = 'capi_live' AND state <> 'up'
ORDER BY starts_at DESC
LIMIT 20;

SELECT m.title, m.kind, m.planned_start, m.actual_start, m.actual_end,
       m.actual_end_estimated, m.time_confidence, m.summary, m.announcement_url
FROM maintenance_windows m
WHERE COALESCE(m.actual_end, m.planned_end, m.actual_start) >= now() - interval '120 days'
ORDER BY COALESCE(m.actual_start, m.planned_start) DESC;

SELECT u.posted_at, u.author, u.kind, u.body, u.source_url,
       u.incident_id, m.title AS maintenance_title
FROM incident_updates u
LEFT JOIN maintenance_windows m ON m.id = u.maintenance_id
ORDER BY u.posted_at DESC
LIMIT 50;
```

The status page must proxy Frontier status and CAPI server-side, keep `origin` visible in the UI/queries, and treat CAPI availability independently from the game status JSON.
