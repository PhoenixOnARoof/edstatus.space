#!/usr/bin/env python3
"""Regenerates backdata/seed.sql and backdata/status_samples.csv.

Real events, timestamps and quotes were collected on 2026-12-24 from Frontier's
public status API, the Frontier forums and the Frontier issue tracker. Routine
Thursday maintenance rows and the whole of status_samples.csv are modelled demo
data and are marked as such (time_confidence='modelled', origin='modelled').
"""

import csv
import json
import random
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

UTC = timezone.utc
HERE = Path(__file__).resolve().parent
RNG_SEED = 20261224

SAMPLE_START = datetime(2026, 9, 24, 0, 0, tzinfo=UTC)
SAMPLE_END = datetime(2026, 12, 24, 9, 0, tzinfo=UTC)
OBSERVED_AT = datetime(2026, 12, 24, 9, 27, tzinfo=UTC)

CAPI_DNS_START = datetime(2026, 12, 9, 14, 25, tzinfo=UTC)
CAPI_DNS_END = datetime(2026, 12, 11, 2, 30, tzinfo=UTC)
CAPI_PROFILE_END = datetime(2026, 12, 15, 10, 30, tzinfo=UTC)

MAINT_MESSAGE = "Elite is currently updating and will be back online soon."


def T(value):
    if value is None:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)


