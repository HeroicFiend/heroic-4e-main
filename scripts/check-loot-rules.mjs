/**
 * Emulator matrix for the campaign loot pool rules (0.8.366, AsHNh5sLBhpoA2pHPuxB) — firestore.rules,
 * `match /campaigns/{campaignId}/loot/{lootId}`. Same harness as check-gift-rules.mjs.
 *
 * Run it (boots its own Firestore emulator on private ports, runs the matrix inside, cleans up):
 *   node scripts/check-loot-rules.mjs
 * Every case prints `ok` or `FAIL`; exit 0 = ALL LOOT RULES CHECKS PASS.
 *
 * The cast (campaign c1, claiming on; c2, the owner switched claiming off): dm (owner) · codm (co-DM) · p1 p2
 * (players; p1 owns ch1, p2 owns ch2) · spec (spectator) · kicked (member row left, out of memberUids) · outsider.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';

const PROJECT = 'demo-loot-rules';
const FS_PORT = 8193;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    hub: { host: '127.0.0.1', port: 4423 },
    logging: { host: '127.0.0.1', port: 4523 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.lootrules.json';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // emulators:exec can leave the Firestore JVM running on this Windows box — stop this check's own, before and after.
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  const r = spawnSync(
    `firebase emulators:exec --only firestore --project ${PROJECT} --config ${tmp} "node scripts/check-loot-rules.mjs"`,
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
async function listAs(uid, parent, collectionId, filter) {
  const structuredQuery = { from: [{ collectionId }], limit: 50 };
  if (filter) {
    const [fieldPath, op, value] = filter;
    structuredQuery.where = { fieldFilter: { field: { fieldPath }, op, value: enc(value) } };
  }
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
const campaign = (settings = {}) => ({
  dmUid: 'dm', dmUsername: 'DM', name: 'c1', description: '', inviteCode: 'C1',
  memberUids: ['dm', 'codm', 'p1', 'p2', 'spec'], settings, updatedAt: now,
});
await seed('campaigns/c1', campaign());
await seed('campaigns/c2', { ...campaign({ lootClaimsOff: true }), inviteCode: 'C2' });
const ROWS = {
  dm: { role: 'dm', characterIds: ['npc1'] }, codm: { role: 'co-dm', characterIds: [] },
  p1: { role: 'player', characterIds: ['ch1'] }, p2: { role: 'player', characterIds: ['ch2'] },
  spec: { role: 'spectator', characterIds: [] }, kicked: { role: 'player', characterIds: ['chK'] },
};
for (const c of ['c1', 'c2']) for (const [uid, row] of Object.entries(ROWS)) await seed(`campaigns/${c}/members/${uid}`, { username: uid, ...row });

const item = (over = {}) => ({
  kind: 'item', name: 'Amulet of Life +1', value: 1000, entryId: 'e1', internalId: 'i1', level: 5, rarity: 'Uncommon',
  note: null, wishOf: 'p1', status: 'pool', addedBy: 'dm', ...over,
});
const money = (over = {}) => ({ kind: 'money', name: 'two 100 gp gems + 80 gp', value: 280, status: 'pool', addedBy: 'dm', ...over });
for (const c of ['c1', 'c2']) {
  await seed(`campaigns/${c}/loot/a`, { ...item(), createdAt: now });
  await seed(`campaigns/${c}/loot/b`, { ...item(), createdAt: now });
  await seed(`campaigns/${c}/loot/m`, { ...money(), createdAt: now });
  await seed(`campaigns/${c}/loot/m2`, { ...money(), createdAt: now });
}
await seed('campaigns/c1/loot/taken', { ...item({ status: 'claimed', claimedBy: 'p2', claimedCharId: 'ch2', claimedCharName: 'Bo' }), createdAt: now });
await seed('campaigns/c1/loot/mine', { ...item({ status: 'claimed', claimedBy: 'p1', claimedCharId: 'ch1', claimedCharName: 'Ari' }), createdAt: now });

// ── Read ─────────────────────────────────────────────────────────────────────────────────
section('read');
for (const uid of ['dm', 'codm', 'p1', 'spec']) await expect(`${uid} lists the pool`, listAs(uid, 'campaigns/c1', 'loot'), 'ALLOW');
await expect('outsider lists the pool', listAs('outsider', 'campaigns/c1', 'loot'), 'DENY');
await expect('kicked player (row left) reads a row', getAs('kicked', 'campaigns/c1/loot/a'), 'DENY');

// ── Create ───────────────────────────────────────────────────────────────────────────────
section('create (the DM team adds)');
const create = (uid, id, data) => createAs(uid, `campaigns/c1/loot/${id}`, data, ['createdAt']);
await expect('DM adds an item', create('dm', 'n1', item()), 'ALLOW');
await expect('co-DM adds money', create('codm', 'n2', money({ addedBy: 'codm' })), 'ALLOW');
await expect('a player adds', create('p1', 'n3', item({ addedBy: 'p1' })), 'DENY');
await expect('DM adds as someone else', create('dm', 'n4', item({ addedBy: 'codm' })), 'DENY');
await expect('DM adds already claimed', create('dm', 'n5', item({ status: 'claimed' })), 'DENY');
await expect('DM adds with an unknown field', create('dm', 'n6', { ...item(), sneaky: 1 }), 'DENY');
await expect('DM adds a negative value', create('dm', 'n7', money({ value: -5 })), 'DENY');
await expect('DM adds without the server clock', createAs('dm', 'campaigns/c1/loot/n8', { ...item(), createdAt: now }), 'DENY');

// ── Claim ────────────────────────────────────────────────────────────────────────────────
section('claim (a member, for their own character)');
const claim = (uid, path, charId, over = {}) => updateAs(uid, path,
  { status: 'claimed', claimedBy: uid, claimedCharId: charId, claimedCharName: 'Ari', ...over },
  { time: ['claimedAt'], mask: ['status', 'claimedBy', 'claimedCharId', 'claimedCharName', ...Object.keys(over)] });
await expect('player claims for a character not on their row', claim('p1', 'campaigns/c1/loot/a', 'ch2'), 'DENY');
await expect('player claims as someone else', claim('p1', 'campaigns/c1/loot/a', 'ch1', { claimedBy: 'p2' }), 'DENY');
await expect('player claims and changes the value', claim('p1', 'campaigns/c1/loot/a', 'ch1', { value: 1 }), 'DENY');
await expect('player claims without the server clock', updateAs('p1', 'campaigns/c1/loot/a',
  { status: 'claimed', claimedBy: 'p1', claimedCharId: 'ch1', claimedCharName: 'Ari', claimedAt: now }), 'DENY');
await expect('spectator claims (no character)', claim('spec', 'campaigns/c1/loot/a', 'ch1'), 'DENY');
await expect('player claims an item in the pool for their character', claim('p1', 'campaigns/c1/loot/a', 'ch1'), 'ALLOW');
await expect('…a second player claims the same item', claim('p2', 'campaigns/c1/loot/a', 'ch2'), 'DENY');
await expect('player claims an item someone already has', claim('p1', 'campaigns/c1/loot/taken', 'ch1'), 'DENY');
await expect('player claims while the DM has claiming off', claim('p1', 'campaigns/c2/loot/a', 'ch1'), 'DENY');
await expect('kicked player claims', claim('kicked', 'campaigns/c1/loot/b', 'chK'), 'DENY');
// 0.8.367 (lane L): a member claims a money row onto their own character's coin purse.
await expect('player claims money while the DM has claiming off', claim('p1', 'campaigns/c2/loot/m', 'ch1'), 'DENY');
await expect('player claims money for a character not on their row', claim('p1', 'campaigns/c1/loot/m', 'ch2'), 'DENY');
await expect('player claims a money row in the pool for their character', claim('p1', 'campaigns/c1/loot/m', 'ch1'), 'ALLOW');
await expect('…a second player claims the same money', claim('p2', 'campaigns/c1/loot/m', 'ch2'), 'DENY');

section('landed (the claimer, once on the sheet)');
await expect('claimer marks landed', updateAs('p1', 'campaigns/c1/loot/mine', { landed: true }), 'ALLOW');
await expect('the other claimer marks their own row landed', updateAs('p2', 'campaigns/c1/loot/taken', { landed: true }), 'ALLOW');
await expect('a player marks a row they did not claim', updateAs('p1', 'campaigns/c1/loot/taken', { landed: true }), 'DENY');
await expect('claimer puts it back in the pool', updateAs('p1', 'campaigns/c1/loot/mine', { status: 'pool' }), 'DENY');

// ── 0.8.367 (lane L): counted money rows; a member claims PART of one ────────────────────
section('counted money rows and part-claims');
await expect('DM adds 300 sp as a counted row', create('dm', 'k1', money({ name: 'sp', value: 0.1, count: 300, unit: 'sp' })), 'ALLOW');
await expect('DM adds a row with a fractional count', create('dm', 'k2', money({ count: 2.5, unit: 'gem' })), 'DENY');
await expect('DM adds a row with an unknown unit', create('dm', 'k3', money({ count: 2, unit: 'pearl' })), 'DENY');
await expect('DM adds a row with count 0', create('dm', 'k4', money({ count: 0, unit: 'gem' })), 'DENY');
const gems = { kind: 'money', name: 'gem', value: 100, count: 5, unit: 'gem', status: 'pool', addedBy: 'dm' };
for (const id of ['g1', 'g2', 'g3']) await seed(`campaigns/c1/loot/${id}`, { ...gems, createdAt: now });
await seed('campaigns/c2/loot/g1', { ...gems, createdAt: now });
const part = (uid, c, src, partId, n, rest, over = {}, restOver = {}) => commitAs(uid, [
  { update: { name: DOC(`campaigns/${c}/loot/${src}`), fields: fieldsOf({ count: rest, lastSplit: partId, ...restOver }) },
    updateMask: { fieldPaths: ['count', 'lastSplit', ...Object.keys(restOver)] }, currentDocument: { exists: true } },
  { update: { name: DOC(`campaigns/${c}/loot/${partId}`), fields: fieldsOf({
      kind: 'money', name: 'gem', value: 100, count: n, unit: 'gem', status: 'claimed', addedBy: 'dm',
      claimedBy: uid, claimedCharId: uid === 'p2' ? 'ch2' : 'ch1', claimedCharName: 'Ari', splitFrom: src, ...over }) },
    currentDocument: { exists: false }, updateTransforms: [serverTime('createdAt'), serverTime('claimedAt')] },
]);
await expect('player claims 2 of 5 gems (the rest stays in the pool)', part('p1', 'c1', 'g1', 'g1p', 2, 3), 'ALLOW');
await expect('…another player claims 1 of the 3 left', part('p2', 'c1', 'g1', 'g1q', 1, 2), 'ALLOW');
await expect('player claims 2 but takes 3 from the pool', part('p1', 'c1', 'g2', 'g2p', 2, 2), 'DENY');
await expect('player claims a part worth more each', part('p1', 'c1', 'g2', 'g2p', 2, 3, { value: 1000 }), 'DENY');
await expect('player claims a part for a character not on their row', part('p1', 'c1', 'g2', 'g2p', 2, 3, { claimedCharId: 'ch2' }), 'DENY');
await expect('player claims a part while claiming is off', part('p1', 'c2', 'g1', 'g1p', 2, 3), 'DENY');
await expect('player writes only the part (the pool row untouched)', createAs('p1', 'campaigns/c1/loot/g2x', {
  kind: 'money', name: 'gem', value: 100, count: 2, unit: 'gem', status: 'claimed', addedBy: 'dm',
  claimedBy: 'p1', claimedCharId: 'ch1', claimedCharName: 'Ari', splitFrom: 'g2' }, ['createdAt', 'claimedAt']), 'DENY');
await expect('player lowers the pool row only', updateAs('p1', 'campaigns/c1/loot/g2', { count: 1, lastSplit: 'nothing' }), 'DENY');
await expect('player lowers the pool row again against an old part', updateAs('p1', 'campaigns/c1/loot/g1', { count: 1 }), 'DENY');
await expect('DM splits a counted row', updateAs('dm', 'campaigns/c1/loot/g3', { count: 4 }), 'ALLOW');

// ── 0.8.367 (lane L): homebrew items carry an item gift's payload ───────────────────────
section('homebrew items in the pool');
const brew = (over = {}) => item({ name: 'Blade of Secrets', entryId: null, internalId: null,
  itemRef: { packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' },
  itemFields: { category: 'item', magicItemType: 'Weapon', itemSlot: null, rarity: 'Rare', level: 5, goldCost: 1000, fields: {}, description: '' },
  itemSnapshot: { entries: [{ internalId: 'homebrew:pk:e1', name: 'Blade of Secrets' }], packName: 'Secrets' }, ...over });
await expect('DM adds a homebrew item with its gift payload', create('dm', 'h1', brew()), 'ALLOW');
await expect('DM adds a homebrew item without its snapshot', create('dm', 'h2', (({ itemSnapshot, ...b }) => b)(brew())), 'DENY');
await expect('DM adds money carrying an item payload', create('dm', 'h3', brew({ kind: 'money' })), 'DENY');
await expect('a player claims the homebrew item for their character', claim('p1', 'campaigns/c1/loot/h1', 'ch1'), 'ALLOW');

// ── DM changes, sale, delete ─────────────────────────────────────────────────────────────
section('the DM team changes, sells and deletes');
await expect('DM marks a row given', updateAs('dm', 'campaigns/c1/loot/b', { status: 'given', claimedBy: 'p2', claimedCharId: 'ch2', claimedCharName: 'Bo' }), 'ALLOW');
await expect('co-DM puts a claimed row back', updateAs('codm', 'campaigns/c1/loot/taken', { status: 'pool', claimedBy: null, claimedCharId: null, claimedCharName: null, landed: false }), 'ALLOW');
await expect('DM sells a row', updateAs('dm', 'campaigns/c1/loot/m2', { status: 'sold', soldFor: 280 }, { time: ['soldAt'] }), 'ALLOW');
await expect('DM sets an unknown status', updateAs('dm', 'campaigns/c1/loot/m2', { status: 'lost' }), 'DENY');
await expect('DM moves addedBy', updateAs('dm', 'campaigns/c1/loot/m2', { addedBy: 'p1' }), 'DENY');
await expect('player sells a row', updateAs('p1', 'campaigns/c1/loot/b', { status: 'sold', soldFor: 1 }), 'DENY');
await expect('player deletes a row', deleteAs('p1', 'campaigns/c2/loot/b'), 'DENY');
await expect('DM deletes a row', deleteAs('dm', 'campaigns/c2/loot/b'), 'ALLOW');
await expect('co-DM deletes a row', deleteAs('codm', 'campaigns/c2/loot/m'), 'ALLOW');

console.log(bad === 0 ? `\nALL LOOT RULES CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
