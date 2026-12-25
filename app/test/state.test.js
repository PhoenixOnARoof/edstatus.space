import test from 'node:test';
import assert from 'node:assert/strict';
import { rawState, debounced, overall } from '../src/state.js';
import { toRow, retryAfterMs } from '../src/probe.js';

const at = new Date();
const s = (source, code, body) => ({ ...toRow(source, code, typeof body === 'string' ? body : JSON.stringify(body), 1), sampled_at: at });
const down = (source) => ({ source, reachable: false, http_status: null, sampled_at: at });
const edsmTime = (ms) => new Date(at - ms).toISOString().slice(0, 19).replace('T', ' ');

test('raw states follow the document table', () => {
  const oauth = { status: 401, message: 'OAuth Authentication Required' };
  const cases = [
    [s('frontier_status', 200, { status: 'Good', code: 1 }), 'operational'],
    [s('frontier_status', 200, { status: 'Maintenance', code: 0 }), 'maintenance'],
    [s('frontier_status', 200, { status: 'Odd' }), 'degraded'],
    [s('frontier_status', 200, 'not json'), 'outage'],
    [s('frontier_status', 200, 'null'), 'outage'],
    [s('frontier_status', 503, { status: 'Good' }), 'outage'],
    [down('frontier_status'), 'outage'],
    [s('capi_live', 401, oauth), 'operational'],
    [s('capi_live', 401, { message: 'JWT has incorrect fields' }), 'unknown'],
    [s('capi_live', 418, ''), 'maintenance'],
    [s('capi_live', 500, ''), 'degraded'],
    [s('capi_live', 404, ''), 'unknown'],
    [down('capi_live'), 'outage'],
    [s('edsm', 200, { lastUpdate: edsmTime(60_000), message: 'Good', status: 1 }), 'operational'],
    [s('edsm', 200, { lastUpdate: edsmTime(60_000), message: 'Maintenance', status: 0 }), 'maintenance'],
    [s('edsm', 200, { lastUpdate: edsmTime(20 * 60_000), message: 'Good', status: 1 }), 'unknown'],
    [s('edsm', 200, { type: 'info', message: 'Unknown' }), 'unknown'],
    [down('edsm'), 'unknown'],
  ];
  for (const [row, want] of cases) assert.equal(rawState(row), want, JSON.stringify(row));
});

test('one failure is ignored, two are an outage, explicit states are immediate', () => {
  const good = s('frontier_status', 200, { status: 'Good', code: 1 });
  const maint = s('frontier_status', 200, { status: 'Maintenance', code: 0 });
  const bad = down('frontier_status');
  assert.equal(debounced([bad, good]), 'operational');
  assert.equal(debounced([bad, maint]), 'maintenance');
  assert.equal(debounced([bad]), 'unknown');
  assert.equal(debounced([s('frontier_status', 200, { status: 'Odd' }), good]), 'operational');
  assert.equal(debounced([bad, s('frontier_status', 200, { status: 'Odd' })]), 'degraded');
  assert.equal(debounced([bad, bad]), 'outage');
  assert.equal(debounced([maint, good]), 'maintenance');
  assert.equal(debounced([]), 'unknown');
  assert.equal(debounced([good], +at + 3_600_000), 'unknown');
});

test('a Companion API outage is never reported as the game being down', () => {
  const ok = { game: 'operational', companion_live: 'operational', companion_legacy: 'operational' };
  assert.equal(overall(ok).text, 'All systems operational');
  assert.equal(overall({ ...ok, companion_live: 'outage' }).text, 'Game online, Companion API unavailable');
  assert.equal(overall({ ...ok, game: 'outage' }).text, 'Game servers down');
  assert.match(overall({ ...ok, companion_legacy: 'maintenance' }).text, /^Maintenance/);
});

test('Retry-After', () => {
  assert.equal(retryAfterMs('120'), 120_000);
  assert.equal(retryAfterMs('junk'), 60_000);
});
