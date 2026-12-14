/**
 * Emulator matrix for the site-wide rules outside campaigns — firestore.rules and storage.rules:
 *   the tracker (issues, comments, screenshot addresses), crash and bug reports, homebrew pack documents, ratings and
 *   endorsements, 'unlisted' characters / packs / collections (get yes, list no), names (users, publicProfiles,
 *   usernames), the site owner from meta/site, content reports and the closed community collections; and in
 *   storage.rules the issue screenshots (create only, raster only) and the portrait image types.
 * Same shape as check-gift-rules.mjs / check-messaging-rules.mjs.
 *
 * Run it (boots its own Firestore + Storage emulators on private ports, runs the matrix inside, cleans up):
 *   node scripts/check-site-rules.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the matrix.
 *
 * It seeds through the emulator's `Bearer owner` bypass, then reads and writes as ordinary users over the REST APIs,
 * so it exercises the rule text itself. Every refused case is a write the rules must turn away; every allowed case
 * uses the document shape the client sends and names the client function it mirrors. Every case prints `ok` or
 * `FAIL`; exit 0 = ALL SITE RULES CHECKS PASS.
 *
 * The cast: siteOwner (meta/site ownerUid) · qa (meta/site qaViewerUids) · mallory (holds usernames/heroicfiend —
 * a name no longer makes anyone the owner) · alice (owns characters, packs, a collection; reports issues) · bob
 * (reader, voter, rater) · carol (signed in, nothing shared with her) · legacy (a profile whose name was never
 * claimed) · signed-out visitors.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';

const PROJECT = 'demo-site-rules';
const FS_PORT = 8243;
const ST_PORT = 9243;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    storage: { host: '127.0.0.1', port: ST_PORT },
    hub: { host: '127.0.0.1', port: 4443 },
    logging: { host: '127.0.0.1', port: 4543 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.siterules.json';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // emulators:exec can leave the emulator JVMs running on this Windows box — stop this check's own, before and after.
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*${PROJECT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  const r = spawnSync(
    `firebase emulators:exec --only firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-site-rules.mjs"`,
    { stdio: 'inherit', shell: true },
  );
  stopOwnJvms();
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
const authHeaders = (uid) => (uid ? { Authorization: `Bearer ${userToken(uid)}` } : {});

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
const incr = (field, by) => ({ fieldPath: field, increment: { integerValue: String(by) } });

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
async function unseed(path) {
  const r = await fetch(`${BASE}/${path}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  if (!r.ok) throw new Error(`unseed ${path}: ${r.status} ${await r.text()}`);
}
async function peek(path) {
  const r = await fetch(`${BASE}/${path}`, { headers: { Authorization: 'Bearer owner' } });
  return r.ok ? (await r.json()).fields ?? {} : null;
}
async function getAs(uid, path) {
  return verdict(await fetch(`${BASE}/${path}`, { headers: authHeaders(uid) }));
}
/** A query the way the web SDK sends it: equality filters (AND) and an optional orderBy (desc). */
function structured(collectionId, filters = [], orderBy = null) {
  const q = { from: [{ collectionId }], limit: 50 };
  const ff = filters.map(([fieldPath, value, op = 'EQUAL']) => ({ fieldFilter: { field: { fieldPath }, op, value: enc(value) } }));
  if (ff.length === 1) q.where = ff[0];
  if (ff.length > 1) q.where = { compositeFilter: { op: 'AND', filters: ff } };
  if (orderBy) q.orderBy = [{ field: { fieldPath: orderBy }, direction: 'DESCENDING' }];
  return q;
}
async function listAs(uid, parent, collectionId, filters, orderBy) {
  const url = parent ? `${BASE}/${parent}:runQuery` : `${BASE}:runQuery`;
  return verdict(await fetch(url, {
    method: 'POST',
    headers: { ...authHeaders(uid), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: structured(collectionId, filters, orderBy) }),
  }));
}
/** getCountFromServer(query(...)) — the CommunityPage counts. */
async function countAs(uid, collectionId, filters) {
  return verdict(await fetch(`${BASE}:runAggregationQuery`, {
    method: 'POST',
    headers: { ...authHeaders(uid), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredAggregationQuery: { structuredQuery: structured(collectionId, filters), aggregations: [{ alias: 'n', count: {} }] },
    }),
  }));
}
async function commitAs(uid, writes) {
  return verdict(await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { ...authHeaders(uid), 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  }));
}
/** addDoc / setDoc on a new id. */
const createW = (path, data, time = []) => ({
  update: { name: DOC(path), fields: fieldsOf(data) },
  currentDocument: { exists: false },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
});
/** updateDoc. */
const updateW = (path, data, { time = [], transforms = [], mask } = {}) => ({
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: mask ?? [...Object.keys(data)] },
  currentDocument: { exists: true },
  ...((time.length || transforms.length) ? { updateTransforms: [...time.map(serverTime), ...transforms] } : {}),
});
/** setDoc(ref, data, { merge: true }) — a create when the document is missing, else an update. */
const mergeW = (path, data, time = []) => ({
  update: { name: DOC(path), fields: fieldsOf(data) },
  updateMask: { fieldPaths: [...Object.keys(data), ...time] },
  ...(time.length ? { updateTransforms: time.map(serverTime) } : {}),
});
/** tx.set / setDoc without merge: no precondition (an update when the document exists). */
const setW = (path, data) => ({ update: { name: DOC(path), fields: fieldsOf(data) } });
const createAs = (uid, path, data, time) => commitAs(uid, [createW(path, data, time)]);
const updateAs = (uid, path, data, opts) => commitAs(uid, [updateW(path, data, opts)]);
const mergeAs = (uid, path, data, time) => commitAs(uid, [mergeW(path, data, time)]);
const deleteAs = (uid, path) => commitAs(uid, [{ delete: DOC(path) }]);

