/**
 * Proving Grounds eligibility audit — how much of the compendium monster
 * corpus can the autopilot actually RUN? A monster is delve-runnable when
 * the compendium→Monster converter yields at least one standard-action
 * attack power with a defense and a damage line (that is what decide()
 * enumerates and the pool fetcher filters on).
 *
 * Informational, like audit-vtt-parsers: the misses histogram is the work
 * list for converter fixes; thin bands mean widening delve level ranges.
 *
 * Run: npx tsx scripts/audit-proving-eligibility.mjs   (needs npm run db:start)
 */
import './lib/ensure-tsx.mjs';
import pg from 'pg';

const { parseCompendiumMonster } = await import('../packages/client/src/utils/compendiumMonster.ts');

const DB = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';
const client = new pg.Client({ connectionString: DB });
await client.connect();
const { rows } = await client.query(
  `SELECT id, name, level, fields, description
     FROM entries
    WHERE category = 'monster' AND is_homebrew = false`);
await client.end();

const BANDS = [[1, 4], [5, 8], [9, 12], [13, 16], [17, 20], [21, 30]];
const bandStats = BANDS.map(([lo, hi]) => ({ lo, hi, total: 0, runnable: 0 }));
const missReasons = new Map();
const tally = (key) => missReasons.set(key, (missReasons.get(key) ?? 0) + 1);

let total = 0, runnable = 0;
for (const r of rows) {
  total++;
  const fields = typeof r.fields === 'string' ? JSON.parse(r.fields) : (r.fields ?? {});
  let m = null;
  try {
    m = parseCompendiumMonster({
      id: r.id, name: r.name, level: r.level, fields, description: r.description,
    });
  } catch { tally('converter threw'); }
  const powers = m?.powers ?? [];
  const usable = powers.filter(p => p.actionType === 'standard' && !!p.defense && !!p.hitDamage);
  const ok = usable.length > 0;
  if (ok) runnable++;
  else if (m) {
    if (powers.length === 0) tally('no powers parsed');
    else if (!powers.some(p => p.actionType === 'standard')) tally('no standard actions');
    else if (!powers.some(p => p.defense)) tally('no attack line (defense) parsed');
    else tally('no damage line parsed');
  }
  const lvl = m?.level ?? r.level ?? 0;
  const band = bandStats.find(b => lvl >= b.lo && lvl <= b.hi);
  if (band) { band.total++; if (ok) band.runnable++; }
}

console.log(`proving eligibility: ${runnable}/${total} monsters runnable (${(100 * runnable / total).toFixed(1)}%)\n`);
for (const b of bandStats) {
  const pct = b.total ? (100 * b.runnable / b.total).toFixed(1) : '—';
  console.log(`  levels ${String(b.lo).padStart(2)}–${String(b.hi).padEnd(2)}: ${String(b.runnable).padStart(4)}/${String(b.total).padEnd(4)} (${pct}%)`);
}
console.log('\ntop exclusion reasons:');
for (const [reason, n] of [...missReasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ${String(n).padStart(5)}  ${reason}`);
}
