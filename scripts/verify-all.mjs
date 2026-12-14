/**
 * One-command verification battery: the release gate (docs/TESTING.md lists its steps).
 *
 *   node scripts/verify-all.mjs          # full battery (incl. client build + prod parity)
 *   node scripts/verify-all.mjs --fast   # pre-deploy gate: ratchet + unit + golden
 *
 * `npm run deploy:hosting` runs the --fast form automatically via npm's
 * predeploy:hosting hook, so a hosting deploy cannot skip the checks.
 * (Emergency bypass, only if you know why:
 *  `npm run build:client && firebase deploy --only hosting`.)
 *
 * Fast mode skips the client build (deploy:hosting rebuilds anyway) and the
 * parity run (slow: live prod API with rate-limit backoff). Run the FULL
 * battery at least once per release before deploying.
 *
 * The parity run reads the deployed site: API_URL when set, else SITE_ORIGIN from the site settings
 * (scripts/lib/site-settings.mjs). With neither, that one step is skipped with a line saying so and the battery
 * goes on (the way the coverage gate skips without a database).
 *
 *   node scripts/verify-all.mjs --list   print the steps (and any skip) and run nothing
 */

import { spawnSync } from 'node:child_process';
import { siteOrigin } from './lib/site-settings.mjs';

const fast = process.argv.includes('--fast');
const list = process.argv.includes('--list');
// Only the full battery reads the site (the parity step); the fast one never asks for it.
const parityApi = fast ? null : (process.env.API_URL ?? siteOrigin());

const steps = [
  // Shared dist first: unit tests import through '@heroic4e/shared',
  // whose exports resolve to dist/. Locally dist usually exists from dev
  // work, which hid a CI-only ordering failure (2026-07-29) — building
  // it here keeps the local gate honest on fresh checkouts too.
  { name: 'shared dist',       cmd: 'npx tsc -b packages/shared' },
  // 2026-09-12: the bundle must be built from THIS checkout's packages — a node_modules junction into
  // a sibling checkout shipped a stale shared dist for four releases while every test stayed green.
  { name: 'workspace links',   cmd: 'node scripts/check-workspace-links.mjs' },
  { name: 'typecheck ratchet', cmd: 'npm run typecheck:ratchet' },
  { name: 'unit tests',        cmd: 'npm run test:unit' },
  { name: 'rules battery',     cmd: 'npm run test:combat' },
  // Update 1 (S10, D7 — the 0.8.249 lesson): the engine sources are fingerprinted; a change to how a recorded
  // setup plays without an ENGINE_SCHEMA bump fails here, before it can make the server reject a week's
  // gauntlet records. A bump re-pins itself; `--pin` is for a provably replay-neutral change (say why).
  { name: 'schema bump gate',  cmd: 'node scripts/engine-schema-check.mjs' },
  // Update 1 (Phase 0, row 0.10): every element a sheet can carry, compiled
  // the way the delve compiles it — fails on any silent element, on a drop
  // below the numbers pinned in rules-coverage/gate.json, or
  // on an override entry without a stated reason. Skips loudly (exit 0)
  // only when the local compendium mirror on 5433 is down.
  { name: 'coverage gate',     cmd: 'node scripts/audit-coverage.mjs --gate --no-homebrew' },
  // The Encounter Engine's other three gates (ENCOUNTER-ENGINE-PLAN §3.19):
  // whole fights and delves through the engine with the brain and hero
  // bots (invariants + envelope guards), the delve generator's party-size
  // matrix (budgets, softlocks, walkability), and recorded prod attack
  // rolls replayed through the engine.
  { name: 'sim battery',       cmd: 'npx tsx scripts/net-proving-sim.mjs' },
  { name: 'delve-gen net',     cmd: 'npx tsx scripts/net-delve-gen.mjs', env: fast ? { PROVING_GEN_SEEDS: '1' } : {} },
  { name: 'replay parity',     cmd: 'node scripts/replay-parity.mjs' },
  // Headless builder-store flows (the GLUE: slot routing, level gating,
  // implement selection) — the real pinia store against golden data +
  // recorded HTTP fixtures. See tests/store-harness/shim.mjs.
  { name: 'store flows',       cmd: 'npm run test:store' },
  { name: 'golden corpus',     cmd: 'node tests/run-golden.mjs --offline' },
  ...(fast ? [] : [
    { name: 'client build',    cmd: 'npm run build:client' },
    // 0.8.351 (O-OPS-B, decision 18): Safari 16.0–16.3 cannot parse a regex lookbehind — any in a built chunk fails here.
    { name: 'no lookbehind',   cmd: 'node scripts/check-no-lookbehind.mjs' },
    { name: 'parity vs prod',  cmd: 'node tests/parity/run-parity.mjs',
      env: { API_URL: parityApi ?? '' },
      skip: parityApi == null ? 'no site configured (API_URL, or SITE_ORIGIN in the site settings)' : null },
  ]),
];

console.log(`[verify-all] ${fast ? 'FAST' : 'FULL'} battery — ${steps.length} step(s)\n`);
if (list) {
  for (const step of steps) {
    const env = Object.entries(step.env ?? {}).map(([k, v]) => ` ${k}=${v}`).join('');
    console.log(step.skip ? `── ${step.name}: skipped — ${step.skip}` : `── ${step.name}:${env} ${step.cmd}`);
  }
  process.exit(0);
}
const t0 = Date.now();
let skipped = 0;

for (const step of steps) {
  if (step.skip) {
    console.log(`── ${step.name}: skipped — ${step.skip}`);
    skipped += 1;
    continue;
  }
  console.log(`── ${step.name}: ${step.cmd}`);
  const r = spawnSync(step.cmd, {
    shell: true,                       // npm/node resolution on Windows
    stdio: 'inherit',
    env: { ...process.env, ...(step.env ?? {}) },
  });
  if (r.status !== 0) {
    console.error(`\n[verify-all] FAILED at "${step.name}" (exit ${r.status}). Fix before deploying.`);
    process.exit(r.status ?? 1);
  }
}

console.log(`\n[verify-all] ALL GREEN (${steps.length} steps${skipped ? `, ${skipped} skipped` : ''}, ${Math.round((Date.now() - t0) / 1000)}s)`);
