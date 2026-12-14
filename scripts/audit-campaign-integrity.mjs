#!/usr/bin/env node
/**
 * READ-ONLY audit: campaigns whose owner and roster do not line up, and invite codes that do not belong to the
 * campaign they name. Writes nothing.
 *
 * A campaign is sound when its owner (dmUid) is in memberUids and has a members/{dmUid} row with role 'dm', and every
 * uid in memberUids has a member row. An invite code document is sound when the campaign it names exists, it was
 * created by that campaign's owner, and it is the code the campaign currently shows (campaign.inviteCode). Campaigns
 * made before the rules required "creator = owner = only member" could break these; this lists any that do.
 *
 * Prints counts and document ids only — never names, emails, campaign titles or any other content.
 *
 * Usage:
 *   node scripts/audit-campaign-integrity.mjs              # all campaigns (real ones and Proving Grounds runs)
 *   node scripts/audit-campaign-integrity.mjs --only-real  # skip Proving Grounds runs (kind 'proving')
 *   node scripts/audit-campaign-integrity.mjs --max 50     # list at most 50 ids per finding (default 200)
 * Auth: ADC / service account (same as the other admin scripts).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('audit-campaign-integrity');
const ONLY_REAL = process.argv.includes('--only-real');
const mi = process.argv.indexOf('--max');
const MAX_LIST = mi >= 0 ? Math.max(1, Number.parseInt(process.argv[mi + 1] ?? '', 10) || 200) : 200;

const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();

/** Only campaign member rows — other collections may also be called `members`. */
const MEMBER_ROW = /^campaigns\/[^/]+\/members\/[^/]+$/;

// ── Read ──────────────────────────────────────────────────────────────────────────────────
const campaignsSnap = await db.collection('campaigns').select('dmUid', 'memberUids', 'inviteCode', 'kind').get();
const campaigns = new Map();
for (const d of campaignsSnap.docs) {
  campaigns.set(d.id, {
    dmUid: d.get('dmUid'),
    memberUids: d.get('memberUids'),
    inviteCode: d.get('inviteCode'),
    run: d.get('kind') === 'proving',
  });
}

/** campaignId -> Map(uid -> role) */
const rows = new Map();
const rowsSnap = await db.collectionGroup('members').select('role').get();
for (const d of rowsSnap.docs) {
  if (!MEMBER_ROW.test(d.ref.path)) continue;
  const [, cid, , uid] = d.ref.path.split('/');
  if (!rows.has(cid)) rows.set(cid, new Map());
  rows.get(cid).set(uid, d.get('role') ?? null);
}

const codesSnap = await db.collection('inviteCodes').select('campaignId', 'createdBy').get();

// ── Check ─────────────────────────────────────────────────────────────────────────────────
const findings = {
  campaignOwnerMissing: [],         // dmUid absent or not a string
  campaignMemberUidsNotList: [],
  campaignOwnerNotInMemberUids: [],
  campaignOwnerNoDmRow: [],         // no members/{dmUid} row with role 'dm'
  campaignMemberWithoutRow: [],     // "<campaignId> <uid>" pairs
  codeCampaignMissing: [],
  codeNotByCampaignOwner: [],
  codeNotCampaignsCurrent: [],
};
let checkedCampaigns = 0;
for (const [cid, c] of campaigns) {
  if (ONLY_REAL && c.run) continue;
  checkedCampaigns++;
  const roleOf = rows.get(cid) ?? new Map();
  if (typeof c.dmUid !== 'string' || !c.dmUid) findings.campaignOwnerMissing.push(cid);
  if (!Array.isArray(c.memberUids)) { findings.campaignMemberUidsNotList.push(cid); continue; }
  if (typeof c.dmUid === 'string' && c.dmUid) {
    if (!c.memberUids.includes(c.dmUid)) findings.campaignOwnerNotInMemberUids.push(cid);
    if (roleOf.get(c.dmUid) !== 'dm') findings.campaignOwnerNoDmRow.push(cid);
  }
  for (const uid of new Set(c.memberUids)) {
    if (typeof uid !== 'string' || !roleOf.has(uid)) findings.campaignMemberWithoutRow.push(`${cid} ${typeof uid === 'string' ? uid : '(not a string)'}`);
  }
}
let checkedCodes = 0;
for (const d of codesSnap.docs) {
  const cid = d.get('campaignId');
  const c = typeof cid === 'string' ? campaigns.get(cid) : undefined;
  if (ONLY_REAL && c?.run) continue;
  checkedCodes++;
  if (!c) { findings.codeCampaignMissing.push(d.id); continue; }
  if (d.get('createdBy') !== c.dmUid) findings.codeNotByCampaignOwner.push(d.id);
  if (c.inviteCode !== d.id) findings.codeNotCampaignsCurrent.push(d.id);
}

// ── Report (ids and counts only) ──────────────────────────────────────────────────────────
const LABELS = {
  campaignOwnerMissing: 'campaigns with no owner (dmUid missing)',
  campaignMemberUidsNotList: 'campaigns whose memberUids is not a list',
  campaignOwnerNotInMemberUids: 'campaigns whose owner is not in memberUids',
  campaignOwnerNoDmRow: 'campaigns with no members/{dmUid} row with role \'dm\'',
  campaignMemberWithoutRow: 'memberUids entries with no member row (campaignId uid)',
  codeCampaignMissing: 'invite codes whose campaign does not exist',
  codeNotByCampaignOwner: 'invite codes not created by their campaign\'s owner',
  codeNotCampaignsCurrent: 'invite codes that are not their campaign\'s current code',
};
console.log(`[campaign-integrity] project ${PROJECT_ID}${ONLY_REAL ? ' (real campaigns only)' : ''}: ${checkedCampaigns} campaign(s), ${checkedCodes} invite code(s) checked`);
for (const [key, list] of Object.entries(findings)) {
  console.log(`\n${LABELS[key]}: ${list.length}`);
  for (const id of list.slice(0, MAX_LIST)) console.log(`  ${id}`);
  if (list.length > MAX_LIST) console.log(`  … and ${list.length - MAX_LIST} more`);
}
const serious = findings.campaignOwnerMissing.length + findings.campaignMemberUidsNotList.length
  + findings.campaignOwnerNotInMemberUids.length + findings.campaignOwnerNoDmRow.length + findings.codeNotByCampaignOwner.length;
console.log(`\n[campaign-integrity] ${serious} owner/roster or code-ownership finding(s); read-only, nothing was changed.`);
process.exit(0);
