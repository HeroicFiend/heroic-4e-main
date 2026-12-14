#!/usr/bin/env node
/**
 * 0.8.365: take characters that no longer exist off campaign member rows.
 *
 * From 0.8.363 deleting a character takes it off the owner's member row in every campaign it was linked to
 * (client firebase.ts deleteCharacter). A character deleted BEFORE that is still listed in its owner's
 * campaigns/{cid}/members/{uid}.characterIds, and every DM and player opening that campaign asked for a document that
 * is gone. 0.8.365 makes the party reader skip such an id quietly; this removes the ids for good, once.
 *
 * It removes ONLY ids whose characters/{id} document does not exist, ONLY from the `characterIds` array of member rows
 * (arrayRemove: an id the owner links again meanwhile is not touched unless it is still gone, and nothing else on
 * the row changes). The member row itself stays — the player is still in the campaign. Running it again changes
 * nothing.
 *
 * The dry run splits the rows between practice-delve run campaigns (kind 'proving', made by the Proving Grounds'
 * Start) and real campaigns.
 *
 * Usage:
 *   node scripts/cleanup-stale-campaign-members-1206.mjs                      # DRY RUN: counts, split, rows it would change
 *   node scripts/cleanup-stale-campaign-members-1206.mjs --only-real          # ... real campaigns only (no delve runs)
 *   node scripts/cleanup-stale-campaign-members-1206.mjs --apply --backup <file.json>
 *                                                                             # write; --backup is required with --apply
 * --backup writes every row it would change BEFORE writing (campaign id, member id, the characterIds it held, the ids
 * removed), so an apply can be undone: put each row's `old` list back with update({ characterIds: old }).
 * Auth: ADC / service account (same as the other admin scripts).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { writeFileSync } from 'node:fs';

const PROJECT_ID = requireProjectId('cleanup-stale-campaign-members-1206');
const APPLY = process.argv.includes('--apply');
const ONLY_REAL = process.argv.includes('--only-real');
const bi = process.argv.indexOf('--backup');
const BACKUP = bi >= 0 ? process.argv[bi + 1] : null;
if (bi >= 0 && (!BACKUP || BACKUP.startsWith('--'))) { console.error('[stale-members] --backup needs a file name'); process.exit(1); }
if (APPLY && !BACKUP) { console.error('[stale-members] --apply needs --backup <file.json> so the change can be undone'); process.exit(1); }

const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();
const { FieldValue } = admin.firestore;

/** Only campaign member rows — other collections may also be called `members`. */
const MEMBER_ROW = /^campaigns\/[^/]+\/members\/[^/]+$/;

const snap = await db.collectionGroup('members').get();
const rows = [];
const ids = new Set();
for (const doc of snap.docs) {
  if (!MEMBER_ROW.test(doc.ref.path)) continue;
  const list = doc.get('characterIds');
  const charIds = Array.isArray(list) ? list.filter(c => typeof c === 'string' && c) : [];
  rows.push({ ref: doc.ref, charIds });
  for (const c of charIds) ids.add(c);
}

// One read per distinct id, in chunks (getAll takes many refs at once).
const gone = new Set();
const all = [...ids];
for (let i = 0; i < all.length; i += 300) {
  const refs = all.slice(i, i + 300).map(id => db.collection('characters').doc(id));
  const docs = await db.getAll(...refs);
  for (const d of docs) if (!d.exists) gone.add(d.id);
}

const staleAll = rows
  .map(r => ({ ref: r.ref, old: r.charIds, drop: r.charIds.filter(c => gone.has(c)) }))
  .filter(r => r.drop.length > 0);

// Practice-delve run campaigns (kind 'proving') against real campaigns — one read per campaign that has a stale row.
const campaignIdOf = r => r.ref.path.split('/')[1];
const kindOf = new Map();
const cids = [...new Set(staleAll.map(campaignIdOf))];
for (let i = 0; i < cids.length; i += 300) {
  const docs = await db.getAll(...cids.slice(i, i + 300).map(id => db.collection('campaigns').doc(id)));
  for (const d of docs) kindOf.set(d.id, !d.exists ? 'missing' : d.get('kind') === 'proving' ? 'run' : 'real');
}
const split = { run: { rows: 0, ids: 0, camps: new Set() }, real: { rows: 0, ids: 0, camps: new Set() }, missing: { rows: 0, ids: 0, camps: new Set() } };
for (const r of staleAll) {
  const k = split[kindOf.get(campaignIdOf(r)) ?? 'missing'];
  k.rows++; k.ids += r.drop.length; k.camps.add(campaignIdOf(r));
}
const stale = ONLY_REAL ? staleAll.filter(r => kindOf.get(campaignIdOf(r)) === 'real') : staleAll;
const campaigns = new Set(stale.map(campaignIdOf));
console.log(`[stale-members] ${rows.length} campaign member row(s) list ${ids.size} distinct character id(s); ${gone.size} of those characters no longer exist`);
console.log(`[stale-members] split of the rows that list a gone character:`);
console.log(`  practice-delve runs: ${split.run.rows} row(s) in ${split.run.camps.size} run(s), ${split.run.ids} id(s)`);
console.log(`  real campaigns:      ${split.real.rows} row(s) in ${split.real.camps.size} campaign(s), ${split.real.ids} id(s)`);
if (split.missing.rows) console.log(`  campaign doc gone:   ${split.missing.rows} row(s) in ${split.missing.camps.size} campaign(s), ${split.missing.ids} id(s)`);
console.log(`[stale-members] ${ONLY_REAL ? '--only-real: ' : ''}${stale.length} row(s) across ${campaigns.size} campaign(s) to change (${stale.reduce((n, r) => n + r.drop.length, 0)} id(s) to remove)`);
for (const r of stale) console.log(`  [${kindOf.get(campaignIdOf(r))}] ${r.ref.path}: ${r.drop.join(', ')}`);

// The backup before any write (also on a dry run when asked): every row it would change, with the list it held, so an
// apply can be undone.
if (BACKUP) {
  writeFileSync(BACKUP, JSON.stringify({
    script: 'cleanup-stale-campaign-members-1206', at: new Date().toISOString(), project: PROJECT_ID, onlyReal: ONLY_REAL, applied: APPLY,
    rows: stale.map(r => ({ campaignId: campaignIdOf(r), memberId: r.ref.id, kind: kindOf.get(campaignIdOf(r)), old: r.old, removed: r.drop })),
  }, null, 2));
  console.log(`[stale-members] backup of ${stale.length} row(s) written to ${BACKUP}`);
}

if (!APPLY) {
  console.log('[stale-members] DRY RUN — nothing written to Firestore. Re-run with --apply --backup <file.json> to remove those ids from the rows.');
  process.exit(0);
}

let written = 0;
for (const r of stale) {
  try {
    // update(), not set(): a row deleted since the read (the player left) stays deleted.
    await r.ref.update({ characterIds: FieldValue.arrayRemove(...r.drop) });
    written++;
  } catch (e) {
    console.warn('[stale-members] skipped', r.ref.path, e?.code ?? e?.message);
  }
}
console.log(`[stale-members] updated ${written} of ${stale.length} row(s).`);
