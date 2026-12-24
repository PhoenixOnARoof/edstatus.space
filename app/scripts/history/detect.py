#!/usr/bin/env python3
"""Turn per-minute EDDN counts into five-minute states with evidence.

Usage: detect.py COUNTSDIR            prints the periods that were not 'up'

Each bin is compared with the median of the same time of day on the surrounding days.
A 'down' game period is only a candidate until verify_gaps.py rules out an EDDN failure.
"""
import json, statistics, sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BIN = 5
PER_DAY = 1440 // BIN
NEIGHBOURS = 10


def load(folder):
    days = sorted(Path(folder).glob('*.json'))
    first = datetime.fromisoformat(days[0].stem).replace(tzinfo=timezone.utc)
    series = {k: [] for k in ('game', 'capi', 'all')}
    for i, p in enumerate(days):
        assert p.stem == f'{first + timedelta(days=i):%Y-%m-%d}', f'missing day before {p.stem}'
        for k, v in json.loads(p.read_text()).items():
            series[k] += [sum(v[j:j + BIN]) for j in range(0, 1440, BIN)]
    return first, series


def baseline(values, i):
    around = [values[j + o] for d in range(-NEIGHBOURS, NEIGHBOURS + 1) if d
              for j in [i + d * PER_DAY] for o in (-1, 0, 1) if 0 <= j + o < len(values)]
    return statistics.median(around)


def classify(series):
    n = len(series['game'])
    ratio = {}
    base = {}
    for k in ('game', 'capi'):
        base[k] = [baseline(series[k], i) for i in range(n)]
        # Smooth over three bins so one quiet five minutes is not read as an outage.
        ratio[k] = []
        for i in range(n):
            r = range(max(0, i - 1), min(n, i + 2))
            ratio[k].append(sum(series[k][j] for j in r) / max(1, sum(base[k][j] for j in r)))
    game, capi = [], []
    for i in range(n):
        own = series['game'][i] / max(1, base['game'][i])
        g = 'down' if own < 0.25 and ratio['game'][i] < 0.5 else 'up'
        game.append(g)
    for i in range(n):
        if game[i] != 'up':
            capi.append('unknown')  # nobody is docked, so nobody is calling the Companion API
            continue
        # Fewer events than the game feed, so judge the hour around each bin.
        r = [j for j in range(max(0, i - 6), min(n, i + 7)) if game[j] == 'up']
        c = sum(series['capi'][j] for j in r) / max(1, sum(base['capi'][j] for j in r))
        capi.append('down' if c < 0.01 else 'degraded' if c < 0.35 else 'up')
    return {'game': game, 'capi': capi}, base


def runs(states):
    start = 0
    for i in range(1, len(states) + 1):
        if i == len(states) or states[i] != states[start]:
            yield start, i, states[start]
            start = i


if __name__ == '__main__':
    first, series = load(sys.argv[1])
    states, base = classify(series)
    at = lambda i: first + timedelta(minutes=i * BIN)
    for k in ('game', 'capi'):
        for a, b, s in runs(states[k]):
            if s != 'up' and not (k == 'capi' and s == 'unknown'):
                print(f"{k:5} {s:9} {at(a):%a %Y-%m-%d %H:%M} -> {at(b):%m-%d %H:%M}  {(b - a) * BIN:5} min  seen {sum(series[k][a:b])} expected {sum(base[k][a:b]):.0f}")
