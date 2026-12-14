/**
 * End-to-end emulator check for the campaign messaging Cloud Functions (plans/messaging/MESSAGING-PLAN.md,
 * step 7) and the step-9 legacy migration (scripts/migrate-legacy-private-chat.mjs).
 *
 * Run it (boots its own Firestore + Storage + Functions emulators on private ports, runs the checks inside,
 * cleans up):
 *   node scripts/check-messaging-functions.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the checks.
 *
 * It seeds through the emulator's `Bearer owner` bypass, acts as ordinary users over the REST APIs (so every
 * user write also passes the real firestore.rules / storage.rules), then polls for the functions' effects.
 * Every assertion prints PASS or FAIL; the exit code is 0 only when all pass.
 *
 * The functions emulator loads functions/index.js, whose issue triggers declare the BUG_WEBHOOK_URL secret: the
 * launcher writes a throwaway functions/.secret.local (a dead loopback URL) for the run and deletes it after.
 * Nothing here ever reaches Discord.
 *
 * Cast (campaign cA "Curse of Strahd", D1 on): dm (owner, "Dmitri") · codm (co-DM, "Cora") · p1 ("Kael") ·
 * p2 ("Mira") · spec (spectator, "Sid"). cB is a control campaign that must survive cA's deletion. cL holds the
 * legacy whispers / notes / private dice for the migration; cP is a Proving Grounds run it must skip.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { privateEmulatorTmp } from './lib/emulator-private-tmp.mjs';
import { innerCommand, guardInner, killInnerOrphans } from './lib/emulator-inner-guard.mjs';

const PROJECT = 'demo-messaging-fn';
// 0.8.353: MSGFN_PORT_SHIFT moves the whole port set (lanes run their own emulators side by side).
const SHIFT = Number(process.env.MSGFN_PORT_SHIFT || 0);
const FS_PORT = 8289 + SHIFT;
const ST_PORT = 9289 + SHIFT;
const FN_PORT = 5289 + SHIFT;
const PORTS = { hub: 4429 + SHIFT, logging: 4529 + SHIFT, eventarc: 9329 + SHIFT, tasks: 9429 + SHIFT, ws: 9159 + SHIFT };

// ── Launcher: no emulator in the environment → start them around ourselves ─────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    // websocketPort: the default 9150 is shared with every other emulator run on the machine (0.8.351's silent run)
    firestore: { host: '127.0.0.1', port: FS_PORT, websocketPort: PORTS.ws },
    storage: { host: '127.0.0.1', port: ST_PORT },
    functions: { host: '127.0.0.1', port: FN_PORT },
    hub: { host: '127.0.0.1', port: PORTS.hub },
    logging: { host: '127.0.0.1', port: PORTS.logging },
    eventarc: { host: '127.0.0.1', port: PORTS.eventarc },   // started implicitly with functions: keep it off the defaults
    tasks: { host: '127.0.0.1', port: PORTS.tasks },
    ui: { enabled: false },
  };
  const tmp = 'firebase.msgfn.json';
  const secret = 'functions/.secret.local';
  const hadSecret = existsSync(secret);
  const hadDebug = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  // On this Windows box `emulators:exec` reports the Firestore emulator stopped but leaves its JVM running
  // (holding the port). Stop any JVM of THIS check's project id AND this checkout (0.8.351: another worktree's run
  // of the same suite shares the project id), before (a leftover) and after the run.
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  // 0.8.351: one emulator suite at a time on this machine — wait for another run (any worktree) to finish.
  const busy = () => process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in ${[FS_PORT, ST_PORT, FN_PORT, ...Object.values(PORTS)].join(',')} }).Count${SHIFT ? '' : ` + @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`}`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('another emulator run is up — waiting');
    if (i > 360) { console.error('emulators stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // index.js also exports the crash alert (0.8.349+), whose secret must exist for the emulator to load it
  if (!hadSecret) writeFileSync(secret, 'BUG_WEBHOOK_URL=http://127.0.0.1:9/messaging-check-dummy\nCRASH_ALERT_WEBHOOK_URL=http://127.0.0.1:9/messaging-check-dummy\n');
  const emuTmp = privateEmulatorTmp('msgfn');
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only firestore,storage,functions --project ${PROJECT} --config ${tmp} "${innerCommand('scripts/check-messaging-functions.mjs')}"`,
      { stdio: 'inherit', shell: true, env: emuTmp.env },   // 0.8.353: its own Storage blobs folder
    );
    status = r.status ?? 1;
  } finally {
    killInnerOrphans();   // 0.8.353: an orphaned inner run would write into the next run's emulators
    stopOwnJvms();
    emuTmp.cleanup();
    rmSync(tmp, { force: true });
    if (!hadSecret) rmSync(secret, { force: true });
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) {
      // 0.8.353: a failed run keeps the CLI's own logs (the "unexpected error" crash says nothing on the console)
      if (status !== 0 && existsSync(f)) {
        const kept = joinPath(tmpdir(), `msgfn-${Date.now()}-${f}`);
        copyFileSync(f, kept);
        console.error(`kept ${f} → ${kept}`);
      }
      if (!hadDebug.includes(f)) rmSync(f, { force: true });
    }
  }
  process.exit(status);
}

guardInner();   // 0.8.353: stop if the launcher is gone (see scripts/lib/emulator-inner-guard.mjs)
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const ST_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || `127.0.0.1:${ST_PORT}`;
const BASE = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const ST = `http://${ST_HOST}`;
const BUCKET = `${PROJECT}.appspot.com`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** The emulators accept an unsigned token; `owner` bypasses rules. */
const userToken = (uid) =>
  `${b64({ alg: 'none', type: 'JWT' })}.${b64({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT,
    sub: uid, user_id: uid, auth_time: 1, iat: 1, exp: 9999999999,
    firebase: { sign_in_provider: 'custom', identities: {} },
  })}.`;

// ── Firestore REST value encoding / decoding ───────────────────────────────────────────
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
function dec(v) {
  if (!v || 'nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue.fields ?? {});
  if ('referenceValue' in v) return v.referenceValue;
  return undefined;
}
const decFields = (f) => Object.fromEntries(Object.entries(f ?? {}).map(([k, v]) => [k, dec(v)]));
const DOC = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;
const serverTime = (field) => ({ fieldPath: field, setToServerValue: 'REQUEST_TIME' });
const union = (field, ...vals) => ({ fieldPath: field, appendMissingElements: { values: vals.map(enc) } });
const remove = (field, ...vals) => ({ fieldPath: field, removeAllFromArray: { values: vals.map(enc) } });
const OWNER = { Authorization: 'Bearer owner' };

async function verdict(r) {
  if (r.status === 200 || r.status === 204) return 'ALLOW';
  if (r.status === 403 || r.status === 401) return 'DENY';
  if (r.status === 404) return 'NOTFOUND';
  return `ERR(${r.status}: ${(await r.text()).slice(0, 200).replace(/\s+/g, ' ')})`;
}

// Owner (rules bypass) reads and writes
async function seed(path, data) {
  const r = await fetch(`${BASE}/${path}`, {
    method: 'PATCH', headers: { ...OWNER, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: fieldsOf(data) }),
  });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
async function ownerPatch(path, data) {
  const mask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const r = await fetch(`${BASE}/${path}?${mask}`, {
    method: 'PATCH', headers: { ...OWNER, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: fieldsOf(data) }),
  });
  if (!r.ok) throw new Error(`patch ${path}: ${r.status} ${await r.text()}`);
}
async function ownerDelete(path) {
  const r = await fetch(`${BASE}/${path}`, { method: 'DELETE', headers: OWNER });
  if (!r.ok) throw new Error(`delete ${path}: ${r.status} ${await r.text()}`);
}
async function get(path) {
  const r = await fetch(`${BASE}/${path}`, { headers: OWNER });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`get ${path}: ${r.status}`);
  return decFields((await r.json()).fields);
}
/** Every document of a collection (owner): [{ id, data }]. */
async function list(path) {
  const out = [];
  let pageToken = '';
  do {
    const r = await fetch(`${BASE}/${path}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: OWNER });
    if (r.status === 404) return out;
    if (!r.ok) throw new Error(`list ${path}: ${r.status}`);
    const j = await r.json();
    for (const d of j.documents ?? []) out.push({ id: d.name.split('/').pop(), data: decFields(d.fields) });
    pageToken = j.nextPageToken ?? '';
  } while (pageToken);
  return out;
}

// User (rules-checked) writes
async function commitAs(uid, writes) {
  return verdict(await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken(uid)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  }));
}
const createAs = (uid, path, data, time = []) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  currentDocument: { exists: false },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
const updateAs = (uid, path, data, { time = [], transforms = [], mask } = {}) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: mask ?? Object.keys(data) },
  currentDocument: { exists: true },
  ...((time.length || transforms.length) ? { updateTransforms: [...time.map(serverTime), ...transforms] } : {}),
}]);
const deleteAs = (uid, path) => commitAs(uid, [{ delete: DOC(path) }]);

// Storage
async function uploadAs(uid, path, { contentType = 'image/png', size = 68 } = {}) {
  const boundary = `msgfn${Math.random().toString(16).slice(2)}`;
  const meta = JSON.stringify({ name: path, contentType, metadata: { uploaderUid: uid } });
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
async function objectExists(path) {
  const r = await fetch(`${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`, { headers: OWNER });
  if (r.status === 200) return true;
  if (r.status === 404) return false;
  throw new Error(`storage get ${path}: ${r.status}`);
}

// ── Assertions ─────────────────────────────────────────────────────────────────────────
let total = 0;
let bad = 0;
function check(what, ok, detail = '') {
  total++;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && detail ? `  (${detail})` : ''}`);
  return ok;
}
/** Poll until fn() returns something truthy (or time out); returns that value or null. */
async function waitFor(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* keep polling */ }
    await sleep(300);
  }
  return null;
}
async function eventually(what, fn, timeout = 30000) {
  const v = await waitFor(fn, timeout);
  check(what, !!v, 'timed out');
  return v;
}
/** A user write the UI would make: silent when allowed, a FAIL when the rules refuse it. */
async function act(what, pending) {
  const got = await pending;
  if (got !== 'ALLOW') { total++; bad++; console.log(`FAIL  setup: ${what}: ${got}`); }
  return got === 'ALLOW';
}
const section = (name) => console.log(`\n── ${name}`);
const eqSet = (a, b) => Array.isArray(a) && a.length === b.length && b.every(x => a.includes(x));

