/**
 * Emulator matrix for the campaign messaging rules (plans/messaging/MESSAGING-PLAN.md, step 1).
 *
 * Run it (boots its own Firestore + Storage emulators on private ports, runs the matrix inside, cleans up):
 *   node scripts/check-messaging-rules.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the matrix.
 *
 * It seeds through the emulator's `Bearer owner` bypass, then reads and writes as ordinary users over the REST
 * APIs, so it exercises the deployed rule text (firestore.rules, storage.rules), not a mock. Every case prints
 * `ok` or `FAIL`; the exit code is the number of failures (0 = ALL MESSAGING RULES CHECKS PASS).
 *
 * The cast (campaign cOff: D1 off; cOn: D1 on; cProv: a Proving Grounds run):
 *   dm (owner) · codm (co-DM) · p1 p2 p3 (players) · spec (spectator, default = can't chat)
 *   specChat (spectator the DM let chat) · mutedP (player the DM muted, canChat override off)
 *   kicked / leaver (still listed in old conversations, no longer in memberUids) · outsider (never a member)
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { privateEmulatorTmp } from './lib/emulator-private-tmp.mjs';

const PROJECT = 'demo-messaging-rules';
const FS_PORT = 8189;
const ST_PORT = 9189;

// ── Launcher: no emulator in the environment → start one around ourselves ─────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    storage: { host: '127.0.0.1', port: ST_PORT },
    hub: { host: '127.0.0.1', port: 4419 },
    logging: { host: '127.0.0.1', port: 4519 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.msgrules.json';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // On this Windows box `emulators:exec` reports the Firestore emulator stopped but can leave its JVM running
  // (holding the port). Stop any JVM of THIS check's project id, before (a leftover) and after the run.
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  const emuTmp = privateEmulatorTmp('msgrules');
  const r = spawnSync(
    `firebase emulators:exec --only firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-messaging-rules.mjs"`,
    { stdio: 'inherit', shell: true, env: emuTmp.env },   // 0.8.353: its own Storage blobs folder
  );
  stopOwnJvms();
  emuTmp.cleanup();
  rmSync(tmp, { force: true });
  rmSync('firestore-debug.log', { force: true });
  process.exit(r.status ?? 1);
}

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const ST_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || `127.0.0.1:${ST_PORT}`;
const BASE = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const ST = `http://${ST_HOST}`;
const BUCKET = `${PROJECT}.appspot.com`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** The emulators accept an unsigned token; `owner` bypasses rules. */
const userToken = (uid) =>
  `${b64({ alg: 'none', type: 'JWT' })}.${b64({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT,
    sub: uid, user_id: uid, auth_time: 1, iat: 1, exp: 9999999999,
    firebase: { sign_in_provider: 'custom', identities: {} },
  })}.`;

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
  return verdict(await fetch(`${BASE}/${path}`, { headers: { Authorization: `Bearer ${userToken(uid)}` } }));
}
/** A list query on parent/collectionId, optionally `where field op value`. */
async function listAs(uid, parent, collectionId, filter) {
  const structuredQuery = { from: [{ collectionId }], limit: 50 };
  if (filter) {
    const [fieldPath, op, value] = filter;
    structuredQuery.where = { fieldFilter: { field: { fieldPath }, op, value: enc(value) } };
  }
  const url = parent ? `${BASE}/${parent}:runQuery` : `${BASE}:runQuery`;
  return verdict(await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken(uid)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
  }));
}
async function commitAs(uid, writes) {
  return verdict(await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken(uid)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  }));
}
/** Create (must not exist). `time` lists the fields the server stamps with request.time. */
const createAs = (uid, path, data, time = []) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  currentDocument: { exists: false },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
/** Update (must exist): `data` written under its own field mask; `transforms` are server-side. */
const updateAs = (uid, path, data, { time = [], transforms = [], mask } = {}) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: mask ?? Object.keys(data) },
  currentDocument: { exists: true },
  ...((time.length || transforms.length) ? { updateTransforms: [...time.map(serverTime), ...transforms] } : {}),
}]);
const deleteAs = (uid, path) => commitAs(uid, [{ delete: DOC(path) }]);

