import test from 'node:test';
import assert from 'node:assert/strict';
import { tracker } from '../src/incidents.js';
import { toRow } from '../src/probe.js';

const t = (m) => new Date(Date.UTC(2026, 11, 24, 16, m));
const good = (m) => ({ ...toRow('capi_live', 401, '{"message":"OAuth Authentication Required"}', 1), sampled_at: t(m) });
const reply = (m, code) => ({ ...toRow('capi_live', code, '', 1), sampled_at: t(m) });
const timeout = (m) => ({ source: 'capi_live', reachable: false, http_status: null, error_code: 'TimeoutError', sampled_at: t(m) });

test('a single failed check is not reported', () => {
  const track = tracker('capi_live');
  assert.deepEqual(track(good(3)), []);
  assert.deepEqual(track(timeout(4)), []);
  assert.deepEqual(track(good(5)), []);
  // The count starts again after a good check.
  assert.deepEqual(track(timeout(6)), []);
});

test('a second failed check opens an incident dated from the first, and a good one resolves it', () => {
  const track = tracker('capi_live');
  assert.deepEqual(track(timeout(4)), []);
  const [opened] = track(timeout(5));
  assert.equal(opened.status, 'investigating');
  assert.equal(opened.title, 'Companion API (Live) failed 2 checks in a row');
  const [closed] = track(good(6));
  assert.equal(closed.id, opened.id);
  assert.equal(closed.status, 'resolved');
  assert.deepEqual([closed.started_at, closed.resolved_at], [t(4), t(6)]);
  assert.match(closed.summary, /no answer within 8 seconds/);
  assert.deepEqual(track(good(7)), []);
});

test('consecutive failures stay one incident; maintenance is separate', () => {
  const track = tracker('capi_live');
  assert.deepEqual(track(timeout(1)), []);
  const [a] = track(reply(2, 500));
  const [b] = track(reply(3, 500));
  assert.equal(a.id, b.id);
  assert.equal(b.severity, 'major');
  assert.match(b.summary, /no answer within 8 seconds; unexpected reply, HTTP 500/);
  const [closed, maintenance] = track(reply(4, 418));
  assert.equal(closed.id, a.id);
  assert.equal(closed.status, 'resolved');
  assert.equal(maintenance.kind, 'planned');
  assert.equal(track(good(5))[0].id, maintenance.id);
});