// ── The cast ───────────────────────────────────────────────────────────────────────────
const NAMES = { dm: 'Dmitri', codm: 'Cora', p1: 'Kael', p2: 'Mira', spec: 'Sid' };
const ROLES = { dm: 'dm', codm: 'co-dm', p1: 'player', p2: 'player', spec: 'spectator' };
const CA = 'cA';
const T = (tid, cid = CA) => `campaigns/${cid}/threads/${tid}`;
const rowOf = (uid, tid, cid = CA) => get(`users/${uid}/inbox/${cid}__${tid}`);
const bellOf = (uid, tid, cid = CA) => get(`users/${uid}/notifications/msg__${cid}__${tid}`);
const thread = (tid, cid = CA) => get(T(tid, cid));
async function lines(tid, cid = CA) {
  return (await list(`${T(tid, cid)}/messages`)).filter(m => m.data.kind === 'system').map(m => m.data.text);
}
const newThread = (kind, participantUids, needsPlayerMessaging, createdBy, over = {}) => ({
  campaignId: CA, kind, participantUids, needsPlayerMessaging, title: kind === 'group' ? 'Party' : null,
  createdBy, lastMessageAt: null, lastMessage: null, messageCount: 0, ...over,
});
const baseMessage = (uid, over = {}) => ({
  senderUid: uid, senderName: NAMES[uid], kind: 'text', text: 'hello', attachments: [], share: null, roll: null,
  replyTo: null, mentions: [], reactions: {}, editedAt: null, deleted: false, ...over,
});
let seq = 0;
async function send(uid, tid, over = {}) {
  const id = `m${++seq}`;
  const ok = await act(`${uid} sends in ${tid}`, createAs(uid, `${T(tid)}/messages/${id}`, baseMessage(uid, over), ['createdAt']));
  return ok ? id : null;
}
/** Send, then wait until the function has counted it (messageCount reaches n). */
async function sendAndWait(uid, tid, n, over = {}) {
  const id = await send(uid, tid, over);
  await waitFor(async () => (await thread(tid))?.messageCount >= n);
  return id;
}

console.log(`Messaging functions check · project ${PROJECT} · firestore ${FS_HOST} · storage ${ST_HOST}`);

// ── Seed ───────────────────────────────────────────────────────────────────────────────
const now = new Date();
await seed(`campaigns/${CA}`, {
  dmUid: 'dm', dmUsername: 'Dmitri', name: 'Curse of Strahd', description: '', inviteCode: 'CAAAAA',
  memberUids: Object.keys(NAMES), settings: { playerMessaging: true, allowSpectators: true }, updatedAt: now,
});
for (const uid of Object.keys(NAMES)) {
  await seed(`campaigns/${CA}/members/${uid}`, { role: ROLES[uid], username: NAMES[uid], characterIds: [], joinedAt: now });
}
await seed('campaigns/cB', {
  dmUid: 'dm', dmUsername: 'Dmitri', name: 'Control', description: '', inviteCode: 'CBBBBB',
  memberUids: ['dm', 'p1'], settings: { playerMessaging: false }, updatedAt: now,
});
await seed('campaigns/cB/members/dm', { role: 'dm', username: 'Dmitri', characterIds: [], joinedAt: now });
await seed('campaigns/cB/members/p1', { role: 'player', username: 'Kael', characterIds: [], joinedAt: now });
await seed('users/p1/notifications/keep1', { type: 'session', title: 'Next session', read: false, createdAt: now });
await seed('users/p2/notifications/keep-p2', { type: 'handout', title: 'A handout', campaignId: CA, read: false, createdAt: now });

// ── The DM team conversation ───────────────────────────────────────────────────────────
section('DM team conversation (onCampaignMemberWritten)');
const team = await eventually('a new campaign gets its DM team conversation (owner + co-DM)', async () => {
  const t = await thread('dmteam');
  return t && eqSet(t.participantUids, ['dm', 'codm']) ? t : null;
});
if (team) {
  check('dmteam shape: kind dmteam, createdBy system, not player-only, no title', team.kind === 'dmteam' && team.createdBy === 'system' && team.needsPlayerMessaging === false && team.title === null && team.campaignId === CA);
}
const teamRow = await eventually('DM team row for the DM (unread 0, title "DM team")', async () => {
  const r = await rowOf('dm', 'dmteam');
  return r && r.unread === 0 && r.title === 'DM team' ? r : null;
});
await eventually('DM team row for the co-DM', async () => (await rowOf('codm', 'dmteam'))?.unread === 0);
check('no DM team row for a player', (await rowOf('p1', 'dmteam')) === null);
if (teamRow) check('row carries campaign name and participant names', teamRow.campaignName === 'Curse of Strahd' && eqSet(teamRow.participantNames, ['Dmitri', 'Cora']) && eqSet(teamRow.participantUids, ['dm', 'codm']));
await eventually('the control campaign gets its own DM team conversation', async () => (await rowOf('dm', 'dmteam', 'cB')) != null);

// ── Direct conversation: rows, unread, bells, typing ──────────────────────────────────
section('direct conversation: inbox rows, unread, grouped bells, typing');
const D = 'direct__dm__p1';
await act('DM opens a direct with Kael', createAs('dm', T(D), newThread('direct', ['dm', 'p1'], false, 'dm'), ['createdAt']));
const dRow = await eventually('the creator gets a row on create (unread 0)', async () => {
  const r = await rowOf('dm', D);
  return r && r.unread === 0 ? r : null;
});
if (dRow) check('direct row: title null, kind direct, names from member rows / dmUsername', dRow.title === null && dRow.kind === 'direct' && eqSet(dRow.participantNames, ['Dmitri', 'Kael']));
check('the other side gets no row until a message arrives', (await rowOf('p1', D)) === null);
await act('DM signals typing', createAs('dm', `${T(D)}/typing/dm`, {}, ['at']));
const m1 = await sendAndWait('dm', D, 1, { text: 'Hello Kael' });
let t = await thread(D);
check('thread: lastMessage + messageCount', t?.messageCount === 1 && t?.lastMessage?.id === m1 && t.lastMessage.preview === 'Hello Kael'
  && t.lastMessage.senderUid === 'dm' && t.lastMessage.senderName === 'Dmitri' && t.lastMessage.kind === 'text' && t.lastMessageAt instanceof Date);
await eventually('recipient row created with unread 1', async () => (await rowOf('p1', D))?.unread === 1);
check('sender row stays at unread 0', (await rowOf('dm', D))?.unread === 0);
const p1Row = await rowOf('p1', D);
check('new row: not muted, not hidden, preview + sender name', p1Row?.muted === false && p1Row?.hidden === false && p1Row?.preview === 'Hello Kael' && p1Row?.lastSenderName === 'Dmitri');
let b = await bellOf('p1', D);
check('bell: "New message from Dmitri in Curse of Strahd", count 1, unread, deep link', b?.title === 'New message from Dmitri in Curse of Strahd'
  && b?.count === 1 && b?.read === false && b?.type === 'message' && b?.link === `/campaign/${CA}?tab=messages&thread=${D}` && b?.body === 'Hello Kael' && b?.campaignId === CA);
check('no bell for the sender', (await bellOf('dm', D)) === null);
check("the sender's typing doc is cleared", (await get(`${T(D)}/typing/dm`)) === null);
const mThere = await sendAndWait('dm', D, 2, { text: 'Are you there?' });
await eventually('unread grows to 2', async () => (await rowOf('p1', D))?.unread === 2);
b = await bellOf('p1', D);
check('bell groups: count 2, "2 new messages from Dmitri in Curse of Strahd"', b?.count === 2 && b?.title === '2 new messages from Dmitri in Curse of Strahd');
await act('Kael reads the bell', updateAs('p1', `users/p1/notifications/msg__${CA}__${D}`, { read: true }));
await act('Kael clears unread', updateAs('p1', `users/p1/inbox/${CA}__${D}`, { unread: 0, mentioned: false }));
await sendAndWait('dm', D, 3, { text: 'Third' });
await eventually('after reading, the next bell starts again at 1', async () => {
  const x = await bellOf('p1', D);
  return x?.count === 1 && x.read === false && x.title === 'New message from Dmitri in Curse of Strahd';
});
check('unread counts from 0 again', (await rowOf('p1', D))?.unread === 1);

