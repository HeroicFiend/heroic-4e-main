/**
 * 0.8.353 (F-SCHED2): end-to-end emulator check for the session scheduler's Cloud Functions — onCampaignSessionWritten
 * (functions/sessions.js: the bell notices, with times in the recipient's zone) and onCampaignUpdated's nextSession
 * notice (functions/index.js: silent for the Sessions card's mirror, as before for an old tab's own schedule).
 *
 * Run it (boots its own Firestore + Functions emulators on private ports, runs the checks inside, cleans up):
 *   node scripts/check-session-functions.mjs
 * functions/node_modules must exist (`npm ci` inside functions/). Inside an already-running `firebase emulators:exec`
 * (FIRESTORE_EMULATOR_HOST set) it just runs the checks.
 *
 * Every write is made as an ordinary user over the REST API (so it passes the real firestore.rules too); the checks
 * then poll users/{uid}/notifications for the functions' effects. Exit 0 = ALL SESSION FUNCTION CHECKS PASS.
 *
 * The functions emulator loads functions/index.js, whose triggers declare the BUG_WEBHOOK_URL and
 * CRASH_ALERT_WEBHOOK_URL secrets: the launcher writes a throwaway functions/.secret.local (dead loopback URLs) for the
 * run and deletes it after. Nothing here reaches Discord.
 *
 * Cast (campaign cS): dm (owner) · codm (co-DM) · p1 (voted before, from New York) · p2 (no zone yet; votes from London).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';

const PROJECT = 'demo-session-fn';
const FS_PORT = 8593;
const FN_PORT = 5593;
const HUB_PORT = 4473;
const LOG_PORT = 4573;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  if (!existsSync('functions/node_modules/firebase-functions')) {
    console.error('functions/node_modules is missing — run `npm ci` inside functions/ first.');
    process.exit(1);
  }
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    functions: { host: '127.0.0.1', port: FN_PORT },
    hub: { host: '127.0.0.1', port: HUB_PORT },
    logging: { host: '127.0.0.1', port: LOG_PORT },
    eventarc: { host: '127.0.0.1', port: 9373 },
    tasks: { host: '127.0.0.1', port: 9473 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.sessionfn.json';
  const secret = 'functions/.secret.local';
  const hadSecret = existsSync(secret);
  const hadDebug = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  // emulators:exec can leave the Firestore JVM running on this Windows box — stop this check's own (this project id
  // AND this checkout's path), before and after. Never any other JVM.
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  if (!hadSecret) writeFileSync(secret, 'BUG_WEBHOOK_URL=http://127.0.0.1:9/session-check-dummy\nCRASH_ALERT_WEBHOOK_URL=http://127.0.0.1:9/session-check-dummy\n');
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only firestore,functions --project ${PROJECT} --config ${tmp} "node scripts/check-session-functions.mjs"`,
      { stdio: 'inherit', shell: true },
    );
    status = r.status ?? 1;
  } finally {
    stopOwnJvms();
    rmSync(tmp, { force: true });
    if (!hadSecret) rmSync(secret, { force: true });
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadDebug.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const BASE = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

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
function dec(v) {
  if (!v || 'nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x)]));
  return undefined;
}
const DOC = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;
const serverTime = (field) => ({ fieldPath: field, setToServerValue: 'REQUEST_TIME' });

async function seed(path, data) {
  const r = await fetch(`${BASE}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: fieldsOf(data) }),
  });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
async function commitAs(uid, writes) {
  const r = await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userToken(uid)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  });
  return r.ok ? 'ALLOW' : `DENY(${r.status}: ${(await r.text()).slice(0, 160).replace(/\s+/g, ' ')})`;
}
const setAs = (uid, path, data, time = []) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
const updateAs = (uid, path, data, time = []) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: Object.keys(data) },
  currentDocument: { exists: true },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
async function notices(uid) {
  const r = await fetch(`${BASE}/users/${uid}/notifications?pageSize=100`, { headers: { Authorization: 'Bearer owner' } });
  if (!r.ok) return [];
  const j = await r.json();
  return (j.documents ?? []).map((d) => Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, dec(v)])))
    .sort((a, b) => (a.createdAt?.getTime?.() ?? 0) - (b.createdAt?.getTime?.() ?? 0));
}

let bad = 0;
let total = 0;
function check(what, ok, detail = '') {
  total++;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? ` — ${detail}` : ''}`);
}
async function act(what, pending) {
  const got = await pending;
  check(what, got === 'ALLOW', got === 'ALLOW' ? '' : got);
}
/** Wait until `uid` has `count` notices (the functions emulator runs triggers a beat after the write). */
async function waitFor(uid, count, ms = 30000) {
  const end = Date.now() + ms;
  let list = [];
  while (Date.now() < end) {
    list = await notices(uid);
    if (list.length >= count) return list;
    await sleep(400);
  }
  return list;
}
const section = (name) => console.log(`\n── ${name}`);