def z(value):
    return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def sv(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def st(value):
    if value is None:
        return "NULL"
    return sv(z(value))


def arr(values):
    return "ARRAY[" + ", ".join(sv(v) for v in values) + "]::text[]"


SOURCES = [
    (
        "frontier_status",
        "Frontier server status API",
        "official",
        "https://ed-server-status.orerve.net/",
        "GET",
        False,
        [200],
        'JSON status "Good" (code 1) => up; "Maintenance" (code 0) => maintenance; any other value or transport failure => not confirmed up.',
        "CloudFront edge cache TTL is 30 s (observed Age 0..30). Append a unique query param to bypass the cache. Accepts ?product=FORC-FDEV-DO-1000 (default, Odyssey/live) and ?product=FORC-FDEV-DO-38-IN-40 (Horizons 4.0); unknown values fall back to DO-1000. No CORS headers: proxy it server-side.",
    ),
    (
        "capi_live",
        "Frontier Companion API (Live)",
        "official_capi",
        "https://companion.orerve.net/",
        "GET",
        False,
        [401, 418],
        '401 with message "OAuth Authentication Required" => up; 418 => down for maintenance; DNS failure => outage; 5xx => degraded/outage.',
        "Send no Authorization header for health checks: an unauthenticated GET on any path returns 401 while healthy. Live galaxy only since Update 14. Hostname returned NXDOMAIN during the Dec 2026 outage. No CORS headers: proxy it server-side.",
    ),
    (
        "capi_legacy",
        "Frontier Companion API (Legacy)",
        "official_capi",
        "https://legacy-companion.orerve.net/",
        "GET",
        False,
        [401, 418],
        '401 with message "OAuth Authentication Required" => up; 418 => down for maintenance; DNS failure => outage.',
        "Legacy galaxy companion service. Same health semantics as capi_live. The beta host pts-companion.orerve.net no longer resolves.",
    ),
    (
        "edsm",
        "EDSM Elite server status mirror",
        "community_mirror",
        "https://www.edsm.net/api-status-v1/elite-server",
        "GET",
        False,
        [200],
        'status 1 with type "success" => up; status 0 with type "danger" => maintenance; type "info" with message "Unknown" => unknown.',
        "Unofficial mirror of Frontier's status. lastUpdate is the mirror check time in UTC and can lag; treat as corroboration only. Sends Access-Control-Allow-Origin: *. Community sightings in Dec 2023 had type 'info', message 'Unknown' and no status field.",
    ),
]

OBSERVED = [
    (
        "2026-12-24T09:27:00Z",
        "frontier_status",
        200,
        True,
        "Good",
        1,
        "",
        {"status": "Good", "message": "", "code": 1, "product": "FORC-FDEV-DO-1000"},
    ),
    (
        "2026-12-24T09:27:04Z",
        "capi_live",
        401,
        True,
        None,
        None,
        "OAuth Authentication Required",
        {"status": 401, "message": "OAuth Authentication Required"},
    ),
    (
        "2026-12-24T09:27:04Z",
        "capi_legacy",
        401,
        True,
        None,
        None,
        "OAuth Authentication Required",
        {"status": 401, "message": "OAuth Authentication Required"},
    ),
    (
        "2026-12-24T09:27:03Z",
        "edsm",
        200,
        True,
        "Good",
        1,
        "Good",
        {
            "lastUpdate": "2026-12-24 09:23:16",
            "type": "success",
            "message": "Good",
            "status": 1,
        },
    ),
]


def M(
    mid,
    slug,
    title,
    kind,
    services,
    announced,
    planned_start,
    planned_end,
    actual_start,
    actual_end,
    start_est,
    end_est,
    confidence,
    summary,
    url,
    notes=None,
):
    return {
        "id": mid,
        "slug": slug,
        "title": title,
        "kind": kind,
        "services": services,
        "announced_at": T(announced),
        "planned_start": T(planned_start),
        "planned_end": T(planned_end),
        "actual_start": T(actual_start),
        "actual_end": T(actual_end),
        "actual_start_estimated": start_est,
        "actual_end_estimated": end_est,
        "time_confidence": confidence,
        "summary": summary,
        "announcement_url": url,
        "notes": notes,
    }


MAINTENANCE = [
    M(
        1,
        "maint-2024-01-23-live-legacy",
        "Live and Legacy server maintenance (23 Jan 2024)",
        "update",
        ["live", "legacy"],
        "2024-01-19T14:02:53Z",
        "2024-01-23T09:00:00Z",
        "2024-01-23T12:00:00Z",
        "2024-01-23T09:00:00Z",
        "2024-01-23T16:20:00Z",
        False,
        False,
        "announced",
        "Maintenance for Live (4.0) and Legacy servers with a minor Live client update. Live returned around 12:02 UTC; Legacy was delayed by a separate issue until Legacy servers (console and PC) were declared back online at 16:20 UTC.",
        "https://forums.frontier.co.uk/threads/live-and-legacy-server-maintenance-23rd-january.622567/",
        "actual_end is the all-servers-online time from the dev post at 16:20 UTC. Live came back at 12:02 UTC; Legacy players had access issues until 16:20 UTC.",
    ),
    M(
        2,
        "maint-2024-12-05-extended",
        "Extended server maintenance (5 Dec 2024)",
        "update",
        ["live", "legacy"],
        "2024-12-04T16:04:14Z",
        "2024-12-05T07:00:00Z",
        "2024-12-05T11:00:00Z",
        "2024-12-05T07:00:00Z",
        "2024-12-05T11:00:00Z",
        False,
        True,
        "announced",
        "Extended weekly maintenance ahead of the Sol update; scheduled 07:00 to 11:00 UTC.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-5-december-2024.631202/",
        "Start/end are the announced schedule. No separate completion post captured; end marked estimated.",
    ),
    M(
        3,
        "maint-2024-12-13-downtime",
        "Temporary server downtime to resolve an issue (13 Dec 2024)",
        "hotfix",
        ["live", "legacy"],
        "2024-12-12T17:17:38Z",
        "2024-12-13T10:00:00Z",
        "2024-12-13T10:30:00Z",
        "2024-12-13T10:00:00Z",
        "2024-12-13T10:30:00Z",
        False,
        True,
        "announced",
        "Temporary downtime at 10:00 UTC to resolve an issue; Frontier anticipated about 30 minutes.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-server-downtime-friday-13-december.631570/",
        "End is the announced approximate duration, not a confirmed completion time.",
    ),
    M(
        4,
        "maint-2024-12-19-extended",
        "Extended server maintenance (19 Dec 2024)",
        "other",
        ["live", "legacy"],
        "2024-12-18T17:04:28Z",
        "2024-12-19T07:00:00Z",
        "2024-12-19T08:00:00Z",
        "2024-12-19T07:00:00Z",
        "2024-12-19T08:00:00Z",
        False,
        True,
        "announced",
        "Slightly extended weekly maintenance: servers offline 07:00 UTC, expected back around 08:00 UTC.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-extended-server-maintenance-19-december.631917/",
        "End is the announced approximate time, not a confirmed completion time.",
    ),
    M(
        5,
        "maint-2025-03-13-extended",
        "Extended server maintenance following colonisation launch (13 Mar 2025)",
        "other",
        ["live", "legacy"],
        "2025-03-12T16:02:50Z",
        "2025-03-13T07:00:00Z",
        "2025-03-13T10:00:00Z",
        "2025-03-13T07:00:00Z",
        "2025-03-13T09:47:08Z",
        False,
        False,
        "announced",
        "Extended weekly maintenance after the colonisation launch; Frontier anticipated about three hours and declared maintenance complete at 09:47 UTC.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-extended-server-maintenance-13-march.635047/",
        "Frontier did not commit to an exact end time; actual_end is the completion post time.",
    ),
    M(
        6,
        "maint-2026-02-24-kestrel",
        "Kestrel Mk II update downtime (24 Feb 2026)",
        "update",
        ["live", "legacy"],
        "2026-02-23T15:59:57Z",
        "2026-02-24T08:00:00Z",
        "2026-02-24T11:00:00Z",
        "2026-02-24T08:00:00Z",
        "2026-02-24T12:20:00Z",
        False,
        True,
        "announced",
        "Scheduled downtime for the Kestrel Mk II update, 08:00 to 11:00 UTC; extended at 10:57 UTC and the update was declared live at 12:22 UTC.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-update-and-downtime-24th-february.645558/",
        "actual_end estimated between the extension post (10:57 UTC) and the update-out post (12:22 UTC); companion release post: .../elite-dangerous-kestrel-mk-ii-update-out-now.645581/.",
    ),
    M(
        7,
        "maint-2026-04-28-lynx",
        "Lynx Highliner update downtime (28 Apr 2026)",
        "update",
        ["live", "legacy"],
        "2026-04-27T13:30:08Z",
        "2026-04-28T06:00:00Z",
        "2026-04-28T10:00:00Z",
        "2026-04-28T06:00:00Z",
        "2026-04-28T13:00:00Z",
        False,
        True,
        "announced",
        "Downtime for the Lynx Highliner passenger ship release, planned 06:00 to 10:00 UTC; extended at 09:49 UTC and declared live at 13:11 UTC.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-server-downtime-28-april-2026.646885/",
        "actual_end estimated between the extension post (09:49 UTC) and the update post (13:11 UTC).",
    ),
    M(
        8,
        "maint-2026-06-30-operations",
        "Operations & Nomad update maintenance (30 Jun 2026)",
        "update",
        ["live", "legacy"],
        "2026-06-29T13:23:28Z",
        "2026-06-30T07:00:00Z",
        "2026-06-30T14:00:00Z",
        "2026-06-30T07:00:00Z",
        "2026-06-30T20:15:00Z",
        False,
        True,
        "announced",
        "Major Operations and Nomad update, planned 07:00 to 14:00 UTC, extended repeatedly. At 14:04 UTC Frontier said it needed more time; at 20:00 UTC it said servers would reopen shortly with Operations temporarily disabled. The game stayed down for about 13 hours.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june.647986/",
        "actual_end estimated: reopening announced 'shortly' at 20:00:40 UTC. Follow-up: .../elite-dangerous-server-maintenance-30-june-update.648019/. Extension post at 14:04:25 UTC on page-8.",
    ),
    M(
        9,
        "maint-2026-07-01-operations-enable",
        "Operations enablement downtime (1 Jul 2026)",
        "hotfix",
        ["live", "legacy"],
        "2026-07-01T12:54:55Z",
        "2026-07-01T13:00:00Z",
        "2026-07-01T14:00:00Z",
        "2026-07-01T13:00:00Z",
        "2026-07-01T14:00:00Z",
        True,
        True,
        "announced",
        "Servers taken offline at 13:00 UTC to enable Operations after the delayed launch; expected to take around one hour.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june.647986/page-62",
        "Announced about five minutes before start. Both start and end are the announced plan, not confirmed timestamps.",
    ),
    M(
        10,
        "maint-2026-07-14-latency",
        "Emergency maintenance for connection and latency issues (14 Jul 2026)",
        "emergency",
        ["live", "legacy"],
        "2026-07-14T14:50:53Z",
        None,
        None,
        "2026-07-14T15:00:00Z",
        "2026-07-14T17:00:00Z",
        False,
        True,
        "announced",
        "Short-notice maintenance at 15:00 UTC to address connection and latency issues; expected to last about two hours.",
        "https://forums.frontier.co.uk/threads/elite-dangerous-operations-update-update-3.648316/page-11",
        "Start was announced for 15:00 UTC; end is the announced approximate duration, not confirmed. Player thread: .../under-service-maintenance.648449/.",
    ),
    M(
        11,
        "maint-2026-10-21-security",
        "Emergency downtime for security update (21 Oct 2026)",
        "emergency",
        ["live", "legacy"],
        "2026-10-21T13:35:43Z",
        None,
        None,
        "2026-10-21T14:00:00Z",
        "2026-10-21T15:00:00Z",
        True,
        True,
        "inferred",
        "Servers taken offline at short notice to apply a security update; Frontier estimated the downtime at around one hour.",
        "https://forums.frontier.co.uk/threads/emergency-downtime.650414/",
        "No exact start or end time was published. 14:00-15:00 UTC is inferred from the 13:35 UTC warning and the estimated one-hour duration.",
    ),
    M(
        12,
        "maint-2026-10-23-brief",
        "Brief maintenance for update 4.4.2.1 (23 Oct 2026)",
        "hotfix",
        ["live", "legacy"],
        "2026-10-23T12:13:52Z",
        "2026-10-23T12:30:00Z",
        "2026-10-23T13:00:00Z",
        "2026-10-23T12:30:00Z",
        "2026-10-23T13:00:00Z",
        False,
        True,
        "announced",
        "Servers offline at 12:30 UTC for a brief maintenance to ship update 4.4.2.1; expected around 30 minutes.",
        "https://forums.frontier.co.uk/threads/server-maintenance.650464/",
        "End is the expected approx. 30 minute duration, not confirmed by a completion post.",
    ),
    M(
        13,
        "maint-2026-12-09-law-disorder",
        "Law & Disorder update downtime (9 Dec 2026)",
        "update",
        ["live", "legacy"],
        "2026-12-08T16:57:36Z",
        "2026-12-09T07:00:00Z",
        "2026-12-09T14:30:00Z",
        "2026-12-09T07:00:00Z",
        "2026-12-09T14:24:21Z",
        False,
        False,
        "announced",
        "Scheduled downtime from 07:00 UTC, estimated until around 14:30 UTC for the Law & Disorder update. The update was declared live at 14:24 UTC. The Companion API outage began around this release.",
        "https://forums.frontier.co.uk/threads/server-maintenance.651237/",
        "actual_end is the timestamp of the 'Law & Disorder is now live!' post: .../elite-dangerous-law-disorder-update.651256/.",
    ),
    M(
        14,
        "maint-2026-12-15-update1",
        "Law & Disorder Update 1 downtime (15 Dec 2026)",
        "update",
        ["live", "legacy"],
        "2026-12-14T17:02:42Z",
        "2026-12-15T08:00:00Z",
        "2026-12-15T10:00:00Z",
        "2026-12-15T08:00:00Z",
        "2026-12-15T10:30:00Z",
        False,
        True,
        "announced",
        "Update 1 downtime planned for 08:00 to 10:00 UTC. At 10:18 UTC Frontier posted that it needed slightly longer and expected servers back by 10:30 UTC; the update went live at 10:37 UTC.",
        "https://forums.frontier.co.uk/threads/server-maintenance-15th-december-2026.651402/",
        "actual_end from the 10:18 UTC extension post; release post: .../elite-dangerous-law-disorder-update-1.651416/ at 10:37:36 UTC.",
    ),
    M(
        15,
        "maint-2026-12-17-restart",
        "Server restart for Law & Disorder Update 2 (17 Dec 2026)",
        "restart",
        ["live", "legacy"],
        "2026-12-17T11:50:11Z",
        "2026-12-17T12:40:00Z",
        None,
        "2026-12-17T12:40:00Z",
        "2026-12-17T12:50:00Z",
        False,
        True,
        "announced",
        "Servers restarted at 12:40 UTC for Law & Disorder Update 2; Frontier said downtime should be minimal. Update 2 notes were posted at 12:45 UTC.",
        "https://forums.frontier.co.uk/threads/server-restart-17th-december-2026.651463/",
        "actual_end is a 10-minute estimate; release post: .../elite-dangerous-law-disorder-update-2.651464/ at 12:45:21 UTC.",
    ),
]

ROUTINE_START = date(2026, 9, 24)
ROUTINE_END = date(2026, 12, 24)


def build_routine():
    rows = []
    mid = len(MAINTENANCE) + 1
    d = ROUTINE_START
    while d <= ROUTINE_END:
        start = datetime(d.year, d.month, d.day, 7, 0, tzinfo=UTC)
        minutes = 38 + ((d.day * 13 + d.month * 7) % 37)
        end = start + timedelta(minutes=minutes)
        rows.append(
            M(
                mid,
                f"maint-routine-{d.isoformat()}",
                f"Routine weekly maintenance, modelled ({d.isoformat()})",
                "routine_weekly",
                ["live", "legacy"],
                None,
                z(start),
                z(start + timedelta(hours=1)),
                z(start),
                z(end),
                True,
                True,
                "modelled",
                "Modelled recurring Thursday 07:00 UTC maintenance slot for backdata; the generated duration is not observed.",
                None,
                "Frontier runs weekly maintenance on Thursdays at 07:00 UTC when required; exact occurrence and duration vary. This row exists to exercise the schema and graphs, not as a record of a real outage.",
            )
        )
        mid += 1
        d += timedelta(days=7)
    return rows


MAINTENANCE += build_routine()

INCIDENTS = [
    {
        "id": "inc-2026-12-09-capi-outage",
        "service": "capi",
        "kind": "unplanned",
        "severity": "critical",
        "status": "resolved",
        "title": "Companion API unreachable after Law & Disorder release (DNS NXDOMAIN)",
        "summary": "companion.orerve.net stopped responding for everyone after the Law & Disorder release. On 10 December the hostname returned NXDOMAIN (no DNS address records). DNS was restored in the early hours of 11 December and most accounts recovered.",
        "started_at": T("2026-12-09T14:24:21Z"),
        "resolved_at": T("2026-12-11T03:00:00Z"),
        "started_estimated": True,
        "resolved_estimated": True,
        "source_url": "https://issues.frontierstore.net/issue-detail/94777",
        "maintenance": "maint-2026-12-09-law-disorder",
    },
    {
        "id": "inc-2026-12-11-capi-profile-500",
        "service": "capi",
        "kind": "unplanned",
        "severity": "major",
        "status": "resolved",
        "title": "Companion API /profile returns HTTP 500 for some accounts",
        "summary": "After DNS was restored, a subset of accounts still received HTTP 500 on GET /profile. OAuth login worked. A user reported it fixed by the 15 December maintenance, and Frontier listed 'Resolved server errors from the Companion API's /profile' (Issue ID 94777) in the 17 December Update 2 notes.",
        "started_at": T("2026-12-11T03:00:00Z"),
        "resolved_at": T("2026-12-15T10:30:00Z"),
        "started_estimated": True,
        "resolved_estimated": True,
        "source_url": "https://issues.frontierstore.net/issue-detail/94777",
        "maintenance": "maint-2026-12-15-update1",
    },
    {
        "id": "inc-2026-07-14-latency",
        "service": "live",
        "kind": "unplanned",
        "severity": "major",
        "status": "resolved",
        "title": "Emergency maintenance for connection and latency issues",
        "summary": "Short-notice maintenance at 15:00 UTC to address connection and latency problems, announced about 9 minutes beforehand and expected to take around two hours.",
        "started_at": T("2026-07-14T15:00:00Z"),
        "resolved_at": T("2026-07-14T17:00:00Z"),
        "started_estimated": False,
        "resolved_estimated": True,
        "source_url": "https://forums.frontier.co.uk/threads/elite-dangerous-operations-update-update-3.648316/page-11",
        "maintenance": "maint-2026-07-14-latency",
    },
    {
        "id": "inc-2026-06-30-operations-overrun",
        "service": "live",
        "kind": "planned",
        "severity": "major",
        "status": "resolved",
        "title": "Operations & Nomad update maintenance overran to ~20:15 UTC",
        "summary": "Planned 07:00-14:00 UTC downtime ran to about 20:15 UTC. At 20:00 UTC Frontier said servers would reopen shortly with Operations temporarily disabled; Operations was enabled after another hour of downtime on 1 July.",
        "started_at": T("2026-06-30T07:00:00Z"),
        "resolved_at": T("2026-06-30T20:15:00Z"),
        "started_estimated": False,
        "resolved_estimated": True,
        "source_url": "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june-update.648019/",
        "maintenance": "maint-2026-06-30-operations",
    },
    {
        "id": "inc-2026-10-21-security",
        "service": "live",
        "kind": "unplanned",
        "severity": "major",
        "status": "resolved",
        "title": "Emergency downtime for security update",
        "summary": "Servers were taken offline at short notice to apply a security update, with Frontier estimating around one hour of downtime.",
        "started_at": T("2026-10-21T14:00:00Z"),
        "resolved_at": T("2026-10-21T15:00:00Z"),
        "started_estimated": True,
        "resolved_estimated": True,
        "source_url": "https://forums.frontier.co.uk/threads/emergency-downtime.650414/",
        "maintenance": "maint-2026-10-21-security",
    },
    {
        "id": "inc-2024-01-23-legacy-delay",
        "service": "legacy",
        "kind": "planned",
        "severity": "major",
        "status": "resolved",
        "title": "Legacy servers delayed during 23 Jan 2024 maintenance",
        "summary": "Live servers returned around 12:02 UTC, but Legacy servers suffered an unrelated issue and did not come back until 16:20 UTC, more than four hours after the planned 12:00 UTC end.",
        "started_at": T("2024-01-23T09:00:00Z"),
        "resolved_at": T("2024-01-23T16:20:00Z"),
        "started_estimated": False,
        "resolved_estimated": False,
        "source_url": "https://forums.frontier.co.uk/threads/live-and-legacy-server-maintenance-23rd-january.622567/",
        "maintenance": "maint-2024-01-23-live-legacy",
    },
    {
        "id": "inc-2022-01-31-emergency",
        "service": "live",
        "kind": "unplanned",
        "severity": "critical",
        "status": "resolved",
        "title": "Emergency maintenance: servers offline (31 Jan 2022)",
        "summary": "Servers were put into Emergency Maintenance Mode; partial connectivity returned around 14:26 UTC and Frontier declared the emergency maintenance complete at 16:42 UTC.",
        "started_at": T("2022-01-31T13:10:29Z"),
        "resolved_at": T("2022-01-31T16:42:00Z"),
        "started_estimated": False,
        "resolved_estimated": False,
        "source_url": "https://forums.frontier.co.uk/threads/elite-dangerous-servers-offline-resolved-emergency-maintenance-update-post-updated-16-43-utc.598336/",
        "maintenance": None,
    },
]

UPDATES = []


def U(posted, author, channel, kind, body, url, incident=None, maint=None):
    UPDATES.append(
        {
            "posted_at": T(posted),
            "author": author,
            "channel": channel,
            "kind": kind,
            "body": body,
            "source_url": url,
            "incident_id": incident,
            "maint_slug": maint,
        }
    )


# 23 Jan 2024
U(
    "2024-01-19T14:02:53Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "We will be performing maintenance for Elite Dangerous 4.0/Live and Elite Dangerous Legacy servers on Tuesday 23rd January at 09:00 UTC, including a minor client update for Live with security and stability improvements. We expect up to 3 hours, with servers back online around 12:00 UTC.",
    "https://forums.frontier.co.uk/threads/live-and-legacy-server-maintenance-23rd-january.622567/",
    incident="inc-2024-01-23-legacy-delay",
    maint="maint-2024-01-23-live-legacy",
)
U(
    "2024-01-23T11:35:07Z",
    "Paul_Crowther",
    "forum",
    "update",
    "Live/4.0 servers will be available from 12PM GMT. An issue has been identified with Legacy servers and they will require additional maintenance; we anticipate they will be available from 1PM GMT.",
    "https://forums.frontier.co.uk/threads/live-and-legacy-server-maintenance-23rd-january.622567/",
    incident="inc-2024-01-23-legacy-delay",
    maint="maint-2024-01-23-live-legacy",
)
U(
    "2024-01-23T13:04:15Z",
    "Paul_Crowther",
    "forum",
    "update",
    "Issues accessing Live/4.0 servers should now be resolved. We continue to investigate an issue with Legacy servers and anticipate they will be available around 3PM GMT.",
    "https://forums.frontier.co.uk/threads/live-and-legacy-server-maintenance-23rd-january.622567/",
    incident="inc-2024-01-23-legacy-delay",
    maint="maint-2024-01-23-live-legacy",
)
U(
    "2024-01-23T14:47:33Z",
    "Paul_Crowther",
    "forum",
    "update",
    "We apologise for the delay to Legacy servers; we are addressing the issue and they should be back online from 3:45PM GMT.",
    "https://forums.frontier.co.uk/threads/live-and-legacy-server-maintenance-23rd-january.622567/",
    incident="inc-2024-01-23-legacy-delay",
    maint="maint-2024-01-23-live-legacy",
)
U(
    "2024-01-23T16:20:00Z",
    "Paul_Crowther",
    "forum",
    "resolution",
    "Legacy servers for console and PC are now back online. Thank you for your patience.",
    "https://forums.frontier.co.uk/threads/live-and-legacy-server-maintenance-23rd-january.622567/",
    incident="inc-2024-01-23-legacy-delay",
    maint="maint-2024-01-23-live-legacy",
)
# 5 Dec 2024
U(
    "2024-12-04T16:04:14Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "There will be extended server maintenance on Thursday 5th December. Release schedule (UTC): 07:00 servers offline, 11:00 servers back up. These are approximate times and are subject to change.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-5-december-2024.631202/",
    maint="maint-2024-12-05-extended",
)
# 13 Dec 2024
U(
    "2024-12-12T17:17:38Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "Elite Dangerous servers will undergo temporary downtime on Friday 13 December at 10AM UTC to resolve an issue. We anticipate this will take approximately 30 minutes.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-downtime-friday-13-december.631570/",
    maint="maint-2024-12-13-downtime",
)
# 19 Dec 2024
U(
    "2024-12-18T17:04:28Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "We will have slightly extended server maintenance on Thursday 19th December. 07:00 UTC servers offline; 08:00 UTC servers back online. These are approximate times but we do not anticipate the downtime to be longer than this.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-extended-server-maintenance-19-december.631917/",
    maint="maint-2024-12-19-extended",
)
# 13 Mar 2025
U(
    "2025-03-12T16:02:50Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "This Thursday's maintenance will require extended downtime following the tremendous efforts you have made with system colonisation. We are unable to provide a definitive end time but anticipate approximately 3 hours of downtime.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-extended-server-maintenance-13-march.635047/",
    maint="maint-2025-03-13-extended",
)
U(
    "2025-03-13T09:47:08Z",
    "Paul_Crowther",
    "forum",
    "resolution",
    "The Elite Dangerous server maintenance is now complete and servers are back online.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-extended-server-maintenance-13-march.635047/",
    maint="maint-2025-03-13-extended",
)
# 24 Feb 2026
U(
    "2026-02-23T15:59:57Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "Elite Dangerous servers will be offline on Tuesday 24th February from 08:00 UTC for the Kestrel Mk II update. Downtime is expected to last until approximately 11:00 UTC.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-update-and-downtime-24th-february.645558/",
    maint="maint-2026-02-24-kestrel",
)
U(
    "2026-02-24T10:57:31Z",
    "Paul_Crowther",
    "forum",
    "update",
    "The maintenance is taking longer than expected and has been extended. We will update you as soon as we have more information.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-update-and-downtime-24th-february.645558/",
    maint="maint-2026-02-24-kestrel",
)
U(
    "2026-02-24T12:22:28Z",
    "Paul_Crowther",
    "forum",
    "resolution",
    "Greetings Commanders, The Kestrel Mk II Update is now live.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-kestrel-mk-ii-update-out-now.645581/",
    maint="maint-2026-02-24-kestrel",
)
# 28 Apr 2026
U(
    "2026-04-27T13:30:08Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "Elite Dangerous servers will be offline on Tuesday 28 April from 7AM BST (6AM UTC) in preparation for the release of the new Lynx Highliner passenger ship. Downtime is expected to last until approximately 11AM BST. Please note these are approximate times and can change.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-downtime-28-april-2026.646885/",
    maint="maint-2026-04-28-lynx",
)
U(
    "2026-04-28T09:49:18Z",
    "Paul_Crowther",
    "forum",
    "update",
    "We need a little more time to complete the update; servers will remain offline a little longer than planned. We will keep you updated.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-downtime-28-april-2026.646885/",
    maint="maint-2026-04-28-lynx",
)
U(
    "2026-04-28T13:11:56Z",
    "Paul_Crowther",
    "forum",
    "resolution",
    "The Lynx Highliner update is now live.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-downtime-28-april-2026.646885/",
    maint="maint-2026-04-28-lynx",
)
# 30 Jun 2026
U(
    "2026-06-29T13:23:28Z",
    "Paul_Crowther",
    "forum",
    "announcement",
    "Elite Dangerous servers will be offline on Tuesday 30th June for the release of Operations and the Nomad. 8AM BST servers offline for maintenance; 3PM BST servers estimated to be back online. These are approximate times and are subject to change.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june.647986/",
    incident="inc-2026-06-30-operations-overrun",
    maint="maint-2026-06-30-operations",
)
U(
    "2026-06-30T14:04:25Z",
    "Paul_Crowther",
    "forum",
    "update",
    "Thank you for your patience. The Operations update requires some additional time and as such the server maintenance has been extended. We will update once we have more information.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june.647986/page-8",
    incident="inc-2026-06-30-operations-overrun",
    maint="maint-2026-06-30-operations",
)
U(
    "2026-06-30T20:00:40Z",
    "Phil W",
    "forum",
    "update",
    "As a result, we'll be reopening the servers and ending maintenance shortly, with Operations temporarily disabled. This will give us the time needed tomorrow to properly address these issues. While Operations will be disabled when we reopen the servers, the Nomad release is not being delayed further.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june-update.648019/",
    incident="inc-2026-06-30-operations-overrun",
    maint="maint-2026-06-30-operations",
)
# 1 Jul 2026
U(
    "2026-07-01T12:54:55Z",
    "Frontier Community Team",
    "forum",
    "announcement",
    "Servers will be taken offline today at 1pm UTC (13:00 UTC) to enable Operations; this is expected to take around 1 hour.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-server-maintenance-30-june.647986/page-62",
    maint="maint-2026-07-01-operations-enable",
)
# 14 Jul 2026
U(
    "2026-07-14T14:50:53Z",
    "Phil W",
    "forum",
    "announcement",
    "Servers will be offline at 15:00 UTC for emergency maintenance to resolve connection and latency issues. We expect this to take around two hours.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-operations-update-update-3.648316/page-11",
    incident="inc-2026-07-14-latency",
    maint="maint-2026-07-14-latency",
)
# 21 Oct 2026
U(
    "2026-10-21T13:35:43Z",
    "Phil W",
    "forum",
    "announcement",
    "Greetings Commanders, The servers will be taken offline momentarily in order to apply a security update. This downtime is estimated to last around one hour. We apologise for the short notice.",
    "https://forums.frontier.co.uk/threads/emergency-downtime.650414/",
    incident="inc-2026-10-21-security",
    maint="maint-2026-10-21-security",
)
# 23 Oct 2026
U(
    "2026-10-23T12:13:52Z",
    "Phil W",
    "forum",
    "announcement",
    "Greetings Commanders, Servers will be coming offline at 12:30 UTC for a brief maintenance. We expect downtime to be around 30 minutes. Update notes can be found at: https://www.elitedangerous.com/news/updates/4-4-2-1",
    "https://forums.frontier.co.uk/threads/server-maintenance.650464/",
    maint="maint-2026-10-23-brief",
)
# 9 Dec 2026
U(
    "2026-12-08T16:57:36Z",
    "Phil W",
    "forum",
    "announcement",
    "Greetings Commanders, The Elite Dangerous servers will be offline from 07:00 UTC tomorrow as we prepare for the Law & Disorder Update. We estimate that they will be offline until around 14:30 UTC. Thank you for your patience.",
    "https://forums.frontier.co.uk/threads/server-maintenance.651237/",
    maint="maint-2026-12-09-law-disorder",
)
U(
    "2026-12-09T14:24:21Z",
    "Phil W",
    "forum",
    "resolution",
    "Intercept traders, transport contraband and hunt criminals in the latest update for Elite Dangerous. Law & Disorder is now live!",
    "https://forums.frontier.co.uk/threads/elite-dangerous-law-disorder-update.651256/",
    maint="maint-2026-12-09-law-disorder",
)
U(
    "2026-12-11T19:28:00Z",
    "Frontier Issue Tracker (reporter)",
    "issue_tracker",
    "issue_report",
    "Issue 94777 timeline: Dec 9: Law and Disorder released and the Companion API stopped responding for everyone. Dec 10: companion.orerve.net returned NXDOMAIN (no DNS address records). Dec 11, early hours: DNS records were restored and most accounts work again.",
    "https://issues.frontierstore.net/issue-detail/94777",
    incident="inc-2026-12-09-capi-outage",
    maint="maint-2026-12-09-law-disorder",
)
U(
    "2026-12-11T19:28:00Z",
    "Frontier Issue Tracker (reporter)",
    "issue_tracker",
    "issue_report",
    "Issue 94777 follow-up: after DNS restoration a subset of accounts still gets HTTP 500 from GET /profile (Internal Server Error); OAuth login itself works.",
    "https://issues.frontierstore.net/issue-detail/94777",
    incident="inc-2026-12-11-capi-profile-500",
)
# 15 Dec 2026
U(
    "2026-12-14T17:02:42Z",
    "Phil W",
    "forum",
    "announcement",
    "Greetings Commanders, Servers will be offline on Tuesday 15th December from 8am UTC in order to apply an Update. We expect this downtime to last around 2 hours.",
    "https://forums.frontier.co.uk/threads/server-maintenance-15th-december-2026.651402/",
    maint="maint-2026-12-15-update1",
)
U(
    "2026-12-15T10:18:02Z",
    "Phil W",
    "forum",
    "update",
    "The update is taking slightly longer than expected; we anticipate the servers will be back online by 10:30 UTC. Thank you for your patience.",
    "https://forums.frontier.co.uk/threads/server-maintenance-15th-december-2026.651402/",
    maint="maint-2026-12-15-update1",
)
U(
    "2026-12-15T10:37:36Z",
    "Phil W",
    "forum",
    "resolution",
    "Greetings Commanders, The Law & Disorder Update 1 is now live and addresses the following issues: ... (release notes).",
    "https://forums.frontier.co.uk/threads/elite-dangerous-law-disorder-update-1.651416/",
    maint="maint-2026-12-15-update1",
)
U(
    "2026-12-15T18:00:00Z",
    "Frontier Issue Tracker user",
    "issue_tracker",
    "note",
    "It seems today's maintenance has fixed the issue. Thanks a lot team.",
    "https://issues.frontierstore.net/issue-detail/94777",
    incident="inc-2026-12-11-capi-profile-500",
)
# 17 Dec 2026
U(
    "2026-12-17T11:50:11Z",
    "Phil W",
    "forum",
    "announcement",
    "Greetings Commanders, Servers will be restarting at 12:40 UTC and you'll need to apply a quick update before you can rejoin. It's just a restart so downtime should be minimal.",
    "https://forums.frontier.co.uk/threads/server-restart-17th-december-2026.651463/",
    maint="maint-2026-12-17-restart",
)
U(
    "2026-12-17T12:45:21Z",
    "Phil W",
    "forum",
    "resolution",
    "Greetings Commanders, The Law & Disorder Update 2 is now live and addresses the following issues. Issue Tracker Fixes: Resolved server errors from the Companion API's /profile. (Issue ID: 94777)",
    "https://forums.frontier.co.uk/threads/elite-dangerous-law-disorder-update-2.651464/",
    incident="inc-2026-12-11-capi-profile-500",
    maint="maint-2026-12-17-restart",
)
# 31 Jan 2022
U(
    "2022-01-31T13:10:29Z",
    "Frontier Community Team",
    "forum",
    "announcement",
    "We are aware of an issue with the Elite Dangerous servers and the servers have been placed in Emergency Maintenance Mode while we investigate. We apologise for any inconvenience.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-servers-offline-resolved-emergency-maintenance-update-post-updated-16-43-utc.598336/",
    incident="inc-2022-01-31-emergency",
)
U(
    "2022-01-31T14:26:00Z",
    "Frontier Community Team",
    "forum",
    "update",
    "Some Commanders can now connect again, but issues persist; emergency maintenance continues while we work on a full resolution.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-servers-offline-resolved-emergency-maintenance-update-post-updated-16-43-utc.598336/",
    incident="inc-2022-01-31-emergency",
)
U(
    "2022-01-31T16:42:00Z",
    "Frontier Community Team",
    "forum",
    "resolution",
    "Emergency maintenance is complete and the servers are back online. Thank you for your patience.",
    "https://forums.frontier.co.uk/threads/elite-dangerous-servers-offline-resolved-emergency-maintenance-update-post-updated-16-43-utc.598336/",
    incident="inc-2022-01-31-emergency",
)


def write_seed():
    slug_to_id = {m["slug"]: m["id"] for m in MAINTENANCE}
    lines = ["BEGIN;", "", "TRUNCATE incident_updates, incidents, maintenance_windows, status_samples, sources RESTART IDENTITY CASCADE;", ""]

    lines.append("INSERT INTO sources (source, label, category, probe_url, probe_method, auth_required, expected_http, healthy_rule, notes) VALUES")
    vals = []
    for s in SOURCES:
        vals.append(
            "  (" + ", ".join([sv(s[0]), sv(s[1]), sv(s[2]), sv(s[3]), sv(s[4]), sv(s[5]), "ARRAY[" + ", ".join(str(x) for x in s[6]) + "]::int[]", sv(s[7]), sv(s[8])]) + ")"
        )
    lines.append(",\n".join(vals) + ";")
    lines.append("")

    lines.append("INSERT INTO status_samples (sampled_at, source, http_status, reachable, api_status, api_code, message, latency_ms, error_code, raw, origin) VALUES")
    vals = []
    for o in OBSERVED:
        vals.append(
            "  ("
            + ", ".join(
                [
                    st(T(o[0])),
                    sv(o[1]),
                    sv(o[2]),
                    sv(o[3]),
                    sv(o[4]),
                    sv(o[5]),
                    sv(o[6]),
                    "NULL",
                    "NULL",
                    sv(json.dumps(o[7])) + "::jsonb",
                    "'observed'",
                ]
            )
            + ")"
        )
    lines.append(",\n".join(vals) + ";")
    lines.append("")

    lines.append(
        "INSERT INTO maintenance_windows (id, slug, title, kind, services, announced_at, planned_start, planned_end, actual_start, actual_end, actual_start_estimated, actual_end_estimated, time_confidence, summary, announcement_url, notes) VALUES"
    )
    vals = []
    for m in MAINTENANCE:
        vals.append(
            "  ("
            + ", ".join(
                [
                    str(m["id"]),
                    sv(m["slug"]),
                    sv(m["title"]),
                    sv(m["kind"]),
                    arr(m["services"]),
                    st(m["announced_at"]),
                    st(m["planned_start"]),
                    st(m["planned_end"]),
                    st(m["actual_start"]),
                    st(m["actual_end"]),
                    sv(m["actual_start_estimated"]),
                    sv(m["actual_end_estimated"]),
                    sv(m["time_confidence"]),
                    sv(m["summary"]),
                    sv(m["announcement_url"]),
                    sv(m["notes"]),
                ]
            )
            + ")"
        )
    lines.append(",\n".join(vals) + ";")
    lines.append("")

    lines.append(
        "INSERT INTO incidents (id, service, kind, severity, status, title, summary, started_at, resolved_at, started_estimated, resolved_estimated, source_url, maintenance_id) VALUES"
    )
    vals = []
    for i in INCIDENTS:
        vals.append(
            "  ("
            + ", ".join(
                [
                    sv(i["id"]),
                    sv(i["service"]),
                    sv(i["kind"]),
                    sv(i["severity"]),
                    sv(i["status"]),
                    sv(i["title"]),
                    sv(i["summary"]),
                    st(i["started_at"]),
                    st(i["resolved_at"]),
                    sv(i["started_estimated"]),
                    sv(i["resolved_estimated"]),
                    sv(i["source_url"]),
                    str(slug_to_id[i["maintenance"]]) if i["maintenance"] else "NULL",
                ]
            )
            + ")"
        )
    lines.append(",\n".join(vals) + ";")
    lines.append("")

    lines.append(
        "INSERT INTO incident_updates (incident_id, maintenance_id, posted_at, author, channel, kind, body, source_url) VALUES"
    )
    vals = []
    for u in sorted(UPDATES, key=lambda x: (x["posted_at"], x["author"], x["body"])):
        vals.append(
            "  ("
            + ", ".join(
                [
                    sv(u["incident_id"]),
                    str(slug_to_id[u["maint_slug"]]) if u["maint_slug"] else "NULL",
                    st(u["posted_at"]),
                    sv(u["author"]),
                    sv(u["channel"]),
                    sv(u["kind"]),
                    sv(u["body"]),
                    sv(u["source_url"]),
                ]
            )
            + ")"
        )
    lines.append(",\n".join(vals) + ";")
    lines.append("")
    lines.append(
        f"SELECT setval('maintenance_windows_id_seq', (SELECT max(id) FROM maintenance_windows));"
    )
    lines.append(
        "SELECT setval('incident_updates_id_seq', (SELECT max(id) FROM incident_updates));"
    )
    lines.append("")
    lines.append("COMMIT;")
    lines.append("")

    (HERE / "seed.sql").write_text("\n".join(lines), encoding="utf-8")


def sample_events():
    events = []
    for m in MAINTENANCE:
        if m["actual_start"] is None or m["actual_end"] is None:
            continue
        if m["actual_start"] <= SAMPLE_END and m["actual_end"] >= SAMPLE_START:
            events.append((m["actual_start"], m["actual_end"], m["slug"]))
    return sorted(events)


def floor_minute(value):
    return value.replace(second=0, microsecond=0)


def ceil_minute(value):
    base = value.replace(second=0, microsecond=0)
    return base if base == value else base + timedelta(minutes=1)


def generate_csv():
    events = sample_events()

    def in_maintenance(t):
        return any(start <= t <= end for start, end, _ in events)

    timestamps = set()
    t = SAMPLE_START
    while t <= SAMPLE_END:
        timestamps.add(t)
        t += timedelta(minutes=30)
    for start, end, _ in events:
        t = floor_minute(start) - timedelta(minutes=3)
        stop = ceil_minute(end) + timedelta(minutes=3)
        while t <= stop:
            if SAMPLE_START <= t <= SAMPLE_END:
                timestamps.add(t)
            t += timedelta(minutes=1)

    rng = random.Random(RNG_SEED)
    fields = [
        "sampled_at",
        "source",
        "http_status",
        "reachable",
        "api_status",
        "api_code",
        "message",
        "latency_ms",
        "error_code",
        "origin",
    ]
    rows = []
    for t in sorted(timestamps):
        maint = in_maintenance(t)
        edsm_maint = in_maintenance(t - timedelta(minutes=2))

        if maint:
            rows.append(
                [
                    z(t),
                    "frontier_status",
                    200,
                    "true",
                    "Maintenance",
                    0,
                    MAINT_MESSAGE,
                    rng.randint(180, 420),
                    "",
                    "modelled",
                ]
            )
        else:
            rows.append(
                [
                    z(t),
                    "frontier_status",
                    200,
                    "true",
                    "Good",
                    1,
                    "",
                    rng.randint(55, 120),
                    "",
                    "modelled",
                ]
            )

        if CAPI_DNS_START <= t < CAPI_DNS_END:
            rows.append([z(t), "capi_live", "", "false", "", "", "", "", "NXDOMAIN", "modelled"])
        elif maint:
            rows.append([z(t), "capi_live", 418, "true", "", "", "", rng.randint(160, 320), "", "modelled"])
        elif CAPI_DNS_END <= t < CAPI_PROFILE_END:
            rows.append(
                [
                    z(t),
                    "capi_live",
                    500,
                    "true",
                    "",
                    "",
                    "Internal Server Error",
                    rng.randint(180, 380),
                    "",
                    "modelled",
                ]
            )
        else:
            rows.append(
                [
                    z(t),
                    "capi_live",
                    401,
                    "true",
                    "",
                    "",
                    "OAuth Authentication Required",
                    rng.randint(70, 150),
                    "",
                    "modelled",
                ]
            )

        if maint:
            rows.append([z(t), "capi_legacy", 418, "true", "", "", "", rng.randint(160, 320), "", "modelled"])
        else:
            rows.append(
                [
                    z(t),
                    "capi_legacy",
                    401,
                    "true",
                    "",
                    "",
                    "OAuth Authentication Required",
                    rng.randint(70, 150),
                    "",
                    "modelled",
                ]
            )

        if edsm_maint:
            rows.append(
                [
                    z(t),
                    "edsm",
                    200,
                    "true",
                    "Maintenance",
                    0,
                    MAINT_MESSAGE,
                    rng.randint(140, 280),
                    "",
                    "modelled",
                ]
            )
        else:
            rows.append(
                [
                    z(t),
                    "edsm",
                    200,
                    "true",
                    "Good",
                    1,
                    "Good",
                    rng.randint(80, 160),
                    "",
                    "modelled",
                ]
            )

    with (HERE / "status_samples.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, lineterminator="\n")
        writer.writerow(fields)
        writer.writerows(rows)
    return len(rows), events


def main():
    write_seed()
    count, events = generate_csv()
    print(f"seed.sql written with {len(SOURCES)} sources, {len(OBSERVED)} observed samples, {len(MAINTENANCE)} maintenance windows, {len(INCIDENTS)} incidents, {len(UPDATES)} updates")
    print(f"status_samples.csv written with {count} rows across {len(events)} event windows")


if __name__ == "__main__":
    main()
