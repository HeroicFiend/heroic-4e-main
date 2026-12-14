/**
 * DM removes a character from the campaign (4e Discord, 0.8.317).
 * The removal is the owning member row losing the id (DM/co-DM may write any
 * member row under firestore.rules). The character document's campaignIds
 * stamp is owner-only, so the owner's client clears it on their next visit —
 * staleCampaignLinks picks which ids.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { markersToClear, staleCampaignLinks } from '../../packages/client/src/utils/campaignRoster.js';

test('stamped but no longer on the row: stale', () => {
  const owned = [
    { id: 'a', campaignIds: ['c1', 'c2'] },
    { id: 'b', campaignIds: ['c1'] },
    { id: 'c', campaignIds: ['c2'] },
    { id: 'd', campaignIds: [] },
    { id: 'e' },
  ];
  assert.deepEqual(staleCampaignLinks(owned, 'c1', ['a']), ['b']);
  assert.deepEqual(staleCampaignLinks(owned, 'c2', ['a', 'c']), []);
  assert.deepEqual(staleCampaignLinks(owned, 'c1', null), ['a', 'b']);
});

test('proving clones are never touched', () => {
  assert.deepEqual(staleCampaignLinks([{ id: 'x', campaignIds: ['c1'], kind: 'proving-clone' }], 'c1', []), []);
});

test('roster wiring: the DM/co-DM get Remove from campaign, and the member-row write is the removal', () => {
  const overview = readFileSync(new URL('../../packages/client/src/components/campaign/PartyOverview.vue', import.meta.url), 'utf8');
  // never offered to a co-DM on the OWNER's characters (the rules refuse that row to co-DMs)
  assert.match(overview, /v-if="canRemoveFrom\(member\.uid\)"/);
  assert.match(overview, /const canRemoveFrom = \(memberUid: string\): boolean =>\s*!!props\.canRemove && \(!!props\.viewerIsOwner \|\| memberUid !== props\.dmUid\);/);
  assert.match(overview, /emit\('remove-character', char!\.charId, member\.uid\)/);
  const page = readFileSync(new URL('../../packages/client/src/pages/CampaignDashboardPage.vue', import.meta.url), 'utf8');
  assert.match(page, /:can-remove="canDm\(\)"/);
  assert.match(page, /:viewer-is-owner="isDm\(\)"/);
  assert.match(page, /@remove-character="onRemoveCharacter"/);
  assert.match(page, /confirmDialog\(\{\s*title: `Remove \$\{name\} from the campaign\?`/);
  const fc = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const fn = fc.slice(fc.indexOf('export async function removeCharacterFromCampaign'), fc.indexOf('export async function clearStaleCampaignLinksFromServer'));
  assert.match(fn, /'members', memberUid\), \{\s*characterIds: arrayRemove\(charId\)/);
  assert.doesNotMatch(fn, /undefined/);
});

test('owner-side clean-up reads the server only, rechecks the row, and runs once per campaign', () => {
  const fc = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const fn = fc.slice(fc.indexOf('export async function clearStaleCampaignLinksFromServer'));
  const body = fn.slice(0, fn.search(/\r?\n\}\r?\n/) + 2);
  assert.match(body, /getDocsFromServer\(query\(collection\(getDb\(\), 'characters'\)/);
  assert.match(body, /getDocFromServer\(doc\(getDb\(\), 'campaigns', campaignId, 'members', uid\)\)/);
  assert.doesNotMatch(body, /[^A-Za-z]getDocs?\(/);
  // characters are read before the row, and the row is read again before writing
  assert.ok(body.indexOf('getDocsFromServer') < body.indexOf('await rowIds()'));
  assert.equal(body.split('await rowIds()').length - 1, 2);
  const page = readFileSync(new URL('../../packages/client/src/pages/CampaignDashboardPage.vue', import.meta.url), 'utf8');
  assert.match(page, /const staleLinksCheckedFor = new Set<string>\(\)/);
  assert.match(page, /staleLinksCheckedFor\.has\(id\)/);
});

// ── 0.8.317 round 2: a co-DM's removal clears the DM's markers; a removed character stops reading ──

test('markersToClear names only the markers the character still carries', () => {
  const camp = { controlGrants: { a: 'u1', b: 'u2' }, hiddenCharacterIds: ['b', 'c'] };
  assert.deepEqual(markersToClear(camp, 'a'), { grant: true, hidden: false });
  assert.deepEqual(markersToClear(camp, 'b'), { grant: true, hidden: true });
  assert.deepEqual(markersToClear(camp, 'c'), { grant: false, hidden: true });
  assert.deepEqual(markersToClear(camp, 'd'), { grant: false, hidden: false });
  assert.deepEqual(markersToClear(null, 'a'), { grant: false, hidden: false });
  assert.deepEqual(markersToClear({ controlGrants: null, hiddenCharacterIds: null }, 'a'), { grant: false, hidden: false });
  // an inherited key is not a grant
  assert.deepEqual(markersToClear({ controlGrants: {} }, 'toString'), { grant: false, hidden: false });
});

test('the DM and a co-DM both clear them; only the set markers are written; a refusal is reported, not thrown', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/CampaignDashboardPage.vue', import.meta.url), 'utf8');
  assert.match(page, /clear: markersToClear\(currentCampaign\.value, charId\)/);
  assert.doesNotMatch(page, /clearCampaignMarkers/);
  assert.match(page, /if \(markersLeft\) toast\.warn\(/);
  const fc = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const fn = fc.slice(fc.indexOf('export async function removeCharacterFromCampaign'), fc.indexOf('export async function clearStaleCampaignLinksFromServer'));
  assert.match(fn, /if \(!opts\.clear\.grant && !opts\.clear\.hidden\) return \{ markersLeft: false \};/);
  assert.match(fn, /\.\.\.\(opts\.clear\.grant \? \{ \[`controlGrants\.\$\{charId\}`\]: deleteField\(\) \} : \{\}\)/);
  assert.match(fn, /\.\.\.\(opts\.clear\.hidden \? \{ hiddenCharacterIds: arrayRemove\(charId\) \} : \{\}\)/);
  assert.match(fn, /catch \{[\s\S]*?return \{ markersLeft: true \};/);
});

test('firestore.rules: the character read rule is untouched (the owner\'s-row test was reverted: it ran past the ten-read limit)', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const chars = rules.slice(rules.indexOf('match /characters/{charId}'), rules.indexOf('match /live/{docId}'));
  assert.doesNotMatch(chars, /onOwnersRow|resource\.data\.ownerUid\)\)/);
  assert.match(chars, /function readableVia\(cid, camp, member\) \{\s*return camp != null && member != null\s*&& \(!hiddenVia\(cid, camp\) \|\| runsTable\(camp, member\)\);\s*\}/);
});

test('firestore.rules: a co-DM may only CLEAR markers, stamping updatedAt with the server clock', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const camps = rules.slice(rules.indexOf('match /campaigns/{campaignId}'), rules.indexOf('match /members/{uid}'));
  // 0.8.351 re-anchor (T-PINS). V-TABLE-B (lanes/v-table-b-1105.md, Rules): "`writesTableEngineOnly()`: a DM of the
  // campaign … may write `tableEngine` and a server-clock `updatedAt`, and nothing else." A fourth co-DM arm; the
  // rows below pin that it, like the other three, moves only its named fields on the server clock — a co-DM still
  // cannot touch controlGrants/hiddenCharacterIds except to clear them.
  // 0.8.353 re-anchor (F-SCHED2, lanes/f-sched2-1106.md): a fifth co-DM arm, `writesNextSessionMirrorOnly()` — the
  // Sessions card's write-through of `nextSession` (that one field only, never updatedAt; a mirror naming an existing
  // session, or null; never over an old session not yet written forward). Checked on the emulator by
  // scripts/check-session-rules.mjs.
  // The owner's own arm now also keeps the owner and adds no member (keepsOwnerAddsNoMember — checked on the emulator
  // by scripts/check-campaign-join-rules.mjs); the narrower arms are unchanged.
  assert.match(camps, /allow update: if \(isDM\(\) && keepsOwnerAddsNoMember\(\)\) \|\| leavesSelfOnly\(\)\s*\|\| \(isDMorCoDM\(\) && clearsMarkersOnly\(\)\)\s*\|\| \(isDMorCoDM\(\) && removesOneMember\(\)\)\s*\|\| \(isDMorCoDM\(\) && writesNextSessionMirrorOnly\(\)\)\s*\|\| \(isDMorCoDM\(\) && writesTableEngineOnly\(\)\);/);
  const mirrorArm = camps.slice(camps.indexOf('function writesNextSessionMirrorOnly()'), camps.indexOf('allow update:'));
  assert.match(mirrorArm, /affectedKeys\(\)\.hasOnly\(\['nextSession'\]\)/);
  assert.match(mirrorArm, /n\.keys\(\)\.hasOnly\(\['date', 'note', 'sessionId'\]\)/);
  assert.match(mirrorArm, /exists\(\/databases\/\$\(database\)\/documents\/campaigns\/\$\(campaignId\)\/sessions\/\$\(n\.sessionId\)\)/);
  const engineArm = camps.slice(camps.indexOf('function writesTableEngineOnly()'), camps.indexOf('allow update:'));
  assert.match(engineArm, /affectedKeys\(\)\.hasOnly\(\['tableEngine', 'updatedAt'\]\)/);
  assert.match(engineArm, /&& request\.resource\.data\.updatedAt == request\.time/);
  assert.match(engineArm, /request\.auth\.uid in resource\.data\.memberUids/);
  const clear = camps.slice(camps.indexOf('function clearsMarkersOnly()'), camps.indexOf('function leavesSelfOnly()'));
  assert.match(clear, /hasOnly\(\['controlGrants', 'hiddenCharacterIds', 'updatedAt'\]\)/);
  assert.match(clear, /&& request\.resource\.data\.updatedAt == request\.time/);
  assert.match(clear, /addedKeys\(\)\.size\(\) == 0/);
  assert.match(clear, /changedKeys\(\)\.size\(\) == 0/);
  // after = before minus every copy of the cleared ids: old repeats stay, no NEW repeat, order kept
  assert.match(clear, /let hiddenBefore = resource\.data\.get\('hiddenCharacterIds', \[\]\);/);
  assert.match(clear, /let hiddenAfter = request\.resource\.data\.get\('hiddenCharacterIds', \[\]\);/);
  assert.match(clear, /&& hiddenAfter == hiddenBefore\.removeAll\(hiddenBefore\.removeAll\(hiddenAfter\)\);/);
  assert.doesNotMatch(clear, /toSet\(\)\.size\(\)/, 'a list that already repeats an id can still be cleared');
  assert.match(camps, /allow delete: if isDM\(\);/);
});

test('firestore.rules + leaveCampaign: a member takes exactly their own uid out of memberUids, with the row, in one batch', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const camps = rules.slice(rules.indexOf('match /campaigns/{campaignId}'), rules.indexOf('match /members/{uid}'));
  const leave = camps.slice(camps.indexOf('function leavesSelfOnly()'), camps.indexOf('function runsTableHere('));
  assert.match(leave, /request\.auth\.uid in resource\.data\.memberUids/);
  assert.match(leave, /affectedKeys\(\)\.hasOnly\(\['memberUids', 'updatedAt'\]\)/);
  assert.match(leave, /request\.resource\.data\.updatedAt == request\.time/);
  assert.match(leave, /request\.resource\.data\.memberUids == resource\.data\.memberUids\.removeAll\(\[request\.auth\.uid\]\)/);
  // the leaver's own row must be gone after the batch — no co-DM stepping out while keeping a 'co-dm' row
  assert.match(leave, /&& !existsAfter\(\/databases\/\$\(database\)\/documents\/campaigns\/\$\(campaignId\)\/members\/\$\(request\.auth\.uid\)\);/);
  const fc = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const fn = fc.slice(fc.indexOf('export async function leaveCampaign'), fc.indexOf('// ── Role & Permission Management'));
  assert.match(fn, /const batch = writeBatch\(getDb\(\)\);/);
  assert.match(fn, /batch\.update\(doc\(getDb\(\), 'campaigns', campaignId\), \{\s*memberUids: arrayRemove\(uid\),\s*updatedAt: serverTimestamp\(\),\s*\}\);/);
  assert.match(fn, /batch\.delete\(doc\(getDb\(\), 'campaigns', campaignId, 'members', uid\)\);/);
  // older rules refuse the batch as a whole: the row goes alone, as before
  assert.match(fn, /code !== 'permission-denied'\) throw e;\s*await deleteDoc\(doc\(getDb\(\), 'campaigns', campaignId, 'members', uid\)\);/);
  assert.doesNotMatch(fn, /kickMember/);
  // then the leaver's own characters come off the campaign (their campaignIds stamp is what co-members read through)
  assert.match(fn, /getDocs\(query\(collection\(getDb\(\), 'characters'\), where\('ownerUid', '==', uid\)\)\)/);
  assert.match(fn, /if \(!\(\(c\.data\(\)\.campaignIds as string\[\] \| undefined\) \?\? \[\]\)\.includes\(campaignId\)\) continue;\s*await updateDoc\(c\.ref, \{ campaignIds: arrayRemove\(campaignId\) \}\)/);
  assert.ok(fn.indexOf('batch.commit()') < fn.indexOf("collection(getDb(), 'characters')"), 'only after the leave itself landed');
});

test('firestore.rules: member rows — the owner deletes any, a member their own, a co-DM only a player\'s', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const members = rules.slice(rules.indexOf('match /members/{uid}'), rules.indexOf('match /encounter/{docId}'));
  assert.match(members, /allow delete: if isCampaignOwner\(\)\s*\|\| \(request\.auth != null && request\.auth\.uid == uid\)\s*\|\| \(isDMorCoDM\(\)\s*&& \(resource == null \|\| !\(resource\.data\.get\('role', 'player'\) in \['dm', 'co-dm'\]\)\)\s*&& uid != get\(\/databases\/\$\(database\)\/documents\/campaigns\/\$\(campaignId\)\)\.data\.dmUid\);/);
  assert.doesNotMatch(members, /allow delete: if isDMorCoDM\(\)\s*\|\|/, 'the old co-DM-deletes-anything arm is gone');
});

test('firestore.rules: member rows — roles and overrides are the owner\'s; a co-DM only takes character ids off another row', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const members = rules.slice(rules.indexOf('match /members/{uid}'), rules.indexOf('match /encounter/{docId}'));
  // own row only while still in memberUids; a co-DM never on the owner's row
  assert.match(members, /allow update: if isCampaignOwner\(\)\s*\|\| \(request\.auth != null && request\.auth\.uid == uid && onlyOwnCharacterIds\(\)\s*&& uid in campaignDoc\(\)\.data\.memberUids\)\s*\|\| \(isDMorCoDM\(\) && onlyRemovesCharacterIds\(\)\s*&& uid != campaignDoc\(\)\.data\.dmUid\);/);
  // remove-only = the before-list minus every copy of the removed ids: no new repeats, order kept
  assert.match(members, /function onlyRemovesCharacterIds\(\) \{\s*let before = resource\.data\.get\('characterIds', \[\]\);\s*let after = request\.resource\.data\.characterIds;\s*return onlyOwnCharacterIds\(\)\s*&& after == before\.removeAll\(before\.removeAll\(after\)\);/);
  // create is the owner's alone, for somebody already listed
  assert.match(members, /allow create: if isCampaignOwner\(\)\s*&& uid in get\(\/databases\/\$\(database\)\/documents\/campaigns\/\$\(campaignId\)\)\.data\.memberUids;/);
  // and the only client creates are the owner seeding their own 'dm' row
  const creates = ['firebaseCampaigns.ts', 'composables/useProvingRun.ts'].map(f => readFileSync(new URL(`../../packages/client/src/${f}`, import.meta.url), 'utf8'));
  assert.match(creates[0], /await setDoc\(doc\(getDb\(\), 'campaigns', ref\.id, 'members', uid\), \{\s*role: 'dm',/);
  assert.match(creates[1], /await setDoc\(doc\(getDb\(\), 'campaigns', campRef\.id, 'members', opts\.hostUid\), \{\s*role: 'dm',/);
  assert.match(members, /function onlyOwnCharacterIds\(\) \{\s*return request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasOnly\(\['characterIds'\]\)/);
  assert.doesNotMatch(members.replace(/\/\/.*$/gm, ''), /crownsSelf|isDMorCoDM\(\) && !/, 'no co-DM arm that can touch role');
  // every client write to a member row is one of: own characterIds, a removal by the DM/co-DM, role/overrides by the owner
  const fc = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const writes = [...fc.matchAll(/updateDoc\(\s*doc\(getDb\(\), 'campaigns', [\w.]+, 'members', \w+\),\s*\{([^}]*)\}/g)].map(m => m[1].replace(/\s+/g, ' ').trim());
  assert.deepEqual(writes.sort(), [
    'characterIds', // updateMemberCharacters — the member's own row
    'characterIds: arrayRemove(charId),', // removeCharacterFromCampaign — the DM / a co-DM
    'permissionOverrides: overrides', // updateMemberPermissions — the owner
    'role, permissionOverrides: null', // updateMemberRole — the owner
  ].sort());
  const panel = readFileSync(new URL('../../packages/client/src/components/campaign/MemberManagementPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /const isDM = computed\(\(\) => props\.currentUid === props\.dmUid\);/, 'roles and overrides are offered to the owner only');
});

test('MemberManagementPanel: a refused kick says so instead of throwing a permissions crash', () => {
  const panel = readFileSync(new URL('../../packages/client/src/components/campaign/MemberManagementPanel.vue', import.meta.url), 'utf8');
  const kick = panel.slice(panel.indexOf('async function kick('), panel.indexOf('</script>'));
  assert.match(kick, /try \{\s*await kickMember\(props\.campaignId, uid\);\s*\} catch \(e\) \{[\s\S]*?toast\.error\(/);
});

test('firestore.rules + kickMember: a co-DM takes out exactly one member who does not run the table, row and all, in one batch', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const camps = rules.slice(rules.indexOf('match /campaigns/{campaignId}'), rules.indexOf('match /members/{uid}'));
  const runs = camps.slice(camps.indexOf('function runsTableHere('), camps.indexOf('function removesOneMember()'));
  // the co-DM test is the member row's role, the field isDMorCoDM reads — absent key = player, no row = runs nothing
  assert.match(runs, /exists\(\/databases\/\$\(database\)\/documents\/campaigns\/\$\(campaignId\)\/members\/\$\(uid\)\)\s*&& get\([\s\S]*?\.data\.get\('role', 'player'\) in \['dm', 'co-dm'\]/);
  const kick = camps.slice(camps.indexOf('function removesOneMember()'), camps.indexOf('allow read:'));
  assert.match(kick, /let gone = before\.removeAll\(after\);/);
  assert.match(kick, /affectedKeys\(\)\.hasOnly\(\['memberUids', 'updatedAt'\]\)/);
  assert.match(kick, /request\.resource\.data\.updatedAt == request\.time/);
  assert.match(kick, /gone\.size\(\) > 0\s*&& gone\.toSet\(\)\.size\(\) == 1\s*&& after == before\.removeAll\(\[gone\[0\]\]\)/);
  assert.match(kick, /gone\[0\] != resource\.data\.dmUid\s*&& gone\[0\] != request\.auth\.uid\s*&& !runsTableHere\(gone\[0\]\)/);
  // the kicked member's row must be gone once the batch lands (no row left behind to keep writing to)
  assert.match(kick, /&& !existsAfter\(\/databases\/\$\(database\)\/documents\/campaigns\/\$\(campaignId\)\/members\/\$\(gone\[0\]\)\);/);
  const fc = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const fn = fc.slice(fc.indexOf('export async function kickMember'), fc.indexOf('export async function leaveCampaign'));
  assert.match(fn, /const batch = writeBatch\(getDb\(\)\);\s*batch\.update\(doc\(getDb\(\), 'campaigns', campaignId\), \{\s*memberUids: arrayRemove\(uid\),\s*updatedAt: serverTimestamp\(\),\s*\}\);\s*batch\.delete\(doc\(getDb\(\), 'campaigns', campaignId, 'members', uid\)\);/);
  // a refused batch falls back to the two steps as they were: row, then memberUids
  assert.match(fn, /code !== 'permission-denied'\) throw e;\s*\}\s*await deleteDoc\(doc\(getDb\(\), 'campaigns', campaignId, 'members', uid\)\);\s*await updateDoc\(doc\(getDb\(\), 'campaigns', campaignId\), \{\s*memberUids: arrayRemove\(uid\),/);
});