// ── Seed ─────────────────────────────────────────────────────────────────────────────────
const now = new Date();
await seed('campaigns/cS', {
  dmUid: 'dm', dmUsername: 'DM', name: 'Crypt Crawl', description: '', inviteCode: 'CS',
  memberUids: ['dm', 'codm', 'p1', 'p2'], settings: {}, updatedAt: now,
});
for (const [uid, role] of [['dm', 'dm'], ['codm', 'co-dm'], ['p1', 'player'], ['p2', 'player']]) {
  await seed(`campaigns/cS/members/${uid}`, { username: uid, characterIds: [], role });
}
// p1 voted on an older session from New York — the function learns p1's zone there.
await seed('campaigns/cS/sessions/sOld', {
  title: 'Old', note: '', options: { a: { at: '2026-10-01T19:00:00-04:00', since: 1 } }, optionsVersion: 1, chosenOptionId: 'a',
  createdBy: 'dm', createdAt: new Date(Date.now() - 864e5 * 40), updatedAt: now, rev: 1, keepVotesFrom: 1,
});
await seed('campaigns/cS/sessions/sOld/votes/p1', { picks: { a: 'yes' }, optionsVersion: 1, tz: 'America/New_York', updatedAt: now });
// The seeded sOld is a create: its 'confirmed' notice lands once the functions emulator has warmed up — wait for it,
// then count from there.
for (const uid of ['p1', 'p2', 'codm']) await waitFor(uid, 1, 60000);
await sleep(1500);
const base = { p1: (await notices('p1')).length, p2: (await notices('p2')).length, codm: (await notices('codm')).length, dm: (await notices('dm')).length };
console.log('baseline notices', JSON.stringify(base));

const A = '2026-12-05T19:00:00-05:00';
const B = '2026-12-06T19:00:00-05:00';
const C = '2026-12-07T19:00:00-05:00';
const S1 = 'campaigns/cS/sessions/s1';
const lockAt = new Date(Date.parse(C) + 6 * 3600e3);

section('a new session with two times -> "vote on a time", each player in their own zone');
await act('the DM creates "Finale" with A and B', setAs('dm', S1, {
  title: 'Finale', note: '', options: { a: { at: A, since: 1 }, b: { at: B, since: 1 } }, optionsVersion: 1,
  chosenOptionId: null, createdBy: 'dm', keepVotesFrom: 1, rev: 1, lockAt,
}, ['createdAt', 'updatedAt']));
{
  const p1 = await waitFor('p1', base.p1 + 1);
  const p2 = await waitFor('p2', base.p2 + 1);
  const n1 = p1.at(-1); const n2 = p2.at(-1);
  check('p1 gets "vote on a time for Finale"', p1.length === base.p1 + 1 && /vote on a time for Finale/.test(n1?.title ?? ''), n1?.title);
  check('p1 reads the times in New York time (EST)', /Sat, Dec 5, 7:00\s?PM EST/.test(n1?.body ?? '') && /Sun, Dec 6, 7:00\s?PM EST/.test(n1?.body ?? ''), n1?.body);
  check('p2 (no zone known yet) reads the UTC instants', /2026-12-06 00:00 UTC/.test(n2?.body ?? ''), n2?.body);
  check('the co-DM is told too (not the session\'s creator)', (await waitFor('codm', base.codm + 1)).length === base.codm + 1);
  await sleep(1500);
  check('the DM who created it is not told', (await notices('dm')).length === base.dm);
}

