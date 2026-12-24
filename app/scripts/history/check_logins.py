#!/usr/bin/env python3
"""Measure the login surge after each gap: a real outage makes everyone log in again.

Usage: check_logins.py GAPS.json     (adds login_surge to each gap, in place)

login_surge compares logins (Location events) per minute in the 20 minutes after the gap
with the hour before it. About 1 means players never left, so the feed failed, not the game.
"""
import json, sys, time
from datetime import datetime, timedelta
from fetch_eddn import lines

gaps = json.load(open(sys.argv[1]))
days = {}
for g in gaps:
    days.setdefault(g['start'][:10], []).append(g)
for day, todo in days.items():
    seen = []
    for m in map(json.loads, lines(datetime.fromisoformat(day).date(), 'Journal.Location')):
        got = datetime.fromisoformat(m['header']['gatewayTimestamp'][:19])
        if abs((got - datetime.fromisoformat(m['message']['timestamp'][:19])).total_seconds()) <= 120:
            seen.append(got)
    for g in todo:
        start, end = (datetime.fromisoformat(g[k][:19]) for k in ('start', 'end'))
        before = sum(start - timedelta(minutes=60) <= t < start for t in seen) / 60
        after = sum(end - timedelta(minutes=5) <= t < end + timedelta(minutes=15) for t in seen) / 20
        g['login_surge'] = round(after / max(before, 0.05), 1)
        print(f"{g['start'][:16]} -> {g['end'][11:16]}  before {before:5.1f}/min  after {after:5.1f}/min  surge x{g['login_surge']}", flush=True)
    time.sleep(0.5)
json.dump(gaps, open(sys.argv[1], 'w'), indent=1)
