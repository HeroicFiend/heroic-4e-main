/**
 * Proving telemetry digest — where players are struggling, live.
 *
 * Reads `provingTelemetry` (admin SDK; clients are create-only) and
 * prints (1) event counts by kind/reason for the window, (2) what the
 * engine could not automate, by class and by family (Update 1, Phase 8:
 * the same family keys the coverage audit ranks, so a week of real sheets
 * and the corpus speak the same vocabulary), (3) the runs with the most
 * friction, (4) the latest raw rows. The shakedown bug-hunting loop: run
 * this, spot a cluster, open the runId's seed locally, fix.
 *
 * Usage: node scripts/proving-telemetry-digest.mjs [--hours 4] [--raw 15]
 *
 * S8b: this is the audit's telemetry mode — it replaced scripts/qa-tmp/na-corpus.mjs (the same
 * hero_not_automated and not_automated rows, read once, by class and by family).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

// The audit's own classifier, for a text the run event carries without a family (older app versions).
const FAMILY_OF = await (async () => {
  try { await import('./lib/ensure-tsx.mjs'); const m = await import('../packages/shared/src/combat/families.ts'); return m.familyOf; }
  catch { return null; }
})();
const familyOfText = (text) => (FAMILY_OF ? FAMILY_OF(text) : 'unclassified');

const PROJECT_ID = requireProjectId('proving-telemetry-digest');
admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const argOf = (flag, dflt) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? parseInt(process.argv[i + 1], 10) || dflt : dflt;
};
const hours = argOf('--hours', 4);
const rawN = argOf('--raw', 15);
const since = admin.firestore.Timestamp.fromMillis(Date.now() - hours * 3600000);

const snap = await db.collection('provingTelemetry')
  .where('ts', '>=', since).orderBy('ts', 'desc').limit(2000).get();

const rows = snap.docs.map(d => d.data());
console.log(`provingTelemetry — last ${hours}h: ${rows.length} events\n`);

// 1. Counts by event (+ top sub-reason)
const byEvent = new Map();
for (const r of rows) {
  const key = r.event ?? '?';
  const b = byEvent.get(key) ?? { n: 0, reasons: new Map() };
  b.n++;
  const sub = r.reason ?? r.kind ?? r.outcome ?? r.where ?? r.skill ?? null;
  if (sub) b.reasons.set(sub, (b.reasons.get(sub) ?? 0) + 1);
  byEvent.set(key, b);
}
for (const [event, b] of [...byEvent.entries()].sort((a, z) => z[1].n - a[1].n)) {
  const top = [...b.reasons.entries()].sort((a, z) => z[1] - a[1]).slice(0, 3)
    .map(([k, n]) => `${k}×${n}`).join(', ');
  console.log(`  ${String(b.n).padStart(4)}  ${event}${top ? `  (${top})` : ''}`);
}

// 1b. What the engine could not automate — the curation list from real play. Both events carry a
// `families` column ("family ×N | …", the coverage audit's keys) and a `class` column; the sheet event
// (hero_not_automated, fired at Start per seat) has the per-hero tally, the run event (not_automated,
// fired at the end) the texts that fired during play.
const parseCounts = (s) => {
  const out = [];
  for (const part of String(s ?? '').split(' | ')) {
    const m = part.match(/^(.*) ×(\d+)$/);
    if (m) out.push([m[1], parseInt(m[2], 10)]);
  }
  return out;
};
const na = new Map();          // text → count (the not_automated texts)
const naFamilies = new Map();  // family → count (both events)
const byClass = new Map();     // class → { heroes, notedLines, families: Map }
for (const r of rows) {
  if (r.event === 'not_automated') {
    for (const [text, n] of parseCounts(r.top)) na.set(text, (na.get(text) ?? 0) + n);
    for (const [fam, n] of parseCounts(r.families)) naFamilies.set(fam, (naFamilies.get(fam) ?? 0) + n);
  }
  if (r.event === 'hero_not_automated') {
    const cls = String(r.class ?? '?').toLowerCase();
    const b = byClass.get(cls) ?? { heroes: 0, notedLines: 0, families: new Map() };
    b.heroes += 1;
    b.notedLines += r.noted ?? r.count ?? 0;
    for (const [fam, n] of parseCounts(r.families)) { b.families.set(fam, (b.families.get(fam) ?? 0) + n); naFamilies.set(fam, (naFamilies.get(fam) ?? 0) + n); }
    byClass.set(cls, b);
  }
}
if (byClass.size) {
  console.log('\nnot automated by class (sheets at Start: heroes, noted lines, top families):');
  console.log(`  ${'class'.padEnd(14)} ${'heroes'.padStart(6)} ${'noted'.padStart(6)}  families`);
  for (const [cls, b] of [...byClass.entries()].sort((a, z) => z[1].notedLines - a[1].notedLines)) {
    const fams = [...b.families.entries()].sort((a, z) => z[1] - a[1]).slice(0, 4).map(([k, n]) => `${k}×${n}`).join(', ');
    console.log(`  ${cls.padEnd(14)} ${String(b.heroes).padStart(6)} ${String(b.notedLines).padStart(6)}  ${fams}`);
  }
}
if (naFamilies.size) {
  console.log('\nnot automated by family (the coverage audit\'s keys):');
  for (const [fam, n] of [...naFamilies.entries()].sort((a, z) => z[1] - a[1]).slice(0, 15)) console.log(`  ${String(n).padStart(4)}  ${fam}`);
}
if (na.size) {
  console.log('\nnot automated in play (engine gaps seen during runs, with the family):');
  for (const [text, n] of [...na.entries()].sort((a, z) => z[1] - a[1]).slice(0, 15)) {
    const fam = familyOfText(text.replace(/^[a-z]+: /, ''));
    console.log(`  ${String(n).padStart(4)}  ${fam.padEnd(28)} ${text}`);
  }
}

// 2. Frictioniest runs (guard errors + rejects weigh heaviest)
const WEIGHT = { guard_error: 10, submit_reject: 8, move_reject: 1, stalemate: 3 };
const byRun = new Map();
for (const r of rows) {
  if (!r.runId) continue;
  const b = byRun.get(r.runId) ?? { score: 0, n: 0, tier: r.tier, level: r.level, seed: r.seed, events: new Map() };
  b.score += WEIGHT[r.event] ?? 0.5;
  b.n++;
  b.events.set(r.event, (b.events.get(r.event) ?? 0) + 1);
  byRun.set(r.runId, b);
}
const hot = [...byRun.entries()].sort((a, z) => z[1].score - a[1].score).slice(0, 8);
if (hot.length) {
  console.log('\nhottest runs:');
  for (const [runId, b] of hot) {
    const ev = [...b.events.entries()].sort((a, z) => z[1] - a[1]).slice(0, 4)
      .map(([k, n]) => `${k}×${n}`).join(', ');
    console.log(`  ${runId}  ${b.tier ?? '?'} L${b.level ?? '?'} seed=${b.seed ?? '?'}  [${ev}]`);
  }
}

// 3. Latest raw rows
console.log(`\nlatest ${Math.min(rawN, rows.length)}:`);
for (const r of rows.slice(0, rawN)) {
  const t = r.ts?.toDate?.()?.toISOString?.().slice(11, 19) ?? '?';
  const detail = { ...r };
  delete detail.ts; delete detail.event; delete detail.appVersion;
  console.log(`  ${t} ${r.event}  ${JSON.stringify(detail).slice(0, 160)}`);
}
if (rows.length === 0) console.log('  (quiet — either healthy or nobody is playing)');
