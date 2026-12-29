import test from 'node:test';
import assert from 'node:assert/strict';
import { rateMeter, WINDOW_MS } from '../src/eddn.js';
import { eddnChart } from '../src/chart.js';

test('the meter reports messages per second and forgets points older than the window', () => {
  const meter = rateMeter(0);
  for (let i = 0; i < 90; i += 1) meter.add();
  meter.roll(30_000);
  meter.roll(60_000);
  assert.deepEqual(meter.points(), [{ at: 30_000, rate: 3 }, { at: 60_000, rate: 0 }]);
  meter.roll(30_000 + WINDOW_MS);
  assert.equal(meter.points()[0].at, 60_000);
});

test('the chart leaves a gap for missed readings', () => {
  assert.match(eddnChart([]), /No readings yet/);
  const html = eddnChart([{ at: 1_000_000, rate: 12 }, { at: 1_030_000, rate: 14 }, { at: 1_200_000, rate: 8 }], 1_200_000);
  assert.equal(html.match(/class="line" d="([^"]*)"/)[1].match(/M/g).length, 2);
  assert.match(html, /<b>8\.0<\/b>/);
});

test('readings during an activity drop are drawn and labelled differently', () => {
  const points = [30, 60, 90, 120].map((s) => ({ at: s * 1000, rate: s < 90 ? 20 : 3 }));
  assert.doesNotMatch(eddnChart(points, 120_000), /class="band"/);
  const html = eddnChart(points, 120_000, [{ started_at: new Date(90_000), resolved_at: null }]);
  assert.equal(html.match(/class="band"/g).length, 2);
  assert.equal(html.match(/class="line trouble" d="([^"]*)"/)[1].match(/L/g).length, 2);
  assert.match(html, /class="rate trouble"/);
});