// ── Storage REST (the Firebase Storage API the web SDK speaks) ─────────────────────────
async function uploadAs(uid, path, { contentType = 'image/png', size = 68 } = {}) {
  const boundary = `sitecheck${Math.random().toString(16).slice(2)}`;
  const meta = JSON.stringify({ name: path, contentType });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`),
    Buffer.alloc(size, 7),
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  return verdict(await fetch(`${ST}/v0/b/${BUCKET}/o?name=${encodeURIComponent(path)}`, {
    method: 'POST',
    headers: {
      ...(uid ? { Authorization: `Firebase ${userToken(uid)}` } : {}),
      'Content-Type': `multipart/related; boundary=${boundary}`,
      'X-Goog-Upload-Protocol': 'multipart',
    },
    body,
  }));
}
async function storageDeleteAs(uid, path) {
  return verdict(await fetch(`${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`, {
    method: 'DELETE',
    headers: { Authorization: `Firebase ${userToken(uid)}` },
  }));
}
async function downloadAnon(path) {
  return verdict(await fetch(`${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media`));
}

let bad = 0;
let total = 0;
async function expect(what, pending, want) {
  const got = await pending;
  total++;
  const ok = got === want;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}: ${got}${ok ? '' : ` (expected ${want})`}`);
}
function check(what, cond, detail = '') {
  total++;
  if (!cond) bad++;
  console.log(`${cond ? 'ok  ' : 'FAIL'}  ${what}${cond ? '' : ` ${detail}`}`);
}
const section = (name) => console.log(`\n── ${name}`);
const long = (n) => 'x'.repeat(n);

// ── Seed ─────────────────────────────────────────────────────────────────────────────────
const now = new Date();
await seed('meta/site', { ownerUid: 'siteOwner', adminUids: [], qaViewerUids: ['qa'] });
for (const [name, uid] of [['alice', 'alice'], ['bob', 'bob'], ['heroicfiend', 'mallory'], ['siteowner', 'siteOwner']]) {
  await seed(`usernames/${name}`, { uid });
}
const profile = (username, over = {}) => ({
  username, displayName: username, email: `${username}@example.test`, createdAt: now,
  preferences: { showHomebrew: false, theme: 'dark' }, ...over,
});
await seed('users/alice', profile('alice'));
await seed('users/bob', profile('bob', { subscribedPackIds: [] }));
await seed('users/carol', profile(''));
await seed('users/legacy', profile('OldName'));
await seed('publicProfiles/alice', { username: 'alice', displayName: 'alice', bio: '', publicProfile: true, createdAt: now, updatedAt: now });
await seed('publicProfiles/legacy', { username: 'OldName', displayName: 'OldName', bio: '', publicProfile: true, createdAt: now, updatedAt: now });

const issueSeed = (over = {}) => ({
  title: 'Seeded issue', description: 'Something broke', type: 'bug', category: 'other', location: 'Other',
  status: 'reported', resolution: null, resolvedInVersion: null, reporterUid: 'alice', reporterName: 'alice',
  screenshots: [], votes: 1, voters: ['alice'], diagnostics: null, createdAt: now, updatedAt: now, ...over,
});
await seed('issues/iss1', issueSeed());
await seed('issues/issRes', issueSeed({ status: 'resolved', resolution: 'fixed', resolvedInVersion: '0.8.367' }));
await seed('issues/issDel', issueSeed());

const charSeed = (visibility, over = {}) => ({ ownerUid: 'alice', name: `c-${visibility}`, visibility, campaignIds: [], updatedAt: now, ...over });
await seed('characters/cPub', charSeed('public'));
await seed('characters/cUnl', charSeed('unlisted'));
await seed('characters/cPriv', charSeed('private'));
await seed('characters/cShared', charSeed('private', { sharedWith: ['bob'] }));

const packSeed = (visibility, over = {}) => ({
  ownerUid: 'alice', ownerUsername: 'alice', name: `p-${visibility}`, description: '', visibility, sharedWith: [],
  tags: [], categories: [], entryCount: 0, subscriberCount: 0, createdAt: now, updatedAt: now, ...over,
});
await seed('homebrewPacks/pPub', packSeed('public'));
await seed('homebrewPacks/pUnl', packSeed('unlisted'));
await seed('homebrewPacks/pPriv', packSeed('private', { sharedWith: ['bob'] }));
await seed('homebrewPacks/pFeat', packSeed('public', { featured: true }));

await seed('collections/colUnl', { ownerUid: 'alice', name: 'Mine', description: '', visibility: 'unlisted', entries: [] });
await seed('collections/colPriv', { ownerUid: 'alice', name: 'Private', description: '', visibility: 'private', entries: [] });

const BUCKET_HOST = `https://firebasestorage.googleapis.com/v0/b/${PROJECT}.firebasestorage.app/o/`; // any bucket name passes the rule
const shot = (issueId, rest = '0.png') =>
  `${BUCKET_HOST}issue-screenshots%2F${issueId}%2F${rest}?alt=media&token=1b2c3d4e-aaaa-bbbb-cccc-123456789abc`;

// ── 1. Tracker comments ───────────────────────────────────────────────────────────────────
section('tracker comments (addIssueComment, firebase.ts)');
const comment = (uid, over = {}) => ({ authorUid: uid, authorName: uid, isAdmin: false, text: 'Still happens for me', screenshots: [], ...over });
const addComment = (uid, id, data, issue = 'iss1') => createAs(uid, `issues/${issue}/comments/${id}`, data, ['createdAt']);
await expect('a user comments (addIssueComment)', addComment('bob', 'k1', comment('bob')), 'ALLOW');
await expect('a user comments with a screenshot (IssueDetailPage submitComment)', addComment('bob', 'k2', comment('bob', { screenshots: [shot('iss1', 'comment_1734100000000%2F0.png')] })), 'ALLOW');
await expect('a reopen comment (reopenIssue: action, no screenshots field)', addComment('bob', 'k3', (({ screenshots, ...c }) => c)(comment('bob', { action: 'reopen', text: '[Reopened] This is still happening after the fix.' })), 'issRes'), 'ALLOW');
await expect('the site owner comments with the DEV badge (isAdmin true)', addComment('siteOwner', 'k4', comment('siteOwner', { isAdmin: true })), 'ALLOW');
await expect('a user writes isAdmin: true', addComment('bob', 'k5', comment('bob', { isAdmin: true })), 'DENY');
await expect('the holder of the name "heroicfiend" writes isAdmin: true', addComment('mallory', 'k6', comment('mallory', { isAdmin: true })), 'DENY');
await expect('a comment as somebody else', addComment('bob', 'k7', comment('alice')), 'DENY');
await expect('a comment with an unknown field', addComment('bob', 'k8', comment('bob', { pinned: true })), 'DENY');
await expect('a comment with isAdmin as a string', addComment('bob', 'k9', comment('bob', { isAdmin: 'true' })), 'DENY');
await expect('a comment with another action', addComment('bob', 'k10', comment('bob', { action: 'resolve' })), 'DENY');
await expect('an empty comment', addComment('bob', 'k11', comment('bob', { text: '' })), 'DENY');
await expect('a 10,001-character comment', addComment('bob', 'k12', comment('bob', { text: long(10001) })), 'DENY');
await expect('an author name over 100 characters', addComment('bob', 'k13', comment('bob', { authorName: long(101) })), 'DENY');
await expect('a comment with a client clock', createAs('bob', 'issues/iss1/comments/k14', { ...comment('bob'), createdAt: now }), 'DENY');
await expect('a comment linking an outside address', addComment('bob', 'k15', comment('bob', { screenshots: ['https://evil.example/x.png'] })), 'DENY');
await expect('a comment linking another issue\'s screenshot', addComment('bob', 'k16', comment('bob', { screenshots: [shot('issOther')] })), 'DENY');
await expect('a comment with six screenshots', addComment('bob', 'k17', comment('bob', { screenshots: [0, 1, 2, 3, 4, 5].map((i) => shot('iss1', `${i}.png`)) })), 'DENY');
await expect('a comment with five screenshots', addComment('bob', 'k18', comment('bob', { screenshots: [0, 1, 2, 3, 4].map((i) => shot('iss1', `comment_9%2F${i}.png`)) })), 'ALLOW');
await expect('a screenshot address with a script scheme', addComment('bob', 'k19', comment('bob', { screenshots: ['javascript:alert(1)'] })), 'DENY');
await expect('a screenshot address with a look-alike host', addComment('bob', 'k20', comment('bob', { screenshots: [shot('iss1').replace('firebasestorage.googleapis.com', 'firebasestorage.googleapis.com.evil.example')] })), 'DENY');
await expect('signed out comments', addComment(null, 'k21', comment('bob')), 'DENY');
await expect('anyone reads the comments (listIssueComments)', listAs(null, 'issues/iss1', 'comments', [], 'createdAt'), 'ALLOW');
await expect('the author deletes their comment', deleteAs('bob', 'issues/iss1/comments/k1'), 'ALLOW');

// ── 2. Tracker issues ─────────────────────────────────────────────────────────────────────
section('tracker issues (createIssue, firebase.ts)');
const issue = (uid, over = {}) => ({
  title: 'Builder freezes on step 3', description: 'Steps to reproduce: …', type: 'bug', category: 'powers',
  location: 'Character Builder - Powers', status: 'reported', resolution: null, resolvedInVersion: null,
  reporterUid: uid, reporterName: uid, screenshots: [], votes: 1, voters: [uid],
  diagnostics: { appVersion: '0.8.367', buildTimestamp: 'x', userAgent: 'UA', viewport: '1280x720', currentRoute: '/builder', recentErrors: ['e'] },
  ...over,
});
const fileIssue = (uid, id, data) => createAs(uid, `issues/${id}`, data, ['createdAt', 'updatedAt']);
await expect('IssueSubmitPage files a report with screenshots and diagnostics', fileIssue('alice', 'newIss1', issue('alice', { screenshots: [shot('newIss1'), shot('newIss1', '1.jpg')] })), 'ALLOW');
await expect('the run screen files a report (VttPage provingReportSubmit: no screenshots, diagnostics null)', fileIssue('alice', 'newIss2', issue('alice', { category: 'maps', location: '/campaign/c1/vtt', diagnostics: null })), 'ALLOW');
await expect('a report carrying a Discord message id', fileIssue('alice', 'f1', issue('alice', { discordMessageId: '123456789012345678' })), 'DENY');
await expect('a report filed as resolved', fileIssue('alice', 'f2', issue('alice', { status: 'resolved' })), 'DENY');
await expect('a report with 50 votes', fileIssue('alice', 'f3', issue('alice', { votes: 50 })), 'DENY');
await expect('a report with other voters', fileIssue('alice', 'f4', issue('alice', { voters: ['alice', 'bob'], votes: 2 })), 'DENY');
await expect('a report filed as somebody else', fileIssue('alice', 'f5', issue('bob')), 'DENY');
await expect('a report with a resolution', fileIssue('alice', 'f6', issue('alice', { resolution: 'fixed' })), 'DENY');
await expect('a report with an unknown field', fileIssue('alice', 'f7', issue('alice', { priority: 'urgent' })), 'DENY');
await expect('a report with an unknown type', fileIssue('alice', 'f8', issue('alice', { type: 'spam' })), 'DENY');
await expect('a report with an unknown category', fileIssue('alice', 'f9', issue('alice', { category: 'secrets' })), 'DENY');
await expect('a report whose reporter name is 101 characters', fileIssue('alice', 'f10', issue('alice', { reporterName: long(101) })), 'DENY');
await expect('a report whose title is 201 characters', fileIssue('alice', 'f11', issue('alice', { title: long(201) })), 'DENY');
await expect('a report linking an outside address', fileIssue('alice', 'f12', issue('alice', { screenshots: ['https://evil.example/issue-screenshots%2Ff12%2F0.png'] })), 'DENY');
await expect('a report linking another issue\'s screenshot', fileIssue('alice', 'f13', issue('alice', { screenshots: [shot('iss1')] })), 'DENY');
await expect('a report with a client clock', createAs('alice', 'issues/f14', { ...issue('alice'), createdAt: now, updatedAt: now }), 'DENY');
await expect('a report with an unknown diagnostics key', fileIssue('alice', 'f15', issue('alice', { diagnostics: { appVersion: 'x', evil: 1 } })), 'DENY');
await expect('a report with screenshots as a string', fileIssue('alice', 'f16', issue('alice', { screenshots: 'https://x' })), 'DENY');
await expect('signed out files a report', fileIssue(null, 'f17', issue('alice')), 'DENY');
await expect('anyone lists the tracker (listIssues)', listAs(null, '', 'issues', [], 'createdAt'), 'ALLOW');
await expect('the duplicate guard query (findMyIssueByTitle)', listAs('alice', '', 'issues', [['reporterUid', 'alice'], ['title', 'Builder freezes on step 3']]), 'ALLOW');

section('tracker issue updates');
await expect('a user upvotes (toggleVote)', updateAs('bob', 'issues/iss1', { votes: 2, voters: ['alice', 'bob'] }), 'ALLOW');
await expect('a user takes their vote back (toggleVote)', updateAs('bob', 'issues/iss1', { votes: 1, voters: ['alice'] }), 'ALLOW');
await expect('a user sets the Discord message id', updateAs('bob', 'issues/iss1', { discordMessageId: '123' }), 'DENY');
await expect('a user changes the status (updateIssueStatus)', updateAs('bob', 'issues/iss1', { status: 'resolved', resolution: null, resolvedInVersion: null }, { time: ['updatedAt'] }), 'DENY');
await expect('commenting bumps updatedAt to the server clock (addIssueComment)', updateAs('bob', 'issues/iss1', {}, { time: ['updatedAt'] }), 'ALLOW');
await expect('a user sets updatedAt to a chosen time', updateAs('bob', 'issues/iss1', { updatedAt: new Date('2099-01-01') }), 'DENY');
await expect('a user reopens a resolved issue (reopenIssue)', updateAs('bob', 'issues/issRes', { status: 'reported' }, { time: ['updatedAt'] }), 'ALLOW');
await expect('the site owner changes the status (updateIssueStatus)', updateAs('siteOwner', 'issues/iss1', { status: 'acknowledged', resolution: null, resolvedInVersion: null }, { time: ['updatedAt'] }), 'ALLOW');
await expect('the holder of the name "heroicfiend" changes the status', updateAs('mallory', 'issues/iss1', { status: 'closed', resolution: null, resolvedInVersion: null }, { time: ['updatedAt'] }), 'DENY');
await expect('the holder of the name "heroicfiend" deletes an issue', deleteAs('mallory', 'issues/issDel'), 'DENY');
await expect('the site owner deletes an issue (IssueDetailPage deleteIssue)', deleteAs('siteOwner', 'issues/issDel'), 'ALLOW');

// ── 3. Storage: screenshots and portraits ──────────────────────────────────────────────────
section('storage: issue screenshots (uploadScreenshot)');
await expect('a signed-in user uploads a screenshot for a new issue', uploadAs('alice', 'issue-screenshots/upIss/0.png'), 'ALLOW');
await expect('a comment screenshot (issueId/commentId/index)', uploadAs('bob', 'issue-screenshots/upIss/comment_1734100000000/0.jpg', { contentType: 'image/jpeg' }), 'ALLOW');
await expect('a webp screenshot', uploadAs('bob', 'issue-screenshots/upIss/comment_2/0.webp', { contentType: 'image/webp' }), 'ALLOW');
await expect('somebody else overwrites that screenshot', uploadAs('bob', 'issue-screenshots/upIss/0.png'), 'DENY');
await expect('the uploader overwrites their own screenshot', uploadAs('alice', 'issue-screenshots/upIss/0.png'), 'DENY');
await expect('somebody deletes a screenshot', storageDeleteAs('bob', 'issue-screenshots/upIss/0.png'), 'DENY');
await expect('the uploader deletes their screenshot', storageDeleteAs('alice', 'issue-screenshots/upIss/0.png'), 'DENY');
await expect('an SVG screenshot', uploadAs('alice', 'issue-screenshots/upIss/1.svg', { contentType: 'image/svg+xml' }), 'DENY');
await expect('an HTML file as a screenshot', uploadAs('alice', 'issue-screenshots/upIss/2.html', { contentType: 'text/html' }), 'DENY');
await expect('a screenshot of 5 MB or more', uploadAs('alice', 'issue-screenshots/upIss/3.png', { size: 5 * 1024 * 1024 }), 'DENY');
await expect('signed out uploads a screenshot', uploadAs(null, 'issue-screenshots/upIss/4.png'), 'DENY');
await expect('anyone opens a screenshot', downloadAnon('issue-screenshots/upIss/0.png'), 'ALLOW');

section('storage: portraits (saveCharacterPortrait, uploadMonsterPortrait) and map backgrounds');
await expect('the owner uploads a framed portrait (png)', uploadAs('alice', 'character-portraits/cPub/framed-abc.png'), 'ALLOW');
await expect('the owner uploads a source portrait (gif)', uploadAs('alice', 'character-portraits/cPub/source-abc.gif', { contentType: 'image/gif' }), 'ALLOW');
await expect('the owner uploads an SVG portrait', uploadAs('alice', 'character-portraits/cPub/framed-x.svg', { contentType: 'image/svg+xml' }), 'DENY');
await expect('somebody else uploads a portrait for that character', uploadAs('bob', 'character-portraits/cPub/framed-y.png'), 'DENY');
await expect('a monster portrait (webp) under one\'s own uid', uploadAs('bob', 'monster-portraits/bob/m1.webp', { contentType: 'image/webp' }), 'ALLOW');
await expect('an SVG monster portrait', uploadAs('bob', 'monster-portraits/bob/m2.svg', { contentType: 'image/svg+xml' }), 'DENY');
await expect('a monster portrait under somebody else\'s uid', uploadAs('bob', 'monster-portraits/alice/m3.png'), 'DENY');
await expect('a map background (jpeg) — rule unchanged', uploadAs('bob', 'map-backgrounds/bob/bg.jpg', { contentType: 'image/jpeg' }), 'ALLOW');

// ── 4. Crash and bug reports ───────────────────────────────────────────────────────────────
section('crash reports (main.ts reportError) and bug reports');
const crash = (over = {}) => ({
  type: 'auto', message: "Cannot read properties of undefined (reading 'x')", source: 'vue:render', stack: 'at x (a.js:1:1)',
  url: 'https://site.example/builder', userAgent: 'Mozilla/5.0', appVersion: '0.8.367', component: 'BuilderPage',
  uid: null, errorName: 'TypeError', route: '/builder', trail: ['/', '/builder'], sessionId: 'a1b2c3d4',
  viewport: '1280x720', screen: '1920x1080', dpr: 1.25, deviceClass: 'Desktop', online: true, connection: '4g', memMb: 120,
  ...over,
});
const fileCrash = (uid, id, data) => createAs(uid, `error_reports/${id}`, data, ['timestamp']);
await expect('a signed-out visitor\'s crash report', fileCrash(null, 'e1', crash()), 'ALLOW');
await expect('a signed-in crash report naming its own uid', fileCrash('bob', 'e2', crash({ uid: 'bob' })), 'ALLOW');
await expect('a crash report from early boot (no route, empty trail, no environment)', fileCrash(null, 'e3', (({ viewport, screen, dpr, deviceClass, online, connection, memMb, ...c }) => c)(crash({ route: null, trail: [] }))), 'ALLOW');
await expect('a crash report naming somebody else\'s uid', fileCrash('bob', 'e4', crash({ uid: 'alice' })), 'DENY');
await expect('a 1,001-character stack', fileCrash(null, 'e5', crash({ stack: long(1001) })), 'DENY');
await expect('a 501-character url', fileCrash(null, 'e6', crash({ url: long(501) })), 'DENY');
await expect('a 201-character user agent', fileCrash(null, 'e7', crash({ userAgent: long(201) })), 'DENY');
await expect('a 201-character source', fileCrash(null, 'e8', crash({ source: long(201) })), 'DENY');
await expect('a trail of 9 routes', fileCrash(null, 'e9', crash({ trail: Array(9).fill('/x') })), 'DENY');
await expect('a trail entry of 201 characters', fileCrash(null, 'e10', crash({ trail: ['/', long(201)] })), 'DENY');
await expect('a trail entry that is not text', fileCrash(null, 'e11', crash({ trail: [{ big: long(50) }] })), 'DENY');
await expect('a screen size of 41 characters', fileCrash(null, 'e12', crash({ screen: long(41) })), 'DENY');
await expect('a crash report with a client clock', createAs(null, 'error_reports/e13', { ...crash(), timestamp: now }), 'DENY');
await expect('a crash report with an unknown field', fileCrash(null, 'e14', crash({ screenshotDataUrl: 'data:image/png;base64,AAAA' })), 'DENY');
await expect('a report that is not an auto report', fileCrash(null, 'e15', crash({ type: 'manual' })), 'DENY');
await expect('a memory figure that is text', fileCrash(null, 'e16', crash({ memMb: long(30) })), 'DENY');
await expect('the site owner reads crash reports', listAs('siteOwner', '', 'error_reports', [], null), 'ALLOW');
await expect('the QA viewer reads crash reports', listAs('qa', '', 'error_reports', [], null), 'ALLOW');
await expect('a user reads crash reports', listAs('bob', '', 'error_reports', [], null), 'DENY');
await expect('the QA viewer deletes a crash report', deleteAs('qa', 'error_reports/e1'), 'DENY');
const bug = { description: 'The sheet will not open at all', screenshotDataUrl: null, url: 'https://site.example/', userAgent: 'UA', userId: null, status: 'new' };
await expect('the old bug report form (submitBugReport) — creation closed', createAs(null, 'bug_reports/b1', bug, ['createdAt']), 'DENY');
await seed('bug_reports/bOld', { ...bug, createdAt: now });
await expect('the site owner still reads old bug reports', getAs('siteOwner', 'bug_reports/bOld'), 'ALLOW');

// ── 5. Homebrew packs, ratings, endorsements ───────────────────────────────────────────────
section('homebrew pack documents (createHomebrewPack, updateHomebrewPack)');
const newPack = (uid, over = {}) => ({
  ownerUid: uid, ownerUsername: uid, name: 'My pack', description: '', visibility: 'private', sharedWith: [],
  tags: [], categories: [], entryCount: 0, subscriberCount: 0, ...over,
});
const makePack = (uid, id, data) => createAs(uid, `homebrewPacks/${id}`, data, ['createdAt', 'updatedAt']);
await expect('createHomebrewPack', makePack('carol', 'pk1', newPack('carol')), 'ALLOW');
await expect('a pack owned by somebody else', makePack('carol', 'pk2', newPack('alice')), 'DENY');
await expect('a new pack marked featured', makePack('carol', 'pk3', newPack('carol', { featured: true })), 'DENY');
await expect('a new pack with a 5-star average', makePack('carol', 'pk4', newPack('carol', { ratingAverage: 5, ratingCount: 40 })), 'DENY');
await expect('a new pack with 99 endorsements', makePack('carol', 'pk5', newPack('carol', { endorseCount: 99 })), 'DENY');
await expect('a new pack with 500 subscribers', makePack('carol', 'pk6', newPack('carol', { subscriberCount: 500 })), 'DENY');
await expect('signed out makes a pack', makePack(null, 'pk7', newPack('carol')), 'DENY');
await expect('the owner renames the pack (updateHomebrewPack)', updateAs('alice', 'homebrewPacks/pPub', { name: 'Renamed', description: 'd' }, { time: ['updatedAt'] }), 'ALLOW');
await expect('the owner refreshes counts and categories (_refreshPackCategories)', updateAs('alice', 'homebrewPacks/pPub', { categories: ['power'], entryCount: 3, hiddenEntryCount: 0 }), 'ALLOW');
await expect('the owner shares the pack (attachPackToCampaign)', updateAs('alice', 'homebrewPacks/pPriv', { sharedWith: ['bob', 'dave'] }), 'ALLOW');
await expect('the owner sets their own average', updateAs('alice', 'homebrewPacks/pPub', { ratingAverage: 5, ratingCount: 9 }), 'DENY');
await expect('the owner sets their own subscriber count', updateAs('alice', 'homebrewPacks/pPub', { subscriberCount: 1000 }), 'DENY');
await expect('the owner features their own pack', updateAs('alice', 'homebrewPacks/pPub', { featured: true }), 'DENY');
await expect('the owner hands the pack to somebody else', updateAs('alice', 'homebrewPacks/pPub', { ownerUid: 'bob' }), 'DENY');
await expect('the site owner features a pack (setPackFeatured)', updateAs('siteOwner', 'homebrewPacks/pPub', { featured: true }), 'ALLOW');
await expect('the holder of the name "heroicfiend" features a pack', updateAs('mallory', 'homebrewPacks/pUnl', { featured: true }), 'DENY');
await expect('a reader writes a pack\'s rating numbers (the old recalculatePackRating)', updateAs('bob', 'homebrewPacks/pPub', { ratingCount: 1, ratingAverage: 5 }), 'DENY');
await expect('a reader nudges the rating numbers by one', updateAs('bob', 'homebrewPacks/pPub', { ratingCount: 1, ratingAverage: 0.1 }), 'DENY');

section('pack ratings (ratePack: setDoc merge)');
const rating = (uid, over = {}) => ({ uid, username: uid, stars: 4, review: 'Ran it last week', ...over });
const rate = (uid, pack, data, who = uid) => mergeAs(uid, `homebrewPacks/${pack}/ratings/${who}`, data, ['createdAt', 'updatedAt']);
await expect('a reader rates a public pack', rate('bob', 'pPub', rating('bob')), 'ALLOW');
await expect('the reader changes their rating', rate('bob', 'pPub', rating('bob', { stars: 2, review: '' })), 'ALLOW');
await expect('a reader rates an unlisted pack', rate('carol', 'pUnl', rating('carol', { stars: 5 })), 'ALLOW');
await expect('a shared-with reader rates a private pack', rate('bob', 'pPriv', rating('bob')), 'ALLOW');
await expect('a reader the private pack is not shared with rates it', rate('mallory', 'pPriv', rating('mallory')), 'DENY');
await expect('the owner rates their own pack', rate('alice', 'pPub', rating('alice', { stars: 5 })), 'DENY');
await expect('six stars', rate('carol', 'pPub', rating('carol', { stars: 6 })), 'DENY');
await expect('no stars', rate('carol', 'pPub', rating('carol', { stars: 0 })), 'DENY');
await expect('half a star', rate('carol', 'pPub', rating('carol', { stars: 4.5 })), 'DENY');
await expect('stars as text', rate('carol', 'pPub', rating('carol', { stars: '5' })), 'DENY');
await expect('a rating with an unknown field', rate('carol', 'pPub', rating('carol', { weight: 100 })), 'DENY');
await expect('a 2,001-character review', rate('carol', 'pPub', rating('carol', { review: long(2001) })), 'DENY');
await expect('a rating in somebody else\'s name', rate('carol', 'pPub', rating('bob'), 'bob'), 'DENY');
await expect('a rating document whose uid field names somebody else', rate('carol', 'pPub', rating('bob'), 'carol'), 'DENY');
await expect('a rating with a client clock', mergeAs('carol', 'homebrewPacks/pPub/ratings/carol', { ...rating('carol'), createdAt: now, updatedAt: now }), 'DENY');
await expect('a rating of a pack that does not exist', rate('carol', 'pGone', rating('carol')), 'DENY');
await expect('anyone reads the reviews (listPackRatings)', listAs(null, 'homebrewPacks/pPub', 'ratings', [], 'createdAt'), 'ALLOW');
await expect('the reader removes their rating (removeRating)', deleteAs('bob', 'homebrewPacks/pPriv/ratings/bob'), 'ALLOW');

section('pack endorsements (endorsePack / unendorsePack: one batch)');
const endorseBatch = (uid, pack, by = 1) => commitAs(uid, [
  createW(`homebrewPacks/${pack}/endorsements/${uid}`, { uid, username: uid }, ['createdAt']),
  updateW(`homebrewPacks/${pack}`, {}, { transforms: [incr('endorseCount', by)] }),
]);
const unendorseBatch = (uid, pack, by = -1) => commitAs(uid, [
  { delete: DOC(`homebrewPacks/${pack}/endorsements/${uid}`) },
  updateW(`homebrewPacks/${pack}`, {}, { transforms: [incr('endorseCount', by)] }),
]);
await expect('a reader endorses (document and count in one batch)', endorseBatch('bob', 'pPub'), 'ALLOW');
await expect('the same reader endorses again', endorseBatch('bob', 'pPub'), 'DENY');
await expect('the count moves alone (the old nudgeEndorseCount)', updateAs('carol', 'homebrewPacks/pPub', {}, { transforms: [incr('endorseCount', 1)] }), 'DENY');
await expect('the count moves by five with one endorsement', endorseBatch('carol', 'pPub', 5), 'DENY');
await expect('an endorsement document without the count', createAs('carol', 'homebrewPacks/pPub/endorsements/carol', { uid: 'carol', username: 'carol' }, ['createdAt']), 'DENY');
await expect('an endorsement in somebody else\'s name', commitAs('carol', [
  createW('homebrewPacks/pPub/endorsements/mallory', { uid: 'mallory', username: 'mallory' }, ['createdAt']),
  updateW('homebrewPacks/pPub', {}, { transforms: [incr('endorseCount', 1)] }),
]), 'DENY');
await expect('an endorsement of a private pack not shared with the reader', endorseBatch('carol', 'pPriv'), 'DENY');
await expect('the count drops without an endorsement going', updateAs('carol', 'homebrewPacks/pPub', {}, { transforms: [incr('endorseCount', -1)] }), 'DENY');
await expect('the endorsement goes without the count', deleteAs('bob', 'homebrewPacks/pPub/endorsements/bob'), 'DENY');
await expect('the reader takes the endorsement back (one batch)', unendorseBatch('bob', 'pPub'), 'ALLOW');
const pubAfter = await peek('homebrewPacks/pPub');
check('the endorsement count is back to 0', pubAfter?.endorseCount?.integerValue === '0', JSON.stringify(pubAfter?.endorseCount));
// A pack whose count fell out of step before these rules: an endorsement is there, the count reads 0.
await seed('homebrewPacks/pPub/endorsements/carol', { uid: 'carol', username: 'carol' });
await expect('with the count at 0, taking one back cannot push the count below 0', unendorseBatch('carol', 'pPub'), 'DENY');
await expect('with the count at 0, somebody else cannot remove the endorsement', deleteAs('bob', 'homebrewPacks/pPub/endorsements/carol'), 'DENY');
await expect('with the count at 0, the reader takes theirs back and the count stays', deleteAs('carol', 'homebrewPacks/pPub/endorsements/carol'), 'ALLOW');
const pubFloor = await peek('homebrewPacks/pPub');
check('the endorsement count still reads 0', pubFloor?.endorseCount?.integerValue === '0', JSON.stringify(pubFloor?.endorseCount));

section('pack subscriptions (writeSubscription, unchanged)');
await expect('a reader subscribes (list, subscriber document and count in one batch)', commitAs('bob', [
  updateW('users/bob', { subscribedPackIds: ['pPub'] }),
  createW('homebrewPacks/pPub/subscribers/bob', { uid: 'bob' }, ['createdAt']),
  updateW('homebrewPacks/pPub', {}, { transforms: [incr('subscriberCount', 1)] }),
]), 'ALLOW');
await expect('the count moves alone', updateAs('carol', 'homebrewPacks/pPub', {}, { transforms: [incr('subscriberCount', 1)] }), 'DENY');

// ── 6. 'unlisted' is get, not list ─────────────────────────────────────────────────────────
section('characters: get vs list');
await expect('signed out opens an unlisted character by id (SheetPage loadCharacter)', getAs(null, 'characters/cUnl'), 'ALLOW');
await expect('signed out opens a public character by id', getAs(null, 'characters/cPub'), 'ALLOW');
await expect('a reader opens a character shared with them', getAs('bob', 'characters/cShared'), 'ALLOW');
await expect('a reader opens a private character', getAs('bob', 'characters/cPriv'), 'DENY');
await expect('a missing character answers not found (0.8.365 arm)', getAs('bob', 'characters/cNone'), 'NOTFOUND');
await expect('signed out lists the unlisted characters', listAs(null, '', 'characters', [['visibility', 'unlisted']]), 'DENY');
await expect('a signed-in user lists the unlisted characters', listAs('carol', '', 'characters', [['visibility', 'unlisted']]), 'DENY');
await expect('a signed-in user lists every character', listAs('carol', '', 'characters'), 'DENY');
await expect('a user lists somebody else\'s characters by owner', listAs('bob', '', 'characters', [['ownerUid', 'alice']]), 'DENY');
await expect('listPublicCharacters (visibility == public, newest first)', listAs(null, '', 'characters', [['visibility', 'public']], 'updatedAt'), 'ALLOW');
await expect('listPublicCharactersByUser (owner + public)', listAs(null, '', 'characters', [['ownerUid', 'alice'], ['visibility', 'public']], 'updatedAt'), 'ALLOW');
await expect('listCharacters (the owner\'s own, newest first)', listAs('alice', '', 'characters', [['ownerUid', 'alice']], 'updatedAt'), 'ALLOW');
await expect('the campaign pickers (ownerUid == own uid, firebaseCampaigns)', listAs('alice', '', 'characters', [['ownerUid', 'alice']]), 'ALLOW');
await expect('CommunityPage counts public characters', countAs(null, 'characters', [['visibility', 'public']]), 'ALLOW');
await expect('a count of unlisted characters', countAs(null, 'characters', [['visibility', 'unlisted']]), 'DENY');

section('homebrew packs: get vs list');
await expect('signed out opens an unlisted pack by id (getHomebrewPack)', getAs(null, 'homebrewPacks/pUnl'), 'ALLOW');
await expect('a shared-with reader opens a private pack', getAs('bob', 'homebrewPacks/pPriv'), 'ALLOW');
await expect('another reader opens that private pack', getAs('carol', 'homebrewPacks/pPriv'), 'DENY');
await expect('signed out lists the unlisted packs', listAs(null, '', 'homebrewPacks', [['visibility', 'unlisted']]), 'DENY');
await expect('a user lists somebody else\'s packs by owner', listAs('bob', '', 'homebrewPacks', [['ownerUid', 'alice']]), 'DENY');
await expect('listPublicPacks (recent)', listAs(null, '', 'homebrewPacks', [['visibility', 'public']], 'updatedAt'), 'ALLOW');
await expect('listPublicPacks (by subscribers)', listAs(null, '', 'homebrewPacks', [['visibility', 'public']], 'subscriberCount'), 'ALLOW');
await expect('listPublicPacksByUser', listAs(null, '', 'homebrewPacks', [['ownerUid', 'alice'], ['visibility', 'public']], 'updatedAt'), 'ALLOW');
await expect('listMyPacks (the owner\'s own)', listAs('alice', '', 'homebrewPacks', [['ownerUid', 'alice']]), 'ALLOW');
await expect('listFeaturedPacks (featured + public)', listAs(null, '', 'homebrewPacks', [['featured', true], ['visibility', 'public']]), 'ALLOW');
await expect('CommunityPage counts public packs', countAs(null, 'homebrewPacks', [['visibility', 'public']]), 'ALLOW');

section('collections: get vs list');
await expect('signed out opens an unlisted collection by id', getAs(null, 'collections/colUnl'), 'ALLOW');
await expect('a reader opens a private collection', getAs('bob', 'collections/colPriv'), 'DENY');
await expect('signed out lists the unlisted collections', listAs(null, '', 'collections', [['visibility', 'unlisted']]), 'DENY');
await expect('a user lists somebody else\'s collections', listAs('bob', '', 'collections', [['ownerUid', 'alice']]), 'DENY');
await expect('watchMyCollections (the owner\'s own)', listAs('alice', '', 'collections', [['ownerUid', 'alice']]), 'ALLOW');

// ── 7. Names ───────────────────────────────────────────────────────────────────────────────
section('names: users, publicProfiles, usernames');
await expect('first sign-in creates the profile with no name yet (createUserProfile)', createAs('newbie', 'users/newbie', profile('', { displayName: 'New Person' }), []), 'ALLOW');
await expect('claimUsername: claim and profile in one transaction', commitAs('newbie', [
  createW('usernames/newname', { uid: 'newbie' }),
  updateW('users/newbie', { username: 'NewName', displayName: 'NewName' }),
]), 'ALLOW');
await expect('claimUsername again for a name already held (profile only)', updateAs('newbie', 'users/newbie', { username: 'newname', displayName: 'newname' }), 'ALLOW');
await expect('a profile takes somebody else\'s claimed name', updateAs('carol', 'users/carol', { username: 'bob', displayName: 'bob' }), 'DENY');
await expect('a profile takes a name nobody claimed', updateAs('carol', 'users/carol', { username: 'ghost' }), 'DENY');
await expect('a profile created with somebody else\'s name', createAs('dave', 'users/dave', profile('alice')), 'DENY');
await expect('an unclaimed old name stays for other edits (acceptContentPolicy)', updateAs('legacy', 'users/legacy', { acceptedPolicyVersion: 'v2' }, { time: ['acceptedPolicyAt'] }), 'ALLOW');
await expect('a user edits their bio (updateUserProfile)', updateAs('alice', 'users/alice', { bio: 'Hello' }), 'ALLOW');
await expect('a user reads somebody else\'s profile', getAs('bob', 'users/alice'), 'DENY');
await expect('the public mirror with the claimed name (updateUserProfile)', mergeAs('alice', 'publicProfiles/alice', { username: 'alice', displayName: 'alice', bio: 'Hello', publicProfile: true, createdAt: now }, ['updatedAt']), 'ALLOW');
await expect('the public mirror with display-cased claimed name', mergeAs('newbie', 'publicProfiles/newbie', { username: 'NewName', displayName: 'NewName', bio: '', publicProfile: false, createdAt: now }, ['updatedAt']), 'ALLOW');
await expect('the public mirror showing somebody else\'s name', mergeAs('carol', 'publicProfiles/carol', { username: 'bob', displayName: 'bob', bio: '', publicProfile: true, createdAt: now }, ['updatedAt']), 'DENY');
await expect('the public mirror renamed to somebody else\'s name', mergeAs('alice', 'publicProfiles/alice', { username: 'bob' }, ['updatedAt']), 'DENY');
await expect('the public mirror with no name yet', mergeAs('carol', 'publicProfiles/carol', { username: null, displayName: 'Carol', bio: '', publicProfile: false, createdAt: now }, ['updatedAt']), 'ALLOW');
await expect('an old unclaimed name kept on a bio edit', mergeAs('legacy', 'publicProfiles/legacy', { username: 'OldName', displayName: 'OldName', bio: 'hi', publicProfile: true, createdAt: now }, ['updatedAt']), 'ALLOW');
await expect('anyone looks up one name (isUsernameTaken / getUserByUsername)', getAs(null, 'usernames/alice'), 'ALLOW');
await expect('anyone lists every name', listAs(null, '', 'usernames'), 'DENY');
await expect('a signed-in user lists every name', listAs('bob', '', 'usernames'), 'DENY');
await expect('a claim for somebody else', createAs('carol', 'usernames/carolsname', { uid: 'bob' }), 'DENY');
await expect('a claim with an extra field', createAs('carol', 'usernames/carolsname', { uid: 'carol', admin: true }), 'DENY');
await expect('a claim that is not lowercased', createAs('carol', 'usernames/CarolsName', { uid: 'carol' }), 'DENY');
await expect('a claim of 21 characters', createAs('carol', `usernames/${'c'.repeat(21)}`, { uid: 'carol' }), 'DENY');
await expect('a claim of a name already held (tx.set over it)', commitAs('carol', [setW('usernames/alice', { uid: 'carol' })]), 'DENY');
await expect('a well-formed claim (UsernameModal)', createAs('carol', 'usernames/carol_2', { uid: 'carol' }), 'ALLOW');

// ── 8. Site owner from meta/site ───────────────────────────────────────────────────────────
section('site owner and QA viewer (meta/site)');
await expect('anyone reads meta/site', getAs(null, 'meta/site'), 'ALLOW');
await expect('a user writes meta/site', mergeAs('siteOwner', 'meta/site', { ownerUid: 'siteOwner' }), 'DENY');
await expect('mallory makes herself owner', mergeAs('mallory', 'meta/site', { ownerUid: 'mallory' }), 'DENY');
await expect('the site owner reads the report queue', listAs('siteOwner', '', 'reports'), 'ALLOW');
await expect('the QA viewer reads the report queue', listAs('qa', '', 'reports'), 'ALLOW');
await expect('the holder of the name "heroicfiend" reads the report queue', listAs('mallory', '', 'reports'), 'DENY');

// ── 9. The rest of the user-content sweep ──────────────────────────────────────────────────
section('content reports (submitContentReport) and the closed community collections');
const report = (uid, over = {}) => ({
  reporterUid: uid, reporterUsername: uid, targetType: 'pack', targetId: 'pPub', parentId: null,
  reason: 'spam', description: 'Reported pack: p-public', contentUrl: null, status: 'new', ...over,
});
await expect('a user reports a pack (ReportModal / reportPack)', createAs('bob', 'reports/r1', report('bob'), ['createdAt']), 'ALLOW');
await expect('a message report (reportMessage)', createAs('bob', 'reports/r2', report('bob', { targetType: 'message', targetId: 'm1', parentId: 'c1/t1', reason: 'harassment', description: 'not ok' }), ['createdAt']), 'ALLOW');
await expect('a report filed as already resolved', createAs('bob', 'reports/r3', report('bob', { status: 'resolved' }), ['createdAt']), 'DENY');
await expect('a report with an unknown field', createAs('bob', 'reports/r4', report('bob', { priority: 1 }), ['createdAt']), 'DENY');
await expect('a report with a 2,001-character reason', createAs('bob', 'reports/r5', report('bob', { reason: long(2001) }), ['createdAt']), 'DENY');
await expect('a report filed as somebody else', createAs('bob', 'reports/r6', report('alice'), ['createdAt']), 'DENY');
await expect('a community comment (no page writes these)', createAs('bob', 'communityComments/pack:pPub/comments/x1', { uid: 'bob', username: 'bob', contentType: 'pack', contentId: 'pPub', text: 'hi' }, ['createdAt', 'updatedAt']), 'DENY');
await expect('a community like', createAs('bob', 'communityLikes/pack:pPub:bob', { uid: 'bob', contentType: 'pack', contentId: 'pPub' }, ['createdAt']), 'DENY');
await expect('a community count', createAs('bob', 'communityStats/pack:pPub', { likeCount: 1, commentCount: 0 }), 'DENY');
await seed('communityLikes/pack:pPub:bob', { uid: 'bob' });
await expect('a user removes their own old like', deleteAs('bob', 'communityLikes/pack:pPub:bob'), 'ALLOW');

// ── 10. scripts/set-site-identity.mjs against this emulator ────────────────────────────────
section('scripts/set-site-identity.mjs');
const runScript = (args) => spawnSync(process.execPath, ['scripts/set-site-identity.mjs', '--project', PROJECT, ...args], {
  encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: FS_HOST },
});
const r1 = runScript([]);
check('it prints the current document', r1.status === 0 && /"ownerUid": "siteOwner"/.test(r1.stdout), r1.stderr.slice(0, 300));
const r2 = runScript(['--owner', 'newOwner', '--qa', 'qa2']);
const afterDry = await peek('meta/site');
check('without --write it writes nothing', r2.status === 0 && /Dry run/.test(r2.stdout) && afterDry?.ownerUid?.stringValue === 'siteOwner', r2.stderr.slice(0, 300));
const r3 = runScript(['--owner', '', '--write']);
check('it refuses an empty ownerUid', r3.status !== 0 && /REFUSED/.test(r3.stderr) && (await peek('meta/site'))?.ownerUid?.stringValue === 'siteOwner', `${r3.status} ${r3.stderr.slice(0, 300)}`);
const r4 = runScript(['--owner', '@siteowner', '--qa', 'qa2', '--write']);
const afterWrite = await peek('meta/site');
const qaList = (afterWrite?.qaViewerUids?.arrayValue?.values ?? []).map((v) => v.stringValue);
check('with --write it writes (owner resolved from @username, QA list added to)', r4.status === 0
  && afterWrite?.ownerUid?.stringValue === 'siteOwner' && qaList.includes('qa') && qaList.includes('qa2'), `${r4.status} ${r4.stderr.slice(0, 300)} ${JSON.stringify(qaList)}`);

// ── 11. No meta/site: nobody is the owner ─────────────────────────────────────────────────
section('meta/site missing: fail closed');
await unseed('meta/site');
await expect('the former owner reads the report queue', listAs('siteOwner', '', 'reports'), 'DENY');
await expect('the former QA viewer reads crash reports', listAs('qa', '', 'error_reports', [], null), 'DENY');
await expect('the former owner comments with the DEV badge', addComment('siteOwner', 'k30', comment('siteOwner', { isAdmin: true })), 'DENY');
await expect('ordinary comments still work', addComment('bob', 'k31', comment('bob')), 'ALLOW');
await expect('crash reports still file', fileCrash(null, 'e30', crash()), 'ALLOW');

console.log(bad === 0 ? `\nALL SITE RULES CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
