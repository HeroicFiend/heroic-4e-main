/**
 * Proving Grounds tuning digest (wave 4, META-8) — the numbers that tune
 * the tiers (SOLO-PLAY-SPEC CHR-8): clear rates, wipe rooms, and round
 * counts by tier × party size over a window. Analytics are in-taste;
 * opinions are not — this prints what happened.
 *
 * Usage: node scripts/proving-digest.mjs [--days 7]
 * Auth: ADC / service account (same as the other admin scripts).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { testerUids } from './lib/tester-accounts.mjs';

const PROJECT_ID = requireProjectId('proving-digest');
admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const daysIdx = process.argv.indexOf('--days');
const days = daysIdx >= 0 ? parseInt(process.argv[daysIdx + 1], 10) || 7 : 7;
const since = admin.firestore.Timestamp.fromMillis(Date.now() - days * 86400000);

// S13b: the composite index (kind, createdAt) does not exist on the project, so the window is read by createdAt
// alone and the kind is checked in memory — the same rows, a read, never a config change.
const snap0 = await db.collection('campaigns').where('createdAt', '>=', since).get();
const snap = { docs: snap0.docs.filter(d => d.data().kind === 'proving') };

const buckets = new Map();
let total = 0, unfinished = 0;
for (const doc of snap.docs) {
  const pb = doc.data().proving;
  if (!pb) continue;
  total++;
  if (pb.state !== 'complete' && pb.state !== 'wiped') { unfinished++; continue; }
  const key = `${pb.mode}/${pb.tier}/p${pb.partySize ?? 1}`;
  const b = buckets.get(key) ?? {
    runs: 0, clears: 0, retreats: 0, rounds: [], wipeRooms: [], surges: [], knockouts: 0,
  };
  b.runs++;
  if (pb.state === 'complete') {
    b.clears++;
    if (pb.result?.rounds) b.rounds.push(pb.result.rounds);
  } else {
    if (pb.result?.retreat) b.retreats++;
    b.wipeRooms.push(pb.result?.roomsCleared ?? 0);
  }
  if (pb.result?.surgesSpent != null) b.surges.push(pb.result.surgesSpent);
  b.knockouts += pb.result?.knockouts ?? 0;
  buckets.set(key, b);
}

const avg = (a) => (a.length ? (a.reduce((s, v) => s + v, 0) / a.length).toFixed(1) : '—');

console.log(`Proving digest — last ${days}d: ${total} runs started, ${unfinished} unfinished\n`);
console.log('mode/tier/party        runs  clears  clear%  retreats  avg-rounds(clear)  wiped-at(avg room)  avg-surges  KOs');
for (const [key, b] of [...buckets.entries()].sort()) {
  const clearPct = b.runs ? Math.round((100 * b.clears) / b.runs) : 0;
  console.log(
    `${key.padEnd(22)} ${String(b.runs).padStart(4)} ${String(b.clears).padStart(7)} `
    + `${String(clearPct + '%').padStart(7)} ${String(b.retreats).padStart(9)} `
    + `${avg(b.rounds).padStart(18)} ${avg(b.wipeRooms).padStart(19)} `
    + `${avg(b.surges).padStart(11)} ${String(b.knockouts).padStart(4)}`,
  );
}
if (buckets.size === 0) console.log('(no finished runs in the window)');

// ── S13b (Update 1, Phase 13): the balance read — outcome rates BY CLASS ──────────────────────────────────
//
//   node scripts/proving-digest.mjs --days 30 --by-class
//
// The run docs carry the tier, the level and the end (complete / wiped, rooms cleared); the class sits on the
// seated clone (`characters` kind proving-clone, campaignIds=[run]); `hero_down` telemetry names the hero, joined
// to the clone by run and name. Tester accounts are excluded the way the seated audit excludes them. Every class
// with runs is printed; the median wipe rate is taken over the classes with at least MIN_RUNS finished runs, and
// a class at twice that median or more is marked LOOK — the read the plan asks for, not a verdict.
if (process.argv.includes('--by-class')) {
  const TESTER_UIDS = testerUids();
  const MIN_RUNS = 3;
  const band = (lvl) => (lvl == null ? '?' : lvl <= 10 ? 'heroic' : lvl <= 20 ? 'paragon' : 'epic');
  const runs = new Map();
  for (const doc of snap.docs) {
    const pb = doc.data().proving;
    if (!pb || (pb.state !== 'complete' && pb.state !== 'wiped')) continue;
    runs.set(doc.id, { tier: pb.tier, level: pb.level ?? null, mode: pb.mode, partySize: pb.partySize ?? 1, state: pb.state, rooms: pb.result?.roomsCleared ?? 0, retreat: !!pb.result?.retreat, rounds: pb.result?.rounds ?? null });
  }
  const cloneSnap = await db.collection('characters').where('kind', '==', 'proving-clone').get();
  const seats = [];
  let testerSeats = 0;
  for (const d of cloneSnap.docs) {
    const x = d.data();
    const cid = (x.campaignIds ?? [])[0];
    const run = cid ? runs.get(cid) : null;
    if (!run) continue;
    if (TESTER_UIDS.has(x.ownerUid)) { testerSeats += 1; continue; }
    seats.push({ cid, name: String(x.name ?? ''), cls: String(x.className ?? '?').toLowerCase(), level: x.level ?? null, run });
  }
  // hero_down by class, joined through the run and the hero's name.
  const tel = await db.collection('provingTelemetry').where('ts', '>=', since).limit(20000).get();
  const downs = new Map();
  let downRows = 0, downUnjoined = 0;
  for (const d of tel.docs) {
    const r = d.data();
    if (r.event !== 'hero_down') continue;
    downRows += 1;
    const seat = seats.find(s => s.cid === r.runId && s.name === r.hero);
    if (!seat) { downUnjoined += 1; continue; }
    downs.set(seat.cls, (downs.get(seat.cls) ?? 0) + 1);
  }
  const byClass = new Map();
  const byBandClass = new Map();
  const add = (map, key, s) => {
    const b = map.get(key) ?? { runs: 0, clears: 0, wipes: 0, retreats: 0, wipeRooms: [], levels: new Set(), tiers: new Set() };
    b.runs += 1;
    // A Retreat ends a run as 'wiped' with result.retreat — a player leaving, not a party down; counted apart.
    if (s.run.state === 'complete') b.clears += 1; else if (s.run.retreat) b.retreats += 1; else { b.wipes += 1; b.wipeRooms.push(s.run.rooms); }
    b.levels.add(s.run.level); b.tiers.add(s.run.tier);
    map.set(key, b);
  };
  for (const s of seats) { add(byClass, s.cls, s); add(byBandClass, `${band(s.run.level)}/${s.cls}`, s); }
  const rate = (b) => (b.runs ? b.wipes / b.runs : 0);
  const eligible = [...byClass.values()].filter(b => b.runs >= MIN_RUNS).map(rate).sort((a, b) => a - b);
  const median = eligible.length ? (eligible.length % 2 ? eligible[(eligible.length - 1) / 2] : (eligible[eligible.length / 2 - 1] + eligible[eligible.length / 2]) / 2) : null;
  const pct = (x) => `${Math.round(100 * x)}%`;
  console.log(`\nBalance read by class — last ${days}d: ${runs.size} finished runs, ${seats.length} seats (${testerSeats} tester seats excluded), hero_down rows ${downRows} (${downUnjoined} not joined to a seat)`);
  console.log(`median wipe rate over classes with ≥ ${MIN_RUNS} runs: ${median == null ? '—' : pct(median)} (${eligible.length} classes); LOOK = at least twice the median\n`);
  console.log('class            runs  clears  wipes  wipe%  retreats  wiped-at(avg room)  hero_down  levels                bands   (wipe% = wipes / runs; retreats are neither)');
  const rows = [...byClass.entries()].sort((a, b) => b[1].runs - a[1].runs || a[0].localeCompare(b[0]));
  for (const [cls, b] of rows) {
    const look = median != null && b.runs >= MIN_RUNS && median > 0 && rate(b) >= 2 * median ? '  LOOK' : median === 0 && b.runs >= MIN_RUNS && b.wipes > 0 ? '  LOOK' : '';
    const bands = [...new Set([...b.levels].map(band))].join(',');
    console.log(`${cls.padEnd(16)} ${String(b.runs).padStart(4)} ${String(b.clears).padStart(7)} ${String(b.wipes).padStart(6)} ${pct(rate(b)).padStart(6)} ${String(b.retreats).padStart(9)} ${avg(b.wipeRooms).padStart(19)} ${String(downs.get(cls) ?? 0).padStart(10)}  ${[...b.levels].sort((x, y) => x - y).join(',').padEnd(20)}  ${bands}${look}`);
  }
  console.log('\nby band × class (runs · clears · wipes):');
  for (const [key, b] of [...byBandClass.entries()].sort()) console.log(`  ${key.padEnd(24)} ${String(b.runs).padStart(4)} · ${String(b.clears).padStart(4)} · ${String(b.wipes).padStart(4)}`);
  if (!seats.length) console.log('  (no seats joined to a finished run in the window)');
}
