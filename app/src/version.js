// The git commit of the code this process started from, or null if it cannot be worked out.
// Reads .git directly: the service user may not own the checkout, which the git command refuses to work with.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA = /^[0-9a-f]{40}$/;

export function commitAt(gitDir) {
  const read = (file) => {
    try { return readFileSync(join(gitDir, file), 'utf8').trim(); } catch { return ''; }
  };
  const head = read('HEAD');
  const ref = head.startsWith('ref: ') ? head.slice(5) : null;
  // A branch is stored in its own file, or in packed-refs after git has tidied up.
  const sha = ref ? read(ref) || read('packed-refs').split('\n').find((line) => line.endsWith(` ${ref}`))?.split(' ')[0] : head;
  return SHA.test(sha ?? '') ? sha : null;
}

export const COMMIT = commitAt(fileURLToPath(new URL('../../.git', import.meta.url)));
