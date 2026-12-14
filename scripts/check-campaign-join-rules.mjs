/**
 * Emulator matrix for who can make a campaign, who is on it, and invite codes — firestore.rules
 * `match /campaigns/{campaignId}` (create, update), `members/{uid}` create and `match /inviteCodes/{code}`.
 * Same shape as check-gift-rules.mjs / check-messaging-rules.mjs.
 *
 * Run it (boots its own Firestore emulator on private ports, runs the matrix inside, cleans up):
 *   node scripts/check-campaign-join-rules.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the matrix.
 *
 * It seeds through the emulator's `Bearer owner` bypass, then reads and writes as ordinary users over the REST API,
 * so it exercises the rule text itself. Every case prints `ok` or `FAIL`; exit 0 = ALL CAMPAIGN JOIN RULES CHECKS PASS.
 *
 * What it holds: a campaign is created only by its owner with themselves as the only member; the owner never changes
 * and nobody is ever added to memberUids from a page (only the server's join route adds members); an invite code is
 * created only by the owner of the campaign it names, never rewritten, not readable once it exists, and deleted only
 * by its creator. The allowed cases use the document shapes the client writes; each names the function it mirrors.
 *
 * The cast (campaign c1): dm (owner) · codm (co-DM) · p1 p2 (players) · mallory (signed in, never a member) ·
 * victim (signed in, never a member) · alice (creates her own campaigns below).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';

const PROJECT = 'demo-campaign-join-rules';
const FS_PORT = 8197;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    hub: { host: '127.0.0.1', port: 4427 },
    logging: { host: '127.0.0.1', port: 4527 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.campaignjoinrules.json';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // emulators:exec can leave the Firestore JVM running on this Windows box — stop this check's own, before and after.
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  const r = spawnSync(
    `firebase emulators:exec --only firestore --project ${PROJECT} --config ${tmp} "node scripts/check-campaign-join-rules.mjs"`,
    { stdio: 'inherit', shell: true },
  );
  stopOwnJvms();
  rmSync(tmp, { force: true });
  rmSync('firestore-debug.log', { force: true });
  process.exit(r.status ?? 1);
}

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const BASE = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const userToken = (uid) =>
  `${b64({ alg: 'none', type: 'JWT' })}.${b64({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT,
    sub: uid, user_id: uid, auth_time: 1, iat: 1, exp: 9999999999,
    firebase: { sign_in_provider: 'custom', identities: {} },
  })}.`;

function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  switch (typeof v) {
    case 'boolean': return { booleanValue: v };
    case 'number': return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    case 'string': return { stringValue: v };
    default: return { mapValue: { fields: fieldsOf(v) } };
  }
}
function fieldsOf(o) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)]));
}
const DOC = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;
const serverTime = (field) => ({ fieldPath: field, setToServerValue: 'REQUEST_TIME' });

async function verdict(r) {
  if (r.status === 200 || r.status === 204) return 'ALLOW';
  if (r.status === 403 || r.status === 401) return 'DENY';
  if (r.status === 404) return 'NOTFOUND';
  if (r.status === 409) return 'EXISTS';   // a create precondition refused before the rules are asked
  return `ERR(${r.status}: ${(await r.text()).slice(0, 200).replace(/\s+/g, ' ')})`;
}
async function seed(path, data) {
  const r = await fetch(`${BASE}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: fieldsOf(data) }),
  });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
async function readAsOwner(path) {
  const r = await fetch(`${BASE}/${path}`, { headers: { Authorization: 'Bearer owner' } });
  return r.ok ? r.json() : null;
}
const authHeader = (uid) => (uid ? { Authorization: `Bearer ${userToken(uid)}` } : {});
async function getAs(uid, path) {
  return verdict(await fetch(`${BASE}/${path}`, { headers: authHeader(uid) }));
}
async function listAs(uid, parent, collectionId) {
  const url = parent ? `${BASE}/${parent}:runQuery` : `${BASE}:runQuery`;
  return verdict(await fetch(url, {
    method: 'POST',
    headers: { ...authHeader(uid), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId }], limit: 50 } }),
  }));
}
async function commitAs(uid, writes) {
  return verdict(await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { ...authHeader(uid), 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  }));
}
// Write builders (one entry of a commit). `create` = setDoc on a fresh id with exists:false (addDoc / doc() ids);
// `set` = setDoc without a precondition (create or overwrite); `update` = updateDoc (masked, must exist).
const wCreate = (path, data, time = []) => ({
  update: { name: DOC(path), fields: fieldsOf(data) },
  currentDocument: { exists: false },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
});
const wSet = (path, data, time = []) => ({
  update: { name: DOC(path), fields: fieldsOf(data) },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
});
const wUpdate = (path, data, { time = [], mask } = {}) => ({
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: mask ?? Object.keys(data) },
  currentDocument: { exists: true },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
});
const wDelete = (path) => ({ delete: DOC(path) });
const createAs = (uid, path, data, time = []) => commitAs(uid, [wCreate(path, data, time)]);
const setAs = (uid, path, data, time = []) => commitAs(uid, [wSet(path, data, time)]);
const updateAs = (uid, path, data, opts) => commitAs(uid, [wUpdate(path, data, opts)]);
const deleteAs = (uid, path) => commitAs(uid, [wDelete(path)]);

let bad = 0;
let total = 0;
async function expect(what, pending, want) {
  const got = await pending;
  total++;
  const ok = got === want;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}: ${got}${ok ? '' : ` (expected ${want})`}`);
}
const section = (name) => console.log(`\n── ${name}`);

// ── The client's document shapes ─────────────────────────────────────────────────────────
// createCampaign() (packages/client/src/firebaseCampaigns.ts): the campaign document; createdAt/updatedAt are
// serverTimestamp() (sent as REQUEST_TIME transforms here).
const campaignShape = (uid, over = {}) => ({
  name: 'The Scales of War',
  description: 'A test table',
  dmUid: uid,
  dmUsername: uid,
  inviteCode: 'H4E-CCCCC-DDDDD',
  memberUids: [uid],
  sharedMonsterPackIds: [],
  sharedMapIds: [],
  settings: {
    showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: false, showMonsterNames: true,
    allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
    playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true,
    diagonalsCost15: false, lockToTurn: false, autoApplyDamage: true, enforceActions: true,
    homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
  },
  ...over,
});
// createProvingRun() (packages/client/src/composables/useProvingRun.ts): the run shell — the same core plus
// kind/proving/expiresAt and a narrower settings block.
const provingShape = (uid, over = {}) => ({
  name: 'Proving Grounds — Adventurer L1',
  description: 'Proving Grounds run — the site runs the monsters.',
  dmUid: uid,
  dmUsername: uid,
  inviteCode: 'H4E-EEEEE-FFFFF',
  memberUids: [uid],
  sharedMonsterPackIds: [],
  sharedMapIds: [],
  settings: {
    showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: false, showMonsterNames: true,
    allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
    turnTimerSeconds: null, autoRollInitiative: false, xpTracking: false, diagonalsCost15: false, lockToTurn: true,
    homebrewAllowed: true, allowedPackIds: [], allowSpectators: false,
  },
  kind: 'proving',
  proving: {
    mode: 'practice', tier: 'adventurer', level: 1, partySize: 1, seed: 12345, weekId: null, delveGenVersion: 0,
    state: 'lobby', currentRoom: 0, restsRemaining: 2, milestoneAwarded: false, rooms: [], spawnCells: [], mapId: null,
    result: null, startedAt: null, endedAt: null, companion: null, twist: null,
  },
  expiresAt: new Date(Date.now() + 14 * 86400000),
  ...over,
});
// createCampaign() / createProvingRun(): the creator's own member row.
const dmRow = (uid) => ({ role: 'dm', username: uid, characterIds: [] });
// createInviteCode() / writeFreshInviteCode(): the code document (createdAt = serverTimestamp()).
const codeShape = (campaignId, createdBy) => ({ campaignId, createdBy });

// ── Seed ─────────────────────────────────────────────────────────────────────────────────
const now = new Date();
await seed('campaigns/c1', {
  ...campaignShape('dm', { inviteCode: 'H4E-AAAAA-BBBBB' }),
  memberUids: ['dm', 'codm', 'p1', 'p2'], hiddenCharacterIds: ['chH'], controlGrants: { chH: 'p1' },
  nextSession: null, createdAt: now, updatedAt: now,
});
for (const [uid, role] of [['dm', 'dm'], ['codm', 'co-dm'], ['p1', 'player'], ['p2', 'player']]) {
  await seed(`campaigns/c1/members/${uid}`, { role, username: uid, characterIds: [] });
}
await seed('inviteCodes/H4E-AAAAA-BBBBB', { campaignId: 'c1', createdBy: 'dm', createdAt: now });
await seed('campaigns/mal1', { ...campaignShape('mallory', { inviteCode: 'H4E-MMMMM-MMMMM' }), createdAt: now, updatedAt: now });
await seed('campaigns/mal1/members/mallory', dmRow('mallory'));
await seed('inviteCodes/H4E-MMMMM-MMMMM', { campaignId: 'mal1', createdBy: 'mallory', createdAt: now });

const STAMPS = ['createdAt', 'updatedAt'];

// ── Campaign create ──────────────────────────────────────────────────────────────────────
section('campaign create');
await expect('createCampaign: alice creates her own campaign', createAs('alice', 'campaigns/a1', campaignShape('alice'), STAMPS), 'ALLOW');
await expect('createCampaign: …then seeds her own \'dm\' member row', createAs('alice', 'campaigns/a1/members/alice', dmRow('alice'), ['joinedAt']), 'ALLOW');
await expect('createCampaign: …then stores the campaign\'s invite code', createAs('alice', 'inviteCodes/H4E-CCCCC-DDDDD', codeShape('a1', 'alice'), ['createdAt']), 'ALLOW');
await expect('createProvingRun: alice creates a run shell', createAs('alice', 'campaigns/run1', provingShape('alice'), STAMPS), 'ALLOW');
await expect('createProvingRun: …her own \'dm\' row', createAs('alice', 'campaigns/run1/members/alice', dmRow('alice'), ['joinedAt']), 'ALLOW');
await expect('createProvingRun: …and the run\'s code', createAs('alice', 'inviteCodes/H4E-EEEEE-FFFFF', codeShape('run1', 'alice'), ['createdAt']), 'ALLOW');
await expect('createProvingRun: the host stamps the delve onto the run', updateAs('alice', 'campaigns/run1', { proving: { mapId: 'map1' }, sharedMapIds: ['map1'] }, { mask: ['proving.mapId', 'sharedMapIds'], time: ['updatedAt'] }), 'ALLOW');
await expect('signed out creates a campaign', createAs(null, 'campaigns/x0', campaignShape('alice'), STAMPS), 'DENY');
await expect('mallory creates a campaign with the victim as dmUid', createAs('mallory', 'campaigns/x1', campaignShape('victim', { memberUids: ['mallory'] }), STAMPS), 'DENY');
await expect('mallory creates a campaign owned by the victim, victim the only member', createAs('mallory', 'campaigns/x2', campaignShape('victim'), STAMPS), 'DENY');
await expect('mallory creates her campaign listing the victim as a member', createAs('mallory', 'campaigns/x3', campaignShape('mallory', { memberUids: ['mallory', 'victim'] }), STAMPS), 'DENY');
await expect('mallory creates her campaign listing only the victim', createAs('mallory', 'campaigns/x4', campaignShape('mallory', { memberUids: ['victim'] }), STAMPS), 'DENY');
await expect('mallory creates a campaign with no memberUids', createAs('mallory', 'campaigns/x5', (({ memberUids, ...c }) => c)(campaignShape('mallory')), STAMPS), 'DENY');
await expect('mallory creates a campaign with no dmUid', createAs('mallory', 'campaigns/x6', (({ dmUid, ...c }) => c)(campaignShape('mallory')), STAMPS), 'DENY');
await expect('create with sharedMapIds not a list', createAs('mallory', 'campaigns/x7', campaignShape('mallory', { sharedMapIds: 'm1' }), STAMPS), 'DENY');
await expect('create with settings not a map', createAs('mallory', 'campaigns/x8', campaignShape('mallory', { settings: 'x' }), STAMPS), 'DENY');
await expect('create with settings.allowedPackIds not a list', createAs('mallory', 'campaigns/x9', campaignShape('mallory', { settings: { allowedPackIds: 'p' } }), STAMPS), 'DENY');
await expect('create with inviteCode not a string', createAs('mallory', 'campaigns/x10', campaignShape('mallory', { inviteCode: 7 }), STAMPS), 'DENY');
await expect('create a proving run with the victim as host', createAs('mallory', 'campaigns/x11', provingShape('victim'), STAMPS), 'DENY');

// ── Member rows ──────────────────────────────────────────────────────────────────────────
section('member rows');
await expect('mallory makes the victim a member row on her own campaign', createAs('mallory', 'campaigns/mal1/members/victim', { role: 'player', username: 'victim', characterIds: [] }, ['joinedAt']), 'DENY');
await expect('mallory makes herself a row on someone else\'s campaign', createAs('mallory', 'campaigns/c1/members/mallory', { role: 'player', username: 'mallory', characterIds: [] }, ['joinedAt']), 'DENY');

// ── Campaign update ──────────────────────────────────────────────────────────────────────
section('campaign update: the owner');
await expect('updateCampaign: owner renames', updateAs('dm', 'campaigns/c1', { name: 'Renamed', description: 'new' }, { time: ['updatedAt'] }), 'ALLOW');
await expect('updateCampaignSettings: owner saves settings', updateAs('dm', 'campaigns/c1', { settings: campaignShape('dm').settings }, { time: ['updatedAt'] }), 'ALLOW');
await expect('shareMap: owner adds a shared map', updateAs('dm', 'campaigns/c1', { sharedMapIds: ['m1'] }, { time: ['updatedAt'] }), 'ALLOW');
await expect('attachHomebrewPack: owner attaches a pack', updateAs('dm', 'campaigns/c1', { settings: { ...campaignShape('dm').settings, allowedPackIds: ['pk1'] } }, { time: ['updatedAt'] }), 'ALLOW');
await expect('owner moves the campaign to the victim (dmUid)', updateAs('dm', 'campaigns/c1', { dmUid: 'victim' }, { time: ['updatedAt'] }), 'DENY');
await expect('owner clears dmUid', updateAs('dm', 'campaigns/c1', {}, { mask: ['dmUid'], time: ['updatedAt'] }), 'DENY');
await expect('owner adds the victim to memberUids', updateAs('dm', 'campaigns/c1', { memberUids: ['dm', 'codm', 'p1', 'p2', 'victim'] }, { time: ['updatedAt'] }), 'DENY');
await expect('owner swaps a player for the victim (same size)', updateAs('dm', 'campaigns/c1', { memberUids: ['dm', 'codm', 'p1', 'victim'] }, { time: ['updatedAt'] }), 'DENY');
await expect('owner sets memberUids to a non-list', updateAs('dm', 'campaigns/c1', { memberUids: 'dm' }, { time: ['updatedAt'] }), 'DENY');
await expect('owner overwrites the whole campaign adding the victim (setDoc)', setAs('dm', 'campaigns/c1', { ...campaignShape('dm', { inviteCode: 'H4E-AAAAA-BBBBB' }), memberUids: ['dm', 'codm', 'p1', 'p2', 'victim'] }, STAMPS), 'DENY');
await expect('mallory adds the victim to her own campaign', updateAs('mallory', 'campaigns/mal1', { memberUids: ['mallory', 'victim'] }, { time: ['updatedAt'] }), 'DENY');
await expect('mallory hands her campaign to the victim', updateAs('mallory', 'campaigns/mal1', { dmUid: 'victim' }, { time: ['updatedAt'] }), 'DENY');

section('campaign update: the narrower arms keep working');
await expect('writesTableEngineOnly: co-DM hosts a run', updateAs('codm', 'campaigns/c1', { tableEngine: { state: 'idle', hostUid: 'codm' } }, { time: ['updatedAt'] }), 'ALLOW');
await expect('writesNextSessionMirrorOnly: co-DM clears the mirror', updateAs('codm', 'campaigns/c1', { nextSession: null }), 'ALLOW');
await expect('clearsMarkersOnly: co-DM clears a hidden character and its grant', updateAs('codm', 'campaigns/c1', { hiddenCharacterIds: [], controlGrants: {} }, { time: ['updatedAt'] }), 'ALLOW');
await expect('co-DM adds the victim to memberUids', updateAs('codm', 'campaigns/c1', { memberUids: ['dm', 'codm', 'p1', 'p2', 'victim'] }, { time: ['updatedAt'] }), 'DENY');
await expect('co-DM makes themselves the owner', updateAs('codm', 'campaigns/c1', { dmUid: 'codm' }, { time: ['updatedAt'] }), 'DENY');
await expect('a player adds a friend', updateAs('p1', 'campaigns/c1', { memberUids: ['dm', 'codm', 'p1', 'p2', 'victim'] }, { time: ['updatedAt'] }), 'DENY');
await expect('removesOneMember: co-DM kicks p2 (row and memberUids in one batch)', commitAs('codm', [
  wUpdate('campaigns/c1', { memberUids: ['dm', 'codm', 'p1'] }, { time: ['updatedAt'] }),
  wDelete('campaigns/c1/members/p2'),
]), 'ALLOW');
await expect('leavesSelfOnly: p1 leaves (leaveCampaign batch)', commitAs('p1', [
  wUpdate('campaigns/c1', { memberUids: ['dm', 'codm'] }, { time: ['updatedAt'] }),
  wDelete('campaigns/c1/members/p1'),
]), 'ALLOW');
await expect('kickMember: owner removes the co-DM (row and memberUids in one batch)', commitAs('dm', [
  wUpdate('campaigns/c1', { memberUids: ['dm'] }, { time: ['updatedAt'] }),
  wDelete('campaigns/c1/members/codm'),
]), 'ALLOW');

// ── Invite codes ─────────────────────────────────────────────────────────────────────────
section('invite codes: create');
await expect('createInviteCode: owner stores a code for their campaign', createAs('dm', 'inviteCodes/H4E-GGGGG-HHHHH', codeShape('c1', 'dm'), ['createdAt']), 'ALLOW');
await expect('mallory makes a code that opens the dm\'s campaign', createAs('mallory', 'inviteCodes/H4E-XXXXX-YYYYY', codeShape('c1', 'mallory'), ['createdAt']), 'DENY');
await expect('mallory makes such a code claiming the dm made it', createAs('mallory', 'inviteCodes/H4E-XXXXX-YYYYZ', codeShape('c1', 'dm'), ['createdAt']), 'DENY');
await expect('a co-DM makes a code for the campaign', createAs('codm', 'inviteCodes/H4E-XXXXX-YYYZZ', codeShape('c1', 'codm'), ['createdAt']), 'DENY');
await expect('a code for a campaign that does not exist', createAs('mallory', 'inviteCodes/H4E-XXXXX-YYZZZ', codeShape('nope', 'mallory'), ['createdAt']), 'DENY');
await expect('a code with an extra field', createAs('dm', 'inviteCodes/H4E-XXXXX-YZZZZ', { ...codeShape('c1', 'dm'), role: 'co-dm' }, ['createdAt']), 'DENY');
await expect('a code without the server clock', createAs('dm', 'inviteCodes/H4E-XXXXX-ZZZZZ', { ...codeShape('c1', 'dm'), createdAt: now }), 'DENY');
await expect('a code without createdBy', createAs('dm', 'inviteCodes/H4E-XXXXZ-ZZZZZ', { campaignId: 'c1' }, ['createdAt']), 'DENY');
await expect('a code whose campaignId is a path', createAs('mallory', 'inviteCodes/H4E-XXXZZ-ZZZZZ', codeShape('mal1/members/mallory', 'mallory'), ['createdAt']), 'DENY');
await expect('signed out makes a code', createAs(null, 'inviteCodes/H4E-XXZZZ-ZZZZZ', codeShape('c1', 'dm'), ['createdAt']), 'DENY');

section('invite codes: never rewritten');
await expect('mallory points the dm\'s live code at her campaign (setDoc over it)', setAs('mallory', 'inviteCodes/H4E-AAAAA-BBBBB', codeShape('mal1', 'mallory'), ['createdAt']), 'DENY');
await expect('mallory updates the dm\'s live code', updateAs('mallory', 'inviteCodes/H4E-AAAAA-BBBBB', { campaignId: 'mal1' }), 'DENY');
await expect('the owner overwrites their own code (setDoc over it)', setAs('dm', 'inviteCodes/H4E-AAAAA-BBBBB', codeShape('c1', 'dm'), ['createdAt']), 'DENY');
await expect('mallory "creates" over the dm\'s existing code (refused: it exists)', createAs('mallory', 'inviteCodes/H4E-AAAAA-BBBBB', codeShape('mal1', 'mallory'), ['createdAt']), 'EXISTS');

section('invite codes: regenerate / upgrade (writeFreshInviteCode batch)');
await expect('regenerateInviteCode / ensureStrongInviteCode: new code + campaign field in one batch', commitAs('dm', [
  wSet('inviteCodes/H4E-JJJJJ-KKKKK', codeShape('c1', 'dm'), ['createdAt']),
  wUpdate('campaigns/c1', { inviteCode: 'H4E-JJJJJ-KKKKK' }, { time: ['updatedAt'] }),
]), 'ALLOW');
await expect('the same batch on a code that is already taken (retried with another)', commitAs('dm', [
  wSet('inviteCodes/H4E-MMMMM-MMMMM', codeShape('c1', 'dm'), ['createdAt']),
  wUpdate('campaigns/c1', { inviteCode: 'H4E-MMMMM-MMMMM' }),
]), 'DENY');
await expect('retireInviteCodeDoc: the owner deletes the old code', deleteAs('dm', 'inviteCodes/H4E-AAAAA-BBBBB'), 'ALLOW');
await expect('mallory deletes the dm\'s code', deleteAs('mallory', 'inviteCodes/H4E-JJJJJ-KKKKK'), 'DENY');
await expect('mallory sets the dm\'s campaign code field', updateAs('mallory', 'campaigns/c1', { inviteCode: 'H4E-MMMMM-MMMMM' }), 'DENY');
await expect('a co-DM sets the campaign code field', updateAs('codm', 'campaigns/c1', { inviteCode: 'H4E-ZZZZZ-ZZZZZ' }), 'DENY');

section('invite codes: reading');
await expect('a signed-in user reads an existing code', getAs('mallory', 'inviteCodes/H4E-JJJJJ-KKKKK'), 'DENY');
await expect('the owner reads their own existing code', getAs('dm', 'inviteCodes/H4E-JJJJJ-KKKKK'), 'DENY');
await expect('a page from before this change checks a free code (absent: allowed)', getAs('alice', 'inviteCodes/H4E-NOTAK-ENYET'), 'NOTFOUND');
await expect('signed out checks a free code', getAs(null, 'inviteCodes/H4E-NOTAK-ENYET'), 'DENY');
await expect('a signed-in user lists every code', listAs('mallory', null, 'inviteCodes'), 'DENY');

// What the matrix left behind (the owner bypass): the dm's campaign shows the new code and no one was added.
const c1 = await readAsOwner('campaigns/c1');
const members = (c1?.fields?.memberUids?.arrayValue?.values ?? []).map(v => v.stringValue);
total++;
const endOk = c1?.fields?.dmUid?.stringValue === 'dm' && c1?.fields?.inviteCode?.stringValue === 'H4E-JJJJJ-KKKKK'
  && members.length === 1 && members[0] === 'dm';
if (!endOk) bad++;
console.log(`\n${endOk ? 'ok  ' : 'FAIL'}  end state: c1 owned by dm, shows H4E-JJJJJ-KKKKK, roster [dm]: ${JSON.stringify({ dmUid: c1?.fields?.dmUid?.stringValue, code: c1?.fields?.inviteCode?.stringValue, members })}`);

console.log(bad === 0 ? `\nALL CAMPAIGN JOIN RULES CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
