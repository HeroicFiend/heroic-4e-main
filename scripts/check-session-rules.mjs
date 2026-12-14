/**
 * Emulator matrix for the campaign session scheduler rules (0.8.351, F-SCHED, Discord Nov 5) — firestore.rules,
 * `match /campaigns/{campaignId}/sessions/{sessionId}` and its `/votes/{uid}`. Same shape as check-gift-rules.mjs.
 *
 * Run it (boots its own Firestore emulator on private ports, runs the matrix inside, cleans up):
 *   node scripts/check-session-rules.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the matrix.
 *
 * It seeds through the emulator's `Bearer owner` bypass, then reads and writes as ordinary users over the REST API,
 * so it exercises the rule text itself. Every case prints `ok` or `FAIL`; exit 0 = ALL SESSION RULES CHECKS PASS.
 *
 * The cast (campaign c1): dm (owner) · codm (co-DM) · p1 p2 (players) · spec (spectator) · kicked (has a member row but
 * is out of memberUids) · outsider (never a member).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';

const PROJECT = 'demo-session-rules';
const FS_PORT = 8591;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    hub: { host: '127.0.0.1', port: 4469 },
    logging: { host: '127.0.0.1', port: 4569 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.sessionrules.json';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // emulators:exec can leave the Firestore JVM running on this Windows box — stop this check's own (this project id
  // AND this checkout's path), before and after.
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  const r = spawnSync(
    `firebase emulators:exec --only firestore --project ${PROJECT} --config ${tmp} "node scripts/check-session-rules.mjs"`,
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
async function listAs(uid, parent, collectionId) {
  const structuredQuery = { from: [{ collectionId }], limit: 50 };
  return verdict(await fetch(`${BASE}/${parent}:runQuery`, {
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
// A set (create-or-replace) with server-clock fields, the way the client's setDoc(serverTimestamp()) arrives.
const setAs = (uid, path, data, time = []) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
const createAs = (uid, path, data, time = []) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  currentDocument: { exists: false },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
const updateAs = (uid, path, data, { time = [], mask } = {}) => commitAs(uid, [{
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: mask ?? Object.keys(data) },
  currentDocument: { exists: true },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
}]);
const deleteAs = (uid, path) => commitAs(uid, [{ delete: DOC(path) }]);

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

// ── Seed ─────────────────────────────────────────────────────────────────────────────────
const now = new Date();
await seed('campaigns/c1', {
  dmUid: 'dm', dmUsername: 'DM', name: 'c1', description: '', inviteCode: 'C1',
  memberUids: ['dm', 'codm', 'p1', 'p2', 'spec'], settings: {}, updatedAt: now,
  nextSession: { date: '2026-11-08T19:00', note: 'old shape' },
});
const ROWS = {
  dm: { role: 'dm' }, codm: { role: 'co-dm' }, p1: { role: 'player' }, p2: { role: 'player' },
  spec: { role: 'spectator' }, kicked: { role: 'player' },
};
for (const [uid, row] of Object.entries(ROWS)) await seed(`campaigns/c1/members/${uid}`, { username: uid, characterIds: [], ...row });

const OPTS = { a: { at: '2026-11-14T00:00:00.000Z' }, b: { at: '2026-11-15T00:00:00.000Z' } };
const session = (over = {}) => ({
  title: 'Crypt finale', note: 'bring snacks', options: OPTS, optionsVersion: 1, chosenOptionId: null,
  createdBy: 'dm', ...over,
});
const S = (id) => `campaigns/c1/sessions/${id}`;
await seed(S('s1'), { ...session(), createdAt: now, updatedAt: now });
await seed(S('s2'), { ...session({ title: 'Second' }), createdAt: now, updatedAt: now });
await seed(S('sDel'), { ...session({ title: 'Delete me' }), createdAt: now, updatedAt: now });
await seed(`${S('s2')}/votes/p2`, { picks: { a: 'yes' }, optionsVersion: 1, updatedAt: now });
await seed(`${S('sDel')}/votes/p1`, { picks: { a: 'yes' }, optionsVersion: 1, updatedAt: now });
// 0.8.353 (F-SCHED2): a 0.8.351 session (s3), one whose votes 0.8.351 had reset (s4, version 2), a past session
// (lockAt gone by, with a vote) and one whose lock is ahead.
await seed(S('s3'), { ...session({ title: 'Third' }), createdAt: now, updatedAt: now });
await seed(S('s4'), { ...session({ title: 'Fourth', optionsVersion: 2 }), createdAt: now, updatedAt: now });
await seed(S('sPast'), { ...session({ title: 'Last week', chosenOptionId: 'a' }), rev: 1, keepVotesFrom: 1, lockAt: new Date(Date.now() - 864e5), createdAt: now, updatedAt: now });
await seed(`${S('sPast')}/votes/p2`, { picks: { a: 'yes' }, optionsVersion: 1, updatedAt: now });
await seed(S('sSoon'), { ...session({ title: 'Soon' }), rev: 1, keepVotesFrom: 1, lockAt: new Date(Date.now() + 864e5), createdAt: now, updatedAt: now });
// c2: an old single session never written forward (no sessions/legacy) — its field is the session itself.
await seed('campaigns/c2', {
  dmUid: 'dm', dmUsername: 'DM', name: 'c2', description: '', inviteCode: 'C2',
  memberUids: ['dm', 'codm', 'p1'], settings: {}, updatedAt: now,
  nextSession: { date: '2026-11-09T19:00', note: 'still the old shape' },
});
for (const uid of ['dm', 'codm', 'p1']) await seed(`campaigns/c2/members/${uid}`, { username: uid, characterIds: [], ...ROWS[uid] });
await seed('campaigns/c2/sessions/t1', { ...session({ title: 'c2 session' }), createdAt: now, updatedAt: now });

// ── Sessions: create ───────────────────────────────────────────────────────────────────
section('sessions: create');
const create = (uid, id, data) => setAs(uid, S(id), data, ['createdAt', 'updatedAt']);
await expect('DM creates a session', create('dm', 'n1', session()), 'ALLOW');
await expect('co-DM creates a session (as themselves)', create('codm', 'n2', session({ createdBy: 'codm' })), 'ALLOW');
await expect('DM creates one with no times yet', create('dm', 'n3', session({ options: {} })), 'ALLOW');
await expect('DM creates one already confirmed', create('dm', 'n4', session({ chosenOptionId: 'a' })), 'ALLOW');
await expect('DM writes the old session forward (sessions/legacy, version 1)',
  create('dm', 'legacy', session({ options: { legacy: { at: '2026-11-08T19:00' } }, chosenOptionId: 'legacy' })), 'ALLOW');
await expect('DM creates at version 2 (old session written forward with new times)', create('dm', 'n5', session({ optionsVersion: 2 })), 'ALLOW');
await expect('a player creates a session', create('p1', 'x1', session({ createdBy: 'p1' })), 'DENY');
await expect('a spectator creates a session', create('spec', 'x2', session({ createdBy: 'spec' })), 'DENY');
await expect('an outsider creates a session', create('outsider', 'x3', session({ createdBy: 'outsider' })), 'DENY');
await expect('a kicked player creates a session', create('kicked', 'x4', session({ createdBy: 'kicked' })), 'DENY');
await expect('DM creates as somebody else (createdBy)', create('dm', 'x5', session({ createdBy: 'codm' })), 'DENY');
await expect('DM creates with an unknown field', create('dm', 'x6', { ...session(), sneaky: true }), 'DENY');
await expect('DM creates without the server clock', setAs('dm', S('x7'), { ...session(), createdAt: now, updatedAt: now }), 'DENY');
await expect('DM creates at version 0', create('dm', 'x8', session({ optionsVersion: 0 })), 'DENY');
await expect('DM confirms a time the session does not have', create('dm', 'x9', session({ chosenOptionId: 'zz' })), 'DENY');
await expect('DM creates with an empty title', create('dm', 'x10', session({ title: '' })), 'DENY');
await expect('DM creates with 13 times', create('dm', 'x11', session({
  options: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`o${i}`, { at: '2026-12-01T00:00:00.000Z' }])),
})), 'DENY');

// ── Sessions: read ─────────────────────────────────────────────────────────────────────
section('sessions: read');
await expect('a player reads a session', getAs('p1', S('s1')), 'ALLOW');
await expect('a spectator reads a session', getAs('spec', S('s1')), 'ALLOW');
await expect('a player lists the sessions', listAs('p1', 'campaigns/c1', 'sessions'), 'ALLOW');
await expect('an outsider reads a session', getAs('outsider', S('s1')), 'DENY');
await expect('a kicked player lists the sessions', listAs('kicked', 'campaigns/c1', 'sessions'), 'DENY');

// ── Sessions: update (the vote-reset invariant) ───────────────────────────────────────────
// s1 and s2 were seeded in the 0.8.351 shape (no rev, no keepVotesFrom, no lockAt).
section('sessions: update (times change => version up; title/note only => version kept)');
const upd = (uid, id, data, extraTime = []) => updateAs(uid, S(id), data, { time: ['updatedAt', ...extraTime] });
await expect('DM edits only the title and note (version kept; a 0.8.351 tab on a 0.8.351 session)', upd('dm', 's1', { title: 'Crypt finale!', note: 'pizza' }), 'ALLOW');
await expect('DM edits only the title but bumps the version', upd('dm', 's1', { title: 'x', optionsVersion: 2 }), 'DENY');
await expect('DM changes a time without bumping the version',
  upd('dm', 's1', { options: { a: { at: '2026-11-14T01:00:00.000Z' }, b: OPTS.b } }), 'DENY');
await expect('DM adds a time without bumping the version',
  upd('dm', 's1', { options: { ...OPTS, c: { at: '2026-11-16T00:00:00.000Z' } } }), 'DENY');
await expect('DM removes a time and LOWERS the version',
  upd('dm', 's1', { options: { a: OPTS.a }, optionsVersion: 0 }), 'DENY');
await expect('0.8.353: DM changes a time IN PLACE (same id, new hour) even with a version bump',
  upd('dm', 's1', { options: { a: { at: '2026-11-14T01:00:00.000Z' }, b: OPTS.b }, optionsVersion: 2 }, ['timesChangedAt']), 'DENY');
await expect('0.8.353: DM adds `since` to an existing time (still a change in place)',
  upd('dm', 's1', { options: { a: { ...OPTS.a, since: 1 }, b: OPTS.b, c: { at: '2026-11-16T00:00:00.000Z', since: 2 } }, optionsVersion: 2 }), 'DENY');
await expect('0.8.353: DM replaces time a with a new id a2 (version 1 -> 2, rev 1, keepVotesFrom 1)',
  upd('dm', 's1', { options: { a2: { at: '2026-11-14T01:00:00.000Z', since: 2 }, b: OPTS.b }, optionsVersion: 2, chosenOptionId: null, rev: 1, keepVotesFrom: 1 }, ['timesChangedAt']), 'ALLOW');
await expect('co-DM adds a time (version 2 -> 3, rev 2)',
  upd('codm', 's1', { options: { a2: { at: '2026-11-14T01:00:00.000Z', since: 2 }, b: OPTS.b, c: { at: '2026-11-16T00:00:00.000Z', since: 3 } }, optionsVersion: 3, rev: 2 }, ['timesChangedAt']), 'ALLOW');
await expect('DM back-dates timesChangedAt', upd('dm', 's1', { timesChangedAt: now, rev: 3 }), 'DENY');
await expect('DM confirms a time it has (rev 3)', upd('dm', 's1', { chosenOptionId: 'b', rev: 3 }), 'ALLOW');
await expect('DM confirms a time it does not have', upd('dm', 's1', { chosenOptionId: 'zz', rev: 4 }), 'DENY');
await expect('DM un-confirms (rev 4)', upd('dm', 's1', { chosenOptionId: null, rev: 4 }), 'ALLOW');
await expect('DM rewrites createdBy', upd('dm', 's1', { createdBy: 'codm', rev: 5 }), 'DENY');
await expect('DM writes without the server clock', updateAs('dm', S('s1'), { title: 'y', updatedAt: now, rev: 5 }), 'DENY');
await expect('a player edits the title', upd('p1', 's1', { title: 'Mine now', rev: 5 }), 'DENY');
await expect('a player confirms a time', upd('p1', 's1', { chosenOptionId: 'a2', rev: 5 }), 'DENY');
await expect('a spectator confirms a time', upd('spec', 's1', { chosenOptionId: 'a2', rev: 5 }), 'DENY');
await expect('an outsider edits', upd('outsider', 's1', { title: 'z', rev: 5 }), 'DENY');

section('sessions: rev (0.8.353 — a stale tab or a 0.8.351 tab cannot save over a 0.8.353 write)');
await expect('a write that repeats rev 4 (a stale tab)', upd('dm', 's1', { title: 'stale', rev: 4 }), 'DENY');
await expect('a write that skips to rev 6', upd('dm', 's1', { title: 'skip', rev: 6 }), 'DENY');
await expect('a 0.8.351 tab title edit (no rev in the write: the stored rev 4 is kept)', upd('dm', 's1', { title: 'old tab' }), 'DENY');
await expect('a 0.8.351 tab adds a time (no rev, no lockAt)',
  upd('dm', 's1', { options: { a2: { at: '2026-11-14T01:00:00.000Z', since: 2 }, b: OPTS.b, c: { at: '2026-11-16T00:00:00.000Z', since: 3 }, d: { at: '2026-11-17T00:00:00.000Z' } }, optionsVersion: 4 }, ['timesChangedAt']), 'DENY');
await expect('the next write at rev 5', upd('dm', 's1', { title: 'Crypt finale', rev: 5 }), 'ALLOW');
await expect('a session with no rev: the first 0.8.353 write sets rev 2', upd('dm', 's3', { title: 'x', rev: 2 }), 'DENY');
await expect('a session with no rev: the first 0.8.353 write sets rev 1', upd('dm', 's3', { title: 'Third', rev: 1, keepVotesFrom: 1 }), 'ALLOW');

section('sessions: keepVotesFrom (set once, to the version the session had)');
await expect('s4 (version 2, none yet): set it to 1 (would revive reset votes)', upd('dm', 's4', { title: 'x', rev: 1, keepVotesFrom: 1 }), 'DENY');
await expect('s4: set it to its version, 2', upd('dm', 's4', { title: 'Fourth', rev: 1, keepVotesFrom: 2 }), 'ALLOW');
await expect('s4: move it afterwards', upd('dm', 's4', { title: 'Fourth', rev: 2, keepVotesFrom: 1 }), 'DENY');
await expect('s4: drop it afterwards', updateAs('dm', S('s4'), { title: 'Fourth', rev: 2 }, { time: ['updatedAt'], mask: ['title', 'rev', 'keepVotesFrom'] }), 'DENY');
await expect('s4: keep it', upd('dm', 's4', { title: 'Fourth!', rev: 2, keepVotesFrom: 2 }), 'ALLOW');
await expect('create with keepVotesFrom above the version', create('dm', 'x12', session({ keepVotesFrom: 2, rev: 1 })), 'DENY');
await expect('create at rev 2', create('dm', 'x13', session({ rev: 2 })), 'DENY');
await expect('create with lockAt that is not a time', create('dm', 'x14', session({ rev: 1, lockAt: 'tomorrow' })), 'DENY');
await expect('create with lockAt, rev 1, keepVotesFrom 1 (the 0.8.353 shape)',
  create('dm', 'n6', session({ rev: 1, keepVotesFrom: 1, lockAt: new Date(Date.now() + 7 * 864e5), options: { a: { ...OPTS.a, since: 1 } } })), 'ALLOW');

// ── Votes ──────────────────────────────────────────────────────────────────────────────
// s1 is at version 3 now with times a2, b, c; s2 at version 1 with times a, b.
section('votes: a member votes only for themselves, on the current times');
const vote = (uid, sid, picks, optionsVersion, voter = uid, extra = {}) =>
  setAs(uid, `${S(sid)}/votes/${voter}`, { picks, optionsVersion, ...extra }, ['updatedAt']);
await expect('p1 votes on s1 (current version 3)', vote('p1', 's1', { a2: 'yes', c: 'maybe' }, 3), 'ALLOW');
await expect('p1 votes on s2 (version 1) with their time zone', vote('p1', 's2', { a: 'yes', b: 'no' }, 1, 'p1', { tz: 'America/New_York' }), 'ALLOW');
await expect('the DM votes too', vote('dm', 's1', { a2: 'yes' }, 3), 'ALLOW');
await expect('a spectator votes', vote('spec', 's1', { a2: 'maybe' }, 3), 'ALLOW');
await expect('p1 casts a vote for p2', vote('p1', 's1', { a2: 'yes' }, 3, 'p2'), 'DENY');
await expect('the DM casts a vote for p1', vote('dm', 's1', { a2: 'no' }, 3, 'p1'), 'DENY');
await expect('p1 re-saves an old vote on s1 (version 1, before the times changed)', vote('p1', 's1', { a2: 'yes' }, 1), 'DENY');
await expect('p1 votes with a version from the future', vote('p1', 's1', { a2: 'yes' }, 9), 'DENY');
await expect('p1 votes for a time the session does not have (the replaced id a)', vote('p1', 's1', { a: 'yes' }, 3), 'DENY');
await expect('p1 votes with an unknown pick', vote('p1', 's1', { a2: 'definitely' }, 3), 'DENY');
await expect('p1 votes with an unknown field',
  setAs('p1', `${S('s1')}/votes/p1`, { picks: { a2: 'yes' }, optionsVersion: 3, extra: 1 }, ['updatedAt']), 'DENY');
await expect('p1 votes with a time zone that is not a string', vote('p1', 's1', { a2: 'yes' }, 3, 'p1', { tz: 5 }), 'DENY');
await expect('p1 votes with a 65-character time zone', vote('p1', 's1', { a2: 'yes' }, 3, 'p1', { tz: 'x'.repeat(65) }), 'DENY');
await expect('p1 votes without the server clock',
  setAs('p1', `${S('s1')}/votes/p1`, { picks: { a2: 'yes' }, optionsVersion: 3, updatedAt: now }), 'DENY');
await expect('an outsider votes', vote('outsider', 's1', { a2: 'yes' }, 3), 'DENY');
await expect('a kicked player votes', vote('kicked', 's1', { a2: 'yes' }, 3), 'DENY');
await expect('p1 votes on a session that does not exist', vote('p1', 'nope', { a: 'yes' }, 1), 'DENY');
await expect('p2 reads p1\'s vote', getAs('p2', `${S('s1')}/votes/p1`), 'ALLOW');
await expect('p2 lists s1\'s votes', listAs('p2', S('s1'), 'votes'), 'ALLOW');
await expect('an outsider lists s1\'s votes', listAs('outsider', S('s1'), 'votes'), 'DENY');

section('votes: the per-time reset (s2: time b replaced by c; time a untouched; s1 keeps its votes)');
await expect('DM replaces s2\'s time b with c (version 1 -> 2; a stays exactly as it was)',
  upd('dm', 's2', { options: { a: OPTS.a, c: { at: '2026-11-20T00:00:00.000Z', since: 2 } }, optionsVersion: 2, chosenOptionId: null, rev: 1, keepVotesFrom: 1 }, ['timesChangedAt']), 'ALLOW');
await expect('p2 re-saves their version-1 vote on s2', vote('p2', 's2', { a: 'yes' }, 1), 'DENY');
await expect('p1 re-saves a pick on the removed time b', vote('p1', 's2', { a: 'yes', b: 'no' }, 2), 'DENY');
await expect('p1 votes again: keeps a, picks the new c (version 2)', vote('p1', 's2', { a: 'yes', c: 'maybe' }, 2, 'p1', { tz: 'America/New_York' }), 'ALLOW');
await expect('p1 still updates their s1 vote at version 3 (untouched)', vote('p1', 's1', { a2: 'maybe' }, 3), 'ALLOW');

section('votes: past sessions are read-only (0.8.353 lockAt)');
await expect('p1 votes on a past session (lockAt gone by)', vote('p1', 'sPast', { a: 'yes' }, 1), 'DENY');
await expect('p2 changes their vote on a past session', vote('p2', 'sPast', { a: 'no' }, 1), 'DENY');
await expect('p2 deletes their vote on a past session', deleteAs('p2', `${S('sPast')}/votes/p2`), 'DENY');
await expect('p2 still reads the past session\'s votes', listAs('p2', S('sPast'), 'votes'), 'ALLOW');
await expect('p1 votes on a session whose lockAt is ahead', vote('p1', 'sSoon', { a: 'yes' }, 1), 'ALLOW');
await expect('the DM moves sSoon\'s lock into the past (confirming an earlier time)',
  upd('dm', 'sSoon', { lockAt: new Date(Date.now() - 1000), rev: 2 }), 'ALLOW');
await expect('p1 changes their vote on it now', vote('p1', 'sSoon', { a: 'no' }, 1), 'DENY');
await expect('the DM team still deletes a vote on a past session (deleting it)', deleteAs('codm', `${S('sPast')}/votes/p2`), 'ALLOW');

section('votes + sessions: delete');
await expect('p1 deletes p2\'s vote', deleteAs('p1', `${S('s2')}/votes/p2`), 'DENY');
await expect('p1 deletes their own vote', deleteAs('p1', `${S('s2')}/votes/p1`), 'ALLOW');
await expect('co-DM deletes a vote (clearing a session)', deleteAs('codm', `${S('sDel')}/votes/p1`), 'ALLOW');
await expect('a player deletes a session', deleteAs('p1', S('sDel')), 'DENY');
await expect('co-DM deletes a session', deleteAs('codm', S('sDel')), 'ALLOW');

section('the old single-session shape is untouched');
await expect('a player still RSVPs on rsvp/ (old session, before the DM writes it forward)',
  setAs('p1', 'campaigns/c1/rsvp/p1', { status: 'yes' }, ['updatedAt']), 'ALLOW');
await expect('a player RSVPs for somebody else', setAs('p1', 'campaigns/c1/rsvp/p2', { status: 'yes' }, ['updatedAt']), 'DENY');

section('campaign.nextSession as the mirror of the confirmed session (0.8.353 write-through)');
const mirror = (sessionId, over = {}) => ({ date: '2026-11-14T19:00:00-05:00', note: 'Crypt finale — pizza', sessionId, ...over });
await expect('c2 (old session NOT written forward): a co-DM overwrites the old field with a mirror',
  updateAs('codm', 'campaigns/c2', { nextSession: mirror('t1') }), 'DENY');
await expect('c2: a co-DM clears the old field', updateAs('codm', 'campaigns/c2', { nextSession: null }), 'DENY');
await expect('c1 (sessions/legacy exists): a co-DM replaces the stale old field with the mirror of s1',
  updateAs('codm', 'campaigns/c1', { nextSession: mirror('s1') }), 'ALLOW');
await expect('a co-DM points the mirror at a session that does not exist', updateAs('codm', 'campaigns/c1', { nextSession: mirror('nope') }), 'DENY');
await expect('a co-DM writes a mirror with no sessionId', updateAs('codm', 'campaigns/c1', { nextSession: { date: '2026-11-14T19:00:00-05:00' } }), 'DENY');
await expect('a co-DM writes a mirror with an extra key', updateAs('codm', 'campaigns/c1', { nextSession: mirror('s1', { by: 'codm' }) }), 'DENY');
await expect('a co-DM writes a mirror with a 41-character date', updateAs('codm', 'campaigns/c1', { nextSession: mirror('s1', { date: 'x'.repeat(41) }) }), 'DENY');
await expect('a co-DM writes the mirror and the campaign name together',
  updateAs('codm', 'campaigns/c1', { nextSession: mirror('s2'), name: 'renamed' }), 'DENY');
await expect('a co-DM moves the mirror to s2', updateAs('codm', 'campaigns/c1', { nextSession: mirror('s2') }), 'ALLOW');
await expect('a co-DM clears the mirror (nothing confirmed)', updateAs('codm', 'campaigns/c1', { nextSession: null }), 'ALLOW');
await expect('a player writes a mirror', updateAs('p1', 'campaigns/c1', { nextSession: mirror('s1') }), 'DENY');
await expect('a spectator writes a mirror', updateAs('spec', 'campaigns/c1', { nextSession: mirror('s1') }), 'DENY');
await expect('the owner writes a mirror', updateAs('dm', 'campaigns/c1', { nextSession: mirror('s1') }), 'ALLOW');
await expect('the owner clears the old field on c2 (still the owner\'s)', updateAs('dm', 'campaigns/c2', { nextSession: null }), 'ALLOW');

console.log(bad === 0 ? `\nALL SESSION RULES CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
