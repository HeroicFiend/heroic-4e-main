#!/usr/bin/env node
/**
 * Type-error ratchet for the client package.
 *
 * The client has legacy type debt (~80 errors in V2/VTT/campaign/sheet code),
 * so `vue-tsc -b` can't be a hard gate yet. This ratchet makes it a one-way
 * door instead: CI fails if any NEW error signature appears (or an existing
 * one multiplies), while the recorded debt is tolerated. Pay debt down, then
 * run --update to lower the baseline; when the baseline hits zero, replace
 * this with a bare `vue-tsc -b`.
 *
 * Signature = `<file>#TS<code>` (line numbers excluded so unrelated edits
 * that shift lines don't churn the baseline).
 *
 * Usage:
 *   node scripts/typecheck-ratchet.mjs            # compare against baseline
 *   node scripts/typecheck-ratchet.mjs --update   # rewrite baseline (deliberate)
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const CLIENT = resolve(REPO, 'packages/client');
const BASELINE = resolve(REPO, 'tests/typecheck-baseline.json');
const UPDATE = process.argv.includes('--update');

const run = spawnSync('npx', ['vue-tsc', '-b', '--pretty', 'false'], {
  cwd: CLIENT,
  shell: true,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const output = `${run.stdout || ''}\n${run.stderr || ''}`;

// Lines look like: src/pages/VttPage.vue(765,32): error TS2339: ...
const errorRe = /^(.+?)\(\d+,\d+\): error (TS\d+):/gm;
const counts = {};
let m;
while ((m = errorRe.exec(output)) !== null) {
  const sig = `${m[1].replace(/\\/g, '/')}#${m[2]}`;
  counts[sig] = (counts[sig] || 0) + 1;
}
const total = Object.values(counts).reduce((s, n) => s + n, 0);

if (UPDATE) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(BASELINE, JSON.stringify(sorted, null, 2) + '\n');
  console.log(`[ratchet] baseline updated: ${total} error(s) across ${Object.keys(counts).length} signature(s)`);
  process.exit(0);
}

let baseline = {};
try {
  baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
} catch {
  console.error(`[ratchet] no baseline at ${BASELINE} — run with --update to create it`);
  process.exit(1);
}

const regressions = [];
const newSigs = new Set();
for (const [sig, n] of Object.entries(counts)) {
  const allowed = baseline[sig] || 0;
  if (n > allowed) {
    regressions.push(`${sig}: ${n} (baseline ${allowed})`);
    newSigs.add(sig);
  }
}

const baselineTotal = Object.values(baseline).reduce((s, n) => s + n, 0);
if (regressions.length > 0) {
  console.error(`[ratchet] FAIL — new type errors beyond baseline:`);
  for (const r of regressions) console.error(`  ${r}`);
  // Raw compiler lines for the new signatures — without these, a CI-only
  // failure (env/module-resolution drift) is undebuggable from the summary.
  console.error(`\n[ratchet] raw compiler output for new signatures (first 40):`);
  let shown = 0;
  for (const line of output.split('\n')) {
    const lm = /^(.+?)\(\d+,\d+\): error (TS\d+):/.exec(line);
    if (lm && newSigs.has(`${lm[1].replace(/\\/g, '/')}#${lm[2]}`) && shown < 40) {
      console.error(`  ${line.trim()}`);
      shown++;
    }
  }
  console.error(`\n[ratchet] fix the new errors (preferred), or if deliberate: node scripts/typecheck-ratchet.mjs --update`);
  process.exit(1);
}

console.log(`[ratchet] OK — ${total} error(s) vs baseline ${baselineTotal}. ${total < baselineTotal ? 'Debt went DOWN — run --update to lock it in!' : ''}`);
process.exit(0);