// ── Forged names and quotes, quote refresh, redelivery ────────────────────────────────
section('forged sender names and reply quotes; quotes follow edits; a redelivered trigger');
await sendAndWait('p1', D, 4, { text: 'It is Kael', senderName: 'Dmitri' });   // the rules allow any name ≤ 80
await eventually("forged senderName: the recipient's bell names the member row (Kael)", async () => (await bellOf('dm', D))?.title === 'New message from Kael in Curse of Strahd');
check("forged senderName: the recipient's row lastSenderName is Kael", (await rowOf('dm', D))?.lastSenderName === 'Kael');
check("forged senderName: the thread's last message names Kael", (await thread(D))?.lastMessage?.senderName === 'Kael');
check('forged senderName: the bell remembers Kael, not the claim', eqSet((await bellOf('dm', D))?.senderNames ?? [], ['Kael']));
const mQuote = await sendAndWait('p1', D, 5, { text: 'about that', replyTo: { id: m1, senderName: 'Cora', preview: 'the DM said to attack the king' } });
await eventually('a forged quote is rebuilt from the real original (name + text)', async () => {
  const r = (await get(`${T(D)}/messages/${mQuote}`))?.replyTo;
  return r?.id === m1 && r.senderName === 'Dmitri' && r.preview === 'Hello Kael';
});
const mGhost = await sendAndWait('p1', D, 6, { text: 'and this', replyTo: { id: 'no-such-message', senderName: 'Dmitri', preview: 'made up' } });
await eventually('a quote of a message that does not exist is blanked', async () => {
  const r = (await get(`${T(D)}/messages/${mGhost}`))?.replyTo;
  return r?.id === 'no-such-message' && r.senderName === '' && r.preview === '';
});
await act('DM edits the quoted message', updateAs('dm', `${T(D)}/messages/${m1}`, { text: 'Hello Kael, welcome', mentions: [] }, { time: ['editedAt'] }));
await eventually("editing a quoted message updates the reply's quote", async () => (await get(`${T(D)}/messages/${mQuote}`))?.replyTo?.preview === 'Hello Kael, welcome');
await act('DM deletes the quoted message', updateAs('dm', `${T(D)}/messages/${m1}`, { deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [], replyTo: null }));
await eventually("deleting a quoted message leaves 'Message deleted' in the reply, not the old text", async () => (await get(`${T(D)}/messages/${mQuote}`))?.replyTo?.preview === 'Message deleted');
const quoteNow = (await get(`${T(D)}/messages/${mQuote}`))?.replyTo;
check('the quote keeps the original sender (the member-row name)', quoteNow?.senderName === 'Dmitri' && quoteNow?.id === m1);
// at-least-once delivery: the same message id created again must not count twice
await sleep(1000);
const dupBefore = { unread: (await rowOf('dm', D))?.unread, count: (await thread(D))?.messageCount, bell: (await bellOf('dm', D))?.count };
const dupDoc = await get(`${T(D)}/messages/${mGhost}`);
await ownerDelete(`${T(D)}/messages/${mGhost}`);
await seed(`${T(D)}/messages/${mGhost}`, dupDoc);
await sleep(3000);
const dupAfter = { unread: (await rowOf('dm', D))?.unread, count: (await thread(D))?.messageCount, bell: (await bellOf('dm', D))?.count };
check('a redelivered message (same id) raises no unread, count or bell (fan-out marker)',
  typeof dupBefore.unread === 'number' && JSON.stringify(dupAfter) === JSON.stringify(dupBefore), `${JSON.stringify(dupBefore)} → ${JSON.stringify(dupAfter)}`);
check('the fan-out marker exists for a delivered message', (await get(`${T(D)}/fanout/${mGhost}`)) != null);

// ── Group: mute, mentions, several senders, hide ──────────────────────────────────────
section('group conversation: mute, mentions, several senders, hidden rows');
const G = 'g1';
await act('DM starts a group with Kael and Mira', createAs('dm', T(G), newThread('group', ['dm', 'p1', 'p2'], false, 'dm', { title: 'Party' }), ['createdAt']));
await eventually('rows for every group participant (unread 0, title "Party")', async () => {
  const rs = await Promise.all(['dm', 'p1', 'p2'].map(u => rowOf(u, G)));
  return rs.every(r => r && r.unread === 0 && r.title === 'Party');
});
await act('Mira mutes the group', updateAs('p2', `users/p2/inbox/${CA}__${G}`, { muted: true }));
await sendAndWait('p1', G, 1, { text: 'hi all' });
await eventually('muted recipient: unread still counts', async () => (await rowOf('p2', G))?.unread === 1);
check('muted recipient: muted flag untouched', (await rowOf('p2', G))?.muted === true);
check('muted recipient: no bell', (await bellOf('p2', G)) === null);
check('unmuted recipient: bell "New message from Kael in Curse of Strahd"', (await bellOf('dm', G))?.title === 'New message from Kael in Curse of Strahd');
await sendAndWait('p1', G, 2, { text: '@Mira look at this', mentions: ['p2'] });
const mb = await eventually('muted but mentioned: a bell "Kael mentioned you in Curse of Strahd"', async () => {
  const x = await bellOf('p2', G);
  return x?.title === 'Kael mentioned you in Curse of Strahd' ? x : null;
});
const p2g = await rowOf('p2', G);
check('mention flag set, still muted, unread 2', p2g?.mentioned === true && p2g?.muted === true && p2g?.unread === 2);
check('the DM was not mentioned', (await rowOf('dm', G))?.mentioned === false);
if (mb) check('mention bell counts the conversation (count 1)', mb.count === 1);
await act('Kael hides the group', updateAs('p1', `users/p1/inbox/${CA}__${G}`, { hidden: true }));
await sendAndWait('p2', G, 3, { text: 'me too' });
await eventually('several senders: "3 new messages in Party (Curse of Strahd)"', async () => {
  const x = await bellOf('dm', G);
  return x?.count === 3 && x.title === '3 new messages in Party (Curse of Strahd)';
});
await eventually('a new message brings a hidden conversation back', async () => (await rowOf('p1', G))?.hidden === false);

// ── System lines ──────────────────────────────────────────────────────────────────────
section('system lines (onThreadWritten)');
const unreadBefore = (await rowOf('p1', G))?.unread;
// C1: the client writes changedBy (its own uid) with every title / participant change; the lines name the actor
await act('DM adds Cora to the group', updateAs('dm', T(G), { participantUids: ['dm', 'p1', 'p2', 'codm'], changedBy: 'dm' }));
await eventually('"Dmitri added Cora" (C1 actor)', async () => (await lines(G)).includes('Dmitri added Cora'));
await eventually('the added participant gets a row (unread 0)', async () => (await rowOf('codm', G))?.unread === 0);
await waitFor(async () => (await thread(G))?.lastMessage?.kind === 'system');
const tg = await thread(G);
check('a system line becomes the last message', tg?.lastMessage?.kind === 'system' && tg.lastMessage.preview === 'Dmitri added Cora' && tg.lastMessage.senderUid === 'system');
check('changedBy is cleared once the change is acted on', tg?.changedBy === undefined);
check('a system line raises no unread', (await rowOf('p1', G))?.unread === unreadBefore);
check('a system line rings no bell for the newcomer', (await bellOf('codm', G)) === null);
await eventually('remaining rows list the newcomer', async () => (await rowOf('dm', G))?.participantNames?.includes('Cora'));
await act('DM renames the group', updateAs('dm', T(G), { title: 'Heroes', changedBy: 'dm' }));
await eventually('"Dmitri renamed the conversation to “Heroes”" (C1 actor)', async () => (await lines(G)).includes('Dmitri renamed the conversation to “Heroes”'));
await eventually('every row carries the new title', async () => {
  const rs = await Promise.all(['dm', 'p1', 'p2', 'codm'].map(u => rowOf(u, G)));
  return rs.every(r => r?.title === 'Heroes');
});
await act('Mira leaves the group', updateAs('p2', T(G), { changedBy: 'p2' }, { transforms: [remove('participantUids', 'p2')] }));
await eventually('"Mira left the conversation" (her own changedBy)', async () => (await lines(G)).includes('Mira left the conversation'));
await eventually('C2: the group remembers her name (departedNames)', async () => (await thread(G))?.departedNames?.p2 === 'Mira');
await eventually("the leaver's row is deleted", async () => (await rowOf('p2', G)) === null);
check("the leaver's bell for it is deleted", (await bellOf('p2', G)) === null);
await eventually('remaining rows drop the leaver', async () => {
  const r = await rowOf('dm', G);
  return r && !r.participantNames.includes('Mira') && !r.participantUids.includes('p2');
});
const sysLines = await lines(G);
check('each change wrote exactly one line (no duplicates, no loop)', sysLines.length === 3);

