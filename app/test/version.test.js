import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitAt } from '../src/version.js';

const a = 'a'.repeat(40);
const b = 'b'.repeat(40);

test('the commit is read from a branch file, packed refs or a detached HEAD', () => {
  const dir = mkdtempSync(join(tmpdir(), 'git-'));
  assert.equal(commitAt(dir), null);
  writeFileSync(join(dir, 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(dir, 'packed-refs'), `# pack-refs\n${b} refs/heads/main\n`);
  assert.equal(commitAt(dir), b);
  mkdirSync(join(dir, 'refs/heads'), { recursive: true });
  writeFileSync(join(dir, 'refs/heads/main'), `${a}\n`);
  assert.equal(commitAt(dir), a);
  writeFileSync(join(dir, 'HEAD'), `${b}\n`);
  assert.equal(commitAt(dir), b);
});
