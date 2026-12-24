#!/usr/bin/env python3
"""Reduce public EDDN daily archives to per-minute counts of real player activity.

Usage: fetch_eddn.py FROM TO OUTDIR     (dates inclusive, YYYY-MM-DD)

Downloads one file at a time from edgalaxydata.space and keeps only counts:
  game      docking permissions granted by the live game servers
  capi      shipyard listings that tools fetched from the live Companion API
  all       every message in both files, whatever its age (shows EDDN itself was up)
Messages uploaded more than two minutes after the event are left out of game and capi,
because tools can upload old events while the game is down.
"""
import bz2, json, sys, time, urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

BASE = 'https://edgalaxydata.space/EDDN/{0:%Y-%m}/{1}-{0:%Y-%m-%d}.jsonl.bz2'


def lines(day, kind):
    req = urllib.request.Request(BASE.format(day, kind), headers={'User-Agent': 'ed-status-page/1.0'})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return bz2.decompress(r.read()).splitlines()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(10)


def reduce_day(day):
    out = {k: [0] * 1440 for k in ('game', 'capi', 'all')}
    for kind in ('Journal.DockingGranted', 'Shipyard'):
        for line in lines(day, kind):
            m = json.loads(line)
            got = datetime.fromisoformat(m['header']['gatewayTimestamp'][:19])
            minute = got.hour * 60 + got.minute
            out['all'][minute] += 1
            event = datetime.fromisoformat(m['message']['timestamp'][:19])
            if abs((got - event).total_seconds()) > 120:
                continue
            version = m['header'].get('gameversion', '')
            if kind == 'Shipyard':
                if version.startswith('CAPI-Live'):
                    out['capi'][minute] += 1
            elif not version.startswith('3'):
                out['game'][minute] += 1
        time.sleep(0.5)
    return out


def main():
    day, end, outdir = date.fromisoformat(sys.argv[1]), date.fromisoformat(sys.argv[2]), Path(sys.argv[3])
    outdir.mkdir(parents=True, exist_ok=True)
    while day <= end:
        path = outdir / f'{day}.json'
        if not path.exists():
            data = reduce_day(day)
            path.write_text(json.dumps(data))
            print(day, {k: sum(v) for k, v in data.items()}, flush=True)
        day += timedelta(days=1)


if __name__ == "__main__":
    main()
