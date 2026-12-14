/**
 * Step 9 of plans/messaging/MESSAGING-PLAN.md: move the old "private" channels out of the shared, members-
 * readable campaign collections into campaign conversations.
 *
 *   (a) VTT whispers in campaigns/{cid}/log ("[Whisper to NAME] text") → the direct conversation between the
 *       sender and the resolved recipient (member usernames, then their characters' full and first names).
 *       Unresolvable, ambiguous or self-targeted → a group "Whispers to NAME (old chat)" whose only
 *       participant is the sender.
 *   (b) DM /note lines (type 'note', actorName 'DM') → the DM team conversation ('dmteam').
 *   (c) Private dice (campaigns/{cid}/dice, isPrivate true) → a roll message in the roller's direct
 *       conversation with the owner, or in 'dmteam' when the roller is on the DM team.
 *   (d) The 'dmteam' conversation is backfilled for every campaign that has none.
 * Proving Grounds runs (kind 'proving') are skipped (D6).
 *
 * Moved messages keep the original timestamp and sender, carry `legacy: true` (the onThreadMessageCreated
 * trigger then raises no unread count, no mention and no bell), and use deterministic ids
 * (legacy-log-<logId>, legacy-dice-<diceId>) so a re-run never duplicates. The original log/dice doc is deleted
 * only after its message is written.
 *
 * Usage:
 *   node scripts/migrate-legacy-private-chat.mjs                   dry run (strictly read-only), all campaigns
 *   node scripts/migrate-legacy-private-chat.mjs --campaign <id>   limit to one campaign
 *   node scripts/migrate-legacy-private-chat.mjs --apply           write
 *   --json         also print one machine-readable line: MIGRATION_JSON {...}
 *   --project <id> project id (default FIREBASE_PROJECT_ID from the environment, else GCLOUD_PROJECT with the emulator,
 *                  else FIREBASE_PROJECT_ID from the site settings, scripts/lib/site-settings.mjs; with none it stops)
 *   --pause-ms <n> pause between write chunks (default 250) so the per-message triggers don't pile up
 * Auth: ADC / service account (same as the other admin scripts). With FIRESTORE_EMULATOR_HOST set it runs
 * against the emulator (no credentials needed).
 *
 * Never prints message text: counts only.
 */
import admin from 'firebase-admin';
import { requireProjectId } from './lib/site-settings.mjs';
import { planLegacyMigration, threadPath, messagePath } from '../functions/messagingCore.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};

const APPLY = flag('--apply');
const JSON_OUT = flag('--json');
const ONLY = option('--campaign');
const PAUSE_MS = Math.max(0, Number(option('--pause-ms') ?? 250) || 0);
const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT_ID = option('--project') || process.env.FIREBASE_PROJECT_ID
  || (EMULATOR ? process.env.GCLOUD_PROJECT : null) || requireProjectId('migrate-legacy-private-chat');
const CHUNK = 100;

function initAdmin() {
  if (EMULATOR) {
    admin.initializeApp({ projectId: PROJECT_ID });
  } else {
    const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
    else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  }
  return admin.firestore();
}

const db = initAdmin();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ALREADY_EXISTS = 6;

async function listCampaigns() {
  if (ONLY) {
    const snap = await db.collection('campaigns').doc(ONLY).get();
    return snap.exists ? [{ id: snap.id, data: snap.data() }] : [];
  }
  const snap = await db.collection('campaigns').get();
  return snap.docs.map(d => ({ id: d.id, data: d.data() }));
}

/** The old whispers (a range on `message`) and every `note` line; the planner keeps only DM /note lines. */
async function readLegacyLog(cid) {
  const log = db.collection(`campaigns/${cid}/log`);
  const [whispers, notes] = await Promise.all([
    log.where('message', '>=', '[Whisper to ').where('message', '<', '[Whisper to ').get(),
    log.where('type', '==', 'note').get(),
  ]);
  const seen = new Map();
  for (const d of [...whispers.docs, ...notes.docs]) seen.set(d.id, { id: d.id, data: d.data() });
  return [...seen.values()];
}

/** uid → the names of the characters on their member row (for resolving `/w <character name>`). */
async function readCharacterNames(members) {
  const out = {};
  const refs = [];
  const owner = new Map();
  for (const [uid, row] of Object.entries(members)) {
    out[uid] = [];
    for (const id of Array.isArray(row?.characterIds) ? row.characterIds : []) {
      if (typeof id !== 'string' || !id) continue;
      refs.push(db.collection('characters').doc(id));
      owner.set(id, uid);
    }
  }
  for (let i = 0; i < refs.length; i += 100) {
    const snaps = await db.getAll(...refs.slice(i, i + 100));
    for (const s of snaps) {
      const name = s.exists ? s.get('name') : null;
      if (typeof name === 'string' && name.trim()) out[owner.get(s.id)].push(name);
    }
  }
  return out;
}

