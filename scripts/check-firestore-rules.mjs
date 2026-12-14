/**
 * Emulator check for the /characters/{charId} read rule.
 *
 * Run it:
 *   node -e "const c=require('./firebase.json');c.emulators={...(c.emulators||{}),firestore:{host:'127.0.0.1',port:8149},ui:{enabled:false}};require('fs').writeFileSync('firebase.emucheck.json',JSON.stringify(c))"
 *   FIRESTORE_EMULATOR_HOST=localhost:8149 firebase emulators:exec \
 *     --only firestore --project demo-lane6 --config firebase.emucheck.json \
 *     "node scripts/check-firestore-rules.mjs"
 *   rm firebase.emucheck.json firestore-debug.log
 *
 * Why it exists: the hidden-character rule first shipped as
 * `resource.data.hiddenInCampaigns is list ? … : …`. A MISSING map key
 * ERRORS in security rules rather than reading as absent, so that form
 * denied every co-member read of every EXISTING character — none of them
 * carry the field. The `.get('hiddenInCampaigns', [])` form below is the
 * one that behaves; this script is the difference, measured.
 *
 * It seeds through the emulator's `Bearer owner` bypass and then reads as
 * ordinary users, so it exercises the deployed rule text, not a mock.
 */
const HOST = process.env.FIRESTORE_EMULATOR_HOST || 'localhost:8080';
const PROJECT = 'demo-lane6';
const BASE = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** The emulator accepts an unsigned token; `owner` bypasses rules. */
const userToken = (uid) =>
  `${b64({ alg: 'none', type: 'JWT' })}.${b64({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT,
    sub: uid, user_id: uid, auth_time: 1, iat: 1, exp: 9999999999,
    firebase: { sign_in_provider: 'custom', identities: {} },
  })}.`;

