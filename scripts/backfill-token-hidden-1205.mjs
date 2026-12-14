#!/usr/bin/env node
/**
 * 0.8.363: give every campaign-table token a boolean `hidden`.
 *
 * From 0.8.363 a hidden creature's token is refused to players by the Firestore rules, and a player's table asks only
 * for tokens with `hidden == false` (plus their own). A token written by an older version has no `hidden` field at
 * all, so that query does not return it: until a DM's tab on the new version opens the table (it fills the field in),
 * the players of that campaign would see an empty map. In a play-by-post game the players often open the table before
 * the DM does. This fills the field for every existing token, once, at release time.
 *
 * It writes ONLY `hidden: false`, ONLY on documents at campaigns/{id}/session/current/tokens/{tokenId} that have no
 * boolean `hidden` — a token already hidden (true) or shown (false) is not touched, and nothing else on the document
 * changes. Running it again changes nothing.
 *
 * Usage:
 *   node scripts/backfill-token-hidden-1205.mjs            # DRY RUN: counts only
 *   node scripts/backfill-token-hidden-1205.mjs --apply    # write
 * Auth: ADC / service account (same as the other admin scripts).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('backfill-token-hidden-1205');
const APPLY = process.argv.includes('--apply');

const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();

/** Only the campaign table's tokens — other collections are also called `tokens` (push tokens, for one). */
const TABLE_TOKEN = /^campaigns\/[^/]+\/session\/current\/tokens\/[^/]+$/;

const snap = await db.collectionGroup('tokens').get();
let table = 0, already = 0, campaigns = new Set();
const missing = [];
for (const doc of snap.docs) {
  if (!TABLE_TOKEN.test(doc.ref.path)) continue;
  table++;
  if (typeof doc.get('hidden') === 'boolean') { already++; continue; }
  missing.push(doc.ref);
  campaigns.add(doc.ref.path.split('/')[1]);
}
console.log(`[token-hidden] ${snap.size} document(s) in collections named "tokens"; ${table} are campaign-table tokens`);
console.log(`[token-hidden] ${already} already have a boolean hidden; ${missing.length} need it, across ${campaigns.size} campaign(s)`);

if (!APPLY) {
  console.log('[token-hidden] DRY RUN — nothing written. Re-run with --apply to write hidden:false on those documents.');
  process.exit(0);
}

let written = 0;
for (let i = 0; i < missing.length; i += 400) {
  const batch = db.batch();
  // update(), not set(): a token deleted since the read is left deleted rather than re-created as a stub.
  for (const ref of missing.slice(i, i + 400)) batch.update(ref, { hidden: false });
  try {
    await batch.commit();
    written += Math.min(400, missing.length - i);
  } catch (err) {
    // One deleted token fails its whole batch: fall back to one at a time for this slice.
    for (const ref of missing.slice(i, i + 400)) {
      try { await ref.update({ hidden: false }); written++; } catch (e) { console.warn('[token-hidden] skipped', ref.path, e?.code ?? e?.message); }
    }
  }
}
console.log(`[token-hidden] wrote hidden:false on ${written} of ${missing.length} token(s).`);
