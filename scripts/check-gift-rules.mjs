/**
 * Emulator matrix for the campaign item-gift rules (0.8.349, NdH8swQOtLS0NNu8FLss) — firestore.rules,
 * `match /campaigns/{campaignId}/gifts/{giftId}`. Same shape as check-messaging-rules.mjs.
 *
 * Run it (boots its own Firestore emulator on private ports, runs the matrix inside, cleans up):
 *   node scripts/check-gift-rules.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the matrix.
 *
 * It seeds through the emulator's `Bearer owner` bypass, then reads and writes as ordinary users over the REST API,
 * so it exercises the rule text itself. Every case prints `ok` or `FAIL`; exit 0 = ALL GIFT RULES CHECKS PASS.
 *
 * 0.8.351 (H-GIFT2): also the homebrew visibility lock — `homebrewPacks/{pack}/entries` refuses a DM-only entry
 * (`visibility: 'dm'`) to everyone but the owner and the holders of a `hiddenReaders/{uid}` document, a non-owner's
 * list must filter `visibility == 'players'`, and only the owner writes reader documents.
 *
 * The cast (campaign c1): dm (owner) · codm (co-DM) · p1 p2 (players; p1 owns char ch1, p2 owns ch2) · spec
 * (spectator) · kicked (has a member row but is out of memberUids) · outsider (never a member).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';

const PROJECT = 'demo-gift-rules';
const FS_PORT = 8191;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    hub: { host: '127.0.0.1', port: 4421 },
    logging: { host: '127.0.0.1', port: 4521 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.giftrules.json';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // emulators:exec can leave the Firestore JVM running on this Windows box — stop this check's own, before and after.
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  const r = spawnSync(
    `firebase emulators:exec --only firestore --project ${PROJECT} --config ${tmp} "node scripts/check-gift-rules.mjs"`,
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
await seed('campaigns/c1', {
  dmUid: 'dm', dmUsername: 'DM', name: 'c1', description: '', inviteCode: 'C1',
  memberUids: ['dm', 'codm', 'p1', 'p2', 'spec'], settings: {}, updatedAt: now,
});
const ROWS = {
  dm: { role: 'dm', characterIds: ['npc1'] }, codm: { role: 'co-dm', characterIds: [] },
  p1: { role: 'player', characterIds: ['ch1'] }, p2: { role: 'player', characterIds: ['ch2'] },
  spec: { role: 'spectator', characterIds: [] }, kicked: { role: 'player', characterIds: ['chK'] },
};
for (const [uid, row] of Object.entries(ROWS)) await seed(`campaigns/c1/members/${uid}`, { username: uid, ...row });

const gift = (over = {}) => ({
  itemRef: { packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' },
  itemName: 'Blade of Secrets',
  itemFields: { category: 'item', magicItemType: 'Weapon', itemSlot: null, rarity: 'Rare', level: 5, goldCost: 1000, fields: { Property: 'x' }, description: '' },
  itemSnapshot: { entries: [{ internalId: 'homebrew:pk:e1', name: 'Blade of Secrets', rules: [] }], packName: 'Secrets' },
  toUid: 'p1', toCharId: 'ch1', toCharName: 'Ari', fromUid: 'dm', fromName: 'DM', note: null, status: 'offered',
  ...over,
});
const seeded = (over = {}) => ({ ...gift(over), createdAt: now });
await seed('campaigns/c1/gifts/gOffered', seeded());
await seed('campaigns/c1/gifts/gOffered2', seeded());
await seed('campaigns/c1/gifts/gOffered3', seeded());
await seed('campaigns/c1/gifts/gAccepted', seeded({ status: 'accepted', respondedAt: now }));
await seed('campaigns/c1/gifts/gForP2', seeded({ toUid: 'p2', toCharId: 'ch2', toCharName: 'Bo' }));
await seed('campaigns/c1/gifts/gForKicked', seeded({ toUid: 'kicked', toCharId: 'chK', toCharName: 'Kay' }));

// ── Create ───────────────────────────────────────────────────────────────────────────────
section('create (offer)');
const create = (uid, id, data) => createAs(uid, `campaigns/c1/gifts/${id}`, data, ['createdAt']);
await expect('DM offers an item to a player\'s character', create('dm', 'n1', gift()), 'ALLOW');
await expect('co-DM offers (as themselves)', create('codm', 'n2', gift({ fromUid: 'codm', fromName: 'Co' })), 'ALLOW');
await expect('DM offers to their own NPC on their row', create('dm', 'n3', gift({ toUid: 'dm', toCharId: 'npc1', toCharName: 'NPC' })), 'ALLOW');
await expect('a player offers', create('p1', 'n4', gift({ fromUid: 'p1', toUid: 'p2', toCharId: 'ch2' })), 'DENY');
await expect('a spectator offers', create('spec', 'n5', gift({ fromUid: 'spec' })), 'DENY');
await expect('an outsider offers', create('outsider', 'n6', gift({ fromUid: 'outsider' })), 'DENY');
await expect('DM offers as somebody else (fromUid)', create('dm', 'n7', gift({ fromUid: 'codm' })), 'DENY');
await expect('DM offers already accepted', create('dm', 'n8', gift({ status: 'accepted' })), 'DENY');
await expect('DM offers to a non-member', create('dm', 'n9', gift({ toUid: 'outsider', toCharId: 'chX' })), 'DENY');
await expect('DM offers to a kicked player (row left, not in memberUids)', create('dm', 'n10', gift({ toUid: 'kicked', toCharId: 'chK' })), 'DENY');
await expect('DM offers a character not on the recipient\'s row', create('dm', 'n11', gift({ toCharId: 'ch2' })), 'DENY');
await expect('DM offers with an unknown field', create('dm', 'n12', { ...gift(), sneaky: true }), 'DENY');
await expect('DM offers without the server clock', createAs('dm', 'campaigns/c1/gifts/n13', { ...gift(), createdAt: now }), 'DENY');
await expect('DM offers without a recipient character', create('dm', 'n14', (({ toCharId, ...g }) => g)(gift())), 'DENY');

// ── Read ─────────────────────────────────────────────────────────────────────────────────
section('read');
await expect('DM reads a gift', getAs('dm', 'campaigns/c1/gifts/gOffered'), 'ALLOW');
await expect('co-DM reads a gift', getAs('codm', 'campaigns/c1/gifts/gOffered'), 'ALLOW');
await expect('recipient reads their gift', getAs('p1', 'campaigns/c1/gifts/gOffered'), 'ALLOW');
await expect('another player reads it', getAs('p2', 'campaigns/c1/gifts/gOffered'), 'DENY');
await expect('spectator reads it', getAs('spec', 'campaigns/c1/gifts/gOffered'), 'DENY');
await expect('outsider reads it', getAs('outsider', 'campaigns/c1/gifts/gOffered'), 'DENY');
await expect('kicked recipient reads their old gift', getAs('kicked', 'campaigns/c1/gifts/gForKicked'), 'DENY');
await expect('DM lists the campaign\'s gifts', listAs('dm', 'campaigns/c1', 'gifts'), 'ALLOW');
await expect('co-DM lists the campaign\'s gifts', listAs('codm', 'campaigns/c1', 'gifts'), 'ALLOW');
await expect('recipient lists toUid == self', listAs('p1', 'campaigns/c1', 'gifts', ['toUid', 'EQUAL', 'p1']), 'ALLOW');
await expect('player lists every gift (unconstrained)', listAs('p1', 'campaigns/c1', 'gifts'), 'DENY');
await expect('player lists someone else\'s (toUid == p2)', listAs('p1', 'campaigns/c1', 'gifts', ['toUid', 'EQUAL', 'p2']), 'DENY');

// ── Answer ───────────────────────────────────────────────────────────────────────────────
section('update (accept / decline)');
const answer = (uid, id, status) => updateAs(uid, `campaigns/c1/gifts/${id}`, { status }, { time: ['respondedAt'] });
await expect('another player accepts p1\'s gift', answer('p2', 'gOffered', 'accepted'), 'DENY');
await expect('DM accepts on the player\'s behalf', answer('dm', 'gOffered', 'accepted'), 'DENY');
await expect('recipient sets an unknown status', answer('p1', 'gOffered', 'kept'), 'DENY');
await expect('recipient answers without the server clock',
  updateAs('p1', 'campaigns/c1/gifts/gOffered', { status: 'accepted', respondedAt: now }), 'DENY');
await expect('recipient accepts and rewrites the item',
  updateAs('p1', 'campaigns/c1/gifts/gOffered', { status: 'accepted', itemName: 'Better Blade' }, { time: ['respondedAt'] }), 'DENY');
await expect('recipient readdresses it', updateAs('p1', 'campaigns/c1/gifts/gOffered', { status: 'accepted', toCharId: 'chZ' }, { time: ['respondedAt'] }), 'DENY');
await expect('recipient accepts', answer('p1', 'gOffered', 'accepted'), 'ALLOW');
await expect('recipient answers again (accepted → declined)', answer('p1', 'gOffered', 'declined'), 'DENY');
await expect('recipient declines a fresh offer', answer('p1', 'gOffered2', 'declined'), 'ALLOW');
await expect('recipient re-opens a declined one', answer('p1', 'gOffered2', 'offered'), 'DENY');
await expect('recipient re-accepts an accepted one', answer('p1', 'gAccepted', 'accepted'), 'DENY');
await expect('kicked recipient accepts', answer('kicked', 'gForKicked', 'accepted'), 'DENY');

// ── Delete ───────────────────────────────────────────────────────────────────────────────
section('delete (take back / clear)');
await expect('recipient deletes their gift', deleteAs('p1', 'campaigns/c1/gifts/gOffered3'), 'DENY');
await expect('another player deletes it', deleteAs('p2', 'campaigns/c1/gifts/gOffered3'), 'DENY');
await expect('co-DM takes an offer back', deleteAs('codm', 'campaigns/c1/gifts/gOffered3'), 'ALLOW');
await expect('DM clears an answered gift', deleteAs('dm', 'campaigns/c1/gifts/gAccepted'), 'ALLOW');

// ── 0.8.351 (H-GIFT2): a compendium item from the table's item browser ──────────────────────
section('create (compendium item, H-GIFT2)');
await expect('DM offers a compendium item (no pack, empty snapshot)', create('dm', 'n15', gift({
  itemRef: { packId: '', entryId: 'ID_FMP_MAGIC_ITEM_1', rootId: 'ID_FMP_MAGIC_ITEM_1' },
  itemSnapshot: { entries: [], packName: '' },
})), 'ALLOW');

// ── 0.8.367 (lane L): coin awards — a gift of kind 'coins' for a character's coin purse ─────────
section('coin awards (kind coins)');
const award = (over = {}) => ({
  kind: 'coins', coins: { gp: 120 }, itemName: '120 gp', toUid: 'p1', toCharId: 'ch1', toCharName: 'Ari',
  fromUid: 'dm', fromName: 'DM', note: 'Share of the loot pool sale', status: 'offered', ...over,
});
await expect('DM awards coins to a player\'s character', create('dm', 'c1a', award()), 'ALLOW');
await expect('co-DM awards platinum and silver', create('codm', 'c1b', award({ fromUid: 'codm', coins: { pp: 2, sp: 5 } })), 'ALLOW');
await expect('DM awards coins to their own NPC', create('dm', 'c1c', award({ toUid: 'dm', toCharId: 'npc1' })), 'ALLOW');
await expect('a player awards coins', create('p1', 'c1d', award({ fromUid: 'p1', toUid: 'p2', toCharId: 'ch2' })), 'DENY');
await expect('a player awards coins to themselves', create('p1', 'c1e', award({ fromUid: 'p1' })), 'DENY');
await expect('DM awards coins as somebody else', create('dm', 'c1f', award({ fromUid: 'codm' })), 'DENY');
await expect('DM awards coins to a character not on the row', create('dm', 'c1g', award({ toCharId: 'ch2' })), 'DENY');
await expect('DM awards negative coins', create('dm', 'c1h', award({ coins: { gp: -5 } })), 'DENY');
await expect('DM awards fractional coins', create('dm', 'c1i', award({ coins: { gp: 2.5 } })), 'DENY');
await expect('DM awards nothing (all zero)', create('dm', 'c1j', award({ coins: { gp: 0 } })), 'DENY');
await expect('DM awards an unknown coin', create('dm', 'c1k', award({ coins: { gp: 1, gems: 3 } })), 'DENY');
await expect('DM awards coins without the coins', create('dm', 'c1l', (({ coins, ...a }) => a)(award())), 'DENY');
await expect('DM awards coins and an item in one', create('dm', 'c1m', award({ itemRef: { packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' } })), 'DENY');
await expect('DM offers an item that also carries coins', create('dm', 'c1n', gift({ coins: { gp: 5 } })), 'DENY');
await expect('DM offers an item gift marked kind item', create('dm', 'c1o', gift({ kind: 'item' })), 'ALLOW');
await expect('DM awards an unknown kind', create('dm', 'c1p', award({ kind: 'gems' })), 'DENY');
await seed('campaigns/c1/gifts/cOpen', { ...award(), createdAt: now });
await seed('campaigns/c1/gifts/cOpen2', { ...award(), createdAt: now });
await expect('recipient reads their award', getAs('p1', 'campaigns/c1/gifts/cOpen'), 'ALLOW');
await expect('another player reads it', getAs('p2', 'campaigns/c1/gifts/cOpen'), 'DENY');
await expect('another player accepts it', answer('p2', 'cOpen', 'accepted'), 'DENY');
await expect('DM accepts a player\'s award', answer('dm', 'cOpen', 'accepted'), 'DENY');
await expect('recipient accepts and raises the coins',
  updateAs('p1', 'campaigns/c1/gifts/cOpen', { status: 'accepted', coins: { gp: 9999 } }, { time: ['respondedAt'] }), 'DENY');
await expect('recipient accepts the award', answer('p1', 'cOpen', 'accepted'), 'ALLOW');
await expect('recipient accepts it a second time', answer('p1', 'cOpen', 'accepted'), 'DENY');
await expect('DM takes back an open award', deleteAs('dm', 'campaigns/c1/gifts/cOpen2'), 'ALLOW');

// ── 0.8.351 (H-GIFT2, decision 20): DM-only homebrew entries are refused on reads ─────────────
// Packs: pub (public, owner dm), priv (private, owner dm, shared with p1). Entries carry the resolved `visibility`;
// `legacy` has none (not yet backfilled). Reader documents: pub/codm all, pub/p2 one entry, priv/spec all.
await seed('homebrewPacks/pub', { ownerUid: 'dm', ownerUsername: 'DM', name: 'Pub', visibility: 'public', sharedWith: [], entryCount: 4 });
await seed('homebrewPacks/priv', { ownerUid: 'dm', ownerUsername: 'DM', name: 'Priv', visibility: 'private', sharedWith: ['p1'], entryCount: 2 });
for (const [id, vis] of [['open', 'players'], ['secret', 'dm'], ['secret2', 'dm'], ['legacy', undefined]]) {
  await seed(`homebrewPacks/pub/entries/${id}`, { name: id, category: 'item', ...(vis ? { visibility: vis } : {}) });
}
await seed('homebrewPacks/priv/entries/open', { name: 'open', category: 'power', visibility: 'players' });
await seed('homebrewPacks/priv/entries/secret', { name: 'secret', category: 'monster', visibility: 'dm' });
await seed('homebrewPacks/pub/hiddenReaders/codm', { all: true, entryIds: [], campaignIds: ['c1'] });
await seed('homebrewPacks/pub/hiddenReaders/p2', { all: false, entryIds: ['secret'], campaignIds: ['c1'] });
await seed('homebrewPacks/priv/hiddenReaders/spec', { all: true, entryIds: [], campaignIds: ['c1'] });

async function getAnon(path) { return verdict(await fetch(`${BASE}/${path}`)); }
async function listAnon(parent, collectionId, filter) {
  const structuredQuery = { from: [{ collectionId }], limit: 50 };
  if (filter) {
    const [fieldPath, op, value] = filter;
    structuredQuery.where = { fieldFilter: { field: { fieldPath }, op, value: enc(value) } };
  }
  return verdict(await fetch(`${BASE}/${parent}:runQuery`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery }),
  }));
}
const PLAYERS = ['visibility', 'EQUAL', 'players'];

section('homebrew entries: get (H-GIFT2)');
await expect('owner gets a DM-only entry', getAs('dm', 'homebrewPacks/pub/entries/secret'), 'ALLOW');
await expect('player gets an open entry of a public pack', getAs('p1', 'homebrewPacks/pub/entries/open'), 'ALLOW');
await expect('player gets a DM-only entry', getAs('p1', 'homebrewPacks/pub/entries/secret'), 'DENY');
await expect('player gets an entry not yet backfilled', getAs('p1', 'homebrewPacks/pub/entries/legacy'), 'ALLOW');
await expect('signed out gets an open entry', getAnon('homebrewPacks/pub/entries/open'), 'ALLOW');
await expect('signed out gets a DM-only entry', getAnon('homebrewPacks/pub/entries/secret'), 'DENY');
await expect('reader with all (co-DM) gets a DM-only entry', getAs('codm', 'homebrewPacks/pub/entries/secret'), 'ALLOW');
await expect('reader with that entry gets it', getAs('p2', 'homebrewPacks/pub/entries/secret'), 'ALLOW');
await expect('reader with one entry gets another DM-only one', getAs('p2', 'homebrewPacks/pub/entries/secret2'), 'DENY');
await expect('shared-with player gets a private pack\'s open entry', getAs('p1', 'homebrewPacks/priv/entries/open'), 'ALLOW');
await expect('shared-with player gets a private pack\'s DM-only monster', getAs('p1', 'homebrewPacks/priv/entries/secret'), 'DENY');
await expect('reader of a private pack (not shared) gets its open entry', getAs('spec', 'homebrewPacks/priv/entries/open'), 'ALLOW');
await expect('reader of a private pack gets its DM-only monster', getAs('spec', 'homebrewPacks/priv/entries/secret'), 'ALLOW');
await expect('outsider gets a private pack\'s open entry', getAs('outsider', 'homebrewPacks/priv/entries/open'), 'DENY');

section('homebrew entries: list (H-GIFT2)');
await expect('player lists a public pack unfiltered', listAs('p1', 'homebrewPacks/pub', 'entries'), 'DENY');
await expect('player lists visibility == players', listAs('p1', 'homebrewPacks/pub', 'entries', PLAYERS), 'ALLOW');
await expect('signed out lists visibility == players', listAnon('homebrewPacks/pub', 'entries', PLAYERS), 'ALLOW');
await expect('signed out lists unfiltered', listAnon('homebrewPacks/pub', 'entries'), 'DENY');
await expect('player lists visibility == dm', listAs('p1', 'homebrewPacks/pub', 'entries', ['visibility', 'EQUAL', 'dm']), 'DENY');
await expect('owner lists unfiltered', listAs('dm', 'homebrewPacks/pub', 'entries'), 'ALLOW');
await expect('reader with all lists unfiltered', listAs('codm', 'homebrewPacks/pub', 'entries'), 'ALLOW');
await expect('reader with one entry lists unfiltered', listAs('p2', 'homebrewPacks/pub', 'entries'), 'DENY');
await expect('reader with one entry lists visibility == players', listAs('p2', 'homebrewPacks/pub', 'entries', PLAYERS), 'ALLOW');
await expect('shared-with player lists a private pack (players)', listAs('p1', 'homebrewPacks/priv', 'entries', PLAYERS), 'ALLOW');
await expect('outsider lists a private pack (players)', listAs('outsider', 'homebrewPacks/priv', 'entries', PLAYERS), 'DENY');
await expect('player writes an entry of the DM\'s pack', updateAs('p1', 'homebrewPacks/pub/entries/secret', { visibility: 'players' }), 'DENY');

section('homebrew hiddenReaders (H-GIFT2)');
const grant = (over = {}) => ({ all: true, entryIds: [], campaignIds: ['c1'], ...over });
await expect('a reader reads their own document', getAs('codm', 'homebrewPacks/pub/hiddenReaders/codm'), 'ALLOW');
await expect('a player reads someone else\'s', getAs('p1', 'homebrewPacks/pub/hiddenReaders/codm'), 'DENY');
await expect('owner lists the readers', listAs('dm', 'homebrewPacks/pub', 'hiddenReaders'), 'ALLOW');
await expect('a player lists the readers', listAs('p1', 'homebrewPacks/pub', 'hiddenReaders'), 'DENY');
await expect('owner grants a player', createAs('dm', 'homebrewPacks/pub/hiddenReaders/p1', grant(), ['updatedAt']), 'ALLOW');
await expect('a player grants themselves', createAs('p1', 'homebrewPacks/priv/hiddenReaders/p1', grant(), ['updatedAt']), 'DENY');
await expect('a reader with all grants somebody', createAs('codm', 'homebrewPacks/pub/hiddenReaders/outsider', grant(), ['updatedAt']), 'DENY');
await expect('owner grants with an unknown field', createAs('dm', 'homebrewPacks/pub/hiddenReaders/spec', { ...grant(), sneaky: 1 }), 'DENY');
await expect('owner grants with a non-bool all', createAs('dm', 'homebrewPacks/pub/hiddenReaders/spec', grant({ all: 'yes' })), 'DENY');
await expect('owner narrows a grant to one entry', updateAs('dm', 'homebrewPacks/pub/hiddenReaders/p1', grant({ all: false, entryIds: ['secret2'] })), 'ALLOW');
await expect('…the player now gets that entry', getAs('p1', 'homebrewPacks/pub/entries/secret2'), 'ALLOW');
await expect('a reader deletes their own document', deleteAs('p2', 'homebrewPacks/pub/hiddenReaders/p2'), 'DENY');
await expect('owner revokes a grant', deleteAs('dm', 'homebrewPacks/pub/hiddenReaders/p1'), 'ALLOW');
await expect('…the player is refused again', getAs('p1', 'homebrewPacks/pub/entries/secret2'), 'DENY');

console.log(bad === 0 ? `\nALL GIFT RULES CHECKS PASS (${total})` : `\n${bad} of ${total} FAILED`);
process.exit(bad === 0 ? 0 : 1);
