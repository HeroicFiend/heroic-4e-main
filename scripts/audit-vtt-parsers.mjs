/**
 * VTT parser coverage audit (the maintainer's "what are we missing" pass,
 * 2026-08-11): runs EVERY power's real Target / Attack Type / Miss lines
 * through the shared parsers the VTT targeting + resolution use, and
 * histograms what falls outside them.
 *
 * Informational (no ratchet yet): the output is the work list for
 * closing parsing gaps. Unparsed Target lines mean the template
 * preselects the conservative default (enemies only, chips toggleable);
 * unparsed range lines mean no 🎯 button.
 *
 * Run: npx tsx scripts/audit-vtt-parsers.mjs   (needs npm run db:start)
 */
import './lib/ensure-tsx.mjs';
import pg from 'pg';

const { parseTargetLine, missMeansHalfDamage } = await import('../packages/shared/src/rules/targetLine.ts');
const { parseRangeLine } = await import('../packages/shared/src/rules/rangeLine.ts');
const { parseHitEffects } = await import('../packages/shared/src/rules/hitEffects.ts');

const DB = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';
const client = new pg.Client({ connectionString: DB });
await client.connect();
const { rows } = await client.query(
  `SELECT name, fields FROM entries WHERE category = 'power' AND is_homebrew = false`);
await client.end();

const norm = (s) => (s ?? '').trim();
const tally = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

const targetMisses = new Map();
const rangeMisses = new Map();
const missLineMisses = new Map();
let nTarget = 0, nTargetParsed = 0;
let nRange = 0, nRangeParsed = 0;
let nMiss = 0, nMissHalf = 0;
let nHit = 0, nHitWithRiders = 0;

for (const r of rows) {
  const f = typeof r.fields === 'string' ? JSON.parse(r.fields) : (r.fields ?? {});
  const target = norm(f['Target']);
  const range = norm(f['Attack Type']);
  const miss = norm(f['Miss']);
  const hit = norm(f['Hit']);

  if (target) {
    nTarget++;
    if (parseTargetLine(target)) nTargetParsed++;
    else tally(targetMisses, target.toLowerCase().replace(/\s+/g, ' ').slice(0, 80));
  }
  if (range) {
    nRange++;
    if (parseRangeLine(range)) nRangeParsed++;
    else tally(rangeMisses, range.toLowerCase().replace(/\s+/g, ' ').slice(0, 60));
  }
  if (miss) {
    nMiss++;
    if (missMeansHalfDamage(miss)) nMissHalf++;
    else tally(missLineMisses, miss.toLowerCase().replace(/\s+/g, ' ').slice(0, 80));
  }
  if (hit) {
    nHit++;
    if (parseHitEffects(hit).length > 0) nHitWithRiders++;
  }
}

const top = (map, n = 25) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

console.log(`\n=== Target lines: ${nTargetParsed}/${nTarget} parsed (${(100 * nTargetParsed / nTarget).toFixed(1)}%)`);
for (const [k, v] of top(targetMisses)) console.log(`  ${String(v).padStart(4)}  ${k}`);
console.log(`\n=== Range lines: ${nRangeParsed}/${nRange} parsed (${(100 * nRangeParsed / nRange).toFixed(1)}%)`);
for (const [k, v] of top(rangeMisses)) console.log(`  ${String(v).padStart(4)}  ${k}`);
console.log(`\n=== Miss lines: ${nMissHalf}/${nMiss} are half-damage (rest below)`);
for (const [k, v] of top(missLineMisses, 15)) console.log(`  ${String(v).padStart(4)}  ${k}`);
console.log(`\n=== Hit lines with parseable riders: ${nHitWithRiders}/${nHit} (${(100 * nHitWithRiders / nHit).toFixed(1)}%) — many hits are damage-only, so 100% is not the goal`);
