// Counts messages on the public EDDN relay. Only the number of messages is kept, never their contents.
import { Subscriber } from 'zeromq';
import { hostOnline } from './host.js';

const RELAY = 'tcp://eddn.edcd.io:9500';
export const BUCKET_MS = 30_000;
export const WINDOW_MS = 60 * 60_000;
// The relay is never silent this long, so a quiet socket is treated as a dead one.
const SILENCE_MS = 5 * 60_000;

// Turns a running message count into one messages-per-second point each time it is rolled.
export function rateMeter(now = Date.now()) {
  let count = 0;
  let since = now;
  let points = [];
  return {
    add() { count += 1; },
    count: () => count,
    // Drops the current interval, leaving a gap rather than a point.
    skip(at = Date.now()) {
      count = 0;
      since = at;
    },
    roll(at = Date.now()) {
      if (at <= since) return;
      points = [...points.filter((p) => at - p.at < WINDOW_MS), { at, rate: (count * 1000) / (at - since) }];
      count = 0;
      since = at;
    },
    points: () => points,
  };
}

export function listen() {
  const meter = rateMeter();
  const timer = setInterval(async () => {
    const at = Date.now();
    if (meter.count() === 0 && !(await hostOnline())) {
      console.log('host issue: ignoring silent EDDN interval, reference services unreachable too');
      meter.skip(at);
    } else {
      meter.roll(at);
    }
  }, BUCKET_MS);
  let socket;
  let stopped = false;

  (async () => {
    while (!stopped) {
      try {
        socket = new Subscriber({ receiveTimeout: SILENCE_MS });
        socket.connect(RELAY);
        socket.subscribe('');
        while (!stopped) {
          await socket.receive();
          meter.add();
        }
      } catch (err) {
        if (!stopped) console.error('eddn:', err.message);
      }
      socket?.close();
      if (!stopped) await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  })();

  return {
    points: meter.points,
    stop() {
      stopped = true;
      clearInterval(timer);
      if (socket && !socket.closed) socket.close();
    },
  };
}
