/**
 * Emulator matrix for the campaign VTT route (/campaign/:id/vtt) — every Firestore read, listen and write the table
 * makes, by role, against firestore.rules (0.8.349, lane C-PERM).
 *
 * Why it exists: telemetry showed ten unhandled "Missing or insufficient permissions" rejections on the VTT route in
 * 14 days, five players across three campaigns, all on the PLAYERS' side. The writes behind them were ones the
 * player's role cannot make (a monster's token — a Warlock's Curse designation, conditions, temp HP — and the
 * encounter document); the client now asks only for what the role may do (utils/vttPermissions.ts mirrors the token
 * cells; tests/unit/vtt-permissions-1103.test.ts pins that mirror). This suite pins the RULE side, so the next change to
 * either side shows up here as a FAIL instead of in a player's console.
 *
 * Run it (boots its own Firestore emulator on private ports, runs the matrix inside, stops the emulator's JVM):
 *   node scripts/check-vtt-rules.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the matrix.
 * One emulator suite at a time: the Firestore emulator's JVM leaks on this Windows box if left running.
 *
 * Seeds through the emulator's `Bearer owner` bypass, then reads and writes as ordinary users over the REST API, so it
 * exercises the rule text, not a mock. Every case prints `ok` or `FAIL`; exit code 0 = ALL VTT RULES CHECKS PASS.
 *
 * The cast (campaign cT: its session points at a map deleted from the owner's My Content; cU: at a map that exists):
 *   dm (owner, row 'dm') · codm (row 'co-dm') · dm2 (a non-owner row with role 'dm') · p1 (player, owns c1 + token tP1)
 *   p2 (player, granted the DM-owned cGranted + its token tGranted) · outsider (signed in, never a member) · anon
 *   cNpc is the DM's hidden private NPC (campaign.hiddenCharacterIds).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';

// 0.8.353 (V-PERM-C): a lane running beside another may pick its own project id and port set (VTT_RULES_PROJECT /
// VTT_RULES_PORT; the hub and logging ports follow the Firestore one), and the JVM sweep below stops only this
// checkout's emulator (its --rules path names the worktree) — another worktree's run of this suite is left alone.
const PROJECT = process.env.VTT_RULES_PROJECT || 'demo-vtt-rules';
const FS_PORT = Number(process.env.VTT_RULES_PORT || 8199);

// ── Launcher: no emulator in the environment → start one around ourselves ─────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    hub: { host: '127.0.0.1', port: FS_PORT === 8199 ? 4429 : FS_PORT + 1 },
    logging: { host: '127.0.0.1', port: FS_PORT === 8199 ? 4529 : FS_PORT + 2 },
    ui: { enabled: false },
  };
  const tmp = `firebase.vttrules-${PROJECT}.json`;
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // `emulators:exec` can report the Firestore emulator stopped and leave its JVM holding the port (Windows). Stop any
  // JVM of THIS check's project id before (a leftover) and after the run.
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const here = process.cwd().replace(/'/g, "''");
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only firestore --project ${PROJECT} --config ${tmp} "node scripts/check-vtt-rules.mjs"`,
      { stdio: 'inherit', shell: true },
    );
    status = r.status ?? 1;
  } finally {
    stopOwnJvms();
    rmSync(tmp, { force: true });
    rmSync('firestore-debug.log', { force: true });
  }
  process.exit(status);
}

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const BASE = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** The emulator accepts an unsigned token; `owner` bypasses rules. A null uid sends no Authorization at all. */
const userToken = (uid) =>
  `${b64({ alg: 'none', type: 'JWT' })}.${b64({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT,
    sub: uid, user_id: uid, auth_time: 1, iat: 1, exp: 9999999999,
    firebase: { sign_in_provider: 'custom', identities: {} },
  })}.`;
const authHeaders = (uid) => (uid ? { Authorization: `Bearer ${userToken(uid)}` } : {});

// ── Firestore REST value encoding ──────────────────────────────────────────────────────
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
const union = (field, ...vals) => ({ fieldPath: field, appendMissingElements: { values: vals.map(enc) } });
const remove = (field, ...vals) => ({ fieldPath: field, removeAllFromArray: { values: vals.map(enc) } });

async function verdict(r) {
  if (r.status === 200 || r.status === 204) return 'ALLOW';
  if (r.status === 403 || r.status === 401) return 'DENY';
  if (r.status === 404) return 'NOTFOUND';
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
async function getAs(uid, path) {
  return verdict(await fetch(`${BASE}/${path}`, { headers: authHeaders(uid) }));
}
/** A list query on parent/collectionId, optionally `where field op value` (the SDK's onSnapshot/getDocs shape). */
async function listAs(uid, parent, collectionId, filter) {
  const structuredQuery = { from: [{ collectionId }], limit: 50 };
  if (filter) {
    const [fieldPath, op, value] = filter;
    structuredQuery.where = { fieldFilter: { field: { fieldPath }, op, value: enc(value) } };
  }
  return verdict(await fetch(`${BASE}/${parent}:runQuery`, {
    method: 'POST',
    headers: { ...authHeaders(uid), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
  }));
}
async function commitAs(uid, writes) {
  return verdict(await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { ...authHeaders(uid), 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  }));
}
/** Create (must not exist). `time` lists the fields the server stamps with request.time. */
const createAs = (uid, path, data, time = []) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  currentDocument: { exists: false },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
/** Update (must exist): `data` written under its own field mask (the SDK's updateDoc / setDoc-merge on a live doc). */
const updateAs = (uid, path, data, { time = [], transforms = [], mask } = {}) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: mask ?? Object.keys(data) },
  currentDocument: { exists: true },
  ...((time.length || transforms.length) ? { updateTransforms: [...time.map(serverTime), ...transforms] } : {}),
}]);
/** setDoc(…, { merge: true }) with no precondition — what useTokenSync sends. On a missing document it is a create. */
const mergeAs = (uid, path, data, { time = [] } = {}) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: Object.keys(data) },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
const deleteAs = (uid, path) => commitAs(uid, [{ delete: DOC(path) }]);

// ── Expectations ───────────────────────────────────────────────────────────────────────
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

// ── Seed ───────────────────────────────────────────────────────────────────────────────
const MEMBERS = ['dm', 'codm', 'dm2', 'p1', 'p2'];
const ROWS = {
  dm: { role: 'dm', characterIds: ['cNpc', 'cGranted'] },
  codm: { role: 'co-dm', characterIds: [] },
  dm2: { role: 'dm', characterIds: [] },
  p1: { role: 'player', characterIds: ['c1'] },
  p2: { role: 'player', characterIds: [] },
};
const now = new Date();
for (const [cid, mapId] of [['cT', 'mapGone'], ['cU', 'mapLive']]) {
  await seed(`campaigns/${cid}`, {
    dmUid: 'dm', dmUsername: 'DM', name: cid, description: '', inviteCode: cid.toUpperCase(),
    memberUids: MEMBERS, sharedMapIds: ['mapLive'], hiddenCharacterIds: ['cNpc'],
    controlGrants: { cGranted: 'p2' }, settings: {}, updatedAt: now,
  });
  for (const uid of MEMBERS) {
    await seed(`campaigns/${cid}/members/${uid}`, { uid, username: uid, joinedAt: now, ...ROWS[uid] });
  }
  await seed(`campaigns/${cid}/session/current`, {
    dmUid: 'dm', state: 'active', mapId, mapName: mapId, connectedUsers: ['dm'], createdAt: now,
  });
}
// The owner's maps: one shared with the table, one private; 'mapGone' has no document (deleted from My Content).
await seed('users/dm/editorMaps/mapLive', { meta: { name: 'Crypt', visibility: 'shared', sharedWith: MEMBERS }, tokens: [] });
await seed('users/dm/editorMaps/mapPrivate', { meta: { name: 'Lair', visibility: 'private', sharedWith: [] }, tokens: [] });

const T = 'campaigns/cT/session/current/tokens';
await seed(`${T}/tMonster`, { name: 'Orc Raider', x: 3, y: 3, ownerId: 'dm', isPlayerControlled: false, activeConditions: [] });
await seed(`${T}/tP1`, { name: 'Artur', x: 1, y: 1, ownerId: 'p1', characterId: 'c1', isPlayerControlled: true });
await seed(`${T}/tGranted`, { name: 'Ryruzen', x: 2, y: 1, ownerId: 'p2', characterId: 'cGranted', isPlayerControlled: true });
await seed(`${T}/tNoOwner`, { name: 'Baked Goblin', x: 5, y: 5 });   // a map-baked token with no ownerId field
await seed(`${T}/tNpc`, { name: 'Hidden NPC', x: 6, y: 6, ownerId: 'dm', characterId: 'cNpc', isPlayerControlled: true, hidden: true });
// 0.8.363 (lane T1): a monster the DM placed hidden, a shown one, and a player's own token the DM hid.
await seed(`${T}/tLurker`, { name: 'Gnoll Lurker', x: 8, y: 8, ownerId: 'dm', hidden: true, monsterData: '{"name":"Gnoll Lurker","ac":20}' });
await seed(`${T}/tShown`, { name: 'Goblin Cutter', x: 7, y: 7, ownerId: 'dm', hidden: false });
await seed(`${T}/tP1Hid`, { name: 'Artur (sneaking)', x: 1, y: 2, ownerId: 'p1', hidden: true });
await seed('campaigns/cT/session/current/mapState/fog', { revealedCells: [], exploredCells: [], fogMode: 'manual' });
await seed('campaigns/cT/session/current/prompts/pToP1', { kind: 'surge', toUid: 'p1', fromUid: 'dm', fromName: 'DM', label: 'x' });
await seed('campaigns/cT/session/current/prompts/pToDm', { kind: 'apply-damage', toUid: 'dm', fromUid: 'p1', fromName: 'Artur', label: 'x' });
await seed('campaigns/cT/encounter/current', { active: true, round: 1, turnIndex: 0, combatants: [] });
await seed('campaigns/cT/engine/view', { json: '{}' });
await seed('campaigns/cT/engine/state', { json: '{}' });
await seed('campaigns/cT/combatLog/e1', { kind: 'power', ts: 1, createdBy: 'p1' });
await seed('campaigns/cT/combatLog/e1/private/dm', { targets: [] });
await seed('campaigns/cT/mapRuntime/mapLive', { round: 1 });
await seed('campaigns/cT/log/l1', { type: 'note', actorUid: 'dm', actorName: 'DM', message: 'hi', tone: null });
await seed('campaigns/cT/dice/d1', { rollerUid: 'dm', isPrivate: false });

await seed('characters/c1', { ownerUid: 'p1', name: 'Artur', campaignIds: ['cT'], visibility: 'private' });
await seed('characters/cGranted', { ownerUid: 'dm', name: 'Ryruzen', campaignIds: ['cT'], visibility: 'private' });
await seed('characters/cNpc', { ownerUid: 'dm', name: 'The Spy', campaignIds: ['cT'], visibility: 'private' });
await seed('characters/cLoose', { ownerUid: 'dm', name: 'Unlinked', visibility: 'private' });   // granted, never stamped
for (const id of ['c1', 'cGranted', 'cNpc']) {
  await seed(`characters/${id}/live/current`, { currentHp: 20, maxHp: 20, campaignId: 'cT', updatedBy: 'x' });
}

// ── Reads the table makes on open ─────────────────────────────────────────────────────
section('campaign + roster (getCampaign / watchCampaign / watchCampaignMembers)');
await expect('owner reads the campaign', getAs('dm', 'campaigns/cT'), 'ALLOW');
await expect('co-DM reads the campaign', getAs('codm', 'campaigns/cT'), 'ALLOW');
await expect('player reads the campaign', getAs('p1', 'campaigns/cT'), 'ALLOW');
await expect('signed-in non-member (a shared link) reads the campaign', getAs('outsider', 'campaigns/cT'), 'DENY');
await expect('signed-out reads the campaign', getAs(null, 'campaigns/cT'), 'DENY');
await expect('player lists the members', listAs('p1', 'campaigns/cT', 'members'), 'ALLOW');
await expect('non-member lists the members', listAs('outsider', 'campaigns/cT', 'members'), 'DENY');

