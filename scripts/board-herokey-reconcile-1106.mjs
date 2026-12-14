// 0.8.353 (lane O-FLOW-UX2, item 7; OWED-0.8.351-after "O-ROUTE-UX": "for older rows a hero is keyed by host + roster
// names (a renamed hero counts as new)"): a ONE-TIME reconcile that stamps `heroKey` on Gauntlet board entries written
// before 0.8.351, where the run's heroes can be named exactly — from the run's clones if they still exist, else by a
// UNIQUE name (+ class) match among the run's members' own saved characters. Rules: board-herokey-lib-1106.mjs.
//
// DRY RUN by default (ADC, read-only): prints COUNTS only — no names, no ids, nothing written.
//   node scripts/board-herokey-reconcile-1106.mjs
// The maintainer only, after reading the dry run's counts:
//   node scripts/board-herokey-reconcile-1106.mjs --apply
// --apply writes ONE field, `heroKey`, on the entries the dry run counts as "clones" or "names" (batches of 400), and
// nothing else. The server's board route and the page group by `heroKey` already (boardBest1105.ts `heroKeyOf`).
// Lane O-FLOW-UX2 ran the dry run only.
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { decideHeroKey, rosterKey, boardRows } from './board-herokey-lib-1106.mjs';

const APPLY = process.argv.includes('--apply');
const PROJECT_ID = requireProjectId('board-herokey-reconcile-1106');
admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();

const savedByUid = new Map();
async function savedOf(uid) {
  if (!uid) return [];
  if (savedByUid.has(uid)) return savedByUid.get(uid);
  const snap = await db.collection('characters').where('ownerUid', '==', uid).get();
  const out = snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(c => c.kind !== 'proving-clone' && !c.sourceCharId)
    .map(c => ({ id: c.id, name: c.name ?? '', className: c.className ?? null }));
  savedByUid.set(uid, out);
  return out;
}

async function clonesOf(runId) {
  try {
    const members = await db.collection('campaigns').doc(runId).collection('members').get();
    if (members.empty) return null;
    const ids = members.docs.map(d => (d.data().characterIds ?? [])[0]).filter(Boolean);
    const out = [];
    for (const id of ids) {
      const c = await db.collection('characters').doc(id).get();
      if (!c.exists) return null;
      const d = c.data();
      out.push({ name: d.name ?? '', className: d.className ?? null, sourceCharId: d.sourceCharId ?? null });
    }
    return out;
  } catch { return null; }
}

const weeks = await db.collection('gauntletBoards').listDocuments();
const counts = { entries: 0, stamped: 0, clones: 0, names: 0, ambiguous: 0, unmatched: 0, empty: 0 };
const perWeek = {};
const all = [];
const writes = [];
for (const w of weeks.sort((a, b) => (a.id < b.id ? -1 : 1))) {
  const snap = await w.collection('entries').get();
  const wk = (perWeek[w.id] = { entries: snap.size, stamped: 0, clones: 0, names: 0, ambiguous: 0, unmatched: 0, empty: 0 });
  for (const d of snap.docs) {
    const e = { ...d.data(), weekId: w.id };
    counts.entries++;
    let res;
    if (e.heroKey) res = { kind: 'stamped' };
    else {
      const clones = await clonesOf(d.id);
      let uids = [e.hostUid];
      try {
        const pr = await db.collection('provingResults').doc(d.id).get();
        if (pr.exists && Array.isArray(pr.data().memberUids)) uids = [...new Set([e.hostUid, ...pr.data().memberUids])];
      } catch { /* the host's own characters only */ }
      const saved = (await Promise.all(uids.map(savedOf))).flat();
      res = decideHeroKey(e, clones, saved);
    }
    counts[res.kind]++;
    wk[res.kind]++;
    all.push({ ...e, newKey: res.heroKey ?? null });
    if (res.heroKey) writes.push({ ref: d.ref, heroKey: res.heroKey });
  }
}

const before = boardRows(all, e => e.heroKey || rosterKey(e.hostUid, e.members ?? []));
const after = boardRows(all, e => e.heroKey || e.newKey || rosterKey(e.hostUid, e.members ?? []));
console.log(`weeks: ${weeks.length}`);
console.log(`entries: ${counts.entries} | already stamped: ${counts.stamped} | would stamp from clones: ${counts.clones} | would stamp by unique names: ${counts.names} | ambiguous (two saved heroes of a name): ${counts.ambiguous} | unmatched (renamed/deleted): ${counts.unmatched} | no roster: ${counts.empty}`);
console.log(`best-per-hero rows over every board: ${before} now → ${after} after the stamp`);
for (const [id, wk] of Object.entries(perWeek)) console.log(`  ${id}: ${JSON.stringify(wk)}`);

if (!APPLY) {
  console.log(`dry run: nothing written (${writes.length} entries would get heroKey). Re-run with --apply to write them.`);
  process.exit(0);
}
let n = 0;
for (let i = 0; i < writes.length; i += 400) {
  const batch = db.batch();
  for (const w of writes.slice(i, i + 400)) batch.update(w.ref, { heroKey: w.heroKey });
  await batch.commit();
  n += Math.min(400, writes.length - i);
}
console.log(`applied: heroKey written on ${n} entries`);
