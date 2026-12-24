#!/usr/bin/env python3
"""Check whether players were active during each gap, using late uploads.

Usage: verify_gaps.py COUNTSDIR OUTFILE

When EDDN fails, tools queue messages and send them later with their original event times.
So docking events that *happened* inside a gap but *arrived* after it mean the game was up.
"""
import json, sys, time
from datetime import datetime, timedelta, timezone
from detect import BIN, classify, load, runs
from fetch_eddn import lines

first, series = load(sys.argv[1])
states, base = classify(series)
at = lambda i: first + timedelta(minutes=i * BIN)
cache, out = {}, []
for a, b, s in runs(states['game']):
    if s != 'down':
        continue
    start, end = at(a), at(b)
    late = 0
    for day in sorted({start.date(), end.date()}):
        if day not in cache:
            cache.clear()
            cache[day] = [(m['message']['timestamp'][:19], m['header'].get('gameversion', ''))
                          for m in map(json.loads, lines(day, 'Journal.DockingGranted'))]
            time.sleep(0.5)
        lo, hi = (f'{t:%Y-%m-%dT%H:%M:%S}' for t in (start + timedelta(minutes=5), end - timedelta(minutes=5)))
        late += sum(lo <= t < hi and not v.startswith('3') for t, v in cache[day])
    inner = max(0, b - a - 2)
    want = sum(base['game'][a + 1:b - 1]) if inner else 0
    out.append({'start': start.isoformat(), 'end': end.isoformat(), 'seen': sum(series['game'][a:b]),
                'expected': round(sum(base['game'][a:b])), 'inner_events_any_lag': late, 'inner_expected': round(want)})
    print(f'{start:%a %m-%d %H:%M} -> {end:%m-%d %H:%M} {(b-a)*BIN:4} min  live {out[-1]["seen"]}/{out[-1]["expected"]}  inside gap at any lag {late}/{want:.0f}', flush=True)
json.dump(out, open(sys.argv[2], 'w'), indent=1)