section('who changed it (C1) and who left (C2), in a second group');
const G2 = 'g2';
await act('DM starts "Scouts" with Kael and Mira', createAs('dm', T(G2), newThread('group', ['dm', 'p1', 'p2'], false, 'dm', { title: 'Scouts' }), ['createdAt']));
await waitFor(async () => (await rowOf('p1', G2)) != null);
await act('DM removes Kael (changedBy = DM)', updateAs('dm', T(G2), { participantUids: ['dm', 'p2'], changedBy: 'dm' }));
await eventually('"Dmitri removed Kael"', async () => (await lines(G2)).includes('Dmitri removed Kael'));
await eventually('C2: departedNames names Kael', async () => (await thread(G2))?.departedNames?.p1 === 'Kael');
check('no "Kael left the conversation" on top of it', !(await lines(G2)).includes('Kael left the conversation'));
await eventually("the removed participant's row is deleted", async () => (await rowOf('p1', G2)) === null);
await act('DM adds Kael back, no changedBy (optional)', updateAs('dm', T(G2), { participantUids: ['dm', 'p2', 'p1'] }));
await eventually('no actor: "Kael joined the conversation"', async () => (await lines(G2)).includes('Kael joined the conversation'));
await eventually('C2: departedNames forgets Kael once he is back', async () => {
  const t2 = await thread(G2);
  return t2 && t2.departedNames?.p1 === undefined;
});
await act('DM renames it, no changedBy', updateAs('dm', T(G2), { title: 'Scouts II' }));
await eventually('no actor: \'Renamed to "Scouts II"\'', async () => (await lines(G2)).includes('Renamed to "Scouts II"'));
await sleep(1000);
check('three changes, three lines', (await lines(G2)).length === 3);

// ── Soft delete removes attachments; forged paths are safe ─────────────────────────────
section('soft delete (onThreadMessageUpdated)');
const A1 = `campaign-messages/${CA}/${D}/up1/a.png`;
const GX = `campaign-messages/${CA}/${G}/upX/x.png`;
await act('Kael uploads an image into the direct', uploadAs('p1', A1));
await act('DM uploads an image into the group', uploadAs('dm', GX));
check('both objects exist', (await objectExists(A1)) && (await objectExists(GX)));
const nD = (await thread(D))?.messageCount ?? 0;
const mA = await sendAndWait('p1', D, nD + 1, { text: 'a picture', attachments: [{ path: A1, name: 'a.png', contentType: 'image/png', size: 68, width: 10, height: 10 }] });
await waitFor(async () => (await thread(D))?.lastMessage?.id === mA);
await act('Kael deletes the message', updateAs('p1', `${T(D)}/messages/${mA}`, { deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [], replyTo: null }));
await eventually('the attachment is gone from Storage', async () => (await objectExists(A1)) === false);
await eventually('the thread preview becomes "Message deleted"', async () => (await thread(D))?.lastMessage?.preview === 'Message deleted');
await eventually("the rows' preview becomes \"Message deleted\"", async () => (await rowOf('dm', D))?.preview === 'Message deleted' && (await rowOf('p1', D))?.preview === 'Message deleted');
const dmUnread = (await rowOf('dm', D))?.unread;
check('a delete changes no unread count', typeof dmUnread === 'number' && dmUnread >= 1);
await eventually("the recipient's bell no longer shows the deleted text", async () => (await bellOf('dm', D))?.body === 'Message deleted');
// a forged attachment path (the rules refuse it at create; seeded here through the owner bypass)
await seed(`${T(D)}/messages/forged`, { ...baseMessage('p1', { text: 'forged', attachments: [{ path: GX, name: 'x.png', contentType: 'image/png', size: 68 }] }), createdAt: new Date() });
await waitFor(async () => (await thread(D))?.lastMessage?.id === 'forged');
await act('Kael deletes the forged message', updateAs('p1', `${T(D)}/messages/forged`, { deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [], replyTo: null }));
await waitFor(async () => (await thread(D))?.lastMessage?.preview === 'Message deleted');
await sleep(1500);
check("a forged path into another conversation is NOT deleted", await objectExists(GX));
// the other participant's upload in THIS conversation: a path the rules accept, copied into Kael's own message
const DMX = `campaign-messages/${CA}/${D}/upDM/dm.png`;
await act('DM uploads an image into the direct', uploadAs('dm', DMX));
const nD2 = (await thread(D))?.messageCount ?? 0;
const mBorrow = await sendAndWait('p1', D, nD2 + 1, { text: 'borrowed', attachments: [{ path: DMX, name: 'dm.png', contentType: 'image/png', size: 68, width: 10, height: 10 }] });
await waitFor(async () => (await thread(D))?.lastMessage?.id === mBorrow);
await act("Kael deletes his message carrying the DM's upload path", updateAs('p1', `${T(D)}/messages/${mBorrow}`, { deleted: true, text: '', attachments: [], share: null, roll: null, mentions: [], replyTo: null }));
await eventually('the copied-path message reads "Message deleted"', async () => (await thread(D))?.lastMessage?.preview === 'Message deleted');
await sleep(2000);
check("another participant's upload, its path copied into a message, is NOT deleted (uploader metadata)", await objectExists(DMX));
check("Kael's own upload (the genuine soft delete above) is gone", (await objectExists(A1)) === false);

// ── 0.8.349: web push and the attachment sweep ─────────────────────────────────────────
// There is no FCM emulator: deliverMessagePush / runAttachmentSweep (functions/messagingJobs.js) run here directly
// with the admin SDK on these emulators and a fake FCM transport; the real trigger is checked by its marker doc.
const { initializeApp: adminInit, getApps: adminApps } = await import('firebase-admin/app');
const { getFirestore: adminDb } = await import('firebase-admin/firestore');
const { getStorage: adminStorage } = await import('firebase-admin/storage');
const jobs = await import('../functions/messagingJobs.js');
const adminApp = adminApps().find(a => a.name === 'msgcheck') ?? adminInit({ projectId: PROJECT, storageBucket: BUCKET }, 'msgcheck');
const ADB = adminDb(adminApp);
const ABK = adminStorage(adminApp).bucket(BUCKET);
const TOKENS = (uid) => `users/${uid}/pushTokens`;
/** A fake sendEach: records the messages; a token starting "dead-" answers not-registered. */
function fakeFcm() {
  const sent = [];
  const send = async (messages) => {
    sent.push(...messages);
    const responses = messages.map(m => (m.token.startsWith('dead-')
      ? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
      : { success: true, messageId: `projects/x/messages/${m.token}` }));
    return { responses, successCount: responses.filter(r => r.success).length, failureCount: responses.filter(r => !r.success).length };
  };
  return { sent, send };
}