section('p2 votes from London; the DM changes ONE time (B -> C) -> "times changed", the new time named');
await act('p2 votes yes on A and B, from London', setAs('p2', `${S1}/votes/p2`, { picks: { a: 'yes', b: 'yes' }, optionsVersion: 1, tz: 'Europe/London' }, ['updatedAt']));
await act('the DM replaces B with C (new id c, version 2, rev 2)', updateAs('dm', S1, {
  options: { a: { at: A, since: 1 }, c: { at: C, since: 2 } }, optionsVersion: 2, rev: 2,
}, ['updatedAt', 'timesChangedAt']));
{
  const p1 = await waitFor('p1', base.p1 + 2);
  const p2 = await waitFor('p2', base.p2 + 2);
  const n1 = p1.at(-1); const n2 = p2.at(-1);
  check('p1 gets "times changed for Finale"', /times changed for Finale/.test(n1?.title ?? ''), n1?.title);
  check('it names only the new time, in EST, and says one was removed and the others still count',
    /New time: Mon, Dec 7, 7:00\s?PM EST\./.test(n1?.body ?? '') && !/Dec 5/.test(n1?.body ?? '') && /1 time was removed/.test(n1?.body ?? '') && /still count/.test(n1?.body ?? ''), n1?.body);
  check('p2 now reads it in London time (GMT), learnt from this session\'s vote', /Tue, Dec 8, 12:00\s?AM GMT/.test(n2?.body ?? ''), n2?.body);
}

section('a title-only edit sends nothing; confirming sends "is scheduled" with the time');
await act('the DM renames it (rev 3)', updateAs('dm', S1, { title: 'The Finale', rev: 3 }, ['updatedAt']));
await sleep(4000);
check('no notice for a title edit', (await notices('p1')).length === base.p1 + 2);
await act('the DM confirms A (rev 4)', updateAs('dm', S1, { chosenOptionId: 'a', rev: 4, lockAt: new Date(Date.parse(A) + 6 * 3600e3) }, ['updatedAt']));
{
  const p1 = await waitFor('p1', base.p1 + 3);
  const n1 = p1.at(-1);
  check('p1 gets "The Finale is scheduled" with Sat Dec 5 7 PM EST', /The Finale is scheduled/.test(n1?.title ?? '') && /^Sat, Dec 5, 7:00\s?PM EST/.test(n1?.body ?? ''), `${n1?.title} | ${n1?.body}`);
}

section('campaign.nextSession: the mirror sends nothing; an old tab\'s own schedule still notifies');
await act('a co-DM writes the mirror of s1 (the 0.8.353 card\'s write-through)', updateAs('codm', 'campaigns/cS', {
  nextSession: { date: A, note: 'The Finale', sessionId: 's1' },
}));
await sleep(5000);
check('no "next session scheduled" notice for the mirror', (await notices('p1')).length === base.p1 + 3);
await act('the owner on a 0.8.350 tab schedules through the old field (no sessionId)', updateAs('dm', 'campaigns/cS', {
  nextSession: { date: '2026-12-12T19:00', note: 'old tab' },
}));
{
  const p1 = await waitFor('p1', base.p1 + 4);
  const n1 = p1.at(-1);
  check('the old notice still fires for an old tab\'s own schedule (the trigger is live)', /next session scheduled/.test(n1?.title ?? ''), n1?.title);
}

console.log(bad === 0 ? `\nALL SESSION FUNCTION CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
