/**
 * Combat-log export — recorded prod attack rolls for the replay-parity
 * harness (ENCOUNTER-ENGINE-PLAN §3.19).
 *
 * Pulls `campaigns/{id}/combatLog` entries of kind 'power' plus their
 * DM-private math (`.../combatLog/{entryId}/private/dm`) and flattens them
 * into one JSON array of recorded attacks:
 *
 *   { id, campaignId, ts, round,
 *     actor:  { name, side },
 *     power:  { name, usage },
 *     targets: [{ name, side, d20, bonus, total, vsDefense, defenseValue,
 *                 outcome, damageTotal, damageType,
 *                 intake: [{ label, kind, delta, after }] | null }] }
 *
 * `vsDefense` stays VERBATIM from the record ("AC", "Reflex", …) — the
 * replayer owns the mapping to the engine's 'ac' | 'fort' | 'ref' | 'will'.
 *
 * Usage:
 *   node scripts/export-combat-log.mjs [--days 14] [--limit 500]
 *        [--out tests/parity/combat-log/recorded.json]
 *        [--sample tests/parity/combat-log/sample.json] [--sample-size 40]
 *
 * `--out` is gitignored (raw table records never get committed). `--sample`
 * writes the small committed fixture: a spread across outcomes, defenses
 * and campaigns, intake-carrying entries first, with every id, time and
 * typed name replaced by a made-up one (see scrubForCommit below).
 *
 * Auth: ADC / service account, same as the other admin scripts
 * (the project is FIREBASE_PROJECT_ID, from the environment or scripts/lib/site-settings.mjs).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const days = parseInt(flag('days', '14'), 10) || 14;
const limit = parseInt(flag('limit', '500'), 10) || 500;
const outPath = flag('out', 'tests/parity/combat-log/recorded.json');
const samplePath = flag('sample', null);
const sampleSize = parseInt(flag('sample-size', '40'), 10) || 40;

const PROJECT_ID = requireProjectId('export-combat-log');
admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const since = Date.now() - days * 86400000;

/** Print the "create this index" console link a FAILED_PRECONDITION carries. */
function indexLink(err) {
  const m = String(err?.message ?? '').match(/https:\/\/\S+/);
  return m ? m[0] : null;
}

/**
 * Entries newest-first. The collectionGroup query is the fast path; it
 * needs a composite index (kind ASC, ts DESC) that prod does not have
 * today, so the fallback walks campaigns and queries each subcollection
 * (single-field indexes are automatic, so that path always works).
 */
async function fetchEntries() {
  try {
    const snap = await db.collectionGroup('combatLog')
      .where('kind', '==', 'power').where('ts', '>=', since)
      .orderBy('ts', 'desc').limit(limit).get();
    console.log(`collectionGroup query: ${snap.size} entries`);
    return snap.docs;
  } catch (err) {
    const link = indexLink(err);
    console.warn(`collectionGroup('combatLog') needs an index — falling back to per-campaign reads.`);
    if (link) console.warn(`  create it here: ${link}`);
    else console.warn(`  ${err.message}`);
  }
  const camps = await db.collection('campaigns').select().get();
  console.log(`per-campaign scan: ${camps.size} campaigns, last ${days}d`);
  const docs = [];
  for (const c of camps.docs) {
    try {
      const snap = await c.ref.collection('combatLog')
        .where('ts', '>=', since).orderBy('ts', 'desc').limit(limit).get();
      for (const d of snap.docs) if (d.data().kind === 'power') docs.push(d);
    } catch (err) {
      console.warn(`  campaign ${c.id}: ${err.code ?? ''} ${err.message.split('\n')[0]}`);
    }
  }
  docs.sort((a, b) => (b.data().ts ?? 0) - (a.data().ts ?? 0));
  return docs.slice(0, limit);
}