section('web push (0.8.349: deliverMessagePush, onPushTokenCreated, onThreadMessagePush)');
// by now the group is "Heroes" with the DM, Kael and Cora (Mira left it in the system-lines section)
const GT = (await thread(G))?.title;
await act('Cora mutes the group', updateAs('codm', `users/codm/inbox/${CA}__${G}`, { muted: true }));
for (const [uid, token] of [['dm', 'tok-dm'], ['dm', 'dead-dm'], ['codm', 'tok-codm'], ['p1', 'tok-p1']]) {
  await seed(`${TOKENS(uid)}/${token}`, { token, userAgent: 'check', createdAt: now, updatedAt: now });
}
const longText = 'x'.repeat(150);
const f1 = fakeFcm();
const r1 = await jobs.deliverMessagePush({ db: ADB, send: f1.send, cid: CA, tid: G, mid: 'pushA', message: baseMessage('p1', { text: longText }) });
check('Kael in the group: the DM\'s devices get it; muted Cora and the sender do not', eqSet(f1.sent.map(m => m.token), ['tok-dm', 'dead-dm']), JSON.stringify(f1.sent.map(m => m.token)));
const pushed = f1.sent.find(m => m.token === 'tok-dm')?.webpush?.data ?? {};
check('title is the campaign and the conversation', !!GT && pushed.title === `Curse of Strahd · ${GT}`, pushed.title);
check('body: the member-row sender and the first 100 characters', pushed.body?.startsWith('Kael: xxx') && pushed.body.length === 100, pushed.body);
check('the click opens the conversation', pushed.link === `/campaign/${CA}?tab=messages&thread=${G}`, pushed.link);
check('counts: 1 sent, 1 failed, 1 dead token removed', r1.sent === 1 && r1.failed === 1 && r1.removed === 1, JSON.stringify(r1));
check('the not-registered token doc is deleted', (await get(`${TOKENS('dm')}/dead-dm`)) === null);
check('the live token doc stays', (await get(`${TOKENS('dm')}/tok-dm`)) != null);
check('the push marker is written', (await get(`${T(G)}/pushed/pushA`)) != null);
const f2 = fakeFcm();
const r2 = await jobs.deliverMessagePush({ db: ADB, send: f2.send, cid: CA, tid: G, mid: 'pushA', message: baseMessage('p1', { text: longText }) });
check('a redelivered event sends nothing', r2.skip === 'already-pushed' && f2.sent.length === 0, JSON.stringify(r2));
const f3 = fakeFcm();
await jobs.deliverMessagePush({ db: ADB, send: f3.send, cid: CA, tid: G, mid: 'pushB', message: baseMessage('p1', { text: '@Cora', mentions: ['codm'] }) });
check('muted but mentioned: Cora\'s device gets it', f3.sent.some(m => m.token === 'tok-codm'));
const f4 = fakeFcm();
const r4 = await jobs.deliverMessagePush({ db: ADB, send: f4.send, cid: CA, tid: G, mid: 'pushC', message: { ...baseMessage('system'), kind: 'system', senderUid: 'system' } });
check('a system line pushes nothing', r4.skip === 'quiet' && f4.sent.length === 0);
const f5 = fakeFcm();
const r5 = await jobs.deliverMessagePush({ db: ADB, send: f5.send, cid: CA, tid: D, mid: 'pushD', message: baseMessage('dm', { text: 'only Kael' }) });
check('a direct: the other participant only, titled by the sender', f5.sent.length === 1 && f5.sent[0].token === 'tok-p1' && f5.sent[0].webpush.data.title === 'Curse of Strahd · Dmitri' && f5.sent[0].webpush.data.body === 'only Kael', JSON.stringify(r5));
// 0.8.351: "hide message text" (users/{uid}.pushHideText, written by the owner) and the per-conversation push mute
await act('Kael turns on "hide message text" on his profile doc', commitAs('p1', [{
  update: { name: DOC('users/p1'), fields: fieldsOf({ pushHideText: true }) }, updateMask: { fieldPaths: ['pushHideText'] },
}]));
const f5h = fakeFcm();
await jobs.deliverMessagePush({ db: ADB, send: f5h.send, cid: CA, tid: D, mid: 'pushD2', message: baseMessage('dm', { text: 'the vault code is 1234' }) });
const hid = f5h.sent[0]?.webpush?.data ?? {};
check('0.8.351 hide text: Kael\'s alert says only "Dmitri" / "New message"', hid.title === 'Dmitri' && hid.body === 'New message' && !JSON.stringify(hid).includes('1234') && !JSON.stringify(hid).includes('Curse of Strahd'), JSON.stringify(hid));
check('…and still opens the conversation', hid.link === `/campaign/${CA}?tab=messages&thread=${encodeURIComponent(D)}`, hid.link);
const fG = fakeFcm();
await jobs.deliverMessagePush({ db: ADB, send: fG.send, cid: CA, tid: G, mid: 'pushG2', message: baseMessage('codm', { text: 'group text stays visible' }) });
check('0.8.351 hide text is per account: the DM\'s alert in the group keeps its text', fG.sent.some(m => m.token === 'tok-dm' && m.webpush.data.body.includes('group text stays visible')), JSON.stringify(fG.sent.map(m => m.webpush.data.body)));
check('0.8.351 rules: Kael may set pushMuted on his own row', await updateAs('p1', `users/p1/inbox/${CA}__${D}`, { pushMuted: true }) === 'ALLOW');
check('0.8.351 rules: pushMuted must be a boolean', await updateAs('p1', `users/p1/inbox/${CA}__${D}`, { pushMuted: 'yes' }) === 'DENY');
check("0.8.351 rules: nobody else sets it", await updateAs('dm', `users/p1/inbox/${CA}__${D}`, { pushMuted: false }) === 'DENY');
const f5m = fakeFcm();
const r5m = await jobs.deliverMessagePush({ db: ADB, send: f5m.send, cid: CA, tid: D, mid: 'pushD3', message: baseMessage('dm', { text: '@Kael', mentions: ['p1'] }) });
check('0.8.351 push-muted conversation: nothing sent, even for a mention', f5m.sent.length === 0 && r5m.skip === 'push-muted', JSON.stringify(r5m));
await act('Kael turns alerts for the direct back on', updateAs('p1', `users/p1/inbox/${CA}__${D}`, { pushMuted: false }));
await act('…and shows message text again', commitAs('p1', [{
  update: { name: DOC('users/p1'), fields: fieldsOf({ pushHideText: false }) }, updateMask: { fieldPaths: ['pushHideText'] },
}]));
// one device, one account: registering the same token under another account removes the first
await seed(`${TOKENS('p2')}/tok-dm`, { token: 'tok-dm', userAgent: 'check', createdAt: new Date(), updatedAt: new Date() });
await eventually('onPushTokenCreated: the same device under a new account leaves the old account', async () => (await get(`${TOKENS('dm')}/tok-dm`)) === null);
await sleep(1500);   // both creates' triggers have run (in either order): the later registration must survive
check('…and the new account keeps it', (await get(`${TOKENS('p2')}/tok-dm`)) != null);
// the real trigger: it claims the marker and calls FCM (which fails here: no FCM emulator; a failure is only logged)
const nTrig = (await thread(D))?.messageCount ?? 0;
const mTrig = await sendAndWait('dm', D, nTrig + 1, { text: 'push me' });
await eventually('onThreadMessagePush ran for a real message (its marker exists)', async () => (await get(`${T(D)}/pushed/${mTrig}`)) != null);
await sleep(1500);   // let the trigger's FCM attempt finish before its tokens go
for (const [uid, token] of [['p2', 'tok-dm'], ['codm', 'tok-codm'], ['p1', 'tok-p1']]) await ownerDelete(`${TOKENS(uid)}/${token}`).catch(() => {});
await act('Cora unmutes the group again', updateAs('codm', `users/codm/inbox/${CA}__${G}`, { muted: false }));
const nQuiet = (await thread(G))?.messageCount ?? 0;
const mNoTok = await sendAndWait('dm', G, nQuiet + 1, { text: 'nobody here has a device registered' });
await sleep(1500);
check('no marker when nobody has a device registered (no write per message)', (await get(`${T(G)}/pushed/${mNoTok}`)) === null);

section('attachment sweep (0.8.349: runAttachmentSweep)');
const S1 = `campaign-messages/${CA}/${D}/sw1/kept.png`;
const S2 = `campaign-messages/${CA}/${D}/sw2/orphan.png`;
await act('Kael uploads two images into the direct', uploadAs('p1', S1));
await act('…the second one', uploadAs('p1', S2));
const nS = (await thread(D))?.messageCount ?? 0;
const mS = await sendAndWait('p1', D, nS + 1, { text: 'only the first was sent', attachments: [{ path: S1, name: 'kept.png', contentType: 'image/png', size: 68, width: 10, height: 10 }] });
const PREFIX = `campaign-messages/${CA}/${D}/`;
const young = await jobs.runAttachmentSweep({ db: ADB, bucket: ABK, now: new Date(), prefix: PREFIX });
check('a sweep today touches nothing (uploads are under a day old)', young.stamped === 0 && young.deleted === 0 && young.listed >= 2, JSON.stringify(young));
const later = new Date(Date.now() + 25 * 60 * 60 * 1000);
const swept = await jobs.runAttachmentSweep({ db: ADB, bucket: ABK, now: later, prefix: PREFIX });
check('a day later: the sent one is stamped, the unsent one deleted', swept.stamped >= 1 && swept.deleted >= 1, JSON.stringify(swept));
check('the referenced upload is still there', await objectExists(S1));
check('the never-sent upload is gone', (await objectExists(S2)) === false);
check("the DM's upload whose message was deleted (an earlier orphan) is gone too", (await objectExists(DMX)) === false);
const [s1meta] = await ABK.file(S1).getMetadata();
check('the stamp names the message and keeps the uploader', s1meta?.metadata?.messageId === mS && s1meta?.metadata?.uploaderUid === 'p1', JSON.stringify(s1meta?.metadata));
const again = await jobs.runAttachmentSweep({ db: ADB, bucket: ABK, now: later, prefix: PREFIX });
check('a stamped upload is never checked again', again.stamped === 0 && again.deleted === 0, JSON.stringify(again));

section('old push markers (0.8.351: runPushMarkerSweep, part of the daily sweep)');
const DAY = 24 * 60 * 60 * 1000;
const sweepNow = new Date();
await seed(`${T(D)}/pushed/oldA`, { at: new Date(sweepNow - 8 * DAY), devices: 1 });
await seed(`${T(G)}/pushed/oldB`, { at: new Date(sweepNow - 30 * DAY), devices: 2 });
await seed(`${T(G)}/pushed/youngC`, { at: new Date(sweepNow - 2 * DAY), devices: 1 });
await seed('users/p1/pushed/notAMarker', { at: new Date(sweepNow - 30 * DAY) });   // another "pushed" collection: never touched
const ms = await jobs.runPushMarkerSweep({ db: ADB, now: sweepNow, pageSize: 2 });
check('markers older than seven days are deleted', (await get(`${T(D)}/pushed/oldA`)) === null && (await get(`${T(G)}/pushed/oldB`)) === null, JSON.stringify(ms));
check('a two-day-old marker stays', (await get(`${T(G)}/pushed/youngC`)) != null);
check('a doc of another shape named "pushed" stays', (await get('users/p1/pushed/notAMarker')) != null);
check('the markers the push section just wrote (today) stay', (await get(`${T(G)}/pushed/pushA`)) != null);
check('counts: 2 deleted (paged two at a time)', ms.deleted === 2, JSON.stringify(ms));
await ownerDelete('users/p1/pushed/notAMarker');