section('session (watchSession, tokens, fog, prompts)');
await expect('player reads the session', getAs('p1', 'campaigns/cT/session/current'), 'ALLOW');
await expect('non-member reads the session', getAs('outsider', 'campaigns/cT/session/current'), 'DENY');
await expect('signed-out reads the session', getAs(null, 'campaigns/cT/session/current'), 'DENY');
// 0.8.363 (lane T1): a player is never sent a token the DM hid — they list the shown tokens and their own; an unfiltered
// list (which would include hidden ones) is refused.
await expect('player lists every token (unfiltered)', listAs('p1', 'campaigns/cT/session/current', 'tokens'), 'DENY');
await expect('player lists the shown tokens (hidden == false)', listAs('p1', 'campaigns/cT/session/current', 'tokens', ['hidden', 'EQUAL', false]), 'ALLOW');
await expect('player lists their own tokens (ownerId == p1)', listAs('p1', 'campaigns/cT/session/current', 'tokens', ['ownerId', 'EQUAL', 'p1']), 'ALLOW');
await expect('player lists the hidden tokens (hidden == true)', listAs('p1', 'campaigns/cT/session/current', 'tokens', ['hidden', 'EQUAL', true]), 'DENY');
await expect("player lists the DM's tokens (ownerId == dm)", listAs('p1', 'campaigns/cT/session/current', 'tokens', ['ownerId', 'EQUAL', 'dm']), 'DENY');
await expect('player reads a hidden monster by id', getAs('p1', `${T}/tLurker`), 'DENY');
await expect("player reads the DM's hidden NPC token by id", getAs('p1', `${T}/tNpc`), 'DENY');
await expect('player reads a shown monster by id', getAs('p1', `${T}/tShown`), 'ALLOW');
// A document written before the field is the DM's until their tab fills `hidden` on open (useTokenSync).
await expect('player reads a token written before the field (no `hidden`)', getAs('p1', `${T}/tNoOwner`), 'DENY');
await expect('player lists shown tokens owned by the DM (ownerId == dm, hidden == false)', (async () => {
  const structuredQuery = { from: [{ collectionId: 'tokens' }], limit: 50, where: { compositeFilter: { op: 'AND', filters: [
    { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: enc('dm') } },
    { fieldFilter: { field: { fieldPath: 'hidden' }, op: 'EQUAL', value: enc(false) } },
  ] } } };
  return verdict(await fetch(`${BASE}/campaigns/cT/session/current:runQuery`, {
    method: 'POST', headers: { ...authHeaders('p1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery }),
  }));
})(), 'ALLOW');
await expect('player reads their own token the DM hid', getAs('p1', `${T}/tP1Hid`), 'ALLOW');
await expect("another player reads that hidden token", getAs('p2', `${T}/tP1Hid`), 'DENY');
await expect('owner DM lists every token', listAs('dm', 'campaigns/cT/session/current', 'tokens'), 'ALLOW');
await expect('co-DM lists every token', listAs('codm', 'campaigns/cT/session/current', 'tokens'), 'ALLOW');
await expect("non-owner 'dm' row reads a hidden monster", getAs('dm2', `${T}/tLurker`), 'ALLOW');
await expect('non-member lists the tokens', listAs('outsider', 'campaigns/cT/session/current', 'tokens'), 'DENY');
await expect('non-member lists the shown tokens', listAs('outsider', 'campaigns/cT/session/current', 'tokens', ['hidden', 'EQUAL', false]), 'DENY');
await expect('non-member reads a shown token', getAs('outsider', `${T}/tShown`), 'DENY');
await expect('player reads the fog', getAs('p1', 'campaigns/cT/session/current/mapState/fog'), 'ALLOW');
await expect("player watches prompts addressed to them", listAs('p1', 'campaigns/cT/session/current', 'prompts', ['toUid', 'EQUAL', 'p1']), 'ALLOW');
await expect('non-member watches prompts', listAs('outsider', 'campaigns/cT/session/current', 'prompts', ['toUid', 'EQUAL', 'outsider']), 'DENY');

section('encounter, engine, logs (watchEncounter, engine view/feed, campaign log, dice, combat log)');
await expect('player reads the encounter', getAs('p1', 'campaigns/cT/encounter/current'), 'ALLOW');
await expect('non-member reads the encounter', getAs('outsider', 'campaigns/cT/encounter/current'), 'DENY');
await expect('player reads engine/view', getAs('p1', 'campaigns/cT/engine/view'), 'ALLOW');
await expect('player reads engine/state (host only)', getAs('p1', 'campaigns/cT/engine/state'), 'DENY');
await expect('co-DM reads engine/state', getAs('codm', 'campaigns/cT/engine/state'), 'ALLOW');
await expect('player lists the campaign log', listAs('p1', 'campaigns/cT', 'log'), 'ALLOW');
await expect('player lists the dice log', listAs('p1', 'campaigns/cT', 'dice'), 'ALLOW');
await expect('player lists the combat log', listAs('p1', 'campaigns/cT', 'combatLog'), 'ALLOW');
await expect("player reads a combat entry's DM math (fetchPrivate catches)", getAs('p1', 'campaigns/cT/combatLog/e1/private/dm'), 'DENY');
await expect("co-DM reads a combat entry's DM math", getAs('codm', 'campaigns/cT/combatLog/e1/private/dm'), 'ALLOW');
await expect("non-'co-dm' DM row reads the DM math", getAs('dm2', 'campaigns/cT/combatLog/e1/private/dm'), 'ALLOW');
await expect('player reads the map runtime', getAs('p1', 'campaigns/cT/mapRuntime/mapLive'), 'ALLOW');

section("the DM's maps (loadEditorMapByOwner reads users/{dmUid}/editorMaps/{mapId})");
await expect('player reads a map shared with the table', getAs('p1', 'users/dm/editorMaps/mapLive'), 'ALLOW');
await expect('player reads a map not shared with them', getAs('p1', 'users/dm/editorMaps/mapPrivate'), 'DENY');
// The reason VttPage.loadMap treats a player's permission-denied as "map unavailable", not a page error: a DELETED
// map answers a player DENY (the rule reads resource.data.meta), never not-found.
await expect('player reads a map that was deleted', getAs('p1', 'users/dm/editorMaps/mapGone'), 'DENY');
await expect('owner reads a map that was deleted', getAs('dm', 'users/dm/editorMaps/mapGone'), 'NOTFOUND');

section('characters on the table (loadCharacter by id)');
await expect("player reads a co-member's linked character", getAs('p2', 'characters/c1'), 'ALLOW');
await expect('player reads their granted (DM-owned) character', getAs('p2', 'characters/cGranted'), 'ALLOW');
await expect("player reads the DM's hidden NPC", getAs('p1', 'characters/cNpc'), 'DENY');
await expect("owner reads their hidden NPC", getAs('dm', 'characters/cNpc'), 'ALLOW');
await expect("co-DM reads the DM's hidden NPC", getAs('codm', 'characters/cNpc'), 'ALLOW');
await expect("non-owner 'dm' row reads the DM's hidden NPC", getAs('dm2', 'characters/cNpc'), 'ALLOW');
await expect('non-member reads a linked character', getAs('outsider', 'characters/c1'), 'DENY');
await expect('player reads an unlinked character of the DM', getAs('p2', 'characters/cLoose'), 'DENY');

section('live vitals (restoreLiveState / persistLiveState / party panel / useTokenEffects)');
await expect('player reads their own live doc', getAs('p1', 'characters/c1/live/current'), 'ALLOW');
await expect("player reads another player's live doc", getAs('p2', 'characters/c1/live/current'), 'DENY');
await expect('grantee reads the granted live doc', getAs('p2', 'characters/cGranted/live/current'), 'ALLOW');
await expect('owner DM reads a player live doc', getAs('dm', 'characters/c1/live/current'), 'ALLOW');
await expect('co-DM reads a player live doc', getAs('codm', 'characters/c1/live/current'), 'ALLOW');
await expect("player reads the hidden NPC's live doc", getAs('p1', 'characters/cNpc/live/current'), 'DENY');

// ── Writes ─────────────────────────────────────────────────────────────────────────────
section('presence (useVttSession: addOwnPresence / removeOwnPresence)');
await expect('player adds their own uid', updateAs('p1', 'campaigns/cT/session/current', {}, { transforms: [union('connectedUsers', 'p1')], mask: [] }), 'ALLOW');
await expect("player adds somebody else's uid", updateAs('p1', 'campaigns/cT/session/current', {}, { transforms: [union('connectedUsers', 'p2')], mask: [] }), 'DENY');
await expect('player removes their own uid', updateAs('p1', 'campaigns/cT/session/current', {}, { transforms: [remove('connectedUsers', 'p1')], mask: [] }), 'ALLOW');
await expect('non-member adds their uid', updateAs('outsider', 'campaigns/cT/session/current', {}, { transforms: [union('connectedUsers', 'outsider')], mask: [] }), 'DENY');
await expect('player writes the session state', updateAs('p1', 'campaigns/cT/session/current', { state: 'paused' }), 'DENY');
await expect('player writes a roll request / rest prompt', updateAs('p1', 'campaigns/cT/session/current', { restPrompt: { id: 'r', type: 'short' } }), 'DENY');
await expect('co-DM writes the session state', updateAs('codm', 'campaigns/cT/session/current', { state: 'active' }), 'ALLOW');
await expect("non-owner 'dm' row writes the session", updateAs('dm2', 'campaigns/cT/session/current', { state: 'active' }), 'ALLOW');

section("a stale session map pointer (clearSessionMapIf — 0.8.349 lets a member clear a DEAD map's pointer)");
await expect('player clears a pointer to a map that still exists', mergeAs('p1', 'campaigns/cU/session/current', { mapId: null, mapName: null }), 'DENY');
await expect('player points the session at another map', mergeAs('p1', 'campaigns/cT/session/current', { mapId: 'mapLive', mapName: 'Crypt' }), 'DENY');
await expect('player clears a dead pointer and moves the state too', mergeAs('p1', 'campaigns/cT/session/current', { mapId: null, mapName: null, state: 'paused' }), 'DENY');
await expect('non-member clears a dead pointer', mergeAs('outsider', 'campaigns/cT/session/current', { mapId: null, mapName: null }), 'DENY');
await expect('signed-out clears a dead pointer', mergeAs(null, 'campaigns/cT/session/current', { mapId: null, mapName: null }), 'DENY');
await expect('player clears the pointer to the deleted map', mergeAs('p1', 'campaigns/cT/session/current', { mapId: null, mapName: null }), 'ALLOW');
await expect('co-DM clears a live pointer (theirs to do)', mergeAs('codm', 'campaigns/cU/session/current', { mapId: null, mapName: null }), 'ALLOW');

section('tokens (useTokenSync — utils/vttPermissions.tokenWriteAllowed mirrors these)');
await expect('player moves their own token', mergeAs('p1', `${T}/tP1`, { x: 2, y: 2 }, { time: ['updatedAt'] }), 'ALLOW');
await expect('player moves their own token while the DM has it hidden', mergeAs('p1', `${T}/tP1Hid`, { x: 1, y: 3 }, { time: ['updatedAt'] }), 'ALLOW');
await expect('player writes a hidden monster', mergeAs('p1', `${T}/tLurker`, { x: 0, y: 0 }), 'DENY');
await expect('co-DM reveals a hidden monster (hidden: false)', mergeAs('codm', `${T}/tLurker`, { hidden: false }, { time: ['updatedAt'] }), 'ALLOW');
await expect('player reads it once revealed', getAs('p1', `${T}/tLurker`), 'ALLOW');
await expect('owner DM hides it again', mergeAs('dm', `${T}/tLurker`, { hidden: true }, { time: ['updatedAt'] }), 'ALLOW');
await expect('player reads it once hidden again', getAs('p1', `${T}/tLurker`), 'DENY');
await expect('player relays a condition onto a shown monster (the condition relay is unchanged)', createAs('p1', 'campaigns/cT/session/current/prompts/pShown', {
  kind: 'condition', toUid: 'table-dms', fromUid: 'p1', fromName: 'Artur', label: 'x', tokenId: 'tShown',
  conditionId: 'dazed', source: 'Artur', op: 'add', duration: 'saveEnds',
}, ['createdAt']), 'ALLOW');
await expect("player writes a monster's conditions (a Warlock's Curse)", mergeAs('p1', `${T}/tMonster`, { activeConditions: [{ conditionId: 'curse', source: 'Artur' }] }, { time: ['updatedAt'] }), 'DENY');
await expect("player moves a monster (forced movement)", mergeAs('p1', `${T}/tMonster`, { x: 4, y: 4 }), 'DENY');
await expect('player writes a token with no ownerId', mergeAs('p1', `${T}/tNoOwner`, { currentHp: 1 }), 'DENY');
await expect('grantee moves the granted token', mergeAs('p2', `${T}/tGranted`, { x: 3, y: 1 }), 'ALLOW');
await expect("grantee moves another player's token", mergeAs('p2', `${T}/tP1`, { x: 3, y: 2 }), 'DENY');
await expect('player writes a token that does not exist (setDoc merge = create)', mergeAs('p1', `${T}/tNew`, { x: 0, y: 0, ownerId: 'p1' }), 'DENY');
await expect('player deletes their own token', deleteAs('p1', `${T}/tP1`), 'DENY');
// 0.8.367 (lane S): a by-hand summon ("Place the summoned creature") — the player creates and removes their own.
await expect('player creates their own summon token (summonOf, shown, no character)', createAs('p1', `${T}/tSum1`, { name: 'Obedient Servant', ownerId: 'p1', summonOf: 'tP1', hidden: false, characterId: null }), 'ALLOW');
await expect('player creates a summon token owned by somebody else', createAs('p1', `${T}/tSum2`, { name: 'Servant', ownerId: 'p2', summonOf: 'tP1', hidden: false, characterId: null }), 'DENY');
await expect('player creates a hidden summon token', createAs('p1', `${T}/tSum3`, { name: 'Servant', ownerId: 'p1', summonOf: 'tP1', hidden: true, characterId: null }), 'DENY');
await expect('player creates a summon token bound to a character', createAs('p1', `${T}/tSum4`, { name: 'Servant', ownerId: 'p1', summonOf: 'tP1', hidden: false, characterId: 'c1' }), 'DENY');
await expect('player creates a token with no summonOf', createAs('p1', `${T}/tSum5`, { name: 'Wolf', ownerId: 'p1', hidden: false, characterId: null }), 'DENY');
await expect('player marks their own hero token a summon (summonOf)', mergeAs('p1', `${T}/tP1`, { summonOf: 'tP1' }), 'DENY');
await expect('another player removes the summon', deleteAs('p2', `${T}/tSum1`), 'DENY');
await expect('player removes their own summon token', deleteAs('p1', `${T}/tSum1`), 'ALLOW');
await expect('player hands their token to somebody (ownerId)', mergeAs('p1', `${T}/tP1`, { ownerId: 'p2' }), 'ALLOW'); // known: owner may re-own their token
await expect('co-DM writes a monster', mergeAs('codm', `${T}/tMonster`, { activeConditions: [] }), 'ALLOW');
await expect("non-owner 'dm' row writes a monster", mergeAs('dm2', `${T}/tMonster`, { x: 3, y: 3 }), 'ALLOW');
await expect('co-DM creates a token', createAs('codm', `${T}/tCodm`, { name: 'Wolf', ownerId: 'codm' }), 'ALLOW');
await expect('owner deletes a token', deleteAs('dm', `${T}/tCodm`), 'ALLOW');
await expect('non-member moves a token', mergeAs('outsider', `${T}/tGranted`, { x: 0, y: 0 }), 'DENY');

section('fog, encounter, engine (DM side)');
await expect('player writes the fog', mergeAs('p1', 'campaigns/cT/session/current/mapState/fog', { fogMode: 'manual' }), 'DENY');
await expect('co-DM writes the fog', mergeAs('codm', 'campaigns/cT/session/current/mapState/fog', { fogMode: 'manual' }), 'ALLOW');
await expect("player writes the encounter (death save, tracker buttons)", mergeAs('p1', 'campaigns/cT/encounter/current', { round: 2 }), 'DENY');
await expect('co-DM writes the encounter', mergeAs('codm', 'campaigns/cT/encounter/current', { round: 2 }), 'ALLOW');
await expect('player writes engine/view', mergeAs('p1', 'campaigns/cT/engine/view', { json: '{}' }), 'DENY');
await expect('player files an intent as themselves', createAs('p1', 'campaigns/cT/intents/i1', { uid: 'p1', handled: false }), 'ALLOW');
await expect('player files an intent as somebody else', createAs('p1', 'campaigns/cT/intents/i2', { uid: 'p2', handled: false }), 'DENY');

section('prompts (surge / apply-damage / temp-hp / designate)');
await expect('player sends a designate prompt to the DM', createAs('p1', 'campaigns/cT/session/current/prompts/pDes', { kind: 'designate', toUid: 'dm', fromUid: 'p1', fromName: 'Artur', label: 'curse', tokenId: 'tMonster', conditionId: 'curse', source: 'Artur' }), 'ALLOW');
await expect('player sends a prompt as somebody else', createAs('p1', 'campaigns/cT/session/current/prompts/pForged', { kind: 'surge', toUid: 'p2', fromUid: 'dm', fromName: 'DM', label: 'x' }), 'DENY');
await expect('non-member sends a prompt', createAs('outsider', 'campaigns/cT/session/current/prompts/pOut', { kind: 'note', toUid: 'dm', fromUid: 'outsider', fromName: 'x', label: 'x' }), 'DENY');
await expect('player resolves a prompt addressed to them', deleteAs('p1', 'campaigns/cT/session/current/prompts/pToP1'), 'ALLOW');
await expect("player resolves the DM's prompt", deleteAs('p1', 'campaigns/cT/session/current/prompts/pToDm'), 'DENY');
await expect('DM resolves the designate prompt', deleteAs('dm', 'campaigns/cT/session/current/prompts/pDes'), 'ALLOW');

section('logs (logDoorEvent, dice, combat log)');
await expect('player writes a log line as themselves', createAs('p1', 'campaigns/cT/log/l2', { type: 'note', actorUid: 'p1', actorName: 'Artur', message: 'Artur designates Orc Raider as their curse.', tone: null }), 'ALLOW');
await expect('player writes a log line as the DM', createAs('p1', 'campaigns/cT/log/l3', { type: 'note', actorUid: 'dm', actorName: 'DM', message: 'x', tone: null }), 'DENY');
await expect('player writes an old-style whisper line', createAs('p1', 'campaigns/cT/log/l4', { type: 'chat', actorUid: 'p1', actorName: 'Artur', message: '[Whisper to DM] psst' }), 'DENY');
await expect('non-member writes a log line', createAs('outsider', 'campaigns/cT/log/l5', { type: 'note', actorUid: 'outsider', actorName: 'x', message: 'x', tone: null }), 'DENY');
await expect('player rolls dice', createAs('p1', 'campaigns/cT/dice/d2', { rollerUid: 'p1', isPrivate: false }), 'ALLOW');
await expect('player rolls a private roll into the shared log', createAs('p1', 'campaigns/cT/dice/d3', { rollerUid: 'p1', isPrivate: true }), 'DENY');
await expect('player records a combat entry', createAs('p1', 'campaigns/cT/combatLog/e2', { kind: 'skill', ts: 2, createdBy: 'p1' }), 'ALLOW');
await expect("player records the entry's DM math", createAs('p1', 'campaigns/cT/combatLog/e2/private/dm', { targets: [] }), 'ALLOW');
await expect("player edits an entry's DM math", updateAs('p1', 'campaigns/cT/combatLog/e1/private/dm', { targets: [] }), 'DENY');
await expect('player writes the map runtime (doors, traps)', mergeAs('p1', 'campaigns/cT/mapRuntime/mapLive', { round: 2 }), 'ALLOW');
await expect('non-member writes the map runtime', mergeAs('outsider', 'campaigns/cT/mapRuntime/mapLive', { round: 3 }), 'DENY');

section('characters (live vitals, campaign stamping, member row)');
await expect('player persists their own live doc', updateAs('p1', 'characters/c1/live/current', { currentHp: 15 }), 'ALLOW');
await expect("player writes another player's live doc", updateAs('p2', 'characters/c1/live/current', { currentHp: 1 }), 'DENY');
await expect('grantee persists the granted live doc', updateAs('p2', 'characters/cGranted/live/current', { currentHp: 12 }), 'ALLOW');
await expect('owner DM writes a player live doc (party panel)', updateAs('dm', 'characters/c1/live/current', { currentHp: 14 }), 'ALLOW');
await expect('co-DM writes a player live doc', updateAs('codm', 'characters/c1/live/current', { currentHp: 13 }), 'ALLOW');
await expect("grantee stamps campaignIds on the DM's character (stampCharacterCampaigns catches)", updateAs('p2', 'characters/cGranted', {}, { transforms: [union('campaignIds', 'cT')], mask: [] }), 'DENY');
await expect('player stamps campaignIds on their own character', updateAs('p1', 'characters/c1', {}, { transforms: [union('campaignIds', 'cT')], mask: [] }), 'ALLOW');
await expect('player writes their own characterIds', updateAs('p1', 'campaigns/cT/members/p1', { characterIds: ['c1'] }), 'ALLOW');
await expect('player promotes their own row', updateAs('p1', 'campaigns/cT/members/p1', { role: 'co-dm' }), 'DENY');

// 0.8.351 (V-TABLE-B, plan decision 21): any DM of the campaign hosts "Run with the engine" — the run block
// `tableEngine` on the campaign doc (useTableEngine start / writeTableLease / end), and nothing else on that doc.
section('co-hosts: the table run block (campaigns/{id}.tableEngine)');
const runBlock = (uid) => ({ state: 'active', runId: `run-${uid}`, hostUid: uid, seed: 7, partySize: 2, hostLease: { clientId: `tab-${uid}` } });
await expect('owner starts a run (tableEngine + server updatedAt)', updateAs('dm', 'campaigns/cU', { tableEngine: runBlock('dm') }, { time: ['updatedAt'] }), 'ALLOW');
await expect('co-DM starts a run', updateAs('codm', 'campaigns/cU', { tableEngine: runBlock('codm') }, { time: ['updatedAt'] }), 'ALLOW');
await expect("non-owner 'dm' row starts a run", updateAs('dm2', 'campaigns/cU', { tableEngine: runBlock('dm2') }, { time: ['updatedAt'] }), 'ALLOW');
await expect('co-DM beats the host lease (tableEngine.hostLease)', commitAs('codm', [{
  update: { name: DOC('campaigns/cU'), fields: fieldsOf({ tableEngine: { hostLease: { clientId: 'tab-codm' } } }) },
  updateMask: { fieldPaths: ['tableEngine.hostLease'] }, currentDocument: { exists: true },
  updateTransforms: [serverTime('tableEngine.hostLease.ts'), serverTime('updatedAt')],
}]), 'ALLOW');
await expect('co-DM ends the run (state ended, lease null)', updateAs('codm', 'campaigns/cU', { tableEngine: { ...runBlock('codm'), state: 'ended', hostLease: null } }, { time: ['updatedAt'] }), 'ALLOW');
await expect('co-DM writes the run block without a server updatedAt', updateAs('codm', 'campaigns/cU', { tableEngine: runBlock('codm') }), 'DENY');
await expect('co-DM writes the run block with a client-clock updatedAt', updateAs('codm', 'campaigns/cU', { tableEngine: runBlock('codm'), updatedAt: new Date(0) }), 'DENY');
await expect('co-DM slips the name in beside the run block', updateAs('codm', 'campaigns/cU', { tableEngine: runBlock('codm'), name: 'Mine now' }, { time: ['updatedAt'] }), 'DENY');
await expect('co-DM writes the run block as a string', updateAs('codm', 'campaigns/cU', { tableEngine: 'active' }, { time: ['updatedAt'] }), 'DENY');
await expect('player starts a run', updateAs('p1', 'campaigns/cU', { tableEngine: runBlock('p1') }, { time: ['updatedAt'] }), 'DENY');
await expect('non-member starts a run', updateAs('outsider', 'campaigns/cU', { tableEngine: runBlock('outsider') }, { time: ['updatedAt'] }), 'DENY');
await expect('co-DM writes the engine record (engine/state)', mergeAs('codm', 'campaigns/cU/engine/state', { json: '{}' }), 'ALLOW');
await expect("co-DM stamps a seat's intent handled", (async () => {
  await seed('campaigns/cU/intents/iSeat', { uid: 'p1', handled: false });
  return updateAs('codm', 'campaigns/cU/intents/iSeat', { handled: true });
})(), 'ALLOW');

// 0.8.351 (V-TABLE-B): a player's explored squares during an engine run, kept per seat.
section('per-seat explored squares (campaigns/{id}/seatFog/{uid})');
await expect('player writes their own explored squares', mergeAs('p1', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '1,1;1,2' }, { time: ['updatedAt'] }), 'ALLOW');
await expect('player reads their own explored squares', getAs('p1', 'campaigns/cU/seatFog/p1'), 'ALLOW');
await expect("player reads another player's explored squares", getAs('p2', 'campaigns/cU/seatFog/p1'), 'DENY');
await expect("player writes another player's explored squares", mergeAs('p2', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '9,9' }), 'DENY');
await expect('player writes squares as an array', mergeAs('p1', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: ['1,1'] }), 'DENY');
await expect('player writes an extra field', mergeAs('p1', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '1,1', fogMode: 'manual' }), 'DENY');
await expect('non-member writes explored squares', mergeAs('outsider', 'campaigns/cU/seatFog/outsider', { runId: 'run-x', cells: '1,1' }), 'DENY');
await expect('co-DM reads a player\'s explored squares', getAs('codm', 'campaigns/cU/seatFog/p1'), 'ALLOW');
await expect('co-DM clears a player\'s explored squares at End', deleteAs('codm', 'campaigns/cU/seatFog/p1'), 'ALLOW');
// 0.8.353 (V-SIGHT-SEAT2): the DM brush ops a seat folded in (brushSeq) and the enemies it has sighted (seenIds).
await expect('player writes their trail with the brush seq and sighted ids', mergeAs('p1', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '1,1', brushSeq: 1730900000123, seenIds: 'kobold-a;kobold-b' }, { time: ['updatedAt'] }), 'ALLOW');
await expect('player writes a brush seq that is not a number', mergeAs('p1', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '1,1', brushSeq: '12' }), 'DENY');
await expect('player writes sighted ids as an array', mergeAs('p1', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '1,1', seenIds: ['kobold-a'] }), 'DENY');
await expect('player writes an oversized sighted-id string', mergeAs('p1', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '1,1', seenIds: 'x'.repeat(20001) }), 'DENY');
await expect("player writes another player's brush seq", mergeAs('p2', 'campaigns/cU/seatFog/p1', { runId: 'run-x', cells: '1,1', brushSeq: 5 }), 'DENY');
await expect('co-DM writes the fog doc with a brush delta', mergeAs('codm', 'campaigns/cU/session/current/mapState/fog', { revealedCells: ['1,1'], fogMode: 'manual', seatBrush: { runId: 'run-x', ops: [{ seq: 1, hide: '2,2' }] } }, { time: ['updatedAt'] }), 'ALLOW');
await expect('player writes a brush delta into the fog doc', mergeAs('p1', 'campaigns/cU/session/current/mapState/fog', { seatBrush: { runId: 'run-x', ops: [{ seq: 2, hide: '2,2' }] } }), 'DENY');