/**
 * Pair public target rows with their private math rows.
 *
 * Multi-ATTACK powers (Twin Strike) push TWO rows for the SAME token —
 * public and private, in the same order — so a "find by tokenId" match
 * aliases swing 2 onto swing 1's roll (and invents outcome mismatches).
 * Pair per key (tokenId, else name) FIFO, which keeps swings in order and
 * still works for the pre-tokenId records of 2026-08-14, where a private
 * subdoc can carry FEWER rows than the public entry.
 */
function pairPrivate(publicTargets, privTargets) {
  const queues = new Map();
  privTargets.forEach((p, i) => {
    const k = p.tokenId ?? p.name ?? `#${i}`;
    if (!queues.has(k)) queues.set(k, []);
    queues.get(k).push(p);
  });
  const unkeyed = privTargets.every(p => !p.tokenId && !p.name);
  return publicTargets.map((t, i) => {
    if (unkeyed) return privTargets[i] ?? null;
    const k = t.tokenId ?? t.name ?? `#${i}`;
    const q = queues.get(k);
    if (q && q.length > 0) return q.shift();
    return null;
  });
}

function normIntake(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return null;
  return steps.map(s => ({
    label: String(s.label ?? ''),
    kind: s.kind ?? null,
    delta: Number(s.delta ?? 0),
    after: Number(s.after ?? 0),
  }));
}

function hasFullRoll(r) {
  return !!r && r.d20 != null && r.bonus != null && r.vsDefense != null && r.defenseValue != null;
}

const docs = await fetchEntries();
const out = [];
let entriesSeen = 0, entriesKept = 0, targetsKept = 0, withIntake = 0, noPrivate = 0;

for (const doc of docs) {
  entriesSeen++;
  const e = doc.data();
  const campaignId = doc.ref.parent.parent?.id ?? null;
  let priv = null;
  try {
    const p = await doc.ref.collection('private').doc('dm').get();
    priv = p.exists ? p.data() : null;
  } catch { priv = null; }
  if (!priv) { noPrivate++; continue; }
  const privTargets = Array.isArray(priv.targets) ? priv.targets : [];

  const publicTargets = Array.isArray(e.targets) ? e.targets : [];
  const paired = pairPrivate(publicTargets, privTargets);
  const targets = [];
  publicTargets.forEach((t, i) => {
    const pt = paired[i];
    const roll = pt?.attackRoll ?? null;
    if (!hasFullRoll(roll)) return;
    const intake = normIntake(t.intake) ?? normIntake(pt?.intake);
    if (intake) withIntake++;
    targets.push({
      name: t.name ?? pt?.name ?? '(unnamed)',
      side: t.side ?? null,
      d20: Number(roll.d20),
      bonus: Number(roll.bonus),
      total: Number(roll.total),
      vsDefense: String(roll.vsDefense),
      defenseValue: Number(roll.defenseValue),
      outcome: t.outcome ?? null,
      damageTotal: t.damage?.total ?? null,
      damageType: t.damage?.type ?? null,
      intake,
    });
  });
  if (targets.length === 0) continue;
  entriesKept++;
  targetsKept += targets.length;
  out.push({
    id: doc.id,
    campaignId,
    ts: e.ts ?? null,
    round: e.round ?? null,
    actor: { name: e.actor?.name ?? '(unknown)', side: e.actor?.side ?? null },
    power: { name: e.power?.name ?? null, usage: e.power?.usage ?? null },
    targets,
  });
}

function write(path, data) {
  const abs = resolve(process.cwd(), path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, `${JSON.stringify(data, null, 1)}\n`);
  return abs;
}

console.log(
  `\nentries scanned ${entriesSeen} · kept ${entriesKept} (${targetsKept} attack rolls, `
  + `${withIntake} with intake) · ${noPrivate} without a private/dm subdoc`,
);
console.log(`wrote ${write(outPath, out)}`);

