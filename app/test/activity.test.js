import test from 'node:test';
import assert from 'node:assert/strict';
import { activityMonitor } from '../src/activity.js';

// Feeds readings 30 seconds apart and collects the incidents that come out.
function feeder(monitor) {
  let at = 0;
  return (rates, options) => rates.map((rate) => monitor.add({ at: (at += 30_000), rate }, options)).filter(Boolean);
}
const times = (n, rate) => Array(n).fill(rate);

test('a sustained collapse opens an incident and a sustained recovery closes it', () => {
  const monitor = activityMonitor();
  const feed = feeder(monitor);
  assert.deepEqual(feed(times(30, 20)), []);
  assert.deepEqual(feed([3, 3, 3, 20, 3, 3, 3]), []); // never four in a row
  const [opened] = feed([3]);
  assert.equal(opened.status, 'investigating');
  assert.equal(monitor.dropped(), true);
  assert.deepEqual(feed([...times(200, 2), ...times(3, 18)]), []);
  const [closed] = feed([18]);
  assert.equal(closed.id, opened.id);
  assert.equal(closed.status, 'resolved');
  assert.equal(monitor.dropped(), false);
});

test('silence, maintenance and a short history are not treated as a drop', () => {
  const feed = feeder(activityMonitor());
  assert.deepEqual(feed([...times(5, 20), ...times(10, 2)]), []);
  assert.deepEqual(feed([...times(30, 20), ...times(10, 0)]), []);
  assert.deepEqual(feed(times(10, 2), { maintenance: true }), []);
  assert.deepEqual(feed(times(10, 2)), []);
});

test('a restart carries on with the open incident', () => {
  const first = feeder(activityMonitor());
  first(times(30, 20));
  const [opened] = first(times(4, 2));
  const monitor = activityMonitor(opened);
  assert.equal(monitor.dropped(), true);
  const [closed] = feeder(monitor)(times(4, 19));
  assert.equal(closed.id, opened.id);
});

const saved = (rates) => rates.map((rate, i) => ({ at: (i + 1) * 30_000, rate, maintenance: false }));

test('saved readings let the detector judge straight after a restart', () => {
  const monitor = activityMonitor();
  assert.deepEqual(monitor.replay(saved(times(30, 20))), []);
  const feed = [31, 32, 33, 34].map((n) => monitor.add({ at: n * 30_000, rate: 2 }));
  assert.equal(feed[3].status, 'investigating');
});

test('replay reports a drop still under way but not one that already ended', () => {
  assert.equal(activityMonitor().replay(saved([...times(30, 20), ...times(10, 2)]))[0].status, 'investigating');
  assert.deepEqual(activityMonitor().replay(saved([...times(30, 20), ...times(10, 2), ...times(10, 20)])), []);
});

test('replay closes the open incident only on readings after it began', () => {
  const rates = saved([...times(30, 20), ...times(10, 2)]);
  const [opened] = activityMonitor().replay(rates);
  const still = activityMonitor(opened);
  assert.deepEqual(still.replay(rates), []);
  assert.equal(still.dropped(), true);
  const [closed] = activityMonitor(opened).replay(saved([...times(30, 20), ...times(10, 2), ...times(5, 20)]));
  assert.deepEqual([closed.id, closed.status], [opened.id, 'resolved']);
});