// ── 0.8.351 (V-PERM) ─────────────────────────────────────────────────────────────────────────────────────────────────
// Relays to every DM of the table (prompts to 'table-dms', utils/tableRelay.ts), the map share that follows campaign
// membership (editorMaps meta.campaignIds), death saves on the live doc, and the hidden-character token flag.
section("V-PERM: relay prompts to the table's DMs (toUid table-dms)");
{
  const P = 'campaigns/cT/session/current/prompts';
  const base = { toUid: 'table-dms', fromUid: 'p1', fromName: 'Artur', label: 'x', tokenId: 'tMonster' };
  const relay = (id, body, uid = 'p1') => createAs(uid, `${P}/${id}`, { ...base, ...body }, ['createdAt']);
  await expect('player relays a designation to the DMs', relay('rDes', { kind: 'designate', conditionId: 'curse', source: 'Artur' }), 'ALLOW');
  await expect('player relays a designation with an extra key', relay('rDes2', { kind: 'designate', conditionId: 'curse', source: 'Artur', applyTargets: [] }), 'DENY');
  await expect('player relays an unknown condition', relay('rDes3', { kind: 'designate', conditionId: 'owned', source: 'Artur' }), 'DENY');
  await expect('player relays onto a token that does not exist', relay('rDes4', { kind: 'designate', conditionId: 'curse', source: 'Artur', tokenId: 'tGhost' }), 'DENY');
  await expect('player relays without a server createdAt', createAs('p1', `${P}/rDes5`, { ...base, kind: 'designate', conditionId: 'curse', source: 'Artur', createdAt: new Date(0) }), 'DENY');
  await expect('player relays a designation as somebody else', relay('rDes6', { kind: 'designate', conditionId: 'curse', source: 'Artur', fromUid: 'p2' }), 'DENY');
  await expect('non-member relays a designation', relay('rDes7', { kind: 'designate', conditionId: 'curse', source: 'x', fromUid: 'outsider' }, 'outsider'), 'DENY');
  await expect('player relays a push of the monster', relay('rMove', { kind: 'forced-move', x: 5, y: 3, fromX: 3, fromY: 3, moveType: 'push', distance: 2 }), 'ALLOW');
  await expect('player relays a push of 25 squares', relay('rMove2', { kind: 'forced-move', x: 5, y: 3, fromX: 3, fromY: 3, moveType: 'push', distance: 25 }), 'DENY');
  await expect('player relays a teleport as forced movement', relay('rMove3', { kind: 'forced-move', x: 5, y: 3, fromX: 3, fromY: 3, moveType: 'teleport', distance: 2 }), 'DENY');
  await expect('player relays a fractional square', relay('rMove4', { kind: 'forced-move', x: 5.5, y: 3, fromX: 3, fromY: 3, moveType: 'slide', distance: 2 }), 'DENY');
  await expect('player relays a move that also sets HP', relay('rMove5', { kind: 'forced-move', x: 5, y: 3, fromX: 3, fromY: 3, moveType: 'pull', distance: 2, currentHp: 0 }), 'DENY');
  await expect('player relays temporary hit points', relay('rThp', { kind: 'temp-hp', amount: 5 }), 'ALLOW');
  await expect('player relays 0 temporary hit points', relay('rThp2', { kind: 'temp-hp', amount: 0 }), 'DENY');
  await expect('player relays 9999 temporary hit points', relay('rThp3', { kind: 'temp-hp', amount: 9999 }), 'DENY');
  await expect('player relays a condition (add, save ends)', relay('rCond', { kind: 'condition', op: 'add', conditionId: 'slowed', source: 'Artur', duration: 'saveEnds' }), 'ALLOW');
  await expect('player relays a condition until their next turn ends (whose)', relay('rCond2', { kind: 'condition', op: 'add', conditionId: 'dazed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tP1' }), 'ALLOW');
  await expect('player relays a condition removal', relay('rCond3', { kind: 'condition', op: 'remove', conditionId: 'curse', source: 'Artur', duration: 'encounter' }), 'ALLOW');
  await expect('player relays a condition with op set', relay('rCond4', { kind: 'condition', op: 'set', conditionId: 'slowed', source: 'Artur', duration: 'saveEnds' }), 'DENY');
  await expect('player relays a condition with a forever duration', relay('rCond5', { kind: 'condition', op: 'add', conditionId: 'slowed', source: 'Artur', duration: 'forever' }), 'DENY');
  await expect('player relays a condition whose turn is a number', relay('rCond6', { kind: 'condition', op: 'add', conditionId: 'slowed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 7 }), 'DENY');
  // 0.8.351 (V-PERM-B) makes apply-damage a table-DM shape of its own; this one (a tokenId, no targets) is still refused.
  await expect('player sends an apply-damage to table-dms with a tokenId and no targets', relay('rDmg', { kind: 'apply-damage', applyTargets: [] }), 'DENY');
  // 0.8.353 (V-PERM-C, decision 7) makes 'surge' a table-DM shape of its own (validSurgeSpendRelay): this one is accepted.
  await expect('player sends a surge prompt to table-dms (V-PERM-C: a shape of its own)', relay('rSurge', { kind: 'surge', amount: 3 }), 'ALLOW');
  await expect('player still sends an old-style designate to the owner uid', createAs('p1', `${P}/rOld`, { kind: 'designate', toUid: 'dm', fromUid: 'p1', fromName: 'Artur', label: 'x', tokenId: 'tMonster', conditionId: 'curse', source: 'Artur' }), 'ALLOW');
  await expect('co-DM watches the relays (toUid table-dms)', listAs('codm', 'campaigns/cT/session/current', 'prompts', ['toUid', 'EQUAL', 'table-dms']), 'ALLOW');
  await expect("non-owner 'dm' row watches the relays", listAs('dm2', 'campaigns/cT/session/current', 'prompts', ['toUid', 'EQUAL', 'table-dms']), 'ALLOW');
  await expect('co-DM reads a relay inside the claim transaction', getAs('codm', `${P}/rDes`), 'ALLOW');
  await expect('co-DM claims (deletes) a designation relay', deleteAs('codm', `${P}/rDes`), 'ALLOW');
  await expect("non-owner 'dm' row claims a relay", deleteAs('dm2', `${P}/rMove`), 'ALLOW');
  await expect('player deletes a relay (not theirs to claim)', deleteAs('p1', `${P}/rThp`), 'DENY');
  await expect('owner claims a relay', deleteAs('dm', `${P}/rThp`), 'ALLOW');
  await expect('co-DM lands a claimed push (writes the monster)', mergeAs('codm', `${T}/tMonster`, { x: 5, y: 3 }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('co-DM lands claimed temporary hit points', mergeAs('codm', `${T}/tMonster`, { tempHp: 5 }, { time: ['updatedAt'] }), 'ALLOW');
}

section('V-PERM: a map shared with a campaign follows its membership (editorMaps meta.campaignIds)');
{
  // cJ: the owner dm, player p1 from the start, p3 who joined after the map was shared (not in sharedWith).
  await seed('campaigns/cJ', { dmUid: 'dm', name: 'cJ', memberUids: ['dm', 'p1', 'p3'], sharedMapIds: ['mapJoin'], settings: {}, updatedAt: now });
  await seed('campaigns/cJ/members/p3', { uid: 'p3', role: 'player', characterIds: [], joinedAt: now });
  await seed('campaigns/cOther', { dmUid: 'dm', name: 'cOther', memberUids: ['dm', 'p2'], settings: {}, updatedAt: now });
  await seed('users/dm/editorMaps/mapJoin', { meta: { name: 'Join', visibility: 'shared', sharedWith: ['p1'], campaignIds: ['cJ'] }, tokens: [] });
  await seed('users/dm/editorMaps/mapJoinPriv', { meta: { name: 'Locked', visibility: 'private', sharedWith: [], campaignIds: ['cJ'] }, tokens: [] });
  await seed('users/dm/editorMaps/mapJoin4', { meta: { name: 'Fourth', visibility: 'shared', sharedWith: [], campaignIds: ['cGone', 'cOther', 'cU', 'cJ'] }, tokens: [] });
  await seed('users/dm/editorMaps/mapJoin5', { meta: { name: 'Fifth', visibility: 'shared', sharedWith: [], campaignIds: ['cGone', 'cOther', 'cU', 'cT', 'cJ'] }, tokens: [] });
  await seed('users/dm/editorMaps/mapOld', { meta: { name: 'Before the stamp', visibility: 'shared', sharedWith: ['p1'] }, tokens: [] });
  await expect('late joiner reads a map shared with their campaign', getAs('p3', 'users/dm/editorMaps/mapJoin'), 'ALLOW');
  await expect('member at share time still reads it (sharedWith)', getAs('p1', 'users/dm/editorMaps/mapJoin'), 'ALLOW');
  await expect('a member of another campaign reads it', getAs('p2', 'users/dm/editorMaps/mapJoin'), 'DENY');
  await expect('signed-in non-member reads it', getAs('outsider', 'users/dm/editorMaps/mapJoin'), 'DENY');
  await expect('signed-out reads it', getAs(null, 'users/dm/editorMaps/mapJoin'), 'DENY');
  // The stamp is the share: a campaign map whose meta.visibility an old editor save reset to 'private' reads too.
  await expect("late joiner reads a campaign map an old editor save left 'private'", getAs('p3', 'users/dm/editorMaps/mapJoinPriv'), 'ALLOW');
  await expect("a non-member reads that 'private' campaign map", getAs('outsider', 'users/dm/editorMaps/mapJoinPriv'), 'DENY');
  await expect('late joiner reads a map whose 4th campaign is theirs (1st is deleted)', getAs('p3', 'users/dm/editorMaps/mapJoin4'), 'ALLOW');
  await expect('late joiner reads a map whose 5th campaign is theirs (4 unrolled)', getAs('p3', 'users/dm/editorMaps/mapJoin5'), 'DENY');
  await expect("late joiner reads a map shared before the stamp (needs the owner's re-stamp)", getAs('p3', 'users/dm/editorMaps/mapOld'), 'DENY');
  await expect('owner stamps the campaign onto a map (stampMapCampaigns)', updateAs('dm', 'users/dm/editorMaps/mapOld', {}, { transforms: [union('meta.campaignIds', 'cJ')], mask: [] }), 'ALLOW');
  await expect('late joiner reads it after the stamp', getAs('p3', 'users/dm/editorMaps/mapOld'), 'ALLOW');
  await expect("player stamps a campaign onto the DM's map", updateAs('p3', 'users/dm/editorMaps/mapJoinPriv', {}, { transforms: [union('meta.campaignIds', 'cJ')], mask: [] }), 'DENY');
  await expect('late joiner still reads a DELETED map as DENY (loadMap: unavailable)', getAs('p3', 'users/dm/editorMaps/mapGoneJ'), 'DENY');
  // A player who leaves: out of memberUids, and never in sharedWith → the map closes to them.
  await seed('campaigns/cJ', { dmUid: 'dm', name: 'cJ', memberUids: ['dm', 'p1'], sharedMapIds: ['mapJoin'], settings: {}, updatedAt: now });
  await expect('a player who left reads the campaign map', getAs('p3', 'users/dm/editorMaps/mapJoin'), 'DENY');
  await expect('owner unshares (arrayRemove the campaign)', updateAs('dm', 'users/dm/editorMaps/mapOld', {}, { transforms: [remove('meta.campaignIds', 'cJ')], mask: [] }), 'ALLOW');
}

section("V-PERM: death saves on the character's live doc (the tracker's death save for players)");
await expect('player keeps their failed death saves on their live doc', updateAs('p1', 'characters/c1/live/current', { deathSaves: { failures: 1 } }, { mask: ['deathSaves.failures'] }), 'ALLOW');
await expect("grantee keeps the granted character's death saves", updateAs('p2', 'characters/cGranted/live/current', { deathSaves: { failures: 2 } }, { mask: ['deathSaves.failures'] }), 'ALLOW');
await expect("player writes another player's death saves", updateAs('p2', 'characters/c1/live/current', { deathSaves: { failures: 3 } }, { mask: ['deathSaves.failures'] }), 'DENY');
await expect('co-DM mirrors a tracker death save onto the live doc', updateAs('codm', 'characters/c1/live/current', { deathSaves: { failures: 2 } }, { mask: ['deathSaves.failures'] }), 'ALLOW');
await expect('owner DM reads the failures (the tracker)', getAs('dm', 'characters/c1/live/current'), 'ALLOW');

section("V-PERM: a hidden character's token carries the flag (hiddenWithCharacter)");
// tP1 changed hands above (the ownerId case) — a fresh token of p1's for these cells.
await seed(`${T}/tHid`, { name: 'Artur (2)', x: 1, y: 2, ownerId: 'p1', characterId: 'c1', isPlayerControlled: true, hidden: false });
await expect("owner flags a player's token hidden with its character", mergeAs('dm', `${T}/tHid`, { hidden: true, hiddenWithCharacter: true }, { time: ['updatedAt'] }), 'ALLOW');
await expect('co-DM un-flags it when the character is revealed', mergeAs('codm', `${T}/tHid`, { hidden: false, hiddenWithCharacter: false }, { time: ['updatedAt'] }), 'ALLOW');
await expect("player flags another player's token", mergeAs('p2', `${T}/tHid`, { hidden: true }), 'DENY');
// Known, unchanged: a player may write any field of their OWN token, `hidden` included — the board's concealment
// (isTokenConcealed reads the campaign's hiddenCharacterIds) is what keeps a hidden character off the others' boards.
await expect('player un-hides their own token (known: owner may write their token)', mergeAs('p1', `${T}/tHid`, { hidden: false }), 'ALLOW');
// ── end 0.8.351 (V-PERM) ─────────────────────────────────────────────────────────────────────────────────────────────

// ── 0.8.351 (V-PERM-B) ───────────────────────────────────────────────────────────────────────────────────────────────
// A player's damage request and heal, and a DM's surge change on a character another DM runs, go to every DM of the
// table (utils/tableRelay.ts applyDamageRelay / healRelay / surgeAdjustRelay; firestore.rules "0.8.351 (V-PERM-B)").
section("V-PERM-B: damage requests, heals and surge changes to the table's DMs");
{
  const P = 'campaigns/cT/session/current/prompts';
  const dmg = { kind: 'apply-damage', toUid: 'table-dms', fromUid: 'p1', fromName: 'Artur', label: 'Twin Strike: apply 7 damage to 1 target',
    applyTargets: [{ tokenId: 'tMonster', damage: 7, hit: true }], damageType: 'untyped', applyEffects: [], alwaysEffects: [], missEffects: [],
    attackerTokenId: 'tP1' };
  const send = (id, body, uid = 'p1') => createAs(uid, `${P}/${id}`, body, ['createdAt']);
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([key]) => key !== k));
  await expect('player sends a damage request to the DMs', send('bDmg', dmg), 'ALLOW');
  await expect('player sends one whose push they place themselves (forcedMoveByPlayer)', send('bDmg2', { ...dmg, forcedMoveByPlayer: true }), 'ALLOW');
  await expect('player sends one with no attacker token (null)', send('bDmg3', { ...dmg, attackerTokenId: null }), 'ALLOW');
  await expect('player sends one with riders on every line', send('bDmg4', { ...dmg, applyEffects: [{ kind: 'condition', conditionId: 'slowed', duration: { type: 'saveEnds' } }], alwaysEffects: [{ kind: 'ongoing', amount: 5, damageType: 'fire' }], missEffects: [{ kind: 'condition', conditionId: 'dazed' }] }), 'ALLOW');
  await expect('player sends a damage request with an extra key', send('bDmg5', { ...dmg, currentHp: 0 }), 'DENY');
  await expect('player sends a damage request with a tokenId (not a key of this shape)', send('bDmg6', { ...dmg, tokenId: 'tMonster' }), 'DENY');
  await expect('player sends a damage request with no targets list', send('bDmg7', without(dmg, 'applyTargets')), 'DENY');
  await expect('player sends a damage request with an empty targets list', send('bDmg8', { ...dmg, applyTargets: [] }), 'DENY');
  await expect('player sends a damage request with 31 targets', send('bDmg9', { ...dmg, applyTargets: many(31, (i) => ({ tokenId: `t${i}`, damage: 1, hit: true })) }), 'DENY');
  await expect('player sends a damage request with 30 targets', send('bDmg10', { ...dmg, applyTargets: many(30, (i) => ({ tokenId: `t${i}`, damage: 1, hit: true })) }), 'ALLOW');
  await expect('player sends a damage request with 21 hit riders', send('bDmg11', { ...dmg, applyEffects: many(21, () => ({ kind: 'condition', conditionId: 'slowed' })) }), 'DENY');
  await expect('player sends a damage request whose targets are not a list', send('bDmg12', { ...dmg, applyTargets: { tokenId: 'tMonster', damage: 7 } }), 'DENY');
  await expect('player sends a damage type of 41 characters', send('bDmg13', { ...dmg, damageType: 'x'.repeat(41) }), 'DENY');
  await expect('player sends forcedMoveByPlayer as a string', send('bDmg14', { ...dmg, forcedMoveByPlayer: 'yes' }), 'DENY');
  // 0.8.367 (lane P, cPqkTY5A): the attack's form, damage type and template, for the effect the DM's approval draws.
  await expect('player sends a damage request with its attack form and template (attackFx)', send('bDmgFx1', { ...dmg, attackFx: { form: 'areaBurst 1', damageType: 'fire', area: { shape: 'burst', box: { x: 1, y: 1, w: 3, h: 3 } } } }), 'ALLOW');
  await expect('player sends attackFx with a wall of 40 squares', send('bDmgFx2', { ...dmg, attackFx: { form: 'wall 8', area: { shape: 'wall', cells: many(40, (i) => ({ x: i, y: 0 })) } } }), 'ALLOW');
  await expect('player sends attackFx with a wall of 41 squares', send('bDmgFx3', { ...dmg, attackFx: { form: 'wall 8', area: { shape: 'wall', cells: many(41, (i) => ({ x: i, y: 0 })) } } }), 'DENY');
  await expect('player sends attackFx with an extra key', send('bDmgFx4', { ...dmg, attackFx: { form: 'ranged 10', currentHp: 0 } }), 'DENY');
  await expect('player sends attackFx with a 41-character form', send('bDmgFx5', { ...dmg, attackFx: { form: 'x'.repeat(41) } }), 'DENY');
  await expect('player sends attackFx as a string', send('bDmgFx6', { ...dmg, attackFx: 'ranged 10' }), 'DENY');
  await expect('player sends a damage request with a client-clock createdAt', createAs('p1', `${P}/bDmg15`, { ...dmg, createdAt: new Date(0) }), 'DENY');
  await expect('player sends a damage request as somebody else', send('bDmg16', { ...dmg, fromUid: 'p2' }), 'DENY');
  await expect('non-member sends a damage request', send('bDmg17', { ...dmg, fromUid: 'outsider' }, 'outsider'), 'DENY');
  await expect('player sends a damage request with a 201-character label', send('bDmg18', { ...dmg, label: 'x'.repeat(201) }), 'DENY');
  await expect('player still sends an old-style damage request to the owner uid', createAs('p1', `${P}/bDmgOld`, { ...dmg, toUid: 'dm' }), 'ALLOW');
  await expect('co-DM watches the damage requests (toUid table-dms)', listAs('codm', 'campaigns/cT/session/current', 'prompts', ['toUid', 'EQUAL', 'table-dms']), 'ALLOW');
  await expect('co-DM claims (deletes) a damage request', deleteAs('codm', `${P}/bDmg`), 'ALLOW');
  await expect('player deletes a damage request (not theirs to claim)', deleteAs('p1', `${P}/bDmg2`), 'DENY');
  await expect("non-owner 'dm' row claims a damage request", deleteAs('dm2', `${P}/bDmg2`), 'ALLOW');
  await expect('co-DM applies the claimed damage to the monster', mergeAs('codm', `${T}/tMonster`, { currentHp: 39 }, { time: ['updatedAt'] }), 'ALLOW');
  await expect("co-DM applies a claimed hit to a linked character's live doc", updateAs('codm', 'characters/c1/live/current', { currentHp: 13 }), 'ALLOW');

  const heal = { kind: 'heal', toUid: 'table-dms', fromUid: 'p1', fromName: 'Artur', label: 'Inspiring Word: Orc Raider regains 9 hit points', tokenId: 'tMonster', amount: 9 };
  await expect('player relays a heal on a monster or NPC to the DMs', send('bHeal', heal), 'ALLOW');
  await expect('player relays a heal on a character the DM runs (its token)', send('bHeal2', { ...heal, tokenId: 'tNpc' }), 'ALLOW');
  await expect('player relays a heal of 0', send('bHeal3', { ...heal, amount: 0 }), 'DENY');
  await expect('player relays a heal of 1000', send('bHeal4', { ...heal, amount: 1000 }), 'DENY');
  await expect('player relays a heal of 2.5', send('bHeal5', { ...heal, amount: 2.5 }), 'DENY');
  await expect('player relays a heal on a token that does not exist', send('bHeal6', { ...heal, tokenId: 'tGhost' }), 'DENY');
  await expect('player relays a heal with an extra key', send('bHeal7', { ...heal, currentHp: 46 }), 'DENY');
  await expect('player relays a heal without a token', send('bHeal8', without(heal, 'tokenId')), 'DENY');
  await expect('co-DM claims a heal on a monster and writes it in one commit', commitAs('codm', [
    { delete: DOC(`${P}/bHeal`) },
    { update: { name: DOC(`${T}/tMonster`), fields: fieldsOf({ currentHp: 46 }) }, updateMask: { fieldPaths: ['currentHp'] } },
  ]), 'ALLOW');
  // A character's heal is claimed in ONE transaction with its live-doc write (claimVttPromptWithLivePatch).
  await expect("co-DM claims a heal + writes the DM-run character's live doc in one commit (linked)", commitAs('codm', [
    { delete: DOC(`${P}/bHeal2`) },
    { update: { name: DOC('characters/cNpc/live/current'), fields: fieldsOf({ currentHp: 20 }) }, updateMask: { fieldPaths: ['currentHp'] }, currentDocument: { exists: true } },
  ]), 'ALLOW');

  await seed('characters/cLoose/live/current', { currentHp: 10, maxHp: 20, surgesUsed: 2, maxSurges: 6, updatedBy: 'x' });
  const surge = { kind: 'surge-adjust', toUid: 'table-dms', fromUid: 'codm', fromName: 'Cora', label: 'mark a healing surge spent on Unlinked', charId: 'cLoose', amount: -1 };
  await expect("co-DM sends a surge change for the owner's character to the DMs", send('bSurge', surge, 'codm'), 'ALLOW');
  await expect("non-owner 'dm' row sends a surge change (+1)", send('bSurge2', { ...surge, fromUid: 'dm2', fromName: 'D2', amount: 1, charId: 'cNpc' }, 'dm2'), 'ALLOW');
  await expect('player sends a surge change to the DMs', send('bSurge3', { ...surge, fromUid: 'p1', fromName: 'Artur' }), 'DENY');
  await expect('co-DM sends a surge change of 2', send('bSurge4', { ...surge, amount: 2 }, 'codm'), 'DENY');
  await expect('co-DM sends a surge change of 0', send('bSurge5', { ...surge, amount: 0 }, 'codm'), 'DENY');
  await expect('co-DM sends a surge change of -1.5', send('bSurge6', { ...surge, amount: -1.5 }, 'codm'), 'DENY');
  await expect('co-DM sends a surge change with a tokenId', send('bSurge7', { ...surge, tokenId: 'tNpc' }, 'codm'), 'DENY');
  await expect('co-DM sends a surge change with no character', send('bSurge8', without(surge, 'charId'), 'codm'), 'DENY');
  // The claim and the live write are one commit: the co-DM may not write an UNLINKED character of the owner's, so the
  // whole commit fails and the prompt stays for the owner's tab.
  await expect("co-DM claims a surge change + writes an unlinked character's live doc (refused as one)", commitAs('codm', [
    { delete: DOC(`${P}/bSurge`) },
    { update: { name: DOC('characters/cLoose/live/current'), fields: fieldsOf({ surgesUsed: 3 }) }, updateMask: { fieldPaths: ['surgesUsed'] }, currentDocument: { exists: true } },
  ]), 'DENY');
  await expect('the refused claim left the surge change in place (the owner reads it)', getAs('dm', `${P}/bSurge`), 'ALLOW');
  await expect("the owner's tab claims it + writes their own character's live doc in one commit", commitAs('dm', [
    { delete: DOC(`${P}/bSurge`) },
    { update: { name: DOC('characters/cLoose/live/current'), fields: fieldsOf({ surgesUsed: 3 }) }, updateMask: { fieldPaths: ['surgesUsed'] }, currentDocument: { exists: true } },
  ]), 'ALLOW');
  await expect('the claimed surge change is gone', getAs('dm', `${P}/bSurge`), 'NOTFOUND');
  await expect("co-DM claims a surge change + writes a LINKED character's live doc in one commit", commitAs('codm', [
    { delete: DOC(`${P}/bSurge2`) },
    { update: { name: DOC('characters/cNpc/live/current'), fields: fieldsOf({ surgesUsed: 1 }) }, updateMask: { fieldPaths: ['surgesUsed'] }, currentDocument: { exists: true } },
  ]), 'ALLOW');
}
// ── end 0.8.351 (V-PERM-B) ───────────────────────────────────────────────────────────────────────────────────────────

// ── 0.8.353 (V-PERM-C) ───────────────────────────────────────────────────────────────────────────────────────────────
// Plan decision 7: "can spend a healing surge" for a character the DMs run goes to every DM of the table
// (utils/tableSurgeRelay.ts surgeSpendRelay; firestore.rules validSurgeSpendRelay) and is spent in one commit with the
// character's live doc; a co-DM of the campaign the live doc names may write it (isDmOfLiveCampaign) — the reach the
// owner had; a co-DM takes over a lapsed engine lease; decision 8's hero mirror on a player's own token.
section("V-PERM-C: surge choices to the table's DMs, a co-DM's live-doc reach, the lease takeover, the hero mirror");
{
  const P = 'campaigns/cT/session/current/prompts';
  const send = (id, body, uid = 'p1') => createAs(uid, `${P}/${id}`, body, ['createdAt']);
  const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([key]) => key !== k));
  const sg = { kind: 'surge', toUid: 'table-dms', fromUid: 'p1', fromName: 'Artur', label: 'Inspiring Word: The Spy can spend a healing surge (+4 HP)', tokenId: 'tNpc', amount: 4 };
  await expect('player sends "can spend a healing surge" for a DM-run character to the DMs', send('cSurge', sg), 'ALLOW');
  await expect('player sends one with no extra hit points (0)', send('cSurge2', { ...sg, amount: 0 }), 'ALLOW');
  await expect('co-DM sends one for a character another DM runs', send('cSurge3', { ...sg, fromUid: 'codm', fromName: 'Cora' }, 'codm'), 'ALLOW');
  await expect('player sends one with extra 1000', send('cSurge4', { ...sg, amount: 1000 }), 'DENY');
  await expect('player sends one with extra -1', send('cSurge5', { ...sg, amount: -1 }), 'DENY');
  await expect('player sends one with extra 2.5', send('cSurge6', { ...sg, amount: 2.5 }), 'DENY');
  await expect('player sends one with no amount', send('cSurge7', without(sg, 'amount')), 'DENY');
  await expect('player sends one on a token that does not exist', send('cSurge8', { ...sg, tokenId: 'tGhost' }), 'DENY');
  await expect('player sends one with no token', send('cSurge9', without(sg, 'tokenId')), 'DENY');
  await expect('player sends one with an extra key (charId)', send('cSurge10', { ...sg, charId: 'cNpc' }), 'DENY');
  await expect('player sends one with a client-clock createdAt', createAs('p1', `${P}/cSurge11`, { ...sg, createdAt: new Date(0) }), 'DENY');
  await expect('player sends one as somebody else', send('cSurge12', { ...sg, fromUid: 'p2' }), 'DENY');
  await expect('non-member sends one', send('cSurge13', { ...sg, fromUid: 'outsider' }, 'outsider'), 'DENY');
  await expect('player still sends the old surge prompt to a uid (their own player)', createAs('p1', `${P}/cSurgeOld`, { ...sg, toUid: 'p2' }), 'ALLOW');
  await expect('co-DM watches them (toUid table-dms)', listAs('codm', 'campaigns/cT/session/current', 'prompts', ['toUid', 'EQUAL', 'table-dms']), 'ALLOW');
  await expect('player deletes (claims) one — not theirs', deleteAs('p1', `${P}/cSurge2`), 'DENY');
  await expect("co-DM spends it: claim + the DM-run (linked) character's live doc in one commit", commitAs('codm', [
    { delete: DOC(`${P}/cSurge`) },
    { update: { name: DOC('characters/cNpc/live/current'), fields: fieldsOf({ currentHp: 20, surgesUsed: 1, conditions: [] }) }, updateMask: { fieldPaths: ['currentHp', 'surgesUsed', 'conditions'] }, currentDocument: { exists: true } },
  ]), 'ALLOW');
  await expect('the spent prompt is gone', getAs('dm', `${P}/cSurge`), 'NOTFOUND');
  await expect("non-owner 'dm' row dismisses one (claims it)", deleteAs('dm2', `${P}/cSurge2`), 'ALLOW');

  // isDmOfLiveCampaign: a live doc that names this campaign (the player's table stamped it) but a character NOT linked
  // to it in the first three campaignIds — the owner could write it, a co-DM could not.
  await seed('characters/cPlayed', { ownerUid: 'dm', name: 'Played here, linked 4th', campaignIds: ['cGone', 'cOther', 'cU', 'cT'], visibility: 'private' });
  await seed('characters/cPlayed/live/current', { currentHp: 8, maxHp: 20, surgesUsed: 1, maxSurges: 6, campaignId: 'cT', updatedBy: 'x' });
  await seed('characters/cElse', { ownerUid: 'p2', name: 'Another table', campaignIds: [], visibility: 'private' });
  await seed('characters/cElse/live/current', { currentHp: 8, maxHp: 20, campaignId: 'cOther', updatedBy: 'x' });
  await expect('owner writes a live doc that names the campaign (unchanged arm)', updateAs('dm', 'characters/cPlayed/live/current', { currentHp: 9 }), 'ALLOW');
  await expect("co-DM writes a live doc that names the campaign (4th link) — the owner's reach", updateAs('codm', 'characters/cPlayed/live/current', { currentHp: 10 }), 'ALLOW');
  await expect("non-owner 'dm' row writes it", updateAs('dm2', 'characters/cPlayed/live/current', { currentHp: 11 }), 'ALLOW');
  await expect('co-DM reads it', getAs('codm', 'characters/cPlayed/live/current'), 'ALLOW');
  await expect('a player of the campaign writes it', updateAs('p1', 'characters/cPlayed/live/current', { currentHp: 1 }), 'DENY');
  await expect('a player of the campaign reads it (other heroes: the token mirror only)', getAs('p1', 'characters/cPlayed/live/current'), 'DENY');
  await expect("co-DM writes a live doc that names ANOTHER campaign they don't run", updateAs('codm', 'characters/cElse/live/current', { currentHp: 1 }), 'DENY');
  await expect('co-DM creates a live doc for an unlinked character (no doc to name a campaign yet)', createAs('codm', 'characters/cLoose/live/fresh', { currentHp: 5, campaignId: 'cT' }), 'DENY');
  // The surge change V-PERM-B left for the owner's tab: a co-DM tab may now land it when the live doc names this table.
  const adj = { kind: 'surge-adjust', toUid: 'table-dms', fromUid: 'dm2', fromName: 'D2', label: 'mark a healing surge spent', charId: 'cPlayed', amount: -1 };
  await expect('a DM queues a surge change for that character to the DMs', send('cAdj', adj, 'dm2'), 'ALLOW');
  await expect('co-DM claims it + writes the live doc that names the campaign, in one commit', commitAs('codm', [
    { delete: DOC(`${P}/cAdj`) },
    { update: { name: DOC('characters/cPlayed/live/current'), fields: fieldsOf({ surgesUsed: 2 }) }, updateMask: { fieldPaths: ['surgesUsed'] }, currentDocument: { exists: true } },
  ]), 'ALLOW');

  // Item 4: a surge change to a player's uid (their character the DM cannot write) — only that player's tabs claim it.
  await seed(`${P}/cHeld`, { kind: 'surge-adjust', toUid: 'p1', fromUid: 'dm', fromName: 'DM', label: 'mark a healing surge spent', charId: 'c1', amount: -1 });
  await expect("player claims the DM's queued change + writes their live doc in one commit", commitAs('p1', [
    { delete: DOC(`${P}/cHeld`) },
    { update: { name: DOC('characters/c1/live/current'), fields: fieldsOf({ surgesUsed: 1 }) }, updateMask: { fieldPaths: ['surgesUsed'] }, currentDocument: { exists: true } },
  ]), 'ALLOW');
  await expect('the claimed change is gone (a second tab finds nothing to land)', getAs('p1', `${P}/cHeld`), 'NOTFOUND');
  await seed(`${P}/cHeld2`, { kind: 'surge-adjust', toUid: 'p1', fromUid: 'dm', fromName: 'DM', label: 'x', charId: 'c1', amount: -1 });
  await expect('another player claims a change addressed to p1', deleteAs('p2', `${P}/cHeld2`), 'DENY');

  // Decision 7, second half: a co-DM's tab takes over a lapsed table lease (writesTableEngineOnly; the client's
  // transaction writes only over the lease it watched lapse — composables/tableLeaseTakeover.ts).
  await seed('campaigns/cL', { dmUid: 'dm', name: 'cL', memberUids: MEMBERS, settings: {}, updatedAt: now,
    tableEngine: { state: 'active', runId: 'r1', hostUid: 'dm', hostLease: { clientId: 'tabDm', ts: new Date(Date.now() - 120000) } } });
  for (const uid of MEMBERS) await seed(`campaigns/cL/members/${uid}`, { uid, username: uid, joinedAt: now, ...ROWS[uid] });
  const lease = (id) => ({ tableEngine: { hostLease: { clientId: id } } });
  const leaseOpts = { time: ['updatedAt', 'tableEngine.hostLease.ts'], mask: ['tableEngine.hostLease.clientId'] };
  await expect('co-DM takes over the lapsed lease (tableEngine.hostLease + updatedAt)', updateAs('codm', 'campaigns/cL', lease('tabCora'), leaseOpts), 'ALLOW');
  await expect("non-owner 'dm' row takes it over", updateAs('dm2', 'campaigns/cL', lease('tabD2'), leaseOpts), 'ALLOW');
  await expect('a player takes the lease', updateAs('p1', 'campaigns/cL', lease('tabP1'), leaseOpts), 'DENY');
  await expect('co-DM takes the lease and renames the campaign in the same write', updateAs('codm', 'campaigns/cL', { name: 'mine', ...lease('tabCora') }, { time: leaseOpts.time, mask: ['name', 'tableEngine.hostLease.clientId'] }), 'DENY');

  // Decision 8: a player writes their OWN hero's public state on their own token; never another player's.
  await seed(`${T}/tMine`, { name: 'Artur (3)', x: 2, y: 2, ownerId: 'p1', characterId: 'c1', isPlayerControlled: true, hidden: false });
  await expect("player mirrors their hero's state onto their own token (heroState)", mergeAs('p1', `${T}/tMine`, { heroState: { wound: 'bloodied', conditions: ['prone'] }, currentHp: 9 }, { time: ['updatedAt'] }), 'ALLOW');
  await expect("player writes another player's hero state", mergeAs('p2', `${T}/tMine`, { heroState: { wound: 'healthy', conditions: [] } }), 'DENY');
  await expect('co-DM mirrors a hero state from the live doc onto its token', mergeAs('codm', `${T}/tMine`, { heroState: { wound: 'dying', conditions: [] } }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('another player reads the token (the public mirror)', getAs('p2', `${T}/tMine`), 'ALLOW');
  await expect("another player reads that hero's live doc", getAs('p2', 'characters/c1/live/current'), 'DENY');
}
// ── end 0.8.353 (V-PERM-C)

// ── Update 2 (B1): the table's drawings ─────────────────────────────────────────────────────────────────────────
// A member draws as themselves while the session lets players draw; a DM always; the mark is bounded and stamped by
// the server; its maker or a DM removes it; nobody edits one. The client's limits are utils/drawings.ts DRAW_LIMITS.
{
  section('Update 2 (B1): drawings on the map');
  const D = 'campaigns/cT/session/current/drawings';
  const stroke = (by, over = {}) => ({ tool: 'freehand', points: [1, 1, 2, 2.5, 3, 1], color: '#e05252', width: 2, by, byName: by, mapId: 'mapGone', floor: 0, ...over });
  const at = ['at'];
  await expect('player lists the drawings of the map on the table', listAs('p1', 'campaigns/cT/session/current', 'drawings', ['mapId', 'EQUAL', 'mapGone']), 'ALLOW');
  await expect('non-member lists the drawings', listAs('outsider', 'campaigns/cT/session/current', 'drawings', ['mapId', 'EQUAL', 'mapGone']), 'DENY');
  await expect('player draws as themselves (the session has no drawing field: everyone may)', createAs('p1', `${D}/d1`, stroke('p1'), at), 'ALLOW');
  await expect('player draws as somebody else', createAs('p1', `${D}/dForged`, stroke('p2'), at), 'DENY');
  await expect('non-member draws', createAs('outsider', `${D}/dOut`, stroke('outsider'), at), 'DENY');
  await expect('signed-out draws', createAs(null, `${D}/dAnon`, stroke('anon'), at), 'DENY');
  await expect('a drawing without the server clock', createAs('p1', `${D}/dNoClock`, { ...stroke('p1'), at: now }), 'DENY');
  await expect('a drawing with an extra field', createAs('p1', `${D}/dExtra`, stroke('p1', { note: 'x' }), at), 'DENY');
  await expect('a drawing with a tool that is not one', createAs('p1', `${D}/dTool`, stroke('p1', { tool: 'eraser' }), at), 'DENY');
  await expect('a drawing with a colour that is not #rrggbb', createAs('p1', `${D}/dColor`, stroke('p1', { color: 'red' }), at), 'DENY');
  await expect('a drawing with a width of 9', createAs('p1', `${D}/dWidth`, stroke('p1', { width: 9 }), at), 'DENY');
  await expect('a drawing with one point', createAs('p1', `${D}/dShort`, stroke('p1', { points: [1, 1] }), at), 'DENY');
  await expect('a drawing with 801 numbers', createAs('p1', `${D}/dLong`, stroke('p1', { points: Array.from({ length: 801 }, (_, i) => i % 30) }), at), 'DENY');
  await expect('a drawing with 800 numbers (the limit)', createAs('p1', `${D}/dMax`, stroke('p1', { points: Array.from({ length: 800 }, (_, i) => i % 30) }), at), 'ALLOW');
  await expect('words: a text drawing with its text', createAs('p1', `${D}/dText`, stroke('p1', { tool: 'text', points: [4, 4, 4, 4], text: 'Trap here' }), at), 'ALLOW');
  await expect('a text drawing with no text', createAs('p1', `${D}/dTextNone`, stroke('p1', { tool: 'text', points: [4, 4, 4, 4] }), at), 'DENY');
  await expect('a text drawing of 81 letters', createAs('p1', `${D}/dTextLong`, stroke('p1', { tool: 'text', points: [4, 4, 4, 4], text: 'x'.repeat(81) }), at), 'DENY');
  await expect('a line carrying text', createAs('p1', `${D}/dLineText`, stroke('p1', { tool: 'line', points: [1, 1, 2, 2], text: 'hm' }), at), 'DENY');
  await expect('player edits their own drawing (a mark is never edited)', updateAs('p1', `${D}/d1`, { color: '#ffffff' }), 'DENY');
  await expect("another player removes p1's drawing", deleteAs('p2', `${D}/d1`), 'DENY');
  await expect('co-DM draws', createAs('codm', `${D}/dCodm`, stroke('codm', { tool: 'circle', points: [5, 5, 7, 5] }), at), 'ALLOW');
  await expect("player removes the co-DM's drawing", deleteAs('p1', `${D}/dCodm`), 'DENY');
  await expect('player removes their own drawing', deleteAs('p1', `${D}/d1`), 'ALLOW');
  await expect("co-DM removes a player's drawing", deleteAs('codm', `${D}/dMax`), 'ALLOW');
  // The DM keeps drawing to DMs.
  await expect('player switches the table to "everyone draws" themselves', updateAs('p1', 'campaigns/cT/session/current', { drawing: 'everyone' }), 'DENY');
  await expect('owner sets drawing to DMs only', updateAs('dm', 'campaigns/cT/session/current', { drawing: 'dm' }), 'ALLOW');
  await expect('player draws while drawing is DMs only', createAs('p1', `${D}/dLocked`, stroke('p1'), at), 'DENY');
  await expect('co-DM draws while drawing is DMs only', createAs('codm', `${D}/dCodm2`, stroke('codm'), at), 'ALLOW');
  await expect("non-owner 'dm' row draws while drawing is DMs only", createAs('dm2', `${D}/dDm2`, stroke('dm2'), at), 'ALLOW');
  await expect('player still removes their own older drawing while drawing is DMs only', deleteAs('p1', `${D}/dText`), 'ALLOW');
  await expect('player still reads the drawings while drawing is DMs only', getAs('p1', `${D}/dCodm`), 'ALLOW');
  await expect('owner lets everyone draw again', updateAs('dm', 'campaigns/cT/session/current', { drawing: 'everyone' }), 'ALLOW');
  await expect('player draws again', createAs('p1', `${D}/dAgain`, stroke('p1'), at), 'ALLOW');
}
// ── end Update 2 (B1) ────────────────────────────────────────────────────────────────────────────────────────────────

// ── 0.8.363 (lane D): who can do what, who can see what, what the table remembers ──────────────────────────────────
{
  section('0.8.363 (tGwam74Z): a player ends the turn of a creature they run');
  const E = 'campaigns/cT/encounter/current';
  const row = (o) => ({ initiative: 10, initiativeModifier: 0, charId: null, tokenId: null, hp: 10, maxHp: 10, conditions: [],
    isDelayed: false, isReadied: false, isHidden: false, isDefeated: false, immediateUsedThisRound: false, ownerId: 'dm', ...o });
  const combatants = [
    row({ id: 'rP1', name: 'Artur', type: 'pc', ownerId: 'p1', tokenId: 'tP1', charId: 'c1' }),
    row({ id: 'rOrc', name: 'Orc Raider', type: 'monster', tokenId: 'tMonster' }),
    row({ id: 'rComp', name: 'Wolf', type: 'npc', tokenId: 'tP1Wolf' }),        // the DM's row for a companion p1 owns
    row({ id: 'rChar', name: 'Artur (sheet)', type: 'pc', charId: 'c1' }),       // a row with only the character
    row({ id: 'rP2', name: 'Ryruzen', type: 'pc', ownerId: 'p2', tokenId: 'tGranted' }),
  ];
  // tP1 changed hands earlier in this file (the ownerId case): p1's again for these cases.
  await seed(`${T}/tP1`, { name: 'Artur', x: 1, y: 1, ownerId: 'p1', characterId: 'c1', isPlayerControlled: true });
  await seed(`${T}/tP1Wolf`, { name: 'Wolf', x: 1, y: 2, ownerId: 'p1', isPlayerControlled: true });
  const at = (turnIndex, extra = {}) => seed(E, { active: true, round: 1, turnIndex, combatants, turnSeq: 4, turnEnds: [], boundarySeq: 4,
    groupInitiative: false, interruptingCombatantId: null, surpriseRound: false, updatedBy: 'dm', ...extra });
  const BASE_KEYS = ['turnIndex', 'round', 'interruptingCombatantId', 'turnSeq', 'turnEnds', 'updatedBy'];
  const end = (uid, o = {}, serverTimes = []) => updateAs(uid, E, { turnIndex: 1, round: 1, interruptingCombatantId: null, turnSeq: 5,
    turnEnds: [{ seq: 5, endedId: 'rP1', endedRound: 1, startedId: 'rOrc', round: 1, by: uid }], updatedBy: uid, ...o },
    { time: ['updatedAt', ...serverTimes], mask: [...BASE_KEYS, ...Object.keys(o).filter(k => !BASE_KEYS.includes(k))] });
  await at(0);
  await expect('p1 ends their own turn (the row is theirs)', end('p1'), 'ALLOW');
  await at(0);
  await expect("p2 ends p1's turn", end('p2'), 'DENY');
  await at(1);
  await expect("p1 ends the orc's turn", end('p1', { turnIndex: 2 }), 'DENY');
  await at(2);
  await expect('p1 ends the turn of a companion whose token they own', end('p1', { turnIndex: 3 }), 'ALLOW');
  await at(3);
  await expect('p1 ends the turn of a row that names only their character', end('p1', { turnIndex: 4 }), 'ALLOW');
  await at(0);
  await expect('p1 ends their turn and rewrites the order with it', end('p1', { combatants: combatants.map(c => ({ ...c, hp: 1 })) }), 'DENY');
  await at(0);
  await expect('p1 ends their turn two boundaries at once (turnSeq + 2)', end('p1', { turnSeq: 6 }), 'DENY');
  await at(0);
  await expect('p1 ends their turn and jumps two rounds', end('p1', { round: 3 }), 'DENY');
  await at(0);
  await expect('p1 ends their turn and points past the order', end('p1', { turnIndex: 9 }), 'DENY');
  await at(0);
  await expect('p1 ends their turn as somebody else', end('p1', { updatedBy: 'dm' }), 'DENY');
  await at(0, { active: false });
  await expect('p1 ends a turn when no fight runs', end('p1'), 'DENY');
  await at(0);
  await expect('p1 claims the boundary record (boundarySeq) themselves', updateAs('p1', E, { boundarySeq: 5, updatedBy: 'p1' }, { time: ['updatedAt'] }), 'DENY');
  await expect('outsider ends a turn', end('outsider'), 'DENY');
  // 0.8.363 (lane T1): the advance stamps the next turn's start (the Turn Timer on every seat counts from it).
  await at(0, { turnStartedAt: Date.now() - 3600_000 });
  // The start is the SERVER's time of the write (the client sends serverTimestamp()): a device whose clock is wrong can
  // still end its turn, and nobody's own clock is taken on trust.
  await expect("p1 ends their turn and the next turn's start is the server's time of the write", end('p1', {}, ['turnStartedAt']), 'ALLOW');
  await at(0, { turnStartedAt: Date.now() - 3600_000 });
  await expect("p1 ends their turn and stamps the next start from their own clock (even a right one)", end('p1', { turnStartedAt: Date.now() }), 'DENY');
  await at(0, { turnStartedAt: Date.now() - 3600_000 });
  await expect('p1 ends their turn and stamps the next start a day ahead (buys time)', end('p1', { turnStartedAt: Date.now() + 86400_000 }), 'DENY');
  await at(0, { turnStartedAt: Date.now() - 3600_000 });
  await expect('p1 ends their turn and stamps the next start an hour back (cuts it short)', end('p1', { turnStartedAt: Date.now() - 3600_000 + 5 }), 'DENY');
  await at(0, { turnStartedAt: Date.now() - 3600_000 });
  await expect('p1 ends their turn with a stamp that is not a number', end('p1', { turnStartedAt: 'now' }), 'DENY');
  await at(1, { turnStartedAt: Date.now() - 3600_000 });
  await expect('p1 restarts the clock of the orc\'s turn alone', updateAs('p1', E, { updatedBy: 'p1' }, { time: ['updatedAt', 'turnStartedAt'] }), 'DENY');
  await at(0);
  await expect('co-DM advances and claims (the DM side is unchanged)', updateAs('codm', E, { turnIndex: 1, turnSeq: 5, boundarySeq: 5, updatedBy: 'codm' }, { time: ['updatedAt'] }), 'ALLOW');

  section('0.8.363 (lane V1): a player delays, readies, steps back in and acts on the trigger — their own row only');
  const withRow = (i, o) => combatants.map((c, j) => (j === i ? { ...c, ...o } : c));
  // Delay / Ready on their own turn: End my turn's write plus their row marked.
  const hold = (uid, rows, o = {}) => end(uid, { combatants: rows, ...o });
  await at(0);
  await expect('p1 delays their own turn (their row marked, the turn passes)', hold('p1', withRow(0, { isDelayed: true, readiedTrigger: null })), 'ALLOW');
  await at(0);
  await expect('p1 readies an action with a trigger', hold('p1', withRow(0, { isReadied: true, readiedTrigger: 'when the orc comes round the corner' })), 'ALLOW');
  await at(0);
  await expect('p1 readies with a trigger longer than 200 characters', hold('p1', withRow(0, { isReadied: true, readiedTrigger: 'x'.repeat(201) })), 'DENY');
  await at(0);
  await expect('p1 delays and heals themselves in the same write', hold('p1', withRow(0, { isDelayed: true, hp: 99 })), 'DENY');
  await at(0);
  await expect('p1 delays and marks the orc delayed too', hold('p1', withRow(0, { isDelayed: true }).map((c, j) => (j === 1 ? { ...c, isDelayed: true } : c))), 'DENY');
  await at(0);
  await expect('p1 delays and drops the orc from the order', hold('p1', withRow(0, { isDelayed: true }).filter((_, j) => j !== 1)), 'DENY');
  await at(0);
  await expect('p1 delays and swaps two other rows', hold('p1', (() => { const r = withRow(0, { isDelayed: true }); return [r[0], r[2], r[1], r[3], r[4]]; })()), 'DENY');
  await at(0);
  await expect('p1 marks their row both delayed and readied', hold('p1', withRow(0, { isDelayed: true, isReadied: true })), 'DENY');
  await at(1);
  await expect("p1 delays the orc's turn", hold('p1', withRow(1, { isDelayed: true }), { turnIndex: 2 }), 'DENY');
  await at(0);
  await expect("p2 delays p1's turn", hold('p2', withRow(0, { isDelayed: true })), 'DENY');
  await at(0);
  await expect('p1 marks their row delayed without passing the turn', updateAs('p1', E, { combatants: withRow(0, { isDelayed: true }), updatedBy: 'p1' }, { time: ['updatedAt'] }), 'DENY');
  // Steps back in / acts: their delayed (readied) row alone moves, the turn stays with the creature whose turn it is.
  const delayedAt3 = withRow(0, { isDelayed: true });            // order: Artur(delayed), Orc, Wolf, Artur(sheet), Ryruzen
  const move = (uid, rows, turnIndex, heldMove, o = {}) => updateAs(uid, E, { combatants: rows, turnIndex, heldMove, updatedBy: uid, ...o }, { time: ['updatedAt'] });
  const returned = [delayedAt3[1], { ...delayedAt3[0], isDelayed: false, initiative: delayedAt3[1].initiative }, ...delayedAt3.slice(2)];
  await at(1, { combatants: delayedAt3 });
  await expect('p1 takes their delayed turn: they go next, after the orc', move('p1', returned, 0, { id: 'rP1', kind: 'return', from: 0, to: 1, atSeq: 4 }), 'ALLOW');
  await at(1, { combatants: delayedAt3 });
  await expect('p1 steps back in and takes the turn from the orc', move('p1', returned, 1, { id: 'rP1', kind: 'return', from: 0, to: 1, atSeq: 4 }), 'DENY');
  await at(1, { combatants: delayedAt3 });
  await expect('p1 steps back in with a better initiative than the orc', move('p1', [delayedAt3[1], { ...returned[1], initiative: 30 }, ...delayedAt3.slice(2)], 0, { id: 'rP1', kind: 'return', from: 0, to: 1, atSeq: 4 }), 'DENY');
  await at(1, { combatants: delayedAt3 });
  await expect('p1 steps back in and moves the wolf too', move('p1', [delayedAt3[1], returned[1], delayedAt3[3], delayedAt3[2], delayedAt3[4]], 0, { id: 'rP1', kind: 'return', from: 0, to: 1, atSeq: 4 }), 'DENY');
  await at(1, { combatants: delayedAt3 });
  await expect('p2 moves p1\'s delayed row', move('p2', returned, 0, { id: 'rP1', kind: 'return', from: 0, to: 1, atSeq: 4 }), 'DENY');
  await at(1);
  await expect('p1 "steps back in" when they were not delaying', move('p1', [combatants[1], { ...combatants[0], initiative: 10 }, ...combatants.slice(2)], 0, { id: 'rP1', kind: 'return', from: 0, to: 1, atSeq: 4 }), 'DENY');
  const readiedAt0 = withRow(0, { isReadied: true, readiedTrigger: 'when the orc moves' });
  // The orc (index 1) is up, p1's readied row is at index 0 and is already directly before it: acting keeps the place.
  const actedRows = [{ ...readiedAt0[0], isReadied: false, readiedTrigger: null, initiative: readiedAt0[1].initiative }, ...readiedAt0.slice(1)];
  await at(1, { combatants: readiedAt0 });
  await expect('p1 acts on their readied trigger (moves to just before the orc)', move('p1', actedRows, 1, { id: 'rP1', kind: 'act', from: 0, to: 0, atSeq: 4 }), 'ALLOW');
  // Ryruzen (p2, index 4) readied; the orc is up: Ryruzen moves to index 1, the orc to 2.
  const r2 = withRow(4, { isReadied: true, readiedTrigger: 'when it attacks Artur' });
  const r2acted = [r2[0], { ...r2[4], isReadied: false, readiedTrigger: null, initiative: r2[1].initiative }, r2[1], r2[2], r2[3]];
  await at(1, { combatants: r2 });
  await expect('p2 acts on their readied trigger from the bottom of the order', move('p2', r2acted, 2, { id: 'rP2', kind: 'act', from: 4, to: 1, atSeq: 4 }), 'ALLOW');
  await at(1, { combatants: r2 });
  await expect('p2 acts and keeps the trigger on the row', move('p2', [r2acted[0], { ...r2acted[1], readiedTrigger: 'x' }, ...r2acted.slice(2)], 2, { id: 'rP2', kind: 'act', from: 4, to: 1, atSeq: 4 }), 'DENY');
  await at(1, { combatants: r2 });
  await expect('p2 acts and also ends the orc\'s turn', move('p2', r2acted, 3, { id: 'rP2', kind: 'act', from: 4, to: 1, atSeq: 4 }), 'DENY');
  await at(1, { combatants: r2 });
  await expect('p2 acts with a stale turn number', move('p2', r2acted, 2, { id: 'rP2', kind: 'act', from: 4, to: 1, atSeq: 3 }), 'DENY');
  await at(1, { combatants: r2 });
  await expect('p1 acts on p2\'s readied row', move('p1', r2acted, 2, { id: 'rP2', kind: 'act', from: 4, to: 1, atSeq: 4 }), 'DENY');

  section('0.8.363 (lane V1): a player\'s initiative roll goes to every DM of the table');
  const roll = (uid, o = {}) => createAs(uid, `campaigns/cT/session/current/prompts/ji-${uid}-${Object.keys(o).join('') || 'ok'}`,
    { kind: 'join-initiative', toUid: 'table-dms', fromUid: uid, fromName: 'Artur', label: 'initiative roll', initiative: 17, initiativeModifier: 2, tokenId: 'tP1', ...o }, ['createdAt']);
  await expect('p1 sends their initiative roll to the DM team', roll('p1'), 'ALLOW');
  await expect('p1 sends a roll with no token', roll('p1', { tokenId: null }), 'ALLOW');
  await expect('p1 sends a roll with an extra field', roll('p1', { hp: 99 }), 'DENY');
  await expect('p1 sends a roll of 500', roll('p1', { initiative: 500 }), 'DENY');
  await expect('p1 sends a roll as p2', createAs('p1', 'campaigns/cT/session/current/prompts/ji-forged',
    { kind: 'join-initiative', toUid: 'table-dms', fromUid: 'p2', fromName: 'Ryruzen', label: 'initiative roll', initiative: 17, initiativeModifier: 2, tokenId: null }, ['createdAt']), 'DENY');
}
{
  section('0.8.363 (Discord Dec 1): the DM team\'s own log lines; the DM removes a line or clears the log');
  const line = (uid, o = {}) => ({ type: 'note', actorUid: uid, actorName: 'X', targetCharId: null, targetName: null, message: 'Hobgoblin Grunt added to the map.', tone: null, ...o });
  await seed('campaigns/cT/dmLog/d1', line('dm'));
  await seed('campaigns/cT/log/l1', line('p1', { message: 'Creature A hits Kael.' }));
  await seed('campaigns/cT/dice/r1', { rollerUid: 'p1', rollerName: 'Artur', expression: '1d20', results: [12], total: 12, label: null, isPrivate: false, charId: null });
  await seed('campaigns/cT/dmCombatLog/e1', { kind: 'move', ts: 1, createdBy: 'dm', actor: { name: 'Hobgoblin Grunt' } });
  await expect('DM reads the DM log', getAs('dm', 'campaigns/cT/dmLog/d1'), 'ALLOW');
  await expect('co-DM reads the DM log', getAs('codm', 'campaigns/cT/dmLog/d1'), 'ALLOW');
  await expect('player reads a DM log line', getAs('p1', 'campaigns/cT/dmLog/d1'), 'DENY');
  await expect('player lists the DM log', listAs('p1', 'campaigns/cT', 'dmLog'), 'DENY');
  await expect('outsider reads the DM log', getAs('outsider', 'campaigns/cT/dmLog/d1'), 'DENY');
  await expect('DM writes a DM log line as themselves', createAs('dm', 'campaigns/cT/dmLog/d2', line('dm')), 'ALLOW');
  await expect('DM writes the full form of a public line (same id)', createAs('dm', 'campaigns/cT/dmLog/l1', line('dm', { replaces: 'l1' })), 'ALLOW');
  await expect('DM writes a DM log line as somebody else', createAs('dm', 'campaigns/cT/dmLog/d3', line('p1')), 'DENY');
  await expect('player writes a DM log line', createAs('p1', 'campaigns/cT/dmLog/d4', line('p1')), 'DENY');
  await expect('player reads a DM combat entry', getAs('p1', 'campaigns/cT/dmCombatLog/e1'), 'DENY');
  await expect('player writes a DM combat entry', createAs('p1', 'campaigns/cT/dmCombatLog/e2', { kind: 'note', ts: 2, createdBy: 'p1' }), 'DENY');
  await expect('DM writes a DM combat entry', createAs('dm', 'campaigns/cT/dmCombatLog/e3', { kind: 'note', ts: 3, createdBy: 'dm' }), 'ALLOW');
  await expect('co-DM reads a DM combat entry', getAs('codm', 'campaigns/cT/dmCombatLog/e1'), 'ALLOW');
  await expect('player removes a log line', deleteAs('p1', 'campaigns/cT/log/l1'), 'DENY');
  await expect('player removes a roll', deleteAs('p1', 'campaigns/cT/dice/r1'), 'DENY');
  await expect('player removes a DM log line', deleteAs('p1', 'campaigns/cT/dmLog/d1'), 'DENY');
  await expect('DM removes a log line', deleteAs('dm', 'campaigns/cT/log/l1'), 'ALLOW');
  await expect('co-DM removes a roll', deleteAs('codm', 'campaigns/cT/dice/r1'), 'ALLOW');
  await expect('DM removes a DM log line', deleteAs('dm', 'campaigns/cT/dmLog/d1'), 'ALLOW');
  await expect('DM removes a DM combat entry', deleteAs('dm', 'campaigns/cT/dmCombatLog/e1'), 'ALLOW');
}
{
  section('0.8.363 (f2hg2QAF, leD8SvPg): what a member has dismissed or answered at the table');
  const P = (u) => `campaigns/cT/promptsSeen/${u}`;
  const ans = { name: 'Artur', skill: 'Nature', expression: '1d20+8', results: [12], total: 20, dc: 15, at: 1 };
  await expect('player remembers a dismissed read-aloud (own doc)', createAs('p1', P('p1'), { seen: { 'ra:x': 1 } }, ['updatedAt']), 'ALLOW');
  await expect('player answers a roll request (own doc)', updateAs('p1', P('p1'), { seen: { 'ra:x': 1, 'rr:y': 2 }, answers: { y: ans } }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('player reads their own', getAs('p1', P('p1')), 'ALLOW');
  await expect("player reads another player's", getAs('p2', P('p1')), 'DENY');
  await expect("player writes another player's", createAs('p2', P('p1x'), { seen: {} }), 'DENY');
  await expect('DM reads a player\'s answers', getAs('dm', P('p1')), 'ALLOW');
  await expect('co-DM lists every answer', listAs('codm', 'campaigns/cT', 'promptsSeen'), 'ALLOW');
  await expect('player lists every answer', listAs('p1', 'campaigns/cT', 'promptsSeen'), 'DENY');
  await expect('outsider writes one', createAs('outsider', P('outsider'), { seen: {} }), 'DENY');
  await expect('player writes a field the doc does not have', updateAs('p1', P('p1'), { hp: 99 }), 'DENY');
  const big = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`k${i}`, i]));
  await expect('player writes more than 300 ids', updateAs('p1', P('p1'), { seen: big }), 'DENY');
  const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`r${i}`, ans]));
  await expect('player writes more than 5 answers', updateAs('p1', P('p1'), { answers: many }), 'DENY');
  await expect('DM writes a player\'s', updateAs('dm', P('p1'), { seen: {} }), 'DENY');
}
{
  section('0.8.363 (lane T1): one DM tab settles each zone hit (dmClaims/zones)');
  const Z = 'campaigns/cT/dmClaims/zones';
  const claim = (by) => ({ a: 'apply', by, at: 1 });
  await expect('DM claims a zone hit', createAs('dm', Z, { claims: { 'f1|z|tLurker|1:r|enter': claim('dm') } }, ['updatedAt']), 'ALLOW');
  await expect('co-DM claims another', updateAs('codm', Z, { claims: { 'f1|z|tLurker|1:r|enter': claim('dm'), 'f1|z|tP1|1:r|end': claim('codm') } }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('co-DM reads the claims', getAs('codm', Z), 'ALLOW');
  await expect('player reads the claims (they name hidden creatures)', getAs('p1', Z), 'DENY');
  await expect('player claims a zone hit', updateAs('p1', Z, { claims: {} }, { time: ['updatedAt'] }), 'DENY');
  await expect('outsider reads the claims', getAs('outsider', Z), 'DENY');
  await expect('DM writes a field the doc does not have', updateAs('dm', Z, { hp: 1 }), 'DENY');
  const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, claim('dm')]));
  await expect('DM writes more than 100 claims', updateAs('dm', Z, { claims: many }), 'DENY');
  await expect('DM clears the claims', deleteAs('dm', Z), 'ALLOW');
}
// ── end 0.8.363 (lane D) ─────────────────────────────────────────────────────────────────────────────────────────────
{
  section('0.8.363 (Discord Nov 30 — lane F): the campaign bound to a Discord server, and how members hear their turn');
  const B = 'campaigns/cT/discord/binding';
  const PUB = 'campaigns/cT/discord/public';
  const binding = {
    guildId: '600', enabled: true, turnPings: true, reminderHours: 0,
    channels: { turns: { id: '501', name: 'turns' }, dice: null, combat: null, events: null, chat: null },
    mirror: { dice: false, combat: false, events: false, chat: false }, delivery: {}, linkedByDiscordId: '999',
  };
  await seed(B, binding);
  await seed(PUB, { connected: true, enabled: true, turnPings: true, guildName: null, turnsChannelName: 'turns' });
  await seed('discordLinkCodes/h1', { cid: 'cT', uid: 'dm', expiresAt: now });
  await seed('discordChannels/501', { cid: 'cT', kinds: ['turns'] });
  await seed('discordTurns/cT', { turnKey: '1:r:1' });
  await seed('discordOutbox/cT_dice', { lines: [] });
  await expect('DM reads the binding', getAs('dm', B), 'ALLOW');
  await expect('co-DM reads the binding', getAs('codm', B), 'ALLOW');
  await expect('player reads the binding (channel and server ids)', getAs('p1', B), 'DENY');
  await expect('outsider reads the binding', getAs('outsider', B), 'DENY');
  await expect('player reads the public view', getAs('p1', PUB), 'ALLOW');
  await expect('outsider reads the public view', getAs('outsider', PUB), 'DENY');
  await expect('DM switches turn pings off and sets a 12-hour reminder', updateAs('dm', B, { turnPings: false, reminderHours: 12, updatedBy: 'dm' }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('DM mirrors dice and combat', updateAs('dm', B, { mirror: { dice: true, combat: true, events: false, chat: false } }), 'ALLOW');
  await expect('co-DM asks for a test message (server clock)', updateAs('codm', B, {}, { time: ['testRequestedAt'], mask: [] }), 'ALLOW');
  await expect('DM back-dates a test request', updateAs('dm', B, { testRequestedAt: new Date(0) }), 'DENY');
  await expect('DM picks a reminder delay not offered', updateAs('dm', B, { reminderHours: 5 }), 'DENY');
  await expect('DM writes a mirror category that does not exist', updateAs('dm', B, { mirror: { dice: true, secrets: true } }), 'DENY');
  await expect("DM points the binding at another channel (only /heroic link may)", updateAs('dm', B, { channels: { turns: { id: '777', name: 'x' } } }), 'DENY');
  await expect('DM writes what Discord said (the server\'s)', updateAs('dm', B, { delivery: { turns: { state: 'ok' } } }), 'DENY');
  await expect('DM stamps another user as the writer', updateAs('dm', B, { enabled: false, updatedBy: 'p1' }), 'DENY');
  await expect('player switches the binding off', updateAs('p1', B, { enabled: false }), 'DENY');
  await expect('player asks for a test message', updateAs('p1', B, {}, { time: ['testRequestedAt'], mask: [] }), 'DENY');
  await expect('DM writes the public view', mergeAs('dm', PUB, { turnPings: false }), 'DENY');
  await expect('DM creates a binding by hand (only /heroic link may)', createAs('dm', 'campaigns/cU/discord/binding', binding), 'DENY');
  await expect('player deletes the binding', deleteAs('p1', B), 'DENY');
  await expect('outsider deletes the binding', deleteAs('outsider', B), 'DENY');
  const P = (u) => `campaigns/cT/discordPrefs/${u}`;
  await expect('player chooses to be mentioned (own doc)', createAs('p1', P('p1'), { turnPing: 'mention' }, ['updatedAt']), 'ALLOW');
  await expect('player switches to a direct message', updateAs('p1', P('p1'), { turnPing: 'dm' }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('player picks a mode that does not exist', updateAs('p1', P('p1'), { turnPing: 'everyone' }), 'DENY');
  await expect("player writes the server's delivery note", updateAs('p1', P('p1'), { delivery: { state: 'ok' } }), 'DENY');
  await expect('player reads their own choice', getAs('p1', P('p1')), 'ALLOW');
  await expect("player reads another player's choice", getAs('p2', P('p1')), 'DENY');
  await expect("player writes another player's choice", createAs('p2', P('p1x'), { turnPing: 'mention' }), 'DENY');
  await expect("DM writes a player's choice", updateAs('dm', P('p1'), { turnPing: 'name' }), 'DENY');
  await expect('outsider writes a choice for themselves', createAs('outsider', P('outsider'), { turnPing: 'mention' }), 'DENY');
  for (const [what, path] of [['a link code', 'discordLinkCodes/h1'], ['the channel index', 'discordChannels/501'], ['the turn record', 'discordTurns/cT'], ['an outbox', 'discordOutbox/cT_dice']]) {
    await expect(`DM reads ${what} (server-only)`, getAs('dm', path), 'DENY');
    await expect(`DM writes ${what} (server-only)`, mergeAs('dm', path, { cid: 'cT' }), 'DENY');
  }
  await expect('player removes their choice', deleteAs('p1', P('p1')), 'ALLOW');
  await expect('co-DM unlinks (deletes the binding)', deleteAs('codm', B), 'ALLOW');
  await expect('DM removes the public view', deleteAs('dm', PUB), 'ALLOW');
}
// ── end 0.8.363 (lane F) ─────────────────────────────────────────────────────────────────────────────────────────────
{
  section('0.8.367 (lane X — bLaSAHwO): a Discord question to a player whose hero waits; the DM switch that allows it');
  const B = 'campaigns/cT/discord/binding';
  await seed(B, {
    guildId: '600', enabled: true, turnPings: true, reminderHours: 0,
    channels: { turns: { id: '501', name: 'turns' }, dice: null, combat: null, events: null, chat: null },
    mirror: { dice: false, combat: false, events: false, chat: false }, delivery: {},
  });
  await expect('DM turns "Ask players on Discord" on', updateAs('dm', B, { askPlayers: true, updatedBy: 'dm' }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('DM writes a non-boolean to the switch', updateAs('dm', B, { askPlayers: 'yes' }), 'DENY');
  await expect('player turns it on', updateAs('p1', B, { askPlayers: true }), 'DENY');
  const A = (id) => `campaigns/cT/discordAsks/${id}`;
  const ask = (by) => ({
    runId: 'run-1', decisionId: 'dc1', forId: 'hero1', heroName: 'Kael', ownerUid: 'p1', kind: 'opportunityAttack',
    text: 'A goblin is leaving Kael\'s reach.', options: [{ label: 'Make the opportunity attack', command: '{}' }, { label: 'Let it go', command: '{}', decline: true }],
    more: false, state: 'open', createdBy: by,
  });
  await expect('the hosting DM asks (open, as itself)', createAs('dm', A('a1'), ask('dm'), ['createdAt']), 'ALLOW');
  await expect('co-DM asks', createAs('codm', A('a2'), ask('codm'), ['createdAt']), 'ALLOW');
  await expect('DM asks in another user\'s name', createAs('dm', A('a3'), ask('p1'), ['createdAt']), 'DENY');
  await expect('DM creates an ask already answered (the API\'s field)', createAs('dm', A('a4'), { ...ask('dm'), answer: { uid: 'dm' } }, ['createdAt']), 'DENY');
  await expect('DM creates an ask already posted (the functions\' field)', createAs('dm', A('a5'), { ...ask('dm'), post: { state: 'ok' } }, ['createdAt']), 'DENY');
  await expect('player creates an ask', createAs('p1', A('a6'), ask('p1'), ['createdAt']), 'DENY');
  await expect('player reads an ask about their own hero', getAs('p1', A('a1')), 'DENY');
  await expect('player lists the asks', listAs('p1', 'campaigns/cT', 'discordAsks'), 'DENY');
  await expect('DM lists the run\'s asks', listAs('dm', 'campaigns/cT', 'discordAsks', ['runId', 'EQUAL', 'run-1']), 'ALLOW');
  await expect('player writes an answer onto an ask (forging a press)', updateAs('p1', A('a1'), { answer: { uid: 'p1', label: 'x' }, state: 'answered' }), 'DENY');
  await expect('DM writes the answer (only the API may)', updateAs('dm', A('a1'), { answer: { uid: 'dm' } }), 'DENY');
  await expect('DM writes the post (only the functions may)', updateAs('dm', A('a1'), { post: { state: 'ok' } }), 'DENY');
  await expect('DM changes the question\'s options', updateAs('dm', A('a1'), { options: [] }), 'DENY');
  await expect('the hosting DM closes it (answered at the table)', updateAs('dm', A('a1'), { state: 'closed', closedHow: 'table' }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('the hosting DM writes the table\'s ruling', updateAs('dm', A('a2'), { result: { accepted: true, reason: null } }, { time: ['updatedAt'] }), 'ALLOW');
  await expect('player deletes an ask', deleteAs('p1', A('a2')), 'DENY');
  await expect('DM deletes the run\'s asks (the fight ended)', deleteAs('dm', A('a2')), 'ALLOW');
}
// ── end 0.8.367 (lane X) ─────────────────────────────────────────────────────────────────────────────────────────────

// ── 0.8.363 (lane T2 item 1): 'effect' relays — a timed effect a player's power or feature lays on a creature that
// player may not write (utils/tableRelay.ts effectRelay). Landed by a DM tab, or by the token's own owner; never a
// loosened token write. The cast: p1 (has c1) writes; p2 (no character in cT) owns tFxP2; tFxMon is a shown monster,
// tFxHid a hidden one, tFxMine p1's own hidden token.
section("T2: effect relays (a player's timed effect on an ally or a monster, landed by a DM tab or the token's owner)");
{
  const P = 'campaigns/cT/session/current/prompts';
  await seed(`${T}/tFxMon`, { name: 'Ogre', x: 8, y: 8, ownerId: 'dm', isPlayerControlled: false, hidden: false, activeConditions: [] });
  await seed(`${T}/tFxHid`, { name: 'Lurker', x: 9, y: 9, ownerId: 'dm', isPlayerControlled: false, hidden: true });
  await seed(`${T}/tFxP2`, { name: 'Ryn', x: 7, y: 7, ownerId: 'p2', characterId: 'cP2', isPlayerControlled: true, hidden: false, activeConditions: [] });
  await seed(`${T}/tFxMine`, { name: 'Artur (shade)', x: 7, y: 8, ownerId: 'p1', characterId: 'c1', isPlayerControlled: true, hidden: true });
  const named = { kind: 'effect', toUid: 'table-dms', fromUid: 'p1', fromName: 'Artur', label: 'Artur: Ogre gains slowed', tokenId: 'tFxMon', conditionId: 'slowed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tP1' };
  const rune = { kind: 'effect', toUid: 'p2', fromUid: 'p1', fromName: 'Artur', label: 'Artur: Ryn gains Rune of Mending', tokenId: 'tFxP2', conditionId: 'custom:rune-of-mending-rune-of-protection', customLabel: 'Rune of Mending (Rune of Protection)', note: 'You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn.', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tP1', bonuses: { all: 1 } };
  const fx = (id, body, uid = 'p1') => createAs(uid, `${P}/${id}`, body, ['createdAt']);
  const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };
  await expect('player relays a named condition onto a shown monster (to the DMs, slot 0)', fx('fx-p1-0', named), 'ALLOW');
  await expect("player relays a custom effect with defense numbers onto another player's hero (to that player, slot 1)", fx('fx-p1-1', rune), 'ALLOW');
  await expect('player relays a resistance and an attack penalty (slot 2)', fx('fx-p1-2', { ...rune, toUid: 'table-dms', tokenId: 'tFxMon', bonuses: { attack: -2 }, resist: { fire: 5, cold: 5 } }), 'ALLOW');
  await expect('player relays onto their OWN hidden token (they can read it; slot 3)', fx('fx-p1-3', { ...named, tokenId: 'tFxMine' }), 'ALLOW');
  await expect("player relays into another player's slot", fx('fx-p2-0', { ...named }), 'DENY');
  // who may write one
  await expect('member with no character in the campaign relays an effect', fx('fx-p2-0', { ...named, fromUid: 'p2' }, 'p2'), 'DENY');
  await expect('co-DM with no character relays an effect (writes the token directly instead)', fx('fx-codm-0', { ...named, fromUid: 'codm' }, 'codm'), 'DENY');
  await expect('outsider relays an effect', fx('fx-outsider-0', { ...named, fromUid: 'outsider' }, 'outsider'), 'DENY');
  await expect('player relays an effect as somebody else', fx('fx-p1-7', { ...named, fromUid: 'p2' }), 'DENY');
  // which token, and to whom
  await expect('player relays onto a hidden monster (lane T1: not theirs to read)', fx('fx-p1-7', { ...named, tokenId: 'tFxHid' }), 'DENY');
  await expect('player relays onto a token that does not exist', fx('fx-p1-7', { ...named, tokenId: 'tGhost' }), 'DENY');
  await expect("player addresses a hero's effect to someone other than its owner", fx('fx-p1-7', { ...rune, toUid: 'dm' }), 'DENY');
  await expect('player addresses a monster effect to themselves', fx('fx-p1-7', { ...named, toUid: 'p1' }), 'DENY');
  // the shape
  await expect('player relays an unknown condition', fx('fx-p1-7', { ...named, conditionId: 'owned' }), 'DENY');
  await expect('player relays a custom effect with no name', fx('fx-p1-7', without({ ...rune, toUid: 'table-dms', tokenId: 'tFxMon' }, 'customLabel')), 'DENY');
  await expect('player relays a custom id with spaces and capitals', fx('fx-p1-7', { ...rune, conditionId: 'custom:Rune Of Mending' }), 'DENY');
  await expect('player relays a 301-character note', fx('fx-p1-7', { ...rune, note: 'x'.repeat(301) }), 'DENY');
  await expect('player relays a +11 defense bonus', fx('fx-p1-7', { ...rune, bonuses: { all: 11 } }), 'DENY');
  await expect('player relays a fractional bonus', fx('fx-p1-7', { ...rune, bonuses: { ac: 1.5 } }), 'DENY');
  await expect('player relays a bonus to initiative (not a key)', fx('fx-p1-7', { ...rune, bonuses: { initiative: 2 } }), 'DENY');
  // 0.8.365 (lane R2 items 6 + 8): the rest of what a line leaves, each bounded; the this-turn clock needs whose turn
  await expect('player relays a +11 damage bonus', fx('fx-p1-7', { ...rune, bonuses: { damage: 11 } }), 'DENY');
  await expect('player relays five conditions', fx('fx-p1-7', { ...rune, conditions: ['dazed', 'slowed', 'blinded', 'deafened', 'weakened'] }), 'DENY');
  await expect('player relays a designation as a condition', fx('fx-p1-7', { ...rune, conditions: ['quarry'] }), 'DENY');
  await expect('player relays ongoing 51', fx('fx-p1-7', { ...rune, ongoing: { amount: 51, type: 'fire' } }), 'DENY');
  await expect('player relays ongoing of a type that does not exist', fx('fx-p1-7', { ...rune, ongoing: { amount: 5, type: 'shadow' } }), 'DENY');
  await expect('player relays regeneration 0', fx('fx-p1-7', { ...rune, regeneration: 0 }), 'DENY');
  await expect('player relays a next-attack rider with nothing in it', fx('fx-p1-7', { ...rune, nextAttack: { by: 'ally' } }), 'DENY');
  await expect('player relays a next-attack rider with a hit-point key', fx('fx-p1-7', { ...rune, nextAttack: { by: 'ally', extraDamage: 4, currentHp: 0 } }), 'DENY');
  await expect('player relays a next-attack +11 to hit', fx('fx-p1-7', { ...rune, nextAttack: { by: 'any', attack: 11 } }), 'DENY');
  await expect('player relays a this-turn effect with no turn', fx('fx-p1-7', without({ ...rune, duration: 'untilEndOfThisTurn' }, 'whose')), 'DENY');
  await expect('player relays an empty bonus map', fx('fx-p1-7', { ...rune, bonuses: {} }), 'DENY');
  await expect('player relays resist 51', fx('fx-p1-7', { ...rune, resist: { fire: 51 } }), 'DENY');
  await expect('player relays five resistances', fx('fx-p1-7', { ...rune, resist: { fire: 1, cold: 1, acid: 1, thunder: 1, poison: 1 } }), 'DENY');
  await expect('player relays a resistance to a type that does not exist', fx('fx-p1-7', { ...rune, resist: { shadow: 5 } }), 'DENY');
  await expect('player relays an effect that also sets hit points', fx('fx-p1-7', { ...named, currentHp: 0 }), 'DENY');
  await expect('player relays an effect lasting forever', fx('fx-p1-7', { ...named, duration: 'forever' }), 'DENY');
  await expect('player relays an effect with no source', fx('fx-p1-7', without(named, 'source')), 'DENY');
  await expect('player relays without a server createdAt', createAs('p1', `${P}/fx-p1-7`, { ...named, createdAt: new Date(0) }), 'DENY');
  // 0.8.365 (lane R2): slot 4 carries the new numbers, conditions, ongoing damage and regeneration at their bounds; slot 5
  // the this-turn clock with a next-attack rider. (No sentence of the 10,874 powers carries a next-attack rider beside
  // any other extra, and none carries more than two of numbers / resistances / conditions / ongoing / regeneration; five
  // of them at once, or a rider with conditions AND ongoing damage, is past the rules' evaluation budget and refused.)
  await expect('player relays damage/save/speed numbers, four conditions, ongoing and regeneration (slot 4)', fx('fx-p1-4', {
    ...rune, bonuses: { damage: 10, save: 2, speed: -2 }, conditions: ['dazed', 'slowed', 'partialConcealment', 'noOpportunityAttacks'],
    ongoing: { amount: 50, type: 'fire' }, regeneration: 50,
  }), 'ALLOW');
  await expect('player relays a next-attack rider lasting until the end of their turn (slot 5)', fx('fx-p1-5', {
    ...rune, duration: 'untilEndOfThisTurn', nextAttack: { by: 'ally', byTokenId: 'tP1', extraDamage: 50, extraDice: '2d6+3', attack: 10, tempHp: 50 },
  }), 'ALLOW');
  for (const n of [6, 7]) await expect(`player fills slot ${n}`, fx(`fx-p1-${n}`, named), 'ALLOW');
  // the slot cap: an id outside the writer's eight, another writer's slot, an occupied slot
  await expect('player relays under an id of their own choosing', fx('fxFree', { ...named }), 'DENY');
  await expect('player relays into a ninth slot', fx('fx-p1-8', { ...named }), 'DENY');
  await expect('player overwrites a slot still waiting (an update)', mergeAs('p1', `${P}/fx-p1-0`, { ...named, conditionId: 'dazed' }), 'DENY');
  // landing: the owner's own screen, or any DM tab
  await expect('every DM tab watches the effect relays (kind == effect)', listAs('codm', 'campaigns/cT/session/current', 'prompts', ['kind', 'EQUAL', 'effect']), 'ALLOW');
  await expect("the hero's owner reads the effect addressed to them", getAs('p2', `${P}/fx-p1-1`), 'ALLOW');
  await expect("the hero's owner writes the effect on their own token", mergeAs('p2', `${T}/tFxP2`, { activeConditions: [{ conditionId: 'custom:rune-of-mending-rune-of-protection', source: 'Artur', bonuses: { all: 1 } }] }, { time: ['updatedAt'] }), 'ALLOW');
  await expect("the hero's owner claims (deletes) it", deleteAs('p2', `${P}/fx-p1-1`), 'ALLOW');
  await expect('the writer takes back a relay addressed to the DMs (not theirs to claim)', deleteAs('p1', `${P}/fx-p1-0`), 'DENY');
  await expect("another player claims a monster's effect", deleteAs('p2', `${P}/fx-p1-0`), 'DENY');
  await expect('co-DM claims the monster effect', deleteAs('codm', `${P}/fx-p1-0`), 'ALLOW');
  await expect('co-DM lands it on the monster', mergeAs('codm', `${T}/tFxMon`, { activeConditions: [{ conditionId: 'slowed', source: 'Artur' }] }, { time: ['updatedAt'] }), 'ALLOW');
  await expect("player still may not write the monster themselves", mergeAs('p1', `${T}/tFxMon`, { activeConditions: [] }), 'DENY');
  await expect("player still may not write another player's hero", mergeAs('p1', `${T}/tFxP2`, { activeConditions: [] }), 'DENY');
  await expect('the freed slot takes a new effect', fx('fx-p1-0', named), 'ALLOW');
  // 0.8.365 (lane F): "take off the effect I laid" — op 'remove', from the writer's own token by its name (slot 1 is free).
  const off = { kind: 'effect', toUid: 'table-dms', fromUid: 'p1', fromName: 'Artur (shade)', label: 'Artur (shade): Ogre loses slowed', tokenId: 'tFxMon', conditionId: 'slowed', source: 'Artur (shade)', duration: 'encounter', whose: 'tFxMine', op: 'remove' };
  await expect("player removes an effect as another player's hero (whose = their token)", fx('fx-p1-1', { ...off, whose: 'tFxP2', source: 'Ryn', fromName: 'Ryn' }), 'DENY');
  await expect('player removes an effect under a name that is not their token\'s', fx('fx-p1-1', { ...off, source: 'Artur' }), 'DENY');
  await expect('player removes an effect with no token of theirs named', fx('fx-p1-1', without(off, 'whose')), 'DENY');
  await expect('player sends an op the rules do not know', fx('fx-p1-1', { ...off, op: 'erase' }), 'DENY');
  await expect('player removes the effect their own creature laid (slot 1)', fx('fx-p1-1', off), 'ALLOW');
}
// ── end 0.8.363 (lane T2) ────────────────────────────────────────────────────────────────────────────────────────────

// ── 0.8.365 (lane B): campaign source rules; a deleted character on a member row ────────────────────────────────────
section("0.8.365: the campaign's source rules (settings/sources) and a character that no longer exists");
{
  const S = 'campaigns/cU/settings/sources';
  const rules = (uid, extra = {}) => ({ excludedBooks: ['Dragon Magazine 380'], allow: [], ban: [{ id: 'u44', internalId: 'ID_FMP_FEAT_44', name: 'Hellfire Blood', category: 'feat', sourceBook: "Player's Handbook" }], updatedBy: uid, ...extra });
  await expect('player writes the campaign source rules', createAs('p1', S, rules('p1'), ['updatedAt']), 'DENY');
  await expect('owner writes the campaign source rules', createAs('dm', S, rules('dm'), ['updatedAt']), 'ALLOW');
  await expect('co-DM updates them', mergeAs('codm', S, rules('codm', { allow: [] }), { time: ['updatedAt'] }), 'ALLOW');
  await expect('co-DM writes them as somebody else', mergeAs('codm', S, rules('dm'), { time: ['updatedAt'] }), 'DENY');
  await expect('co-DM writes a field the rules do not know', mergeAs('codm', S, rules('codm', { extra: 1 }), { time: ['updatedAt'] }), 'DENY');
  await expect('co-DM writes them with a client clock', mergeAs('codm', S, { ...rules('codm'), updatedAt: new Date(0) }), 'DENY');
  await expect('owner writes another settings document', createAs('dm', 'campaigns/cU/settings/other', rules('dm'), ['updatedAt']), 'DENY');
  await expect('player reads the campaign source rules', getAs('p1', S), 'ALLOW');
  await expect('non-member reads them', getAs('outsider', S), 'DENY');
  await expect('signed-in reader asks for a character that no longer exists', getAs('p1', 'characters/cDeletedLongAgo'), 'NOTFOUND');
  await expect('a signed-out reader asks for it', getAs(null, 'characters/cDeletedLongAgo'), 'DENY');
  await expect("player still cannot read the DM's unlinked character", getAs('p2', 'characters/cLoose'), 'DENY');
}
// ── end 0.8.365 (lane B) ─────────────────────────────────────────────────────────────────────────────────────────────

console.log(bad === 0 ? `\nALL VTT RULES CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
