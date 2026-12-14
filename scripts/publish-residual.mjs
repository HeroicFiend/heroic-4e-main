#!/usr/bin/env node
/**
 * Publish the coverage residual (Update 1, Phase 8 / S8b).
 *
 * Copies residual.json from the audit's run folder (scripts/lib/coverage-paths.mjs) — written by a full coverage audit
 * (`node scripts/audit-coverage.mjs --out …`) — to packages/client/public/data/coverage-residual.<hash>.json
 * and points manifest.json's `coverageResidual` at it, so /proving-grounds/coverage and the Start summary's
 * "no play effect" link read the same list the audit printed. The hashed file is immutable-cacheable; the
 * manifest is fetched no-cache. `dataVersion` (the interpreter payloads' version) is left alone: the residual
 * is not a compendium payload and must not clear the client's IndexedDB caches.
 *
 * Runs as the client build's pre-step (`prebuild:client`) and by hand:
 *   node scripts/publish-residual.mjs
 *
 * Loud, never blocking: with no residual.json (a checkout that has not run the audit) it says so and exits 0,
 * leaving whatever the manifest already points at.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coverageRunsDir } from './lib/coverage-paths.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(coverageRunsDir(), 'residual.json');
const OUT = join(ROOT, 'packages', 'client', 'public', 'data');
const MANIFEST = join(OUT, 'manifest.json');

if (!existsSync(SRC)) {
  console.log(`[residual] no ${SRC} — run a full coverage audit first; the manifest keeps its current pointer`);
  process.exit(0);
}
const raw = readFileSync(SRC, 'utf8');
const parsed = JSON.parse(raw);
if (!parsed?.groups || !parsed?.summary?.everything || typeof parsed.totals?.lines !== 'number') {
  console.error('[residual] residual.json is not the audit\'s shape (groups, summary.everything, totals.lines)');
  process.exit(1);
}
const hash = createHash('sha256').update(raw).digest('hex').slice(0, 12);
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (/^coverage-residual\.[0-9a-f]{12}\.json$/.test(f) && f !== `coverage-residual.${hash}.json`) unlinkSync(join(OUT, f));
writeFileSync(join(OUT, `coverage-residual.${hash}.json`), raw);
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
manifest.coverageResidual = `/data/coverage-residual.${hash}.json`;
manifest.coverageResidualGeneratedAt = parsed.generatedAt ?? null;
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`[residual] published coverage-residual.${hash}.json: ${parsed.totals.lines} lines on ${parsed.totals.elements} elements (audit ${parsed.generatedAt}); everything ${parsed.summary.everything.accountedPct}% accounted / ${parsed.summary.everything.automatedPct}% automated`);