// ── Committed fixture: a spread, not the newest N ────────────────────────
if (samplePath) {
  const key = (t) => `${(t.outcome ?? '?')}/${String(t.vsDefense).toLowerCase()}`;
  // Naive 4e outcome from the recorded numbers alone; rows that disagree
  // with it are the interesting ones (they carry an unrecorded situational
  // term) and must survive into the fixture.
  const naive = (t) => (t.d20 === 1 ? 'miss' : t.d20 === 20 ? 'crit' : t.total >= t.defenseValue ? 'hit' : 'miss');
  const score = (entry) => {
    // Intake rows first (rarest), then disagreements, unusual defenses, crits.
    let s = 0;
    for (const t of entry.targets) {
      if (t.intake) s += 100;
      if (t.outcome && t.outcome !== 'effect' && naive(t) !== t.outcome) s += 60;
      if (String(t.vsDefense).toLowerCase() !== 'ac') s += 25;
      if (t.outcome === 'crit') s += 10;
      if (entry.targets.length > 1) s += 5;
      if (t.outcome === 'miss') s += 3;
      if (t.damageTotal != null) s += 1;
    }
    return s;
  };
  const seen = new Map();   // outcome/defense → how many entries already chosen
  const byCampaign = new Map();
  const picked = [];
  for (const entry of [...out].sort((a, b) => score(b) - score(a))) {
    if (picked.length >= sampleSize) break;
    const cells = [...new Set(entry.targets.map(key))];
    const camp = byCampaign.get(entry.campaignId) ?? 0;
    const novel = cells.some(c => (seen.get(c) ?? 0) < 6);
    if (!novel && camp >= 4) continue;
    for (const c of cells) seen.set(c, (seen.get(c) ?? 0) + 1);
    byCampaign.set(entry.campaignId, camp + 1);
    picked.push(entry);
  }
  picked.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  const cover = {};
  for (const e of picked) for (const t of e.targets) cover[key(t)] = (cover[key(t)] ?? 0) + 1;
  console.log(`sample: ${picked.length} entries — ${JSON.stringify(cover)}`);
  console.log(`wrote ${write(samplePath, scrubForCommit(picked))}`);
}

/**
 * The committed sample carries the NUMBERS of real rolls and nothing that says whose they were: entry ids,
 * campaign ids, times, and every name a table typed (characters, monsters, powers) are replaced by made-up
 * ones. The same creature keeps the same made-up name within its table, so a known-delta entry can still
 * name its row. After a refresh, re-key tests/parity/combat-log/known-deltas.json to the new `sample-NN` ids.
 */
function scrubForCommit(entries) {
  const pad = (n) => String(n).padStart(2, '0');
  const letters = (n) => { let s = ''; n += 1; while (n > 0) { n -= 1; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
  const tables = new Map();
  const powers = new Map();
  const names = new Map();      // table → Map(side|name → made-up name)
  const next = new Map();       // table|side → next index
  const nameFor = (table, side, name) => {
    if (!names.has(table)) names.set(table, new Map());
    const m = names.get(table);
    const k = `${side}|${name}`;
    if (!m.has(k)) {
      const ck = `${table}|${side}`;
      const i = next.get(ck) ?? 0;
      next.set(ck, i + 1);
      m.set(k, `${side === 'pc' ? 'Hero' : 'Monster'} ${letters(i)}`);
    }
    return m.get(k);
  };
  const base = Date.UTC(2026, 0, 1);
  return entries.map((e, i) => {
    if (!tables.has(e.campaignId)) tables.set(e.campaignId, `table-${pad(tables.size + 1)}`);
    const table = tables.get(e.campaignId);
    const power = e.power?.name;
    if (power != null && !powers.has(power)) powers.set(power, `Power ${pad(powers.size + 1)}`);
    return {
      id: `sample-${pad(i + 1)}`,
      campaignId: table,
      ts: base + i * 60000,
      round: e.round,
      actor: { name: nameFor(table, e.actor?.side, e.actor?.name), side: e.actor?.side ?? null },
      power: { name: power != null ? powers.get(power) : null, usage: e.power?.usage ?? null },
      targets: (e.targets ?? []).map(t => ({ ...t, name: nameFor(table, t.side, t.name) })),
    };
  });
}

process.exit(0);