async function planCampaign({ id: cid, data: campaign }) {
  if (campaign.kind === 'proving') return { cid, campaign, plan: { skip: 'proving', counts: null } };
  const [membersSnap, logEntries, diceSnap, threadsSnap] = await Promise.all([
    db.collection(`campaigns/${cid}/members`).get(),
    readLegacyLog(cid),
    db.collection(`campaigns/${cid}/dice`).where('isPrivate', '==', true).get(),
    db.collection(`campaigns/${cid}/threads`).select().get(),
  ]);
  const members = {};
  for (const d of membersSnap.docs) members[d.id] = d.data();
  const hasWhispers = logEntries.some(e => typeof e.data?.message === 'string' && e.data.message.startsWith('[Whisper to '));
  const characterNames = hasWhispers ? await readCharacterNames(members) : {};
  const plan = planLegacyMigration({
    cid, campaign, members, characterNames, logEntries,
    diceDocs: diceSnap.docs.map(d => ({ id: d.id, data: d.data() })),
    existingThreadIds: threadsSnap.docs.map(d => d.id),
    now: new Date(),
  });
  return { cid, campaign, plan };
}

async function applyPlan(cid, plan) {
  // 1. conversations first, so each moved message's trigger finds its thread
  let created = 0;
  for (const t of plan.threadCreates) {
    try {
      await db.doc(threadPath(cid, t.tid)).create(t.data);
      created++;
    } catch (e) {
      if (e?.code !== ALREADY_EXISTS) throw e;
    }
  }
  // 2. messages in chunks; each chunk's originals are deleted only after its messages are committed
  let moved = 0;
  for (let i = 0; i < plan.messages.length; i += CHUNK) {
    const chunk = plan.messages.slice(i, i + CHUNK);
    const writes = db.batch();
    for (const m of chunk) writes.set(db.doc(messagePath(cid, m.tid, m.id)), m.data);
    await writes.commit();
    const deletes = db.batch();
    for (const m of chunk) deletes.delete(db.doc(`campaigns/${cid}/${m.source === 'dice' ? 'dice' : 'log'}/${m.sourceId}`));
    await deletes.commit();
    moved += chunk.length;
    if (PAUSE_MS && i + CHUNK < plan.messages.length) await sleep(PAUSE_MS);
  }
  return { created, moved };
}

const fmt = (c) =>
  `whispers ${c.whispersResolved} resolved / ${c.whispersUnresolved} unresolved · notes ${c.notes} · `
  + `private rolls ${c.rollsDmTeam} DM team / ${c.rollsPlayer} player · dmteam backfill ${c.dmteamBackfill} · `
  + `new conversations ${c.threadsCreated}${c.skipped ? ` · skipped ${c.skipped}` : ''}`;

console.log(`Legacy private chat migration: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (read-only, nothing written)'} · project ${PROJECT_ID}${EMULATOR ? ` · emulator ${process.env.FIRESTORE_EMULATOR_HOST}` : ''}${ONLY ? ` · campaign ${ONLY}` : ''}`);

const campaigns = await listCampaigns();
if (ONLY && campaigns.length === 0) console.log(`campaign ${ONLY} not found`);
const totals = {
  campaigns: 0, proving: 0, withWork: 0,
  whispersResolved: 0, whispersUnresolved: 0, notes: 0, rollsDmTeam: 0, rollsPlayer: 0,
  dmteamBackfill: 0, threadsCreated: 0, skipped: 0, messages: 0,
};
const perCampaign = [];
for (const c of campaigns) {
  const { cid, campaign, plan } = await planCampaign(c);
  totals.campaigns++;
  if (plan.skip === 'proving') { totals.proving++; continue; }
  const counts = plan.counts;
  for (const k of Object.keys(counts)) totals[k] += counts[k];
  totals.messages += plan.messages.length;
  const work = plan.messages.length + plan.threadCreates.length;
  if (work > 0) totals.withWork++;
  const row = { campaignId: cid, name: String(campaign.name ?? ''), messages: plan.messages.length, ...counts };
  if (work > 0 || ONLY) console.log(`campaign ${cid} "${String(campaign.name ?? '').slice(0, 60)}": ${fmt(counts)}`);
  if (APPLY && work > 0) {
    const { created, moved } = await applyPlan(cid, plan);
    row.applied = { conversationsCreated: created, messagesMoved: moved };
    console.log(`  applied: ${created} conversation(s) created, ${moved} message(s) moved, ${moved} original(s) deleted`);
  }
  perCampaign.push(row);
}

console.log(`\nTOTAL · ${totals.campaigns} campaign(s) read, ${totals.proving} Proving Grounds run(s) skipped, ${totals.withWork} with something to move`);
console.log(`TOTAL · ${fmt(totals)} · ${totals.messages} message(s)`);
if (!APPLY) console.log('Dry run: nothing was written. Re-run with --apply to move them.');
if (JSON_OUT) console.log(`MIGRATION_JSON ${JSON.stringify({ apply: APPLY, totals, campaigns: perCampaign })}`);
process.exit(0);
