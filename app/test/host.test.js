import test from 'node:test';
import assert from 'node:assert/strict';
import { hostCheck } from '../src/host.js';

const fail = () => Promise.reject(new Error('unreachable'));

test('the host counts as offline only when neither reference service answers', async () => {
  assert.equal(await hostCheck(fail)(), false);
  assert.equal(await hostCheck((host) => (host === 'dns.google' ? Promise.resolve() : fail()))(), true);
  assert.equal(await hostCheck(() => Promise.resolve())(), true);
});

test('simultaneous failures share one attempt, and the next one tries again', async () => {
  let calls = 0;
  const check = hostCheck(async () => { calls += 1; });
  await Promise.all([check(), check()]);
  assert.equal(calls, 2);
  await check();
  assert.equal(calls, 4);
});