async function seed(path, fields) {
  const r = await fetch(`${BASE}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
async function readAs(uid, path) {
  const r = await fetch(`${BASE}/${path}`, { headers: { Authorization: `Bearer ${userToken(uid)}` } });
  return r.status === 200 ? 'ALLOW' : `DENY(${r.status})`;
}
const S = (v) => ({ stringValue: v });
const L = (vals) => ({ arrayValue: { values: vals.map(S) } });
const M = (obj) => ({ mapValue: { fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, S(v)])) } });
const I = (n) => ({ integerValue: String(n) });
const T = (iso) => ({ timestampValue: iso });

// Batched writes, the way the client SDK sends them (documents:commit): one
// request, every write judged with getAfter() seeing the whole batch.
const DOC = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;
/** An update: `fields` written, `mask` (default: the field names) says which paths move — a masked path with
 *  no value is a DELETE of that field. `transforms` are server-side (REQUEST_TIME, increment). */
const upd = (path, fields, { mask = Object.keys(fields), transforms = [] } = {}) => ({
  update: { name: DOC(path), fields },
  updateMask: { fieldPaths: mask },
  ...(transforms.length ? { updateTransforms: transforms } : {}),
  currentDocument: { exists: true },
});
const del = (path) => ({ delete: DOC(path) });
const without = (list, ...ids) => list.filter(u => !ids.includes(u));
const serverTime = (field = 'updatedAt') => ({ fieldPath: field, setToServerValue: 'REQUEST_TIME' });
const inc = (field, n) => ({ fieldPath: field, increment: { integerValue: String(n) } });
async function commitAs(uid, writes) {
  const headers = { 'Content-Type': 'application/json' };
  if (uid) headers.Authorization = `Bearer ${userToken(uid)}`;
  const r = await fetch(`${BASE}:commit`, { method: 'POST', headers, body: JSON.stringify({ writes }) });
  return r.status === 200 ? 'ALLOW' : `DENY(${r.status})`;
}

// A campaign with a DM and a player, both members.
await seed('campaigns/camp1', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('C'), description: S(''),
  inviteCode: S('X'), memberUids: L(['dm', 'player', 'codm', 'player2']),
  // 0.8.315: the DM-written list. `owned` belongs to `player`, so the
  // character-side stamp can never be written for it — this list is the
  // only place that hiding exists.
  hiddenCharacterIds: L(['owned']),
  // "Played by" hand-overs (charId → uid), for the co-DM clearing rows below.
  controlGrants: { mapValue: { fields: { granted: S('player2'), hero: S('player') } } },
  // Members' campaign lists order by this; the co-DM rows below must not move it anywhere but "now".
  updatedAt: T('2026-09-01T00:00:00Z'),
});
// Every linked character sits on its OWNER's member row — that is where each
// sharing path puts it, and since 0.8.317 round 2 the campaign link asks for it.
await seed('campaigns/camp1/members/dm', { role: S('dm'), username: S('DM'), characterIds: L(['npc', 'hero', 'other', 'twoCamps', 'fourth', 'granted']) });
await seed('campaigns/camp1/members/player', { role: S('player'), username: S('P'), characterIds: L(['owned']) });
await seed('campaigns/camp1/members/codm', { role: S('co-dm'), username: S('Co'), characterIds: L([]) });
await seed('campaigns/camp1/members/player2', { role: S('player'), username: S('P2'), characterIds: L([]) });

// 1. An EXISTING character: no hiddenInCampaigns key at all. This is every
//    character in the corpus today.
await seed('characters/hero', {
  ownerUid: S('dm'), name: S('Hero'), visibility: S('campaign'), campaignIds: L(['camp1']),
});
// 2. A hidden one: the DM's private NPC.
await seed('characters/npc', {
  ownerUid: S('dm'), name: S('Secret NPC'), visibility: S('campaign'),
  campaignIds: L(['camp1']), hiddenInCampaigns: L(['camp1']),
});
// 3. Hidden in a DIFFERENT campaign — still readable through camp1.
await seed('characters/other', {
  ownerUid: S('dm'), name: S('Elsewhere'), visibility: S('campaign'),
  campaignIds: L(['camp1']), hiddenInCampaigns: L(['camp999']),
});
// 4. A character the DM does NOT own, hidden by the DM. Nothing is stamped
//    on the character — the owner-only write could never have happened —
//    so the campaign doc's hiddenCharacterIds is the whole of the marker.
await seed('characters/owned', {
  ownerUid: S('player'), name: S("Player's own"), visibility: S('campaign'),
  campaignIds: L(['camp1']),
});
// 5. A second campaign the reader is NOT in, listed first, so the unrolled
//    campaignIds walk has to get past a campaign that grants nothing.
await seed('campaigns/camp2', {
  dmUid: S('stranger'), dmUsername: S('S'), name: S('C2'), description: S(''),
  inviteCode: S('Y'), memberUids: L(['stranger']),
});
await seed('characters/twoCamps', {
  ownerUid: S('dm'), name: S('Two camps'), visibility: S('campaign'),
  campaignIds: L(['camp2', 'camp1']),
});

// 6. FOUR linked campaigns with the granting one LAST. Three unrolled arms
//    denied this once a hidden campaign started burning a slot.
await seed('campaigns/campA', {
  dmUid: S('stranger'), dmUsername: S('S'), name: S('A'), description: S(''),
  inviteCode: S('A'), memberUids: L(['stranger']),
});
await seed('campaigns/campB', {
  dmUid: S('stranger'), dmUsername: S('S'), name: S('B'), description: S(''),
  inviteCode: S('B'), memberUids: L(['stranger']),
});
await seed('characters/fourth', {
  ownerUid: S('dm'), name: S('Fourth'), visibility: S('campaign'),
  campaignIds: L(['campA', 'campB', 'camp2', 'camp1']),
});
// 7. Private characters with and without a `sharedWith` key, reachable by NO
//    other arm: the direct `resource.data.sharedWith` read ERRORED on the
//    first one, and an error denies the whole request.
await seed('characters/noShared', {
  ownerUid: S('dm'), name: S('No shared list'), visibility: S('private'),
  campaignIds: L([]),
});
await seed('characters/shared', {
  ownerUid: S('dm'), name: S('Shared'), visibility: S('private'),
  campaignIds: L([]), sharedWith: L(['player2']),
});
// 8. 0.8.317 round 2 — "Remove from campaign": the DM or a co-DM took it off
//    its owner's row, and the owner-only campaignIds stamp is still there
//    (the owner has not opened the dashboard since).
await seed('characters/removed', {
  ownerUid: S('player'), name: S('Taken off the table'), visibility: S('campaign'),
  campaignIds: L(['camp1']),
});
// 9. The DM's own character, handed to player2 ("Played by") — on the DM's row.
await seed('characters/granted', {
  ownerUid: S('dm'), name: S('Handed over'), visibility: S('campaign'),
  campaignIds: L(['camp1']),
});
// 10. Homebrew packs and the readers' own subscription lists, for the
//     subscriber-count rows (the count may only move WITH the list).
await seed('homebrewPacks/pub', {
  ownerUid: S('author'), name: S('Public pack'), visibility: S('public'),
  sharedWith: L([]), subscriberCount: I(3),
});
await seed('homebrewPacks/priv', {
  ownerUid: S('author'), name: S('Private pack'), visibility: S('private'),
  sharedWith: L(['player']), subscriberCount: I(0),
});
await seed('homebrewPacks/zero', {
  ownerUid: S('author'), name: S('Nobody counted yet'), visibility: S('public'),
  sharedWith: L([]), subscriberCount: I(0),
});
await seed('users/player2', { username: S('p2'), subscribedPackIds: L(['zero']) });
await seed('users/player', { username: S('p'), subscribedPackIds: L([]) });
// player2's subscriber document on 'zero' — while zero's count sits at 0 (drift),
// so the -1 that goes with deleting it would take the count below zero.
await seed('homebrewPacks/zero/subscribers/player2', { uid: S('player2') });
// 11. The reviewer's budget case for the (reverted) owner's-row read: links
//     s1, s2 (the character is on no row there — stale), x1 (the reader is
//     not in it) and camp1. Under the kept rule s1 grants at its first two reads.
for (const cid of ['s1', 's2', 's3']) {
  await seed(`campaigns/${cid}`, {
    dmUid: S('dm'), dmUsername: S('DM'), name: S(cid), description: S(''),
    inviteCode: S(cid), memberUids: L(['dm', 'player2']),
  });
  await seed(`campaigns/${cid}/members/dm`, { role: S('dm'), username: S('DM'), characterIds: L([]) });
  await seed(`campaigns/${cid}/members/player2`, { role: S('player'), username: S('P2'), characterIds: L([]) });
}
await seed('campaigns/x1', {
  dmUid: S('stranger'), dmUsername: S('S'), name: S('X1'), description: S(''),
  inviteCode: S('X1'), memberUids: L(['stranger']),
});
await seed('characters/staleLinks', {
  ownerUid: S('dm'), name: S('Stale links'), visibility: S('campaign'), campaignIds: L(['s1', 's2', 'x1', 'camp1']),
});
await seed('characters/staleLinks3', {
  ownerUid: S('dm'), name: S('Stale links 3'), visibility: S('campaign'), campaignIds: L(['s1', 's2', 's3', 'camp1']),
});
// 12. A campaign to leave (0.8.317 round 2: "Leave Campaign" takes the leaver out of memberUids, and their
//     member row must be gone after the batch). lcodm is a co-DM; lghost is in memberUids with no row.
const LEAVE0 = ['dm', 'p1', 'p2', 'lcodm', 'lghost'];
await seed('campaigns/campLeave', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('Leave me'), description: S(''),
  inviteCode: S('LV'), memberUids: L(LEAVE0), updatedAt: T('2026-09-01T00:00:00Z'),
});
await seed('campaigns/campLeave/members/dm', { role: S('dm'), username: S('DM'), characterIds: L([]) });
await seed('campaigns/campLeave/members/p1', { role: S('player'), username: S('P1'), characterIds: L([]) });
await seed('campaigns/campLeave/members/p2', { role: S('player'), username: S('P2'), characterIds: L([]) });
await seed('campaigns/campLeave/members/lcodm', { role: S('co-dm'), username: S('LC'), characterIds: L([]) });
// 15. Member-row updates (0.8.317 round 2: roles and overrides are the owner's; a co-DM only takes character
//     ids off another member's row; a member writes their own characterIds).
await seed('campaigns/campRoles', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('Roles'), description: S(''), inviteCode: S('RL'),
  memberUids: L(['dm', 'qcodm', 'qcodm2', 'qp1', 'qp2']), updatedAt: T('2026-09-01T00:00:00Z'),
});
for (const [uid, role, chars] of [['dm', 'dm', ['npc1', 'npc2']], ['qcodm', 'co-dm', []], ['qcodm2', 'co-dm', []], ['qp1', 'player', ['c1', 'c2']], ['qp2', 'player', ['c3']]]) {
  await seed(`campaigns/campRoles/members/${uid}`, { role: S(role), username: S(uid), characterIds: L(chars) });
}
// 17. Member-row creates are the owner's (0.8.317 round 2). campCreate: a co-DM, a player, and 'cghost' listed
//     with no row; campNew: a fresh campaign whose owner has not seeded their own row yet.
await seed('campaigns/campCreate', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('Create'), description: S(''), inviteCode: S('CR'),
  memberUids: L(['dm', 'ccodm', 'cp1', 'cghost']), updatedAt: T('2026-09-01T00:00:00Z'),
});
for (const [uid, role] of [['dm', 'dm'], ['ccodm', 'co-dm'], ['cp1', 'player']]) {
  await seed(`campaigns/campCreate/members/${uid}`, { role: S(role), username: S(uid), characterIds: L([]) });
}
await seed('campaigns/campNew', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('New'), description: S(''), inviteCode: S('NW'),
  memberUids: L(['dm']), updatedAt: T('2026-09-01T00:00:00Z'),
});
// 18. A row left behind by an old kick: sp1 is out of memberUids but its row is still there.
await seed('campaigns/campStale', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('Stale'), description: S(''), inviteCode: S('ST'),
  memberUids: L(['dm']), updatedAt: T('2026-09-01T00:00:00Z'),
});
await seed('campaigns/campStale/members/dm', { role: S('dm'), username: S('DM'), characterIds: L([]) });
await seed('campaigns/campStale/members/sp1', { role: S('player'), username: S('SP1'), characterIds: L([]) });
// 16. A hidden list that already repeats an id (the co-DM clear keeps old repeats, refuses new ones).
await seed('campaigns/campHidden', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('Hidden'), description: S(''), inviteCode: S('HD'),
  memberUids: L(['dm', 'hcodm']), hiddenCharacterIds: L(['a', 'a', 'b']), updatedAt: T('2026-09-01T00:00:00Z'),
});
await seed('campaigns/campHidden/members/dm', { role: S('dm'), username: S('DM'), characterIds: L([]) });
await seed('campaigns/campHidden/members/hcodm', { role: S('co-dm'), username: S('HC'), characterIds: L([]) });
// 13. A campaign to kick from (0.8.317 round 2: a co-DM's kick takes the member
//     out of memberUids too). 'ghost' is a uid left in memberUids with no row —
//     what the old leave / co-DM kick left behind.
await seed('campaigns/campKick', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('Kick from me'), description: S(''), inviteCode: S('KK'),
  memberUids: L(['dm', 'kcodm', 'kcodm2', 'kp1', 'kp2', 'kp3', 'ghost']), updatedAt: T('2026-09-01T00:00:00Z'),
});
for (const [uid, role] of [['dm', 'dm'], ['kcodm', 'co-dm'], ['kcodm2', 'co-dm'], ['kp1', 'player'], ['kp2', 'player'], ['kp3', 'player']]) {
  await seed(`campaigns/campKick/members/${uid}`, { role: S(role), username: S(uid), characterIds: L([]) });
}
// 14. Member-row deletes (0.8.317 round 2: a co-DM deletes only a player's row).
//     rdm2 holds a 'dm' role without owning the campaign; rnorole's row has no role key.
const ROWS0 = ['dm', 'rcodm', 'rcodm2', 'rdm2', 'rp1', 'rp2', 'rp3', 'rp4', 'rnorole'];
await seed('campaigns/campRows', {
  dmUid: S('dm'), dmUsername: S('DM'), name: S('Rows'), description: S(''), inviteCode: S('RW'),
  memberUids: L(ROWS0), updatedAt: T('2026-09-01T00:00:00Z'),
});
for (const [uid, role] of [['dm', 'dm'], ['rcodm', 'co-dm'], ['rcodm2', 'co-dm'], ['rdm2', 'dm'], ['rp1', 'player'], ['rp2', 'player'], ['rp3', 'player'], ['rp4', 'player'], ['rnorole', null]]) {
  await seed(`campaigns/campRows/members/${uid}`, { ...(role ? { role: S(role) } : {}), username: S(uid), characterIds: L([]) });
}

const rows = [
  ['player reads a normal character (NO hiddenInCampaigns key)', await readAs('player', 'characters/hero'), 'ALLOW'],
  ['player reads the hidden NPC', await readAs('player', 'characters/npc'), 'DENY(403)'],
  ['player reads one hidden in another campaign', await readAs('player', 'characters/other'), 'ALLOW'],
  ['the owner/DM still reads the hidden NPC', await readAs('dm', 'characters/npc'), 'ALLOW'],
  ['a non-member reads a normal character', await readAs('stranger', 'characters/hero'), 'DENY(403)'],
  // 0.8.315 — the campaign-side list, for a character the DM does not own.
  ['another player reads a DM-hidden character the DM does not own', await readAs('player2', 'characters/owned'), 'DENY(403)'],
  ['its OWNER still reads their own hidden character', await readAs('player', 'characters/owned'), 'ALLOW'],
  ['the DM reads a hidden character they do not own', await readAs('dm', 'characters/owned'), 'ALLOW'],
  ['a co-DM reads the hidden NPC', await readAs('codm', 'characters/npc'), 'ALLOW'],
  ['a co-DM reads a hidden character the DM does not own', await readAs('codm', 'characters/owned'), 'ALLOW'],
  ['a plain player still reads a visible character', await readAs('player2', 'characters/hero'), 'ALLOW'],
  ['a second linked campaign the reader is not in does not block the first', await readAs('player', 'characters/twoCamps'), 'ALLOW'],
  // 0.8.315 fix round.
  ['the granting campaign sitting fourth still grants', await readAs('player', 'characters/fourth'), 'ALLOW'],
  ['a stranger still cannot read that one', await readAs('nobody', 'characters/fourth'), 'DENY(403)'],
  ['a private character with NO sharedWith key denies cleanly', await readAs('player2', 'characters/noShared'), 'DENY(403)'],
  ['its owner still reads it', await readAs('dm', 'characters/noShared'), 'ALLOW'],
  ['an explicit sharedWith entry still reads', await readAs('player2', 'characters/shared'), 'ALLOW'],
  ['somebody not on the sharedWith list does not', await readAs('player', 'characters/shared'), 'DENY(403)'],
  // 0.8.317 round 2: the read rule is UNCHANGED (an owner's-row test was
  // tried and reverted — it spent a third read per campaign and ran past the
  // ten-read limit). So this is the known gap: a removed character still
  // opens by its link for co-members until its owner opens the campaign and
  // their client clears the stamp.
  ['KNOWN GAP: a co-member still opens a removed character by its old link', await readAs('player2', 'characters/removed'), 'ALLOW'],
  ['its owner reads it', await readAs('player', 'characters/removed'), 'ALLOW'],
  ['the member a character was handed to ("Played by") reads it', await readAs('player2', 'characters/granted'), 'ALLOW'],
  // The reviewer's budget repro against the reverted rule (it refused both).
  ['links [s1, s2, x1, camp1] with s1/s2 stale still read', await readAs('player2', 'characters/staleLinks'), 'ALLOW'],
  ['links [s1, s2, s3, camp1] with three stale still read', await readAs('player2', 'characters/staleLinks3'), 'ALLOW'],
];
// 0.8.317: "Remove from campaign" on the DM's roster is a write of
// the OWNING member's characterIds by the DM or a co-DM. Runs after the reads
// above, since it edits the seeded rows.
async function patchCharacterIdsAs(uid, path, ids) {
  const r = await fetch(`${BASE}/${path}?updateMask.fieldPaths=characterIds`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${userToken(uid)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { characterIds: L(ids) } }),
  });
  return r.status === 200 ? 'ALLOW' : `DENY(${r.status})`;
}
rows.push(
  ["the DM takes a character off a player's row", await patchCharacterIdsAs('dm', 'campaigns/camp1/members/player', []), 'ALLOW'],
  ["a co-DM takes a character off a player's row", await patchCharacterIdsAs('codm', 'campaigns/camp1/members/player', []), 'ALLOW'],
  ["a plain player cannot edit another player's row", await patchCharacterIdsAs('player2', 'campaigns/camp1/members/player', ['x']), 'DENY(403)'],
  ['a player still edits their own row', await patchCharacterIdsAs('player', 'campaigns/camp1/members/player', ['owned']), 'ALLOW'],
  ['a stranger cannot edit a row', await patchCharacterIdsAs('stranger', 'campaigns/camp1/members/player', []), 'DENY(403)'],
);
// 0.8.317 round 2: a co-DM's removal clears the DM's markers on the campaign
// document (controlGrants, hiddenCharacterIds) — clearing only, with updatedAt
// set to the server's clock (serverTimestamp(), as the client sends it).
// Denials first: the clearing rows at the end change the seeded campaign.
const C1 = 'campaigns/camp1';
const clearAs = (uid, fields, opts = {}) => commitAs(uid, [upd(C1, fields, { transforms: [serverTime()], ...opts })]);
rows.push(
  ['a co-DM cannot hide a character', await clearAs('codm', { hiddenCharacterIds: L(['owned', 'hero']) }), 'DENY(403)'],
  ['a co-DM cannot pad the hidden list with a repeat', await clearAs('codm', { hiddenCharacterIds: L(['owned', 'owned']) }), 'DENY(403)'],
  ['a co-DM cannot hand a character over', await clearAs('codm', { controlGrants: M({ granted: 'player2', hero: 'player', npc: 'codm' }) }), 'DENY(403)'],
  ['a co-DM cannot change who plays a character', await clearAs('codm', { controlGrants: M({ granted: 'codm', hero: 'player' }) }), 'DENY(403)'],
  ['a co-DM clearing a grant cannot rename the campaign with it', await clearAs('codm', { controlGrants: M({ hero: 'player' }), name: S('Mine now') }), 'DENY(403)'],
  ['a co-DM clearing a grant must stamp updatedAt', await commitAs('codm', [upd(C1, { controlGrants: M({ hero: 'player' }) })]), 'DENY(403)'],
  ['a co-DM cannot delete updatedAt', await commitAs('codm', [upd(C1, { controlGrants: M({ hero: 'player' }) }, { mask: ['controlGrants', 'updatedAt'] })]), 'DENY(403)'],
  ['a co-DM cannot back-date updatedAt', await commitAs('codm', [upd(C1, { controlGrants: M({ hero: 'player' }), updatedAt: T('2020-01-01T00:00:00Z') })]), 'DENY(403)'],
  ['a plain player cannot clear a grant', await clearAs('player2', { controlGrants: M({ hero: 'player' }) }), 'DENY(403)'],
  ['a stranger cannot clear a hidden flag', await clearAs('stranger', { hiddenCharacterIds: L([]) }), 'DENY(403)'],
  ['a co-DM clears a "Played by" hand-over', await clearAs('codm', { controlGrants: M({ hero: 'player' }) }), 'ALLOW'],
  ['a co-DM clears a hidden flag', await clearAs('codm', { hiddenCharacterIds: L([]) }), 'ALLOW'],
  ['the DM still edits the campaign freely', await commitAs('dm', [upd(C1, { name: S('Renamed') })]), 'ALLOW'],
);
// The hidden list after a co-DM's clear is the list before it minus every copy
// of the cleared ids: old repeats stay, new ones are refused. campHidden starts
// at ['a', 'a', 'b'].
const CH = 'campaigns/campHidden';
const hiddenAs = (uid, ids) => commitAs(uid, [upd(CH, { hiddenCharacterIds: L(ids) }, { transforms: [serverTime()] })]);
rows.push(
  ['a co-DM cannot add a NEW repeat to a list that already repeats', await hiddenAs('hcodm', ['a', 'a', 'a', 'b']), 'DENY(403)'],
  ['nor move a repeat onto another id', await hiddenAs('hcodm', ['a', 'b', 'b']), 'DENY(403)'],
  ['a co-DM clears an id from a list that already repeats another (the old repeat stays)', await hiddenAs('hcodm', ['a', 'a']), 'ALLOW'],
  ['and clears the repeated id, every copy (as arrayRemove does)', await hiddenAs('hcodm', []), 'ALLOW'],
);
// 0.8.317 round 2: the subscriber count follows ONE document per subscriber,
// homebrewPacks/{pack}/subscribers/{uid}: created (+1) or deleted (-1) by that
// uid only, in the same batch as the count; the reader's list stays in
// users/{uid}. player2 starts subscribed to 'zero' (list and document) while
// zero's count has drifted to 0.
const listOf = (uid, ids) => upd(`users/${uid}`, { subscribedPackIds: L(ids) });
const count = (pack, n) => upd(`homebrewPacks/${pack}`, {}, { mask: [], transforms: [inc('subscriberCount', n)] });
// As the client's batch.set: a full write (create when absent), createdAt from the server clock.
const subSet = (pack, uid) => ({ update: { name: DOC(`homebrewPacks/${pack}/subscribers/${uid}`), fields: { uid: S(uid) } }, updateTransforms: [serverTime('createdAt')] });
const subDel = (pack, uid) => del(`homebrewPacks/${pack}/subscribers/${uid}`);
rows.push(
  ['the count alone does not move', await commitAs('player2', [count('pub', 1)]), 'DENY(403)'],
  ['signed out, it does not move', await commitAs(null, [count('pub', 1)]), 'DENY(403)'],
  ['a list toggle with a +1 no longer moves it (the old farm)', await commitAs('player2', [listOf('player2', ['zero', 'pub']), count('pub', 1)]), 'DENY(403)'],
  ['a subscriber document cannot appear without the +1', await commitAs('player2', [subSet('pub', 'player2')]), 'DENY(403)'],
  ['subscribing moves it by one, not two', await commitAs('player2', [listOf('player2', ['zero', 'pub']), subSet('pub', 'player2'), count('pub', 2)]), 'DENY(403)'],
  ['a private pack the reader cannot read stays shut', await commitAs('player2', [listOf('player2', ['zero', 'priv']), subSet('priv', 'player2'), count('priv', 1)]), 'DENY(403)'],
  ['nobody writes a subscriber document for somebody else', await commitAs('player', [subSet('pub', 'player2'), count('pub', 1)]), 'DENY(403)'],
  ['never below zero', await commitAs('player2', [listOf('player2', []), subDel('zero', 'player2'), count('zero', -1)]), 'DENY(403)'],
  ['subscribing (list + subscriber document + count +1) moves it', await commitAs('player2', [listOf('player2', ['zero', 'pub']), subSet('pub', 'player2'), count('pub', 1)]), 'ALLOW'],
  ['one reader counts once: no second +1 while the document is there', await commitAs('player2', [subSet('pub', 'player2'), count('pub', 1)]), 'DENY(403)'],
  ['the list can be toggled off on its own', await commitAs('player2', [listOf('player2', ['zero'])]), 'ALLOW'],
  ['but toggling it back on does not count again', await commitAs('player2', [listOf('player2', ['zero', 'pub']), count('pub', 1)]), 'DENY(403)'],
  ['the subscriber document cannot go without the -1', await commitAs('player2', [subDel('pub', 'player2')]), 'DENY(403)'],
  ["deleting somebody else's subscriber document is refused", await commitAs('player', [subDel('pub', 'player2'), count('pub', -1)]), 'DENY(403)'],
  ['a -1 without the document going does not move it', await commitAs('player2', [count('pub', -1)]), 'DENY(403)'],
  ['unsubscribing (list − pack, document deleted, count −1) moves it', await commitAs('player2', [listOf('player2', ['zero']), subDel('pub', 'player2'), count('pub', -1)]), 'ALLOW'],
  ['a sharedWith reader subscribes to a private pack', await commitAs('player', [listOf('player', ['priv']), subSet('priv', 'player'), count('priv', 1)]), 'ALLOW'],
  ['the list alone still lands (older rules: the count stays behind)', await commitAs('player2', [listOf('player2', ['zero', 'pub'])]), 'ALLOW'],
);
// 0.8.317 round 2: leaving. A member removes exactly their own uid from
// memberUids with a server-clock updatedAt, and their own member row must be
// gone after the batch — the client deletes it in the same batch.
const CL = 'campaigns/campLeave';
const membersOf = (uids, opts = {}) => upd(CL, { memberUids: L(uids) }, { transforms: [serverTime()], ...opts });
const rowGone = (uid) => del(`${CL}/members/${uid}`);
rows.push(
  ['a player cannot remove somebody else', await commitAs('p1', [membersOf(without(LEAVE0, 'p2'))]), 'DENY(403)'],
  ['a player cannot add somebody', await commitAs('p1', [membersOf([...LEAVE0, 'intruder'])]), 'DENY(403)'],
  ['a player cannot reorder the rest while leaving', await commitAs('p1', [membersOf(without(LEAVE0, 'p1').reverse()), rowGone('p1')]), 'DENY(403)'],
  ['leaving touches nothing else', await commitAs('p1', [upd(CL, { memberUids: L(without(LEAVE0, 'p1')), name: S('Mine') }, { transforms: [serverTime()] }), rowGone('p1')]), 'DENY(403)'],
  ['leaving stamps updatedAt with the server clock', await commitAs('p1', [upd(CL, { memberUids: L(without(LEAVE0, 'p1')) }), rowGone('p1')]), 'DENY(403)'],
  ['nor back-dates it', await commitAs('p1', [upd(CL, { memberUids: L(without(LEAVE0, 'p1')), updatedAt: T('2020-01-01T00:00:00Z') }), rowGone('p1')]), 'DENY(403)'],
  ['a non-member cannot write it at all', await commitAs('outsider', [membersOf(LEAVE0)]), 'DENY(403)'],
  ['leaving must take your own row with it', await commitAs('p2', [membersOf(without(LEAVE0, 'p2'))]), 'DENY(403)'],
  ['a co-DM cannot step out of memberUids and keep their co-dm row', await commitAs('lcodm', [membersOf(without(LEAVE0, 'lcodm'))]), 'DENY(403)'],
  ['p1 leaves: out of memberUids and their own row gone, in one batch', await commitAs('p1', [membersOf(without(LEAVE0, 'p1')), rowGone('p1')]), 'ALLOW'],
  ['and can no longer read the campaign', await readAs('p1', CL), 'DENY(403)'],
  ['p2 still reads it', await readAs('p2', CL), 'ALLOW'],
  ['a co-DM leaves the same way, row and all', await commitAs('lcodm', [membersOf(without(LEAVE0, 'p1', 'lcodm')), rowGone('lcodm')]), 'ALLOW'],
  ['a uid with no row (an old leave) steps out on its own', await commitAs('lghost', [membersOf(without(LEAVE0, 'p1', 'lcodm', 'lghost'))]), 'ALLOW'],
);
// 0.8.317 round 2: a co-DM's kick. Exactly one member who does not run the
// table, out of memberUids (every copy, rest in order) with a server-clock
// updatedAt — in the client, batched with the delete of that member's row.
const CK = 'campaigns/campKick';
const KICK0 = ['dm', 'kcodm', 'kcodm2', 'kp1', 'kp2', 'kp3', 'ghost'];
const kickList = (uid, list, opts = {}) => commitAs(uid, [upd(CK, { memberUids: L(list) }, { transforms: [serverTime()], ...opts })]);
rows.push(
  ['a player cannot kick', await kickList('kp1', without(KICK0, 'kp2')), 'DENY(403)'],
  ['a co-DM cannot kick the DM', await kickList('kcodm', without(KICK0, 'dm')), 'DENY(403)'],
  ['a co-DM cannot kick another co-DM', await kickList('kcodm', without(KICK0, 'kcodm2')), 'DENY(403)'],
  ['nor two members at once', await kickList('kcodm', without(KICK0, 'kp2', 'kp3')), 'DENY(403)'],
  ['nor add a uid', await kickList('kcodm', [...without(KICK0, 'kp2'), 'intruder']), 'DENY(403)'],
  ['nor reorder the rest', await kickList('kcodm', [...without(KICK0, 'kp2')].reverse()), 'DENY(403)'],
  ['nor touch another field', await commitAs('kcodm', [upd(CK, { memberUids: L(without(KICK0, 'kp2')), name: S('Mine') }, { transforms: [serverTime()] })]), 'DENY(403)'],
  ['a kick stamps updatedAt with the server clock', await commitAs('kcodm', [upd(CK, { memberUids: L(without(KICK0, 'kp2')) })]), 'DENY(403)'],
  ['nor back-dates it', await commitAs('kcodm', [upd(CK, { memberUids: L(without(KICK0, 'kp2')), updatedAt: T('2020-01-01T00:00:00Z') })]), 'DENY(403)'],
  ["a kick that writes only memberUids (leaving the player's row behind) is refused", await kickList('kcodm', without(KICK0, 'kp2')), 'DENY(403)'],
  ['a co-DM kicks a player: out of memberUids and the row gone, in one batch',
    await commitAs('kcodm', [upd(CK, { memberUids: L(without(KICK0, 'kp2')) }, { transforms: [serverTime()] }), del(`${CK}/members/kp2`)]), 'ALLOW'],
  ['the kicked player can no longer read the campaign', await readAs('kp2', CK), 'DENY(403)'],
  ['the rest still read it', await readAs('kp3', CK), 'ALLOW'],
  // kickMember's batch for a uid left in memberUids with no row: the row delete is a no-op (resource == null)
  ["a co-DM's kick batch for a uid with no member row (an old leave)",
    await commitAs('kcodm', [upd(CK, { memberUids: L(without(KICK0, 'kp2', 'ghost')) }, { transforms: [serverTime()] }), del(`${CK}/members/ghost`)]), 'ALLOW'],
  ['the owner still removes a co-DM', await commitAs('dm', [upd(CK, { memberUids: L(without(KICK0, 'kp2', 'ghost', 'kcodm2')) }, { transforms: [serverTime()] }), del(`${CK}/members/kcodm2`)]), 'ALLOW'],
);
// 0.8.317 round 2: member-row deletes. The owner deletes any row, a member
// their own (leaving), a co-DM only a player's row that is not the owner's.
const CR = 'campaigns/campRows';
const delRow = (by, uid) => commitAs(by, [del(`${CR}/members/${uid}`)]);
rows.push(
  ["a co-DM cannot delete the DM's row", await delRow('rcodm', 'dm'), 'DENY(403)'],
  ["a co-DM cannot delete another co-DM's row", await delRow('rcodm', 'rcodm2'), 'DENY(403)'],
  ["nor the row of a member holding a 'dm' role", await delRow('rcodm', 'rdm2'), 'DENY(403)'],
  ["a player cannot delete another player's row", await delRow('rp2', 'rp3'), 'DENY(403)'],
  ["a stranger cannot delete a row", await delRow('stranger', 'rp3'), 'DENY(403)'],
  ["a co-DM deletes a player's row", await delRow('rcodm', 'rp1'), 'ALLOW'],
  ['a row with no role key counts as a player', await delRow('rcodm', 'rnorole'), 'ALLOW'],
  ['a member deletes their own row (leaveCampaign\'s fallback)', await delRow('rp2', 'rp2'), 'ALLOW'],
  ['a co-DM deletes their own row (leaving)', await delRow('rcodm2', 'rcodm2'), 'ALLOW'],
  // kickMember's fallback — the row alone, then memberUids alone — still goes through for a co-DM and a player
  ["kickMember fallback, step 1: a co-DM deletes the player's row alone", await delRow('rcodm', 'rp4'), 'ALLOW'],
  ['kickMember fallback, step 2: then takes them out of memberUids alone',
    await commitAs('rcodm', [upd(CR, { memberUids: L(without(ROWS0, 'rp4')) }, { transforms: [serverTime()] })]), 'ALLOW'],
  ["the owner deletes a co-DM's row", await delRow('dm', 'rcodm'), 'ALLOW'],
);
// 0.8.317 round 2: member-row updates. Roles and permission overrides are the
// owner's; a co-DM only takes character ids off another member's row; a member
// writes their own characterIds. These are every client write to a member row.
const CQ = 'campaigns/campRoles';
const PM = (obj) => ({ mapValue: { fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, { booleanValue: v }])) } });
const rowUpd = (by, uid, fields) => commitAs(by, [upd(`${CQ}/members/${uid}`, fields)]);
rows.push(
  ['a co-DM cannot demote another co-DM', await rowUpd('qcodm', 'qcodm2', { role: S('player') }), 'DENY(403)'],
  ["a co-DM cannot hand a player the 'dm' role", await rowUpd('qcodm', 'qp1', { role: S('dm') }), 'DENY(403)'],
  ["nor the 'co-dm' role", await rowUpd('qcodm', 'qp1', { role: S('co-dm') }), 'DENY(403)'],
  ['a co-DM cannot crown themselves', await rowUpd('qcodm', 'qcodm', { role: S('dm') }), 'DENY(403)'],
  ["a co-DM cannot set a player's permission overrides", await rowUpd('qcodm', 'qp1', { permissionOverrides: PM({ canEditMap: true }) }), 'DENY(403)'],
  ["a co-DM cannot put a character on somebody else's row", await rowUpd('qcodm', 'qp1', { characterIds: L(['c1', 'c2', 'x9']) }), 'DENY(403)'],
  ["nor pad a player's ids with repeats ([c3] → [c3, c3, c3])", await rowUpd('qcodm', 'qp2', { characterIds: L(['c3', 'c3', 'c3']) }), 'DENY(403)'],
  ['nor reorder them', await rowUpd('qcodm', 'qp1', { characterIds: L(['c2', 'c1']) }), 'DENY(403)'],
  ["a co-DM cannot take characters off the owner's row (the owner's NPCs)", await rowUpd('qcodm', 'dm', { characterIds: L(['npc2']) }), 'DENY(403)'],
  ['a player cannot change their own role', await rowUpd('qp2', 'qp2', { role: S('co-dm') }), 'DENY(403)'],
  ['nor their own permission overrides', await rowUpd('qp2', 'qp2', { permissionOverrides: PM({ canEditMap: true }) }), 'DENY(403)'],
  ["a player cannot edit another player's characterIds", await rowUpd('qp2', 'qp1', { characterIds: L([]) }), 'DENY(403)'],
  // every client write path
  ['Share a Character (updateMemberCharacters): a player writes their own characterIds', await rowUpd('qp2', 'qp2', { characterIds: L(['c3', 'c4']) }), 'ALLOW'],
  ["Remove from campaign: a co-DM takes a character off a player's row", await rowUpd('qcodm', 'qp1', { characterIds: L(['c2']) }), 'ALLOW'],
  ['Remove from campaign: the owner does too', await rowUpd('dm', 'qp1', { characterIds: L([]) }), 'ALLOW'],
  ['a co-DM shares their own characters', await rowUpd('qcodm', 'qcodm', { characterIds: L(['c5']) }), 'ALLOW'],
  ['updateMemberRole: the owner changes a role (overrides reset)', await rowUpd('dm', 'qcodm2', { role: S('player'), permissionOverrides: { nullValue: null } }), 'ALLOW'],
  ['updateMemberPermissions: the owner sets overrides', await rowUpd('dm', 'qp2', { permissionOverrides: PM({ canChat: false }) }), 'ALLOW'],
  ['Remove from campaign: the owner takes their own character off', await rowUpd('dm', 'dm', { characterIds: L(['npc2']) }), 'ALLOW'],
);
// 0.8.317 round 2: a row left behind by an old kick (sp1 out of memberUids)
// takes no more character ids.
rows.push(
  ['a row left behind by an old kick takes no more character ids', await commitAs('sp1', [upd('campaigns/campStale/members/sp1', { characterIds: L(['x']) })]), 'DENY(403)'],
);
// 0.8.317 round 2: member-row CREATE is the owner's. A co-DM used to delete a
// player's row (allowed) and re-create it with role 'co-dm'.
const CC = 'campaigns/campCreate';
// As the client's setDoc: a full write, a create when the row is absent.
const createRow = (by, cid, uid, role) => commitAs(by, [{ update: { name: DOC(`${cid}/members/${uid}`), fields: { role: S(role), username: S(uid), characterIds: L([]) } } }]);
rows.push(
  ["a co-DM deletes a player's row", await commitAs('ccodm', [del(`${CC}/members/cp1`)]), 'ALLOW'],
  ["but cannot re-create it with a 'co-dm' role", await createRow('ccodm', CC, 'cp1', 'co-dm'), 'DENY(403)'],
  ['nor as a plain player row', await createRow('ccodm', CC, 'cp1', 'player'), 'DENY(403)'],
  ["a co-DM cannot mint a 'co-dm' row for a listed uid with no row", await createRow('ccodm', CC, 'cghost', 'co-dm'), 'DENY(403)'],
  ['a listed uid cannot create its own row', await createRow('cghost', CC, 'cghost', 'player'), 'DENY(403)'],
  ['the owner cannot create a row for somebody not in memberUids', await createRow('dm', CC, 'outsider', 'player'), 'DENY(403)'],
  ['the owner creates a row for a listed member', await createRow('dm', CC, 'cghost', 'player'), 'ALLOW'],
  ["createCampaign / createProvingRun: the owner seeds their own 'dm' row", await createRow('dm', 'campaigns/campNew', 'dm', 'dm'), 'ALLOW'],
);
let bad = 0;
for (const [what, got, want] of rows) {
  const ok = got === want;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}: ${got}${ok ? '' : ` (expected ${want})`}`);
}
console.log(bad === 0 ? '\nALL RULES CHECKS PASS' : `\n${bad} FAILED`);
process.exit(bad === 0 ? 0 : 1);