// ── Role changes: dmteam sync and needsPlayerMessaging ─────────────────────────────────
section('role changes (onCampaignMemberWritten)');
const PP = 'direct__p1__p2';
const CP = 'direct__codm__p1';
await act('Kael opens a direct with Mira (D1 on)', createAs('p1', T(PP), newThread('direct', ['p1', 'p2'], true, 'p1'), ['createdAt']));
await sendAndWait('p1', PP, 1, { text: 'psst' });
await eventually("Mira's row and bell for the players' direct", async () => (await rowOf('p2', PP))?.unread === 1 && (await bellOf('p2', PP)) != null);
await act('Kael opens a direct with Cora', createAs('p1', T(CP), newThread('direct', ['codm', 'p1'], false, 'p1'), ['createdAt']));
await waitFor(async () => (await rowOf('p1', CP)) != null);
await act('DM promotes Mira to co-DM', updateAs('dm', `campaigns/${CA}/members/p2`, { role: 'co-dm', permissionOverrides: null }));
await eventually('promote: Mira joins the DM team conversation', async () => eqSet((await thread('dmteam'))?.participantUids ?? [], ['dm', 'codm', 'p2']));
await eventually('promote: "Mira joined the conversation" in the DM team', async () => (await lines('dmteam')).includes('Mira joined the conversation'));
await eventually('promote: Mira gets a DM team row', async () => (await rowOf('p2', 'dmteam')) != null);
await eventually('promote: the players\' direct is no longer player-only', async () => (await thread(PP))?.needsPlayerMessaging === false);
await act('DM demotes Mira to player', updateAs('dm', `campaigns/${CA}/members/p2`, { role: 'player', permissionOverrides: null }));
await eventually('demote: Mira leaves the DM team conversation', async () => eqSet((await thread('dmteam'))?.participantUids ?? [], ['dm', 'codm']));
await eventually('demote: "Mira left the conversation" in the DM team', async () => (await lines('dmteam')).includes('Mira left the conversation'));
await eventually("demote: Mira's DM team row is deleted", async () => (await rowOf('p2', 'dmteam')) === null);
await eventually('demote: C2 departedNames on the DM team names Mira', async () => (await thread('dmteam'))?.departedNames?.p2 === 'Mira');
await eventually('demote: the players\' direct is player-only again', async () => (await thread(PP))?.needsPlayerMessaging === true);
await act('DM demotes Cora to player', updateAs('dm', `campaigns/${CA}/members/codm`, { role: 'player', permissionOverrides: null }));
await eventually('demote co-DM: the DM team is the DM alone', async () => eqSet((await thread('dmteam'))?.participantUids ?? [], ['dm']));
await eventually('demote co-DM: her direct with Kael becomes player-only', async () => (await thread(CP))?.needsPlayerMessaging === true);
check('the DM-created group stays DM-run', (await thread(G))?.needsPlayerMessaging === false);

// ── Kick ──────────────────────────────────────────────────────────────────────────────
section('kick (onCampaignMemberDeleted)');
await act('DM kicks Mira (memberUids + member row in one commit)', commitAs('dm', [
  { update: { name: DOC(`campaigns/${CA}`), fields: {} }, updateMask: { fieldPaths: [] }, currentDocument: { exists: true },
    updateTransforms: [remove('memberUids', 'p2'), serverTime('updatedAt')] },
  { delete: DOC(`campaigns/${CA}/members/p2`) },
]));
await eventually('kicked: taken out of the direct (one participant left)', async () => eqSet((await thread(PP))?.participantUids ?? [], ['p1']));
await eventually('kicked: "Mira left the campaign"', async () => (await lines(PP)).includes('Mira left the campaign'));
await eventually("kicked: all of Mira's rows for the campaign are gone", async () => (await list('users/p2/inbox')).filter(r => r.data.campaignId === CA).length === 0);
await eventually("kicked: all of Mira's message bells for the campaign are gone", async () => (await list('users/p2/notifications')).filter(n => n.id.startsWith(`msg__${CA}__`)).length === 0);
check("kicked: her other notifications stay", (await get('users/p2/notifications/keep-p2')) != null);
check('kicked: no "left the conversation" line on top of it', !(await lines(PP)).includes('Mira left the conversation'));
await eventually("the remaining row drops her name", async () => {
  const r = await rowOf('p1', PP);
  return r && eqSet(r.participantUids, ['p1']);
});
await eventually('kicked: taken out of the second group too', async () => !((await thread(G2))?.participantUids ?? ['p2']).includes('p2'));
await sleep(2500);   // both triggers (the member row delete and the memberUids change) have run
const ppLeft = (await lines(PP)).filter(l => l === 'Mira left the campaign').length;
const g2Left = (await lines(G2)).filter(l => l === 'Mira left the campaign').length;
check('kick with a row: exactly ONE "Mira left the campaign" line per conversation (both triggers ran)', ppLeft === 1 && g2Left === 1, `direct ${ppLeft}, group ${g2Left}`);
check('kick: C2 departedNames names Mira in both', (await thread(PP))?.departedNames?.p2 === 'Mira' && (await thread(G2))?.departedNames?.p2 === 'Mira');

// ── Rejoin ────────────────────────────────────────────────────────────────────────────
section('rejoin (onCampaignMemberWritten create)');
const camp = await get(`campaigns/${CA}`);
await ownerPatch(`campaigns/${CA}`, { memberUids: [...camp.memberUids, 'p2'] });
await seed(`campaigns/${CA}/members/p2`, { role: 'player', username: 'Mira', characterIds: [], joinedAt: new Date() });
await eventually('rejoin: back in the direct named for her', async () => eqSet((await thread(PP))?.participantUids ?? [], ['p1', 'p2']));
await eventually('rejoin: "Mira joined the conversation"', async () => (await lines(PP)).includes('Mira joined the conversation'));
await eventually('rejoin: her row is back (unread 0)', async () => (await rowOf('p2', PP))?.unread === 0);
await eventually('rejoin: departedNames forgets her in the direct', async () => {
  const pt = await thread(PP);
  return pt && pt.departedNames?.p2 === undefined;
});
check('rejoin: groups are not restored', !((await thread(G))?.participantUids ?? []).includes('p2'));

// ── A member with no member row (onCampaignMembersChanged) ─────────────────────────────
section('kick of a member with NO member row (memberUids only)');
await seed('users/p3', { username: 'Tor' });
const campT = await get(`campaigns/${CA}`);
await ownerPatch(`campaigns/${CA}`, { memberUids: [...campT.memberUids, 'p3'] });
const TD = 'direct__dm__p3';
const TG = 'gT';
await act('DM opens a direct with Tor (no member row)', createAs('dm', T(TD), newThread('direct', ['dm', 'p3'], false, 'dm'), ['createdAt']));
await act('DM starts "Watch" with Kael and Tor', createAs('dm', T(TG), newThread('group', ['dm', 'p1', 'p3'], false, 'dm', { title: 'Watch' }), ['createdAt']));
await sendAndWait('dm', TD, 1, { text: 'Tor, a word' });
await sendAndWait('dm', TG, 1, { text: 'Watch tonight' });
await eventually('setup: Tor has rows and bells for both', async () =>
  (await rowOf('p3', TD))?.unread === 1 && (await rowOf('p3', TG))?.unread === 1 && (await bellOf('p3', TD)) != null && (await bellOf('p3', TG)) != null);
await act("DM kicks Tor (memberUids; the row delete is a no-op, so onCampaignMemberDeleted can't fire)", commitAs('dm', [
  { update: { name: DOC(`campaigns/${CA}`), fields: {} }, updateMask: { fieldPaths: [] }, currentDocument: { exists: true },
    updateTransforms: [remove('memberUids', 'p3'), serverTime('updatedAt')] },
  { delete: DOC(`campaigns/${CA}/members/p3`) },
]));
await eventually('row-less kick: out of the direct', async () => eqSet((await thread(TD))?.participantUids ?? [], ['dm']));
await eventually('row-less kick: out of the group', async () => eqSet((await thread(TG))?.participantUids ?? [], ['dm', 'p1']));
await eventually('row-less kick: "Tor left the campaign" in both (name from his account)', async () =>
  (await lines(TD)).includes('Tor left the campaign') && (await lines(TG)).includes('Tor left the campaign'));
await eventually("row-less kick: all of Tor's rows for the campaign are gone", async () => (await list('users/p3/inbox')).filter(r => r.data.campaignId === CA).length === 0);
await eventually("row-less kick: all of Tor's message bells for the campaign are gone", async () => (await list('users/p3/notifications')).filter(n => n.id.startsWith(`msg__${CA}__`)).length === 0);
await sleep(2000);
check('row-less kick: exactly ONE "left the campaign" line per conversation, no "left the conversation"',
  (await lines(TD)).filter(l => l.includes('left the campaign')).length === 1 && (await lines(TG)).filter(l => l.includes('left the campaign')).length === 1
  && !(await lines(TG)).some(l => l.includes('left the conversation')));
check('row-less kick: C2 departedNames names Tor in both', (await thread(TD))?.departedNames?.p3 === 'Tor' && (await thread(TG))?.departedNames?.p3 === 'Tor');
await sendAndWait('dm', TG, 3, { text: 'after Tor' });
await sleep(1000);
check('row-less kick: later messages reach Tor nowhere', (await rowOf('p3', TG)) === null && (await bellOf('p3', TG)) === null);