// ── Storage REST (the Firebase Storage API the web SDK speaks) ─────────────────────────
async function uploadAs(uid, path, { contentType = 'image/png', size = 68, uploaderUid = uid } = {}) {
  const boundary = `msgcheck${Math.random().toString(16).slice(2)}`;
  const meta = JSON.stringify({ name: path, contentType, metadata: { uploaderUid } });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`),
    Buffer.alloc(size, 7),
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  return verdict(await fetch(`${ST}/v0/b/${BUCKET}/o?name=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: {
      Authorization: `Firebase ${userToken(uid)}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
      'X-Goog-Upload-Protocol': 'multipart',
    },
    body,
  }));
}
async function downloadAs(uid, path) {
  return verdict(await fetch(`${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media`, {
    headers: { Authorization: `Firebase ${userToken(uid)}` },
  }));
}
async function storageDeleteAs(uid, path) {
  return verdict(await fetch(`${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`, {
    method: 'DELETE',
    headers: { Authorization: `Firebase ${userToken(uid)}` },
  }));
}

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
const MEMBERS = ['dm', 'codm', 'p1', 'p2', 'p3', 'spec', 'specChat', 'mutedP'];
const ROWS = {
  dm: { role: 'dm' }, codm: { role: 'co-dm' }, p1: { role: 'player' }, p2: { role: 'player' }, p3: { role: 'player' },
  spec: { role: 'spectator' },
  specChat: { role: 'spectator', permissionOverrides: { canChat: true } },
  mutedP: { role: 'player', permissionOverrides: { canChat: false } },
};
const now = new Date();
for (const [cid, on] of [['cOff', false], ['cOn', true]]) {
  await seed(`campaigns/${cid}`, {
    dmUid: 'dm', dmUsername: 'DM', name: cid, description: '', inviteCode: cid.toUpperCase(),
    memberUids: MEMBERS, settings: { playerMessaging: on, allowSpectators: true }, updatedAt: now,
  });
  for (const uid of MEMBERS) {
    await seed(`campaigns/${cid}/members/${uid}`, { username: uid, characterIds: [], ...ROWS[uid] });
  }
}
await seed('campaigns/cProv', {
  kind: 'proving', dmUid: 'dm', dmUsername: 'DM', name: 'Run', description: '', inviteCode: 'PROV',
  memberUids: ['dm', 'p1'], settings: { playerMessaging: true }, updatedAt: now,
});
await seed('campaigns/cProv/members/dm', { role: 'dm', username: 'dm', characterIds: [] });
await seed('campaigns/cProv/members/p1', { role: 'player', username: 'p1', characterIds: [] });

async function seedThread(cid, tid, kind, participantUids, needsPlayerMessaging, extra = {}) {
  await seed(`campaigns/${cid}/threads/${tid}`, {
    campaignId: cid, kind, participantUids, needsPlayerMessaging, title: kind === 'group' ? 'Group' : null,
    createdBy: participantUids[0], createdAt: now, lastMessageAt: null, lastMessage: null, messageCount: 0, ...extra,
  });
}
await seedThread('cOff', 'direct__dm__p1', 'direct', ['dm', 'p1'], false);
await seedThread('cOff', 'direct__p1__p2', 'direct', ['p1', 'p2'], true);
await seedThread('cOff', 'dmteam', 'dmteam', ['dm', 'codm'], false, { createdBy: 'system' });
await seedThread('cOff', 'g1', 'group', ['dm', 'p1', 'p2', 'kicked'], false, { title: 'Party', createdBy: 'dm' });
await seedThread('cOff', 'gp', 'group', ['p1', 'p2'], true, { title: 'Players', createdBy: 'p1' });
await seedThread('cOff', 'gDel', 'group', ['dm', 'p1'], false, { title: 'Doomed', createdBy: 'dm' });
await seedThread('cOff', 'direct__dm__mutedP', 'direct', ['dm', 'mutedP'], false);
await seedThread('cOff', 'direct__dm__spec', 'direct', ['dm', 'spec'], false);
await seedThread('cOff', 'direct__dm__specChat', 'direct', ['dm', 'specChat'], false);
await seedThread('cOff', 'direct__dm__zgone', 'direct', ['dm'], false);
await seedThread('cOff', 'direct__dm__leaver', 'direct', ['dm', 'leaver'], false);
await seedThread('cOn', 'direct__p1__p2', 'direct', ['p1', 'p2'], true);
// C1 changedBy: a group the DM and a co-DM both manage, and a fresh one
await seedThread('cOff', 'gC', 'group', ['dm', 'codm', 'p1', 'p2'], false, { title: 'Council', createdBy: 'dm' });
await seedThread('cOff', 'gC2', 'group', ['dm', 'p1'], false, { title: 'Pair', createdBy: 'dm' });
// D4: a player group (D1 on) that a player added a spectator to
await seedThread('cOn', 'gSpecP', 'group', ['p1', 'p2', 'specChat'], true, { title: 'Players+', createdBy: 'p1' });
// the site owner (isOwner) and the read-only QA viewer (isQaViewer) for the report snapshot cases
const SITE_OWNER = 'siteOwner';
const QA_VIEWER = 'qaViewer';
// Both come from meta/site (written only with the Admin SDK — scripts/set-site-identity.mjs).
await seed('meta/site', { ownerUid: SITE_OWNER, adminUids: [], qaViewerUids: [QA_VIEWER] });

const baseMessage = (senderUid, over = {}) => ({
  senderUid, senderName: senderUid, kind: 'text', text: 'hello', attachments: [], share: null, roll: null,
  replyTo: null, mentions: [], reactions: {}, editedAt: null, deleted: false, ...over,
});
const M = 'campaigns/cOff/threads/direct__dm__p1/messages';
await seed(`${M}/m1`, { ...baseMessage('dm', { reactions: { up: ['p1', 'dm'] } }), createdAt: now });
await seed(`${M}/m2`, { ...baseMessage('p1'), createdAt: now });
await seed(`${M}/m3`, { ...baseMessage('p1', { text: 'delete me' }), createdAt: now });
await seed('campaigns/cOff/threads/direct__dm__p1/reads/p1', { lastReadAt: now, lastReadMessageId: 'm1' });
await seed('campaigns/cOff/threads/direct__p1__p2/messages/pp1', { ...baseMessage('p1'), createdAt: now });
await seed('campaigns/cOff/threads/direct__p1__p2/messages/pp2', { ...baseMessage('p1', { text: 'delete me later' }), createdAt: now });
await seed('campaigns/cOn/threads/direct__p1__p2/messages/on1', { ...baseMessage('p1'), createdAt: now });
const MM = 'campaigns/cOff/threads/direct__dm__mutedP/messages';
await seed(`${MM}/mm1`, { ...baseMessage('mutedP', { text: 'sent before the mute' }), createdAt: now });
await seed(`${MM}/mm2`, { ...baseMessage('dm'), createdAt: now });
await seed('campaigns/cOff/threads/direct__dm__zgone/messages/z1', { ...baseMessage('dm'), createdAt: now });
await seed('campaigns/cOn/threads/gSpecP/messages/sp1', { ...baseMessage('p1'), createdAt: now });
await seed('reports/rSeed', {
  reporterUid: 'p1', reporterUsername: 'p1', targetType: 'message', targetId: 'm1', parentId: 'cOff/direct__dm__p1',
  reason: 'harassment', description: '', contentUrl: null, status: 'new', createdAt: now,
});
await seed('reports/rSeed/private/snapshot', { text: 'hello', senderUid: 'dm', senderName: 'DM', attachmentNames: [], sentAt: now, deleted: false, editedAt: null, verifiedAt: now });
const INBOX = 'users/p1/inbox/cOff__direct__dm__p1';
await seed(INBOX, {
  campaignId: 'cOff', campaignName: 'cOff', threadId: 'direct__dm__p1', kind: 'direct', title: null,
  participantUids: ['dm', 'p1'], participantNames: ['dm', 'p1'], lastMessageAt: now, preview: 'hello',
  lastSenderName: 'dm', unread: 3, mentioned: true, muted: false, hidden: false,
});

// ── Thread reads ───────────────────────────────────────────────────────────────────────
section('conversation reads');
const T = (cid, tid) => `campaigns/${cid}/threads/${tid}`;
await expect('DM reads own direct', getAs('dm', T('cOff', 'direct__dm__p1')), 'ALLOW');
await expect('player reads own direct', getAs('p1', T('cOff', 'direct__dm__p1')), 'ALLOW');
await expect('member not in it reads a direct', getAs('p2', T('cOff', 'direct__dm__p1')), 'DENY');
await expect('co-DM not in it reads a DM-player direct', getAs('codm', T('cOff', 'direct__dm__p1')), 'DENY');
await expect('DM reads a player-player direct (D2)', getAs('dm', T('cOff', 'direct__p1__p2')), 'DENY');
await expect('DM reads a player group (D2)', getAs('dm', T('cOff', 'gp')), 'DENY');
await expect('kicked ex-member still listed reads the group', getAs('kicked', T('cOff', 'g1')), 'DENY');
await expect('left ex-member reads their old direct', getAs('leaver', T('cOff', 'direct__dm__leaver')), 'DENY');
await expect('outsider reads a group', getAs('outsider', T('cOff', 'g1')), 'DENY');
await expect('spectator reads own direct with the DM', getAs('spec', T('cOff', 'direct__dm__spec')), 'ALLOW');
await expect('co-DM reads the DM team conversation', getAs('codm', T('cOff', 'dmteam')), 'ALLOW');
await expect('player reads the DM team conversation', getAs('p1', T('cOff', 'dmteam')), 'DENY');
await expect('own missing direct reads as not-found', getAs('p1', T('cOff', 'direct__p1__p3')), 'NOTFOUND');
await expect("someone else's missing direct is refused", getAs('p2', T('cOff', 'direct__dm__p3')), 'DENY');
await expect("someone else's existing direct is refused the same way", getAs('p2', T('cOff', 'direct__dm__p1')), 'DENY');
await expect('a missing group id is refused (no existence oracle)', getAs('p1', T('cOff', 'nope')), 'DENY');
await expect('player lists own conversations (array-contains self)', listAs('p1', 'campaigns/cOff', 'threads', ['participantUids', 'ARRAY_CONTAINS', 'p1']), 'ALLOW');
await expect('player lists conversations unconstrained', listAs('p1', 'campaigns/cOff', 'threads'), 'DENY');
await expect("player lists another member's conversations", listAs('p1', 'campaigns/cOff', 'threads', ['participantUids', 'ARRAY_CONTAINS', 'p2']), 'DENY');
await expect('ex-member lists own old conversations', listAs('kicked', 'campaigns/cOff', 'threads', ['participantUids', 'ARRAY_CONTAINS', 'kicked']), 'DENY');
await expect('DM lists messages of own direct', listAs('dm', T('cOff', 'direct__dm__p1'), 'messages'), 'ALLOW');
await expect('member not in it lists its messages', listAs('p2', T('cOff', 'direct__dm__p1'), 'messages'), 'DENY');
await expect('DM lists a player-player direct\'s messages (D2)', listAs('dm', T('cOff', 'direct__p1__p2'), 'messages'), 'DENY');
await expect('co-DM gets a message of a direct they are not in', getAs('codm', `${M}/m1`), 'DENY');
await expect('player gets a message of own direct', getAs('p1', `${M}/m1`), 'ALLOW');

// ── Thread creates ─────────────────────────────────────────────────────────────────────
section('starting conversations');
const newThread = (cid, kind, participantUids, needsPlayerMessaging, createdBy, over = {}) => ({
  campaignId: cid, kind, participantUids, needsPlayerMessaging, title: kind === 'group' ? 'New group' : null,
  createdBy, lastMessageAt: null, lastMessage: null, messageCount: 0, ...over,
});
const mk = (uid, cid, tid, data) => createAs(uid, T(cid, tid), data, ['createdAt']);
await expect('player→co-DM direct with a forged player-only flag', mk('p1', 'cOff', 'direct__codm__p1', newThread('cOff', 'direct', ['codm', 'p1'], true, 'p1')), 'DENY');
await expect('player→co-DM direct', mk('p1', 'cOff', 'direct__codm__p1', newThread('cOff', 'direct', ['codm', 'p1'], false, 'p1')), 'ALLOW');
await expect('player→spectator direct (D4)', mk('p1', 'cOn', 'direct__p1__specChat', newThread('cOn', 'direct', ['p1', 'specChat'], true, 'p1')), 'DENY');
await expect('player→player direct with D1 off', mk('p2', 'cOff', 'direct__p2__p3', newThread('cOff', 'direct', ['p2', 'p3'], true, 'p2')), 'DENY');
await expect('player→player direct with D1 off, flag forged false', mk('p2', 'cOff', 'direct__p2__p3', newThread('cOff', 'direct', ['p2', 'p3'], false, 'p2')), 'DENY');
await expect('player→player direct with D1 on', mk('p2', 'cOn', 'direct__p2__p3', newThread('cOn', 'direct', ['p2', 'p3'], true, 'p2')), 'ALLOW');
await expect('direct id forgery: id not sorted', mk('p1', 'cOn', 'direct__p3__p1', newThread('cOn', 'direct', ['p1', 'p3'], true, 'p1')), 'DENY');
await expect('direct id forgery: participants not sorted', mk('p1', 'cOn', 'direct__p1__p3', newThread('cOn', 'direct', ['p3', 'p1'], true, 'p1')), 'DENY');
await expect('direct id forgery: free-form id', mk('p1', 'cOn', 'mythread', newThread('cOn', 'direct', ['p1', 'p3'], true, 'p1')), 'DENY');
await expect('direct with a non-member', mk('p1', 'cOff', 'direct__outsider__p1', newThread('cOff', 'direct', ['outsider', 'p1'], true, 'p1')), 'DENY');
await expect("direct that doesn't include its creator", mk('p1', 'cOff', 'direct__dm__p2', newThread('cOff', 'direct', ['dm', 'p2'], false, 'p1')), 'DENY');
await expect('direct with a title', mk('dm', 'cOff', 'direct__dm__p3', newThread('cOff', 'direct', ['dm', 'p3'], false, 'dm', { title: 'x' })), 'DENY');
await expect('dmteam forgery: kind dmteam under another id', mk('dm', 'cOff', 'dmteam2', newThread('cOff', 'dmteam', ['dm', 'codm'], false, 'dm')), 'DENY');
await expect('dmteam forgery: DM creates dmteam', mk('dm', 'cOn', 'dmteam', newThread('cOn', 'dmteam', ['dm', 'codm'], false, 'dm')), 'DENY');
await expect('dmteam forgery: a group under the reserved id', mk('dm', 'cOn', 'dmteam', newThread('cOn', 'group', ['dm', 'codm'], false, 'dm')), 'DENY');
await expect('dmteam forgery: a player', mk('p1', 'cOn', 'dmteamX', newThread('cOn', 'dmteam', ['p1', 'dm'], false, 'p1')), 'DENY');
await expect('server field forged: messageCount', mk('dm', 'cOff', 'gCount', newThread('cOff', 'group', ['dm', 'p1'], false, 'dm', { messageCount: 5 })), 'DENY');
await expect('server field forged: lastMessage', mk('dm', 'cOff', 'gLast', newThread('cOff', 'group', ['dm', 'p1'], false, 'dm', { lastMessage: { senderUid: 'dm', senderName: 'dm', preview: 'x', kind: 'text' } })), 'DENY');
await expect('extra field on a new conversation', mk('dm', 'cOff', 'gExtra', newThread('cOff', 'group', ['dm', 'p1'], false, 'dm', { secret: true })), 'DENY');
await expect('createdBy someone else', mk('dm', 'cOff', 'gBy', newThread('cOff', 'group', ['dm', 'p1'], false, 'p1')), 'DENY');
await expect('spectator→co-DM direct (D4)', mk('spec', 'cOff', 'direct__codm__spec', newThread('cOff', 'direct', ['codm', 'spec'], false, 'spec')), 'ALLOW');
await expect('spectator→player direct (D4)', mk('specChat', 'cOn', 'direct__p1__specChat', newThread('cOn', 'direct', ['p1', 'specChat'], true, 'specChat')), 'DENY');
await expect('spectator starts a group (D4)', mk('specChat', 'cOn', 'gSpec', newThread('cOn', 'group', ['specChat', 'dm'], true, 'specChat')), 'DENY');
await expect('DM starts a group with a player and a spectator', mk('dm', 'cOff', 'gScouts', newThread('cOff', 'group', ['dm', 'p1', 'spec'], false, 'dm', { title: 'Scouts' })), 'ALLOW');
await expect('group title of 81 characters', mk('dm', 'cOff', 'gLong', newThread('cOff', 'group', ['dm', 'p1'], false, 'dm', { title: 'x'.repeat(81) })), 'DENY');
await expect('group with a repeated participant', mk('dm', 'cOff', 'gDup', newThread('cOff', 'group', ['dm', 'p1', 'p1'], false, 'dm')), 'DENY');
await expect('group with a non-member', mk('dm', 'cOff', 'gOut', newThread('cOff', 'group', ['dm', 'outsider'], false, 'dm')), 'DENY');
await expect('group of one', mk('dm', 'cOff', 'gOne', newThread('cOff', 'group', ['dm'], false, 'dm')), 'DENY');
await expect('player group with D1 off', mk('p1', 'cOff', 'gP1', newThread('cOff', 'group', ['p1', 'p2'], true, 'p1')), 'DENY');
await expect('player group with D1 on', mk('p1', 'cOn', 'gP1', newThread('cOn', 'group', ['p1', 'p2'], true, 'p1')), 'ALLOW');
await expect('player group with D1 on, flag forged false', mk('p1', 'cOn', 'gP2', newThread('cOn', 'group', ['p1', 'p2', 'dm'], false, 'p1')), 'DENY');
await expect('any conversation in a Proving Grounds run (D6)', mk('dm', 'cProv', 'direct__dm__p1', newThread('cProv', 'direct', ['dm', 'p1'], false, 'dm')), 'DENY');
await expect('outsider starts a direct with the DM', mk('outsider', 'cOff', 'direct__dm__outsider', newThread('cOff', 'direct', ['dm', 'outsider'], false, 'outsider')), 'DENY');
await expect('createdAt from the client clock', createAs('dm', T('cOff', 'gClock'), { ...newThread('cOff', 'group', ['dm', 'p1'], false, 'dm'), createdAt: new Date() }), 'DENY');

// ── Thread updates / deletes ───────────────────────────────────────────────────────────
section('changing and deleting conversations');
await expect('DM renames their group', updateAs('dm', T('cOff', 'g1'), { title: 'Heroes' }), 'ALLOW');
await expect('player (not creator) renames the group', updateAs('p2', T('cOff', 'g1'), { title: 'Mine' }), 'DENY');
await expect('DM adds an outsider to the group', updateAs('dm', T('cOff', 'g1'), { participantUids: ['dm', 'p1', 'p2', 'kicked', 'outsider'] }), 'DENY');
await expect('DM adds a member to the group', updateAs('dm', T('cOff', 'g1'), { participantUids: ['dm', 'p1', 'p2', 'kicked', 'p3'] }), 'ALLOW');
await expect('player removes someone else from the group', updateAs('p2', T('cOff', 'g1'), { participantUids: ['dm', 'p2', 'kicked', 'p3'] }), 'DENY');
await expect('player leaves the group', updateAs('p2', T('cOff', 'g1'), {}, { mask: [], transforms: [remove('participantUids', 'p2')] }), 'ALLOW');
await expect('DM adds themself to a player group (D2)', updateAs('dm', T('cOff', 'gp'), { participantUids: ['p1', 'p2', 'dm'] }), 'DENY');
await expect("changing a direct conversation's participants", updateAs('dm', T('cOff', 'direct__dm__p1'), { participantUids: ['dm', 'p1', 'p2'] }), 'DENY');
await expect('a client writes messageCount', updateAs('p1', T('cOff', 'direct__dm__p1'), { messageCount: 99 }), 'DENY');
await expect("a creator flips their group's player-only flag", updateAs('p1', T('cOff', 'gp'), { needsPlayerMessaging: false }), 'DENY');
await expect('a player deletes the DM\'s group', deleteAs('p1', T('cOff', 'gDel')), 'DENY');
await expect('DM deletes a direct conversation', deleteAs('dm', T('cOff', 'direct__dm__p1')), 'DENY');
await expect('DM deletes their group', deleteAs('dm', T('cOff', 'gDel')), 'ALLOW');

section('who made a change (C1 changedBy) and who left (C2 departedNames)');
await expect('DM renames with changedBy = themself', updateAs('dm', T('cOff', 'gC'), { title: 'Council II', changedBy: 'dm' }), 'ALLOW');
await expect('DM renames with a forged changedBy', updateAs('dm', T('cOff', 'gC'), { title: 'Council III', changedBy: 'p1' }), 'DENY');
await expect("co-DM renames leaving the DM's changedBy in place", updateAs('codm', T('cOff', 'gC'), { title: 'Council III' }), 'DENY');
await expect('co-DM renames with changedBy = themself', updateAs('codm', T('cOff', 'gC'), { title: 'Council III', changedBy: 'codm' }), 'ALLOW');
await expect('DM adds a member with a forged changedBy', updateAs('dm', T('cOff', 'gC'), { participantUids: ['dm', 'codm', 'p1', 'p2', 'p3'], changedBy: 'codm' }), 'DENY');
await expect('DM removes a member with changedBy = themself', updateAs('dm', T('cOff', 'gC'), { participantUids: ['dm', 'codm', 'p1'], changedBy: 'dm' }), 'ALLOW');
await expect('player leaves with a forged changedBy', updateAs('p1', T('cOff', 'gC'), { changedBy: 'codm' }, { transforms: [remove('participantUids', 'p1')] }), 'DENY');
await expect("player leaves leaving the DM's changedBy in place", updateAs('p1', T('cOff', 'gC'), {}, { mask: [], transforms: [remove('participantUids', 'p1')] }), 'DENY');
await expect('player leaves with changedBy = themself', updateAs('p1', T('cOff', 'gC'), { changedBy: 'p1' }, { transforms: [remove('participantUids', 'p1')] }), 'ALLOW');
await expect('a change without changedBy (none set)', updateAs('dm', T('cOff', 'gC2'), { title: 'Pair II' }), 'ALLOW');
await expect('a client writes departedNames', updateAs('dm', T('cOff', 'gC2'), { departedNames: { p1: 'Somebody' } }), 'DENY');
await expect('a rename that also writes departedNames', updateAs('dm', T('cOff', 'gC2'), { title: 'Pair III', changedBy: 'dm', departedNames: { p1: 'x' } }), 'DENY');
await expect('a leave that also writes departedNames', updateAs('p1', T('cOff', 'gC2'), { changedBy: 'p1', departedNames: { p1: 'x' } }, { transforms: [remove('participantUids', 'p1')] }), 'DENY');
await expect('changedBy on a direct conversation', updateAs('dm', T('cOff', 'direct__dm__p1'), { changedBy: 'dm' }), 'DENY');

// ── Message creates ────────────────────────────────────────────────────────────────────
section('sending');
let n = 0;
const send = (uid, cid, tid, over = {}) => createAs(uid, `${T(cid, tid)}/messages/x${++n}`, baseMessage(uid, over), ['createdAt']);
const att = (over = {}) => ({ path: `campaign-messages/cOff/direct__dm__p1/up${n}/a.png`, name: 'a.png', contentType: 'image/png', size: 1000, width: 10, height: 10, ...over });
await expect('player sends in own direct', send('p1', 'cOff', 'direct__dm__p1', { text: 'hi' }), 'ALLOW');
await expect('member not in it sends', send('p2', 'cOff', 'direct__dm__p1'), 'DENY');
await expect('sending as somebody else', createAs('p1', `${M}/forged`, baseMessage('dm'), ['createdAt']), 'DENY');
await expect('system-line forgery', send('p1', 'cOff', 'direct__dm__p1', { kind: 'system' }), 'DENY');
await expect('createdAt from the client clock', createAs('p1', `${M}/clock`, { ...baseMessage('p1'), createdAt: new Date() }), 'DENY');
await expect('4,001 characters', send('p1', 'cOff', 'direct__dm__p1', { text: 'x'.repeat(4001) }), 'DENY');
await expect('4,000 characters', send('p1', 'cOff', 'direct__dm__p1', { text: 'x'.repeat(4000) }), 'ALLOW');
await expect('five attachments', send('p1', 'cOff', 'direct__dm__p1', { attachments: [att(), att(), att(), att(), att()] }), 'DENY');
await expect("an attachment path in another conversation", send('p1', 'cOff', 'direct__dm__p1', { attachments: [att({ path: 'campaign-messages/cOff/g1/u/a.png' })] }), 'DENY');
await expect('an attachment over 10 MB', send('p1', 'cOff', 'direct__dm__p1', { attachments: [att({ size: 10485761 })] }), 'DENY');
await expect('an HTML attachment', send('p1', 'cOff', 'direct__dm__p1', { attachments: [att({ contentType: 'text/html' })] }), 'DENY');
await expect('one image, no text', send('p1', 'cOff', 'direct__dm__p1', { text: '', attachments: [att()] }), 'ALLOW');
await expect('four attachments (image + PDF)', send('p1', 'cOff', 'direct__dm__p1', { attachments: [att(), att(), att(), att({ contentType: 'application/pdf', name: 'x.pdf' })] }), 'ALLOW');
await expect('legacy flag from a client', send('p1', 'cOff', 'direct__dm__p1', { legacy: true }), 'DENY');
await expect('born deleted', send('p1', 'cOff', 'direct__dm__p1', { deleted: true }), 'DENY');
await expect('mentions a non-participant', send('p1', 'cOff', 'direct__dm__p1', { mentions: ['p2'] }), 'DENY');
await expect('mentions a participant', send('p1', 'cOff', 'direct__dm__p1', { mentions: ['dm'] }), 'ALLOW');
await expect('reactions pre-filled', send('p1', 'cOff', 'direct__dm__p1', { reactions: { up: ['p1'] } }), 'DENY');
await expect('an entry share', send('p1', 'cOff', 'direct__dm__p1', { kind: 'share', text: '', share: { type: 'entry', id: 'power-1', title: 'Fireball', sub: 'Wizard Attack 5' } }), 'ALLOW');
await expect('an unknown share type', send('p1', 'cOff', 'direct__dm__p1', { kind: 'share', share: { type: 'secret', id: 'x', title: 'x' } }), 'DENY');
await expect('a roll', send('p1', 'cOff', 'direct__dm__p1', { kind: 'roll', text: '', roll: { expression: '1d20+5', dice: [14], modifier: 5, total: 19, label: 'Stealth' } }), 'ALLOW');
await expect('a roll message without the roll', send('p1', 'cOff', 'direct__dm__p1', { kind: 'roll' }), 'DENY');
await expect('empty text, no attachments', send('p1', 'cOff', 'direct__dm__p1', { text: '' }), 'DENY');
await expect('a reply', send('dm', 'cOff', 'direct__dm__p1', { replyTo: { id: 'm2', senderName: 'p1', preview: 'hello' } }), 'ALLOW');
await expect('player→player with D1 off', send('p1', 'cOff', 'direct__p1__p2'), 'DENY');
await expect('player→player with D1 on', send('p1', 'cOn', 'direct__p1__p2'), 'ALLOW');
await expect('player in a player group with D1 off', send('p1', 'cOff', 'gp'), 'DENY');
await expect('muted player (canChat override off, D5)', send('mutedP', 'cOff', 'direct__dm__mutedP'), 'DENY');
await expect('DM to the muted player', send('dm', 'cOff', 'direct__dm__mutedP'), 'ALLOW');
await expect('spectator without chat (D4)', send('spec', 'cOff', 'direct__dm__spec'), 'DENY');
await expect('spectator the DM let chat (D4)', send('specChat', 'cOff', 'direct__dm__specChat'), 'ALLOW');
await expect('direct whose other member left (read-only)', send('dm', 'cOff', 'direct__dm__zgone'), 'DENY');
await expect('kicked ex-member still listed in the group', send('kicked', 'cOff', 'g1'), 'DENY');
await expect('left ex-member in their old direct', send('leaver', 'cOff', 'direct__dm__leaver'), 'DENY');
await expect('co-DM in the DM team conversation', send('codm', 'cOff', 'dmteam'), 'ALLOW');
await expect('player in the DM team conversation', send('p1', 'cOff', 'dmteam'), 'DENY');
await expect('player who left the group sends in it', send('p2', 'cOff', 'g1'), 'DENY');
await expect('spectator sends in a player group a player added them to (D4)', send('specChat', 'cOn', 'gSpecP'), 'DENY');
await expect('player sends in that group (D1 on)', send('p1', 'cOn', 'gSpecP'), 'ALLOW');

// ── Message updates ────────────────────────────────────────────────────────────────────
section('editing, deleting, reacting');
await expect('sender edits their text', updateAs('p1', `${M}/m2`, { text: 'hello, edited', mentions: [] }, { time: ['editedAt'] }), 'ALLOW');
await expect("editing someone else's message", updateAs('p1', `${M}/m1`, { text: 'mine now', mentions: [] }, { time: ['editedAt'] }), 'DENY');
await expect('edit with a client editedAt', updateAs('p1', `${M}/m2`, { text: 'again', mentions: [], editedAt: new Date() }), 'DENY');
await expect('edit that renames the sender', updateAs('p1', `${M}/m2`, { text: 'again', senderName: 'The DM' }, { time: ['editedAt'] }), 'DENY');
await expect('edit that mentions a non-participant', updateAs('p1', `${M}/m2`, { text: '@p2', mentions: ['p2'] }, { time: ['editedAt'] }), 'DENY');
await expect('soft delete that keeps the text', updateAs('p1', `${M}/m2`, { deleted: true }), 'DENY');
await expect("soft-deleting someone else's message", updateAs('dm', `${M}/m2`, { deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [] }), 'DENY');
await expect('sender soft-deletes', updateAs('p1', `${M}/m3`, { deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [], replyTo: null }), 'ALLOW');
await expect('editing a deleted message', updateAs('p1', `${M}/m3`, { text: 'back', mentions: [] }, { time: ['editedAt'] }), 'DENY');
await expect('un-deleting', updateAs('p1', `${M}/m3`, { deleted: false }), 'DENY');
await expect('hard delete by the sender', deleteAs('p1', `${M}/m2`), 'DENY');
await expect('adding my reaction', updateAs('p1', `${M}/m1`, {}, { mask: [], transforms: [union('reactions.heart', 'p1')] }), 'ALLOW');
await expect("removing someone else's reaction", updateAs('p1', `${M}/m1`, {}, { mask: [], transforms: [remove('reactions.up', 'dm')] }), 'DENY');
await expect("adding someone else's reaction", updateAs('p1', `${M}/m1`, {}, { mask: [], transforms: [union('reactions.heart', 'p2')] }), 'DENY');
await expect('a reaction outside the fixed six', updateAs('p1', `${M}/m1`, {}, { mask: [], transforms: [union('reactions.fire', 'p1')] }), 'DENY');
await expect('reacting twice under one key', updateAs('p1', `${M}/m1`, { reactions: { heart: ['p1', 'p1'] } }, { mask: ['reactions.heart'] }), 'DENY');
await expect('a reaction together with a text change', updateAs('p1', `${M}/m1`, { text: 'x' }, { transforms: [union('reactions.wow', 'p1')] }), 'DENY');
await expect('removing my reaction', updateAs('p1', `${M}/m1`, {}, { mask: [], transforms: [remove('reactions.up', 'p1')] }), 'ALLOW');
await expect('member not in it reacts', updateAs('p2', `${M}/m1`, {}, { mask: [], transforms: [union('reactions.up', 'p2')] }), 'DENY');
await expect('reacting to a deleted message', updateAs('dm', `${M}/m3`, {}, { mask: [], transforms: [union('reactions.up', 'dm')] }), 'DENY');

section('edits and reactions meet the send conditions; the soft delete always goes through (D7)');
const P = (cid, tid, mid) => `${T(cid, tid)}/messages/${mid}`;
const softDelete = { deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [], replyTo: null };
await expect('muted member edits their message (D5)', updateAs('mutedP', `${MM}/mm1`, { text: 'still here', mentions: [] }, { time: ['editedAt'] }), 'DENY');
await expect('muted member reacts (D5)', updateAs('mutedP', `${MM}/mm2`, {}, { mask: [], transforms: [union('reactions.up', 'mutedP')] }), 'DENY');
await expect('muted member soft-deletes their message (D7)', updateAs('mutedP', `${MM}/mm1`, softDelete), 'ALLOW');
await expect('edit in a player-only direct with D1 off', updateAs('p1', P('cOff', 'direct__p1__p2', 'pp1'), { text: 'new', mentions: [] }, { time: ['editedAt'] }), 'DENY');
await expect('reaction in a player-only direct with D1 off', updateAs('p2', P('cOff', 'direct__p1__p2', 'pp1'), {}, { mask: [], transforms: [union('reactions.up', 'p2')] }), 'DENY');
await expect('soft delete in a player-only direct with D1 off (D7)', updateAs('p1', P('cOff', 'direct__p1__p2', 'pp2'), softDelete), 'ALLOW');
await expect('edit in a player-only direct with D1 on', updateAs('p1', P('cOn', 'direct__p1__p2', 'on1'), { text: 'new', mentions: [] }, { time: ['editedAt'] }), 'ALLOW');
await expect('reaction in a player-only direct with D1 on', updateAs('p2', P('cOn', 'direct__p1__p2', 'on1'), {}, { mask: [], transforms: [union('reactions.up', 'p2')] }), 'ALLOW');
await expect('edit in a direct whose other member left', updateAs('dm', P('cOff', 'direct__dm__zgone', 'z1'), { text: 'new', mentions: [] }, { time: ['editedAt'] }), 'DENY');
await expect('soft delete in a direct whose other member left (D7)', updateAs('dm', P('cOff', 'direct__dm__zgone', 'z1'), softDelete), 'ALLOW');
await expect('spectator reacts in a player-only group (D4)', updateAs('specChat', P('cOn', 'gSpecP', 'sp1'), {}, { mask: [], transforms: [union('reactions.up', 'specChat')] }), 'DENY');
await expect('player reacts in that group', updateAs('p2', P('cOn', 'gSpecP', 'sp1'), {}, { mask: [], transforms: [union('reactions.up', 'p2')] }), 'ALLOW');

// ── Receipts and typing ────────────────────────────────────────────────────────────────
section('receipts and typing');
const R = 'campaigns/cOff/threads/direct__dm__p1';
await expect('player writes own receipt', updateAs('p1', `${R}/reads/p1`, { lastReadMessageId: 'm2' }, { time: ['lastReadAt'] }), 'ALLOW');
await expect("writing somebody else's receipt", createAs('p1', `${R}/reads/dm`, { lastReadMessageId: 'm2' }, ['lastReadAt']), 'DENY');
await expect('receipt with a client clock', updateAs('p1', `${R}/reads/p1`, { lastReadMessageId: 'm2', lastReadAt: new Date() }), 'DENY');
await expect('member not in it writes a receipt there', createAs('p2', `${R}/reads/p2`, { lastReadMessageId: null }, ['lastReadAt']), 'DENY');
await expect("DM reads the player's receipt", getAs('dm', `${R}/reads/p1`), 'ALLOW');
await expect('member not in it reads a receipt', getAs('p2', `${R}/reads/p1`), 'DENY');
await expect('player signals typing', createAs('p1', `${R}/typing/p1`, {}, ['at']), 'ALLOW');
await expect("typing as somebody else", createAs('p1', `${R}/typing/dm`, {}, ['at']), 'DENY');
await expect('member not in it reads typing', getAs('p2', `${R}/typing/p1`), 'DENY');
await expect('DM reads typing', getAs('dm', `${R}/typing/p1`), 'ALLOW');
await expect('player clears own typing', deleteAs('p1', `${R}/typing/p1`), 'ALLOW');

// ── Inbox ──────────────────────────────────────────────────────────────────────────────
section('conversation list rows (inbox)');
await expect('owner reads own row', getAs('p1', INBOX), 'ALLOW');
await expect('owner lists own rows', listAs('p1', 'users/p1', 'inbox'), 'ALLOW');
await expect("DM reads the player's row", getAs('dm', INBOX), 'DENY');
await expect("DM lists the player's rows", listAs('dm', 'users/p1', 'inbox'), 'DENY');
await expect('owner raises unread', updateAs('p1', INBOX, { unread: 5 }), 'DENY');
await expect('owner sets the mention flag', updateAs('p1', INBOX, { mentioned: true, unread: 3 }), 'ALLOW'); // unchanged values are no change
await expect('owner clears unread and the mention', updateAs('p1', INBOX, { unread: 0, mentioned: false }), 'ALLOW');
await expect('owner raises the mention flag again', updateAs('p1', INBOX, { mentioned: true }), 'DENY');
await expect('owner rewrites the preview', updateAs('p1', INBOX, { preview: 'forged' }), 'DENY');
await expect('owner mutes', updateAs('p1', INBOX, { muted: true }), 'ALLOW');
await expect('owner hides', updateAs('p1', INBOX, { hidden: true }), 'ALLOW');
await expect('owner creates a row', createAs('p1', 'users/p1/inbox/cOff__forged', { campaignId: 'cOff', unread: 0 }), 'DENY');
await expect('owner deletes a row', deleteAs('p1', INBOX), 'DENY');
await expect("DM mutes the player's row", updateAs('dm', INBOX, { muted: false }), 'DENY');

// ── Existing shared channels ───────────────────────────────────────────────────────────
section('old private channels (dice, log, the removed messages block)');
const dice = (over) => ({ rollerUid: 'p1', rollerName: 'p1', expression: '1d20', results: [7], total: 7, label: null, damageType: null, charId: null, ...over });
await expect('a private dice roll in the shared dice log', createAs('p1', 'campaigns/cOff/dice/d1', dice({ isPrivate: true }), ['timestamp']), 'DENY');
await expect('a public dice roll', createAs('p1', 'campaigns/cOff/dice/d2', dice({ isPrivate: false }), ['timestamp']), 'ALLOW');
await expect('a dice roll without isPrivate', createAs('p1', 'campaigns/cOff/dice/d3', dice({}), ['timestamp']), 'ALLOW');
const log = (uid, over) => ({ type: 'chat', actorUid: uid, actorName: uid, targetCharId: null, targetName: null, message: 'hi', ...over });
await expect('a /w whisper line in the shared log', createAs('p1', 'campaigns/cOff/log/l1', log('p1', { targetName: 'p2', message: '[Whisper to p2] psst' }), ['timestamp']), 'DENY');
await expect('a multi-line /w whisper line', createAs('p1', 'campaigns/cOff/log/l2', log('p1', { message: '[Whisper to p2] one\ntwo' }), ['timestamp']), 'DENY');
await expect('a DM /note line in the shared log', createAs('dm', 'campaigns/cOff/log/l3', log('dm', { type: 'note', actorName: 'DM', message: 'secret' }), ['timestamp']), 'DENY');
await expect('an ordinary chat line', createAs('p1', 'campaigns/cOff/log/l4', log('p1', { message: 'hello table' }), ['timestamp']), 'ALLOW');
await expect('a door/monster note line', createAs('dm', 'campaigns/cOff/log/l5', log('dm', { type: 'note', actorName: 'Goblin', message: 'The door opens.' }), ['timestamp']), 'ALLOW');
await expect('a door line (tone key, null) from a user named "DM"', createAs('dm', 'campaigns/cOff/log/l6', log('dm', { type: 'note', actorName: 'DM', message: 'The door opens.', tone: null }), ['timestamp']), 'ALLOW');
await expect('a hit line (tone "hit") from a user named "DM"', createAs('dm', 'campaigns/cOff/log/l7', log('dm', { type: 'note', actorName: 'DM', message: 'Goblin hits.', tone: 'hit' }), ['timestamp']), 'ALLOW');
await expect('a DM /note line with no tone key (the old writer)', createAs('dm', 'campaigns/cOff/log/l8', log('dm', { type: 'note', actorName: 'DM', message: 'secret again' }), ['timestamp']), 'DENY');
await expect('the old members-readable messages collection', createAs('p1', 'campaigns/cOff/messages/old1', { senderUid: 'p1', text: 'x' }), 'DENY');

// ── Message reports (C3) ───────────────────────────────────────────────────────────────
section('message reports (C3: the server writes the verified snapshot)');
const report = (over = {}) => ({
  reporterUid: 'p1', reporterUsername: 'p1', targetType: 'message', targetId: 'm1', parentId: 'cOff/direct__dm__p1',
  reason: 'harassment', description: 'not ok', contentUrl: null, status: 'new', ...over,
});
await expect('a message report without a snapshot', createAs('p1', 'reports/rNew1', report(), ['createdAt']), 'ALLOW');
await expect('a message report carrying a client-made snapshot', createAs('p1', 'reports/rNew2', report({ snapshot: { text: 'the DM said something awful', senderUid: 'dm', senderName: 'DM' } }), ['createdAt']), 'DENY');
await expect('a message report filed as somebody else', createAs('p1', 'reports/rNew3', report({ reporterUid: 'p2' }), ['createdAt']), 'DENY');
await expect('a pack report (unchanged)', createAs('p1', 'reports/rNew4', report({ targetType: 'pack', targetId: 'pk1', parentId: null }), ['createdAt']), 'ALLOW');
await expect('site owner reads the verified snapshot', getAs(SITE_OWNER, 'reports/rSeed/private/snapshot'), 'ALLOW');
await expect('QA viewer reads the verified snapshot', getAs(QA_VIEWER, 'reports/rSeed/private/snapshot'), 'DENY');
await expect('the reporter reads the verified snapshot', getAs('p1', 'reports/rSeed/private/snapshot'), 'DENY');
await expect('the sender reads the verified snapshot', getAs('dm', 'reports/rSeed/private/snapshot'), 'DENY');
await expect('QA viewer lists the private snapshots', listAs(QA_VIEWER, 'reports/rSeed', 'private'), 'DENY');
await expect('a client writes the verified snapshot', createAs('p1', 'reports/rNew1/private/snapshot', { text: 'forged' }), 'DENY');
await expect('the site owner writes the verified snapshot (server only)', createAs(SITE_OWNER, 'reports/rNew1/private/snapshot', { text: 'x' }), 'DENY');
await expect('QA viewer still reads the report queue (unchanged)', getAs(QA_VIEWER, 'reports/rSeed'), 'ALLOW');

// ── 0.8.349: web push tokens ───────────────────────────────────────────────────────────
section('web push tokens (users/{uid}/pushTokens, 0.8.349)');
const TOK = 'fcmTok:APA91b_abc-123';
const tokenDoc = (token, over = {}) => ({ token, userAgent: 'Mozilla/5.0 test', ...over });
const TP = (uid, id) => `users/${uid}/pushTokens/${id}`;
await expect('owner registers this device', createAs('p1', TP('p1', TOK), tokenDoc(TOK), ['createdAt', 'updatedAt']), 'ALLOW');
await expect('owner reads their token', getAs('p1', TP('p1', TOK)), 'ALLOW');
await expect('owner lists their tokens', listAs('p1', 'users/p1', 'pushTokens'), 'ALLOW');
await expect("someone else reads a member's token", getAs('dm', TP('p1', TOK)), 'DENY');
await expect("someone else lists a member's tokens", listAs('dm', 'users/p1', 'pushTokens'), 'DENY');
await expect('registering a token under another account', createAs('p2', TP('p1', 'other'), tokenDoc('other'), ['createdAt', 'updatedAt']), 'DENY');
await expect('a doc id that is not its token', createAs('p1', TP('p1', 'idX'), tokenDoc('idY'), ['createdAt', 'updatedAt']), 'DENY');
await expect('an extra field', createAs('p1', TP('p1', 'tok2'), tokenDoc('tok2', { uid: 'dm' }), ['createdAt', 'updatedAt']), 'DENY');
await expect('timestamps from the client clock', createAs('p1', TP('p1', 'tok3'), tokenDoc('tok3', { createdAt: new Date(), updatedAt: new Date() })), 'DENY');
await expect('a 201-character user agent', createAs('p1', TP('p1', 'tok4'), tokenDoc('tok4', { userAgent: 'x'.repeat(201) }), ['createdAt', 'updatedAt']), 'DENY');
await expect('re-registering the same device (setDoc again)', commitAs('p1', [{
  update: { name: DOC(TP('p1', TOK)), fields: fieldsOf(tokenDoc(TOK)) },
  updateTransforms: [serverTime('createdAt'), serverTime('updatedAt')],
}]), 'ALLOW');
await expect('a refresh that keeps createdAt', updateAs('p1', TP('p1', TOK), { userAgent: 'Mozilla/5.0 newer' }, { time: ['updatedAt'] }), 'ALLOW');
await expect('a refresh with a client-clock updatedAt', updateAs('p1', TP('p1', TOK), { updatedAt: new Date() }), 'DENY');
await expect('someone else deletes a member\'s token', deleteAs('dm', TP('p1', TOK)), 'DENY');
await expect('owner turns alerts off (delete)', deleteAs('p1', TP('p1', TOK)), 'ALLOW');
await seed('campaigns/cOff/threads/direct__dm__p1/pushed/m1', { at: now, devices: 1 });
await expect('a participant reads the push marker (server only)', getAs('p1', 'campaigns/cOff/threads/direct__dm__p1/pushed/m1'), 'DENY');
await expect('a participant writes a push marker (server only)', createAs('p1', 'campaigns/cOff/threads/direct__dm__p1/pushed/m9', { at: now }), 'DENY');

// ── 0.8.349: a handout share and its access in ONE commit ──────────────────────────────
section('handout share with its access in one commit (0.8.349)');
await seed('campaigns/cOff/materials/mat1', { name: 'Old Map', fileName: 'map.png', contentType: 'image/png', size: 100, url: '', sharedWith: [], uploadedBy: 'dm', createdAt: now });
const shareMsg = (uid) => baseMessage(uid, { kind: 'share', text: 'the map', share: { type: 'material', id: 'mat1', title: 'Old Map' } });
const shareCommit = (uid, mid, grant) => commitAs(uid, [
  { update: { name: DOC(`${M}/${mid}`), fields: fieldsOf(shareMsg(uid)) }, currentDocument: { exists: false }, updateTransforms: [serverTime('createdAt')] },
  { update: { name: DOC('campaigns/cOff/materials/mat1'), fields: {} }, updateMask: { fieldPaths: [] }, currentDocument: { exists: true }, updateTransforms: [union('sharedWith', ...grant)] },
]);
await expect('the DM sends the share and grants the recipient together', shareCommit('dm', 'share1', ['p1']), 'ALLOW');
await expect('a player cannot ride a grant on their own message (the whole commit fails)', shareCommit('p1', 'share2', ['p1']), 'DENY');
await expect('…and that refused commit wrote no message either', getAs('p1', `${M}/share2`), 'NOTFOUND');

// ── Storage ────────────────────────────────────────────────────────────────────────────
section('attachments (storage.rules)');
const FILE = 'campaign-messages/cOff/direct__dm__p1/u1/a.png';
const PDF = 'campaign-messages/cOff/direct__dm__p1/u2/b.pdf';
const GFILE = 'campaign-messages/cOff/g1/u3/c.png';
await expect('participant uploads an image', uploadAs('p1', FILE), 'ALLOW');
await expect('participant uploads a PDF', uploadAs('p1', PDF, { contentType: 'application/pdf' }), 'ALLOW');
await expect('member not in it uploads there', uploadAs('p2', 'campaign-messages/cOff/direct__dm__p1/u4/x.png'), 'DENY');
await expect('an HTML upload', uploadAs('p1', 'campaign-messages/cOff/direct__dm__p1/u5/x.html', { contentType: 'text/html' }), 'DENY');
await expect('an SVG upload', uploadAs('p1', 'campaign-messages/cOff/direct__dm__p1/u6/x.svg', { contentType: 'image/svg+xml' }), 'DENY');
await expect('upload claiming another uploader', uploadAs('p1', 'campaign-messages/cOff/direct__dm__p1/u7/x.png', { uploaderUid: 'dm' }), 'DENY');
await expect('an upload over 10 MB', uploadAs('p1', 'campaign-messages/cOff/direct__dm__p1/u8/x.png', { size: 10 * 1024 * 1024 + 1 }), 'DENY');
await expect('outsider uploads', uploadAs('outsider', 'campaign-messages/cOff/direct__dm__p1/u9/x.png'), 'DENY');
await expect('the other participant downloads', downloadAs('dm', FILE), 'ALLOW');
await expect('member not in it downloads', downloadAs('p2', FILE), 'DENY');
await expect('co-DM not in it downloads', downloadAs('codm', FILE), 'DENY');
await expect('outsider downloads', downloadAs('outsider', FILE), 'DENY');
await expect('DM uploads into their group', uploadAs('dm', GFILE), 'ALLOW');
await expect('group participant downloads', downloadAs('p1', GFILE), 'ALLOW');
await expect('kicked ex-member still listed downloads', downloadAs('kicked', GFILE), 'DENY');
await expect('player who left the group downloads', downloadAs('p2', GFILE), 'DENY');
await expect("deleting someone else's upload", storageDeleteAs('dm', FILE), 'DENY');
await expect('uploader deletes their own', storageDeleteAs('p1', FILE), 'ALLOW');

console.log(bad === 0 ? `\nALL MESSAGING RULES CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
