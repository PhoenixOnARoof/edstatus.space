// Spots server trouble from a sharp fall in EDDN traffic, which the status API can miss.
import { BUCKET_MS } from './eddn.js';

const LOW = 0.35; // a reading under this share of the usual rate is low
const RECOVERED = 0.5; // and at or above this share is back to normal
const IN_A_ROW = 4; // readings (2 minutes) needed to change either way
const HISTORY = 120; // readings (1 hour) the usual rate is taken from
const ENOUGH = 20; // readings (10 minutes) needed before judging
const TITLE = 'Player activity dropped sharply';

const clock = (d) => `${new Date(d).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function describe(drop, resolvedAt) {
  return {
    id: `check-eddn-${new Date(drop.start).toISOString()}`,
    service: 'live',
    kind: 'unplanned',
    severity: 'major',
    status: resolvedAt ? 'resolved' : 'investigating',
    title: TITLE,
    // The usual rate is read back from this text after a restart.
    summary: `Messages from players on EDDN fell far below the usual ${drop.usual.toFixed(1)} messages per second, which suggests players cannot connect or stay connected.${resolvedAt ? ` Activity recovered at ${clock(resolvedAt)}.` : ''}`,
    started_at: drop.start,
    resolved_at: resolvedAt,
  };
}

// open: an unresolved incident saved by an earlier run, so a restart carries on with it.
export function activityMonitor(open) {
  const usual = Number(open?.summary.match(/usual ([\d.]+) messages/)?.[1]);
  let drop = usual > 0 ? { start: open.started_at, usual } : null;
  let history = [];
  let run = []; // consecutive readings pointing towards a change

  const monitor = {
    dropped: () => Boolean(drop),
    // Catches up on readings saved before a restart, and returns any incident that still needs saving.
    replay(saved) {
      let opened = null;
      let closedOpen = null;
      for (const p of saved) {
        // Readings from before the open incident only say what is usual.
        if (open && p.at < +new Date(open.started_at)) {
          if (p.rate > 0 && !p.maintenance) history.push(p.rate);
          continue;
        }
        const incident = monitor.add(p, p);
        if (!incident) continue;
        // Other drops that have already ended were recorded at the time.
        if (incident.id === open?.id) closedOpen = incident;
        else opened = incident.resolved_at ? null : incident;
      }
      // With both, the open one closed and a new drop followed it.
      return [closedOpen, opened].filter(Boolean);
    },
    // Takes one reading and returns the incident if it has just opened or closed.
    add({ at, rate }, { maintenance = false } = {}) {
      // Announced maintenance empties the game, so start afresh once it is over.
      if (maintenance) {
        const closed = drop && describe(drop, new Date(at));
        drop = null;
        history = [];
        run = [];
        return closed;
      }
      // Nothing at all points at EDDN or our connection to it: a game outage still leaves a trickle.
      if (rate === 0) return null;
      // A gap in the readings breaks a run.
      if (run.length && at - run.at(-1) > BUCKET_MS * 2) run = [];

      if (drop) {
        run = rate >= drop.usual * RECOVERED ? [...run, at] : [];
        if (run.length < IN_A_ROW) return null;
        const closed = describe(drop, new Date(run[0]));
        drop = null;
        run = [];
        return closed;
      }

      const normal = history.length >= ENOUGH ? median(history) : null;
      if (normal && rate < normal * LOW) {
        run.push(at);
        if (run.length < IN_A_ROW) return null;
        drop = { start: new Date(run[0]), usual: normal };
        run = [];
        return describe(drop, null);
      }
      run = [];
      history = [...history, rate].slice(-HISTORY);
      return null;
    },
  };
  return monitor;
}