// ── Message reports (C3) ──────────────────────────────────────────────────────────────
section('message reports (onMessageReportCreated)');
const reportDoc = (uid, over = {}) => ({
  reporterUid: uid, reporterUsername: NAMES[uid], targetType: 'message', targetId: mThere, parentId: `${CA}/${D}`,
  reason: 'harassment', description: 'check this', contentUrl: null, status: 'new', ...over,
});
await act('Kael reports a message in his direct (no snapshot: the rules refuse one)', createAs('p1', 'reports/rep1', reportDoc('p1'), ['createdAt']));
const rep1 = await eventually('the verified snapshot carries the real text, sender and member-row name', async () => {
  const s = await get('reports/rep1/private/snapshot');
  return s && s.text === 'Are you there?' && s.senderUid === 'dm' && s.senderName === 'Dmitri' && s.deleted === false ? s : null;
});
if (rep1) check('snapshot: sentAt and verifiedAt timestamps, attachmentNames, no error', rep1.sentAt instanceof Date && rep1.verifiedAt instanceof Date && Array.isArray(rep1.attachmentNames) && rep1.error === undefined && rep1.editedAt === null);
await act('Mira (in the campaign, not in that conversation) reports the same message', createAs('p2', 'reports/rep2', reportDoc('p2'), ['createdAt']));
await eventually("a non-participant's report gets the error snapshot and no text", async () => {
  const s = await get('reports/rep2/private/snapshot');
  return s && s.error === 'The reporter is not in this conversation.' && s.text === undefined && s.verifiedAt instanceof Date;
});
await act('Kael reports a message that names no conversation', createAs('p1', 'reports/rep3', reportDoc('p1', { parentId: 'garbage' }), ['createdAt']));
await eventually('a report with no conversation gets an error snapshot', async () => (await get('reports/rep3/private/snapshot'))?.error === 'The report does not name a message.');
await act('Kael files a pack report', createAs('p1', 'reports/rep4', reportDoc('p1', { targetType: 'pack', targetId: 'pk1', parentId: null }), ['createdAt']));
await sleep(1500);
check('a non-message report gets no snapshot', (await get('reports/rep4/private/snapshot')) === null);

// ── Spectator ─────────────────────────────────────────────────────────────────────────
section('spectator');
const S = 'direct__dm__spec';
await act('DM opens a direct with the spectator', createAs('dm', T(S), newThread('direct', ['dm', 'spec'], false, 'dm'), ['createdAt']));
await sendAndWait('dm', S, 1, { text: 'Welcome, Sid' });
await eventually('the spectator gets a row and a bell', async () => (await rowOf('spec', S))?.unread === 1 && (await bellOf('spec', S))?.count === 1);

// ── Group delete ──────────────────────────────────────────────────────────────────────
section('group delete (onThreadWritten delete)');
await act('Kael writes a read receipt in the group', createAs('p1', `${T(G)}/reads/p1`, { lastReadMessageId: null }, ['lastReadAt']));
check('the group has messages, a receipt and an attachment before', (await list(`${T(G)}/messages`)).length > 0 && (await list(`${T(G)}/reads`)).length === 1 && await objectExists(GX));
await act('DM deletes the group', deleteAs('dm', T(G)));
await eventually('group delete: messages gone', async () => (await list(`${T(G)}/messages`)).length === 0);
await eventually('group delete: receipts gone', async () => (await list(`${T(G)}/reads`)).length === 0);
await eventually('group delete: attachment gone', async () => (await objectExists(GX)) === false);
await eventually("group delete: every participant's row gone", async () => {
  const rs = await Promise.all(['dm', 'p1', 'codm'].map(u => rowOf(u, G)));
  return rs.every(r => r === null);
});
await eventually('group delete: bells gone', async () => (await bellOf('dm', G)) === null && (await bellOf('p1', G)) === null);

// ── Campaign delete ───────────────────────────────────────────────────────────────────
section('campaign delete (onCampaignDeleted)');
const A9 = `campaign-messages/${CA}/${D}/up9/c.png`;
await act('Kael uploads one more attachment', uploadAs('p1', A9));
check('before: threads, rows and bells exist', (await list(`campaigns/${CA}/threads`)).length >= 4
  && (await rowOf('p1', D)) != null && (await bellOf('dm', D)) != null && await objectExists(A9));
await act('DM deletes the campaign', deleteAs('dm', `campaigns/${CA}`));
await eventually('campaign delete: every conversation gone', async () => (await list(`campaigns/${CA}/threads`)).length === 0, 60000);
await eventually('campaign delete: their messages gone', async () => (await list(`${T(D)}/messages`)).length === 0 && (await list(`${T('dmteam')}/messages`)).length === 0);
await eventually('campaign delete: attachments gone', async () => (await objectExists(A9)) === false);
await eventually('campaign delete: every member\'s rows for it gone', async () => {
  for (const u of Object.keys(NAMES)) if ((await list(`users/${u}/inbox`)).some(r => r.data.campaignId === CA)) return false;
  return true;
}, 60000);
await eventually('campaign delete: every message bell for it gone', async () => {
  for (const u of Object.keys(NAMES)) if ((await list(`users/${u}/notifications`)).some(n => n.id.startsWith(`msg__${CA}__`))) return false;
  return true;
}, 60000);
check('control campaign untouched: its row survives', (await rowOf('dm', 'dmteam', 'cB')) != null && (await thread('dmteam', 'cB')) != null);
check('other notifications survive', (await get('users/p1/notifications/keep1')) != null && (await get('users/p2/notifications/keep-p2')) != null);

// ── Step 9: the legacy migration ──────────────────────────────────────────────────────
section('legacy migration (scripts/migrate-legacy-private-chat.mjs)');
const CL = 'cL';
const L = (id) => `campaigns/${CL}/log/${id}`;
const lt = (iso) => new Date(iso);
const LROWS = {
  dm: { role: 'dm', username: 'Dmitri', characterIds: [] },
  codm: { role: 'co-dm', username: 'Cora', characterIds: [] },
  p1: { role: 'player', username: 'kaelplayer', characterIds: ['ch1', 'ch3'] },
  p2: { role: 'player', username: 'mira', characterIds: ['ch2', 'ch4'] },
};
// member rows first (the campaign doc doesn't exist yet, so onCampaignMemberWritten skips them): an old
// campaign with no DM team conversation
for (const [uid, row] of Object.entries(LROWS)) await seed(`campaigns/${CL}/members/${uid}`, { ...row, joinedAt: now });
for (const [id, name] of [['ch1', 'Kael Stormborn'], ['ch3', 'Sam Brook'], ['ch2', 'Mira Vale'], ['ch4', 'Sam Hill']]) {
  await seed(`characters/${id}`, { name, ownerUid: id === 'ch1' || id === 'ch3' ? 'p1' : 'p2' });
}
await sleep(4000);
await seed(`campaigns/${CL}`, {
  dmUid: 'dm', dmUsername: 'Dmitri', name: 'Old Campaign', description: '', inviteCode: 'CLLLLL',
  memberUids: Object.keys(LROWS), settings: { playerMessaging: false }, updatedAt: now,
});
// a straggling member trigger could still create the DM team conversation: remove it until it stays gone
for (let i = 0; i < 4; i++) {
  await sleep(2500);
  if (!(await thread('dmteam', CL))) break;
  await ownerDelete(T('dmteam', CL));
  await waitFor(async () => (await rowOf('dm', 'dmteam', CL)) === null);
}
check('setup: the legacy campaign has no DM team conversation', (await thread('dmteam', CL)) === null);
const logLine = (data) => ({ type: 'chat', targetCharId: null, targetName: null, ...data });
const LOG = {
  l1: logLine({ actorUid: 'p1', actorName: 'Kael', targetName: 'Mira', message: '[Whisper to Mira] meet me at the docks', timestamp: lt('2026-09-01T10:00:00Z') }),
  l2: logLine({ actorUid: 'dm', actorName: 'Dmitri', targetName: 'kaelplayer', message: '[Whisper to kaelplayer] you feel cold', timestamp: lt('2026-09-01T11:00:00Z') }),
  l3: logLine({ actorUid: 'p2', actorName: 'Mira', targetName: 'Bob', message: '[Whisper to Bob] hello?', timestamp: lt('2026-09-01T12:00:00Z') }),
  l4: logLine({ actorUid: 'p1', actorName: 'Kael', targetName: 'Kael Stormborn', message: '[Whisper to Kael Stormborn] note to self', timestamp: lt('2026-09-01T13:00:00Z') }),
  l5: logLine({ type: 'note', actorUid: 'dm', actorName: 'DM', message: 'The mayor is a vampire', timestamp: lt('2026-09-01T14:00:00Z') }),
  l6: logLine({ type: 'note', actorUid: 'dm', actorName: 'Goblin', message: 'The door opens.', timestamp: lt('2026-09-01T14:30:00Z') }),
  l7: logLine({ actorUid: 'p1', actorName: 'Kael', message: 'hello table', timestamp: lt('2026-09-01T14:40:00Z') }),
  l8: logLine({ actorUid: 'dm', actorName: 'Dmitri', targetName: 'Sam', message: '[Whisper to Sam] which one of you?', timestamp: lt('2026-09-01T15:00:00Z') }),
  l9: logLine({ actorUid: 'p2', actorName: 'Mira', targetName: 'Bob', message: '[Whisper to Bob] again', timestamp: lt('2026-09-01T16:00:00Z') }),
};
for (const [id, data] of Object.entries(LOG)) await seed(L(id), data);
const DICE = {
  d1: { rollerUid: 'p1', rollerName: 'Kael', expression: '1d20+5', results: [12], total: 17, label: 'Stealth', damageType: null, charId: null, isPrivate: true, timestamp: lt('2026-09-02T00:00:00Z') },
  d2: { rollerUid: 'codm', rollerName: 'Cora', expression: '2d6', results: [3, 4], total: 7, label: null, damageType: null, charId: null, isPrivate: true, timestamp: lt('2026-09-02T01:00:00Z') },
  d3: { rollerUid: 'p1', rollerName: 'Kael', expression: '1d20', results: [5], total: 5, label: null, damageType: null, charId: null, isPrivate: false, timestamp: lt('2026-09-02T02:00:00Z') },
  d4: { rollerUid: 'p2', rollerName: 'Mira', expression: '1d20', results: [9], total: 9, label: null, damageType: null, charId: null, isPrivate: true, timestamp: lt('2026-09-02T03:00:00Z') },
};
for (const [id, data] of Object.entries(DICE)) await seed(`campaigns/${CL}/dice/${id}`, data);
await seed('campaigns/cP', { kind: 'proving', dmUid: 'dm', dmUsername: 'Dmitri', name: 'Run', description: '', inviteCode: 'PPPPPP', memberUids: ['dm', 'p1'], settings: {}, updatedAt: now });
await seed('campaigns/cP/log/lp1', logLine({ actorUid: 'p1', actorName: 'Kael', targetName: 'Dmitri', message: '[Whisper to Dmitri] proving whisper', timestamp: now }));

