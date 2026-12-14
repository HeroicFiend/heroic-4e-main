#!/usr/bin/env node
/**
 * pn-card-tally-1105.mjs — PLAYABLE-NOTES-PLAN Phase 2 item 2 (built in 0.8.351, lane O-FLOW-UX; decision 23):
 * "an aggregate count of card ids across saved characters (counts only — no names, no content, nothing stored beyond
 * the tally)". READ-ONLY (ADC, firebase-admin; no write anywhere in this file).
 *
 * What it reads: the `characters` collection's documents, one page at a time (`--page`, default 300), selecting only
 * `payload.selectedPowers`, `payload.selectedFeats`, `payload.selectedEquipment` and the four element-id fields. Each
 * document goes through `cardIdsOf` (pn-card-tally-lib-1105.mjs) and only the element ids it returns are counted. No
 * character id, character name, owner or any other field is kept, printed or written.
 * What it writes: the ranked tally (ids, the card's compendium name when its row carries one, and how many characters
 * carry it) to `--out` (default .local/probe-out/pn-card-tally-<date>.json, git-ignored) and a short summary to stdout.
 *
 * The plan lists this as needing the maintainer's explicit OK before it reads real users' characters (earlier reads of real
 * users' characters were declined). So a run over the collection needs `--confirm`; without it the script only runs on
 * the ids given with `--only` (the QA tester's own characters, for checking the reader).
 *
 *   node scripts/pn-card-tally-1105.mjs --only <charId>          # one QA character, printed
 *   node scripts/pn-card-tally-1105.mjs --confirm [--since 2026-09-01] [--top 200] [--min 3] [--out file]
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import fs from 'node:fs';
import path from 'node:path';
import { addToTally, rankTally } from './pn-card-tally-lib-1105.mjs';

const arg = (name, dflt = null) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : dflt; };
const has = (name) => process.argv.includes(`--${name}`);
const ONLY = arg('only');
const CONFIRM = has('confirm');
const PAGE = Number(arg('page', '300'));
const TOP = Number(arg('top', '200'));
const MIN = Number(arg('min', '1'));
const SINCE = arg('since');
const OUT = arg('out', `.local/probe-out/pn-card-tally-${new Date().toISOString().slice(0, 10)}.json`);
const FIELDS = ['payload.selectedPowers', 'payload.selectedFeats', 'payload.selectedEquipment', 'payload.classInternalId',
  'payload.raceInternalId', 'payload.paragonPathInternalId', 'payload.epicDestinyInternalId', 'updatedAt'];

if (!ONLY && !CONFIRM) {
  console.error('Refusing to read the characters collection without --confirm (the plan needs the maintainer\'s explicit OK). Use --only <charId> to check the reader on a QA character.');
  process.exit(2);
}

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: requireProjectId('pn-card-tally-1105') });
const db = admin.firestore();
const tally = {};

if (ONLY) {
  for (const id of ONLY.split(',')) {
    const d = await db.collection('characters').doc(id).get();
    if (!d.exists) { console.log(`${id}: not found`); continue; }
    addToTally(tally, d.data());
  }
} else {
  let q = db.collection('characters').select(...FIELDS).orderBy(admin.firestore.FieldPath.documentId()).limit(PAGE);
  let last = null;
  const since = SINCE ? new Date(SINCE) : null;
  for (;;) {
    const snap = await (last ? q.startAfter(last) : q).get();
    if (snap.empty) break;
    for (const d of snap.docs) {
      const data = d.data();
      if (since && !(data.updatedAt?.toDate?.() >= since)) continue;
      addToTally(tally, data);
    }
    last = snap.docs[snap.docs.length - 1];
    process.stderr.write(`\r${tally.characters ?? 0} characters counted`);
    if (snap.size < PAGE) break;
  }
  process.stderr.write('\n');
}

const ranked = rankTally(tally, { top: TOP, min: MIN });
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ made: new Date().toISOString(), scope: ONLY ? 'only' : SINCE ? `since ${SINCE}` : 'all', ...ranked }, null, 1));
console.log(`characters: ${ranked.characters}`);
for (const [kind, rows] of Object.entries(ranked.kinds)) {
  console.log(`${kind}: ${rows.length} ids; top: ${rows.slice(0, 5).map(r => `${r.name ?? r.id} ×${r.characters}`).join(', ')}`);
}
console.log(`written: ${OUT}`);
process.exit(0);
