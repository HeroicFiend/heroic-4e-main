// #9: a missing entry in the schema gate's source list must not silently
// disappear from the fingerprint, including when deliberately re-pinning.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('the engine schema gate reports a missing listed source before re-pinning', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'heroic-engine-schema-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const upstream = fileURLToPath(new URL('../../', import.meta.url));
  const script = 'scripts/engine-schema-check.mjs';
  const pin = 'packages/shared/src/combat/engine-fingerprint.json';
  const originalPin = readFileSync(join(upstream, pin), 'utf8');

  for (const name of [script, pin, ...JSON.parse(originalPin).files]) {
    const target = join(root, name);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(upstream, name), target);
  }

  const run = (...args: string[]) => spawnSync(process.execPath, [join(root, script), ...args], { encoding: 'utf8' });
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /engine sources unchanged/);

  const missing = 'packages/shared/src/combat/geometry.ts';
  rmSync(join(root, missing));
  const missingReport = run();
  assert.equal(missingReport.status, 1);
  assert.ok(missingReport.stderr.includes(`listed engine source missing: ${missing}`), missingReport.stderr);

  const repin = run('--pin');
  assert.equal(repin.status, 1);
  assert.ok(repin.stderr.includes(missing), repin.stderr);
  assert.equal(readFileSync(join(root, pin), 'utf8'), originalPin);
});