function runMigration(extra) {
  const r = spawnSync(process.execPath, ['scripts/migrate-legacy-private-chat.mjs', '--project', PROJECT, '--json', '--pause-ms', '0', ...extra], {
    encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: FS_HOST },
  });
  const out = `${r.stdout ?? ''}`;
  const human = out.split('\n').filter(l => !l.startsWith('MIGRATION_JSON ')).join('\n').trim();
  const jsonLine = out.split('\n').find(l => l.startsWith('MIGRATION_JSON '));
  if (r.status !== 0) console.log(`migration exited ${r.status}: ${(r.stderr ?? '').slice(0, 800)}`);
  return { status: r.status, human, json: jsonLine ? JSON.parse(jsonLine.slice('MIGRATION_JSON '.length)) : null };
}
async function snapshotLegacy() {
  return {
    log: (await list(`campaigns/${CL}/log`)).map(d => d.id).sort().join(','),
    dice: (await list(`campaigns/${CL}/dice`)).map(d => d.id).sort().join(','),
    threads: (await list(`campaigns/${CL}/threads`)).map(d => d.id).sort().join(','),
    proving: (await list('campaigns/cP/log')).length,
  };
}
const beforeDry = await snapshotLegacy();
const preDryThreads = (await list(`campaigns/${CL}/threads`)).map(d => d.id).sort();
console.log(`· cL conversations before the dry run: ${preDryThreads.join(', ') || '(none)'}`);
const dry = runMigration([]);
console.log('\n· dry-run output (emulator):');
console.log(dry.human.split('\n').map(l => `    ${l}`).join('\n'));
const dryL = dry.json?.campaigns?.find(c => c.campaignId === CL);
check('dry run exits 0 and reports JSON', dry.status === 0 && !!dry.json && dry.json.apply === false);
check('dry run counts: 2 whispers resolved, 4 unresolved (unknown, self, ambiguous)', dryL?.whispersResolved === 2 && dryL?.whispersUnresolved === 4);
check('dry run counts: 1 DM note, private rolls 1 DM team / 2 player', dryL?.notes === 1 && dryL?.rollsDmTeam === 1 && dryL?.rollsPlayer === 2);
check('dry run counts: 1 dmteam backfill, 6 new conversations, 10 messages', dryL?.dmteamBackfill === 1 && dryL?.threadsCreated === 6 && dryL?.messages === 10);
check('dry run skips the Proving Grounds run', dry.json?.totals?.proving >= 1 && !dry.json?.campaigns?.some(c => c.campaignId === 'cP'));
await sleep(1000);
const afterDry = await snapshotLegacy();
check('dry run is strictly read-only (log, dice and threads unchanged)', JSON.stringify(afterDry) === JSON.stringify(beforeDry));

const applied = runMigration(['--apply']);
console.log('\n· --apply output (emulator):');
console.log(applied.human.split('\n').map(l => `    ${l}`).join('\n'));
check('--apply exits 0', applied.status === 0 && applied.json?.apply === true);
const bobG = `legacy-whispers__p2__${fnv('bob')}`;
const selfG = `legacy-whispers__p1__${fnv('kael stormborn')}`;
const samG = `legacy-whispers__dm__${fnv('sam')}`;
const EXPECT = {
  direct__p1__p2: ['legacy-log-l1'],
  direct__dm__p1: ['legacy-log-l2', 'legacy-dice-d1'],
  direct__dm__p2: ['legacy-dice-d4'],
  dmteam: ['legacy-log-l5', 'legacy-dice-d2'],
  [bobG]: ['legacy-log-l3', 'legacy-log-l9'],
  [selfG]: ['legacy-log-l4'],
  [samG]: ['legacy-log-l8'],
};
await eventually('the triggers counted every moved message', async () => {
  for (const [tid, ids] of Object.entries(EXPECT)) if ((await thread(tid, CL))?.messageCount !== ids.length) return false;
  return true;
}, 60000);
let placed = true;
let flagged = true;
let timed = true;
for (const [tid, ids] of Object.entries(EXPECT)) {
  const msgs = await list(`${T(tid, CL)}/messages`);
  if (!eqSet(msgs.map(m => m.id), ids)) placed = false;
  for (const m of msgs) {
    if (m.data.legacy !== true || m.data.deleted !== false) flagged = false;
    const src = m.id.startsWith('legacy-log-') ? LOG[m.id.slice('legacy-log-'.length)] : DICE[m.id.slice('legacy-dice-'.length)];
    if (!src || m.data.createdAt?.getTime() !== src.timestamp.getTime()) timed = false;
  }
}
check('every moved message is in the right conversation', placed);
check('moved messages carry legacy: true', flagged);
check('moved messages keep the original timestamp', timed);
const roll = (await get(`${T('direct__dm__p1', CL)}/messages/legacy-dice-d1`))?.roll;
check('a private roll became a roll message (dice, modifier = total − dice, label)', roll?.expression === '1d20+5' && eqSet(roll.dice, [12]) && roll.modifier === 5 && roll.total === 17 && roll.label === 'Stealth');
const w1 = await get(`${T('direct__p1__p2', CL)}/messages/legacy-log-l1`);
check('a whisper keeps its sender and text', w1?.senderUid === 'p1' && w1?.senderName === 'Kael' && w1?.text === 'meet me at the docks' && w1?.kind === 'text');
const bob = await thread(bobG, CL);
check('an unresolved whisper opened "Whispers to Bob (old chat)" for the sender alone', bob?.kind === 'group' && bob.title === 'Whispers to Bob (old chat)' && eqSet(bob.participantUids, ['p2']));
const lteam = await thread('dmteam', CL);
check('the DM team conversation was backfilled (owner + co-DM)', lteam?.kind === 'dmteam' && eqSet(lteam.participantUids, ['dm', 'codm']) && lteam.createdBy === 'system');
const pp = await thread('direct__p1__p2', CL);
check('a player-to-player whisper went to a player-only direct', pp?.needsPlayerMessaging === true && eqSet(pp.participantUids, ['p1', 'p2']));
const dp1 = await thread('direct__dm__p1', CL);
check("the thread's last message is the latest moved one", dp1?.lastMessage?.id === 'legacy-dice-d1' && dp1?.lastMessageAt?.getTime() === DICE.d1.timestamp.getTime());
check('the originals are gone from the shared log (door/monster and chat lines stay)', (await list(`campaigns/${CL}/log`)).map(d => d.id).sort().join(',') === 'l6,l7');
check('the private dice are gone from the shared dice log (public stays)', (await list(`campaigns/${CL}/dice`)).map(d => d.id).join(',') === 'd3');
check('the Proving Grounds run is untouched', (await list('campaigns/cP/log')).length === 1);
await eventually('the moved messages created rows for the participants', async () => (await rowOf('p2', 'direct__p1__p2', CL)) != null && (await rowOf('p1', 'direct__dm__p1', CL)) != null);
let noUnread = true;
let noBells = true;
for (const u of Object.keys(LROWS)) {
  if ((await list(`users/${u}/inbox`)).some(r => r.data.campaignId === CL && (r.data.unread !== 0 || r.data.mentioned !== false))) noUnread = false;
  if ((await list(`users/${u}/notifications`)).some(n => n.id.startsWith(`msg__${CL}__`))) noBells = false;
}
check('legacy messages raised no unread count and no mention', noUnread);
check('legacy messages rang no bell', noBells);

const rerun = runMigration(['--apply']);
check('re-run --apply finds nothing left to move', rerun.status === 0 && rerun.json?.totals?.messages === 0 && rerun.json?.totals?.threadsCreated === 0 && rerun.json?.totals?.dmteamBackfill === 0);
await sleep(2000);
let dup = false;
for (const [tid, ids] of Object.entries(EXPECT)) {
  if ((await list(`${T(tid, CL)}/messages`)).length !== ids.length || (await thread(tid, CL))?.messageCount !== ids.length) dup = true;
}
check('re-run wrote no duplicates', !dup);

console.log(bad === 0 ? `\nALL MESSAGING FUNCTION CHECKS PASS (${total})` : `\n${bad} of ${total} MESSAGING FUNCTION CHECKS FAILED`);
process.exit(bad === 0 ? 0 : 1);

/** The migration's group-id hash (FNV-1a, 32-bit hex), recomputed here so the check doesn't import it. */
function fnv(s) {
  let h = 0x811c9dc5;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
