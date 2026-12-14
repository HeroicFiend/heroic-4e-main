/**
 * 0.8.351 (O-OPS-A, H-GIFT2's untested gaps): the API server's half of DM-only homebrew, against the emulators.
 *
 * Run it (boots its own Auth + Firestore emulators on private ports, runs the checks inside, cleans up):
 *   node scripts/check-hidden-homebrew-api-1105.mjs
 *
 * The REAL API (packages/server/src/app.ts buildApp) is started in-process on 127.0.0.1 with the Firebase Admin SDK
 * pointed at the emulators (FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST, project demo-hidden-api). Users are
 * created in the Auth emulator; their ID tokens go through the server's real verifyIdToken. These routes never touch
 * Postgres (since 0.8.368 the auth middleware builds the user from the token alone), so the pool is a stand-in that
 * fails on any query. The share page fetches the public shell from the server's own site address (SITE_ORIGIN, the
 * development address when unset; a read-only GET, as in production). Nothing touches production data. `@heroic4e/shared` is resolved to THIS checkout's
 * dist (scripts/lib/own-workspace-hook.mjs) — a worktree whose node_modules is a junction elsewhere would otherwise
 * run the server against another checkout's shared (the join grant then silently writes nothing).
 *
 * Checks (each PASS / FAIL; exit code 0 only when all pass):
 *   1. the co-DM's view: the DM's own grant computation (packages/shared computeHiddenReaders — what the DM's
 *      campaign page writes) gives the co-DM `all` on the DM's attached private pack; written by the DM through the
 *      real rules; the co-DM may then get the DM-only entry and list the pack unfiltered; a player may not, and sees
 *      only the `visibility == 'players'` list. The reverse: a co-DM's own pack attached to the DM's campaign opens
 *      to the DM.
 *   2. the join-route grant: POST /api/campaigns/join on a campaign whose settings reveal the DM's pack writes the new
 *      player's reader document at once (all: true, the campaign id), and the rules then let that player read the
 *      DM-only entry; a campaign that reveals nothing writes no reader document and the entry stays refused.
 *   3. the share page's filter: GET /homebrew/:pack/entry/:entry on a public pack — a players entry is named in the
 *      title with a canonical link; a DM-only entry, and a pre-backfill item following the pack's "hide items"
 *      default, read as unknown (generic title, no canonical, no name or text in the page).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';

const PROJECT = 'demo-hidden-api';
const FS_PORT = 8489;
const AUTH_PORT = 9489;
const API_PORT = 3389;
const PORTS = [FS_PORT, AUTH_PORT, 4459, 4559, API_PORT];

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  delete cfg.functions;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: AUTH_PORT },
    firestore: { host: '127.0.0.1', port: FS_PORT },
    hub: { host: '127.0.0.1', port: 4459 },
    logging: { host: '127.0.0.1', port: 4559 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.hiddenapi.json';
  const hadDebug = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  const busy = () => process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in ${PORTS.join(',')} }).Count + @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('another emulator run is up — waiting');
    if (i > 360) { console.error('emulators stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore --project ${PROJECT} --config ${tmp} "node --import tsx --import ./scripts/lib/own-workspace-hook.mjs scripts/check-hidden-homebrew-api-1105.mjs"`,
      { stdio: 'inherit', shell: true },
    );
    status = r.status ?? 1;
  } finally {
    stopOwnJvms();
    rmSync(tmp, { force: true });
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadDebug.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

// ── Inside the emulators ───────────────────────────────────────────────────────────────
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? `127.0.0.1:${AUTH_PORT}`;
const BASE = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC = (path) => `projects/${PROJECT}/databases/(default)/documents/${path}`;
const OWNER = { Authorization: 'Bearer owner' };
const API = `http://127.0.0.1:${API_PORT}`;

let total = 0;
let bad = 0;
function check(what, ok, detail = '') {
  total++;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && detail ? `  (${detail})` : ''}`);
  return ok;
}
const section = (name) => console.log(`\n── ${name}`);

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
const fieldsOf = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)]));
function dec(v) {
  if (!v || 'nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x)]));
  return undefined;
}
async function seed(path, data) {
  const r = await fetch(`${BASE}/${path}`, { method: 'PATCH', headers: { ...OWNER, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: fieldsOf(data) }) });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
async function ownerGet(path) {
  const r = await fetch(`${BASE}/${path}`, { headers: OWNER });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`get ${path}: ${r.status}`);
  return Object.fromEntries(Object.entries((await r.json()).fields ?? {}).map(([k, v]) => [k, dec(v)]));
}
const verdict = (r) => (r.status === 200 ? 'ALLOW' : r.status === 403 ? 'DENY' : r.status === 404 ? 'NOTFOUND' : `ERR(${r.status})`);
/** A rules-checked single-document read as a signed-in user (ID token from the Auth emulator). */
async function getAs(user, path) {
  return verdict(await fetch(`${BASE}/${path}`, { headers: { Authorization: `Bearer ${user.token}` } }));
}
/** A rules-checked collection query of a pack's entries; `playersOnly` adds where visibility == 'players'. */
async function listEntriesAs(user, packId, playersOnly) {
  const structuredQuery = {
    from: [{ collectionId: 'entries' }],
    ...(playersOnly ? { where: { fieldFilter: { field: { fieldPath: 'visibility' }, op: 'EQUAL', value: { stringValue: 'players' } } } } : {}),
  };
  const r = await fetch(`${BASE}/homebrewPacks/${packId}:runQuery`, {
    method: 'POST', headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
  });
  if (r.status !== 200) return { verdict: verdict(r), ids: [] };
  const rows = await r.json();
  return { verdict: 'ALLOW', ids: rows.filter(x => x.document).map(x => x.document.name.split('/').pop()).sort() };
}
async function writeAs(user, path, data) {
  return verdict(await fetch(`${BASE}:commit`, {
    method: 'POST', headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: [{ update: { name: DOC(path), fields: fieldsOf(data) } }] }),
  }));
}

/** An Auth-emulator account; its ID token is a real emulator token the Admin SDK verifies. */
async function makeUser(name) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${name.toLowerCase()}@example.test`, password: `pw-${Math.random().toString(36).slice(2)}`, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error(`signUp ${name}: ${JSON.stringify(j).slice(0, 200)}`);
  return { name, uid: j.localId, token: j.idToken };
}

console.log(`Hidden homebrew × API check · project ${PROJECT} · firestore ${FS_HOST} · auth ${AUTH_HOST}`);

// ── The API, in-process, against the emulators ─────────────────────────────────────────
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.GCLOUD_PROJECT = PROJECT;
const { initPool } = await import('../packages/server/src/db.ts');
const pool = initPool('postgres://stand-in@127.0.0.1:1/none');
// No Postgres use on these routes, the auth middleware included (it reads the verified token only).
pool.query = async (sql) => {
  throw new Error(`unexpected Postgres query in this check: ${String(sql).slice(0, 80)}`);
};
const { buildApp } = await import('../packages/server/src/app.ts');
const app = await buildApp({ port: API_PORT, host: '127.0.0.1', databaseUrl: '', logLevel: 'warn', corsOrigin: '*', authDisabled: false, allowedOrigins: '' });
await app.listen({ port: API_PORT, host: '127.0.0.1' });
const { computeHiddenReaders } = await import('@heroic4e/shared');

// ── Cast and data ──────────────────────────────────────────────────────────────────────
const dana = await makeUser('Dana');     // the DM, owns the private pack "Vault"
const cora = await makeUser('Cora');     // co-DM of Dana's campaign, owns the private pack "Cora's Notes"
const kael = await makeUser('Kael');     // a player already in the campaign
const nora = await makeUser('Nora');     // joins through the API (campaign reveals the Vault)
const omar = await makeUser('Omar');     // joins a campaign that reveals nothing
const now = new Date();
const VAULT = 'VaultPack0000000001';
const NOTES = 'CoraNotesPack000001';
const PUB = 'PublicPack000000001';
const pack = (owner, name, visibility, over = {}) => ({ ownerUid: owner.uid, ownerUsername: owner.name, name, visibility, sharedWith: [], createdAt: now, updatedAt: now, ...over });
const entry = (name, category, visibility, over = {}) => ({ name, category, visibility, visibilityChoice: visibility === 'dm' ? 'dm' : null, description: `${name} text`, shortDescription: `${name} short`, fields: {}, level: 5, updatedAt: now, ...over });
await seed(`homebrewPacks/${VAULT}`, pack(dana, 'Vault', 'private', { sharedWith: [kael.uid, cora.uid] }));
await seed(`homebrewPacks/${VAULT}/entries/hiddenSword00001`, entry('Sword of the Hidden Vault', 'item', 'dm'));
await seed(`homebrewPacks/${VAULT}/entries/openShield00001`, entry('Plain Shield of Openness', 'item', 'players'));
await seed(`homebrewPacks/${NOTES}`, pack(cora, "Cora's Notes", 'private', { sharedWith: [dana.uid, kael.uid] }));
await seed(`homebrewPacks/${NOTES}/entries/coraSecret00001`, entry('Cora Secret Villain', 'monster', 'dm'));
const CAMP = 'campaignHidden00001';
const campaign = { dmUid: dana.uid, dmUsername: 'Dana', name: 'The Hidden Vault', memberUids: [dana.uid, cora.uid, kael.uid], settings: { allowedPackIds: [VAULT, NOTES] }, updatedAt: now };
await seed(`campaigns/${CAMP}`, campaign);
await seed(`campaigns/${CAMP}/members/${dana.uid}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: now });
await seed(`campaigns/${CAMP}/members/${cora.uid}`, { role: 'co-dm', username: 'Cora', characterIds: [], joinedAt: now });
await seed(`campaigns/${CAMP}/members/${kael.uid}`, { role: 'player', username: 'Kael', characterIds: [], joinedAt: now });

// ── 1. The co-DM's view ────────────────────────────────────────────────────────────────
section("1. the co-DM's view of a DM-only entry (the DM's grant computation + the real rules)");
const members = [{ uid: dana.uid, role: 'dm' }, { uid: cora.uid, role: 'co-dm' }, { uid: kael.uid, role: 'player' }];
const danaGrants = computeHiddenReaders(dana.uid, [VAULT], [{ id: CAMP, dmUid: dana.uid, allowedPackIds: [VAULT, NOTES], revealHomebrew: null, members }]);
const coraGrant = danaGrants.get(VAULT)?.get(cora.uid);
check("the DM's computation: the co-DM gets `all` on the attached pack", coraGrant?.all === true && coraGrant.campaignIds.includes(CAMP), JSON.stringify(coraGrant));
check('…and the player gets nothing (no reveal)', !danaGrants.get(VAULT)?.has(kael.uid));
check('before any grant: the co-DM is refused the DM-only entry', await getAs(cora, `homebrewPacks/${VAULT}/entries/hiddenSword00001`) === 'DENY');
for (const [uid, g] of danaGrants.get(VAULT) ?? []) {
  const who = [cora, kael].find(u => u.uid === uid);
  check(`the DM writes ${who?.name ?? uid}'s reader document through the rules`, await writeAs(dana, `homebrewPacks/${VAULT}/hiddenReaders/${uid}`, { ...g, updatedAt: now }) === 'ALLOW');
}
check('the co-DM may not write a reader document on the DM\'s pack', await writeAs(cora, `homebrewPacks/${VAULT}/hiddenReaders/${kael.uid}`, { all: true, entryIds: [], campaignIds: [CAMP] }) === 'DENY');
check('co-DM: the DM-only entry opens', await getAs(cora, `homebrewPacks/${VAULT}/entries/hiddenSword00001`) === 'ALLOW');
const coraList = await listEntriesAs(cora, VAULT, false);
check('co-DM: the unfiltered list works and includes the DM-only entry', coraList.verdict === 'ALLOW' && coraList.ids.includes('hiddenSword00001'), JSON.stringify(coraList));
check('player: the DM-only entry is refused', await getAs(kael, `homebrewPacks/${VAULT}/entries/hiddenSword00001`) === 'DENY');
check('player: the unfiltered list is refused', (await listEntriesAs(kael, VAULT, false)).verdict === 'DENY');
const kaelList = await listEntriesAs(kael, VAULT, true);
check("player: the players-only list works and holds only the open entry", kaelList.verdict === 'ALLOW' && kaelList.ids.join(',') === 'openShield00001', JSON.stringify(kaelList));
// the other way round: the co-DM's own pack attached to the DM's campaign
const coraGrants = computeHiddenReaders(cora.uid, [NOTES], [{ id: CAMP, dmUid: dana.uid, allowedPackIds: [VAULT, NOTES], revealHomebrew: null, members }]);
const danaOnNotes = coraGrants.get(NOTES)?.get(dana.uid);
check("a co-DM's own attached pack: the DM gets `all` from the co-DM's computation", danaOnNotes?.all === true, JSON.stringify(danaOnNotes));
await writeAs(cora, `homebrewPacks/${NOTES}/hiddenReaders/${dana.uid}`, { ...danaOnNotes, updatedAt: now });
check("…and the DM then reads the co-DM's DM-only entry", await getAs(dana, `homebrewPacks/${NOTES}/entries/coraSecret00001`) === 'ALLOW');
check('…the player still cannot', await getAs(kael, `homebrewPacks/${NOTES}/entries/coraSecret00001`) === 'DENY');

// ── 2. The join route's reader grant ───────────────────────────────────────────────────
section('2. POST /api/campaigns/join writes the joining player\'s reader document');
const REVEAL = 'campaignReveal00001';
await seed(`campaigns/${REVEAL}`, { dmUid: dana.uid, dmUsername: 'Dana', name: 'Revealed', memberUids: [dana.uid], settings: { allowedPackIds: [VAULT], revealHomebrew: { packIds: [VAULT] } }, updatedAt: now });
await seed(`campaigns/${REVEAL}/members/${dana.uid}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: now });
await seed('inviteCodes/REVEAL1', { campaignId: REVEAL });
const QUIET = 'campaignQuiet000001';
await seed(`campaigns/${QUIET}`, { dmUid: dana.uid, dmUsername: 'Dana', name: 'Quiet', memberUids: [dana.uid], settings: { allowedPackIds: [VAULT] }, updatedAt: now });
await seed(`campaigns/${QUIET}/members/${dana.uid}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: now });
await seed('inviteCodes/QUIET01', { campaignId: QUIET });
check('before joining: Nora is refused the DM-only entry', await getAs(nora, `homebrewPacks/${VAULT}/entries/hiddenSword00001`) === 'DENY');
const join = async (user, code) => {
  const r = await fetch(`${API}/api/campaigns/join`, { method: 'POST', headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ inviteCode: code }) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const j1 = await join(nora, 'REVEAL1');
check('the API accepted the join (a real emulator ID token through verifyIdToken)', j1.status === 200 && j1.body?.campaignId === REVEAL, JSON.stringify(j1).slice(0, 200));
const noraDoc = await ownerGet(`homebrewPacks/${VAULT}/hiddenReaders/${nora.uid}`);
check("the join wrote Nora's reader document at once: all, this campaign", noraDoc?.all === true && Array.isArray(noraDoc.campaignIds) && noraDoc.campaignIds.includes(REVEAL), JSON.stringify(noraDoc));
check('Nora is a member (memberUids + member row)', (await ownerGet(`campaigns/${REVEAL}`))?.memberUids?.includes(nora.uid) && (await ownerGet(`campaigns/${REVEAL}/members/${nora.uid}`))?.role === 'player');
check('the private pack opened to her (sharedWith, step 5c)', (await ownerGet(`homebrewPacks/${VAULT}`))?.sharedWith?.includes(nora.uid));
check('Nora now reads the DM-only entry through the rules', await getAs(nora, `homebrewPacks/${VAULT}/entries/hiddenSword00001`) === 'ALLOW');
const j2 = await join(omar, 'QUIET01');
check('a campaign that reveals nothing: the join succeeds', j2.status === 200, JSON.stringify(j2).slice(0, 200));
check('…writes no reader document', (await ownerGet(`homebrewPacks/${VAULT}/hiddenReaders/${omar.uid}`)) === null);
check('…and the DM-only entry stays refused (the open one reads)', await getAs(omar, `homebrewPacks/${VAULT}/entries/hiddenSword00001`) === 'DENY' && await getAs(omar, `homebrewPacks/${VAULT}/entries/openShield00001`) === 'ALLOW');
const j3 = await join(nora, 'REVEAL1');
check('joining again: "already a member", the reader document unchanged', j3.status === 200 && j3.body?.alreadyMember === true && (await ownerGet(`homebrewPacks/${VAULT}/hiddenReaders/${nora.uid}`))?.all === true);
const jx = await fetch(`${API}/api/campaigns/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inviteCode: 'REVEAL1' }) });
check('no token: refused (401)', jx.status === 401, String(jx.status));

// ── 3. The share page's filter ─────────────────────────────────────────────────────────
section('3. GET /homebrew/:pack/entry/:entry (the link preview) on a public pack');
await seed(`homebrewPacks/${PUB}`, pack(dana, 'Public Arsenal', 'public', { hiddenFromPlayers: true }));
await seed(`homebrewPacks/${PUB}/entries/pubOpenAxe000001`, entry('Axe Everyone Sees', 'item', 'players'));
await seed(`homebrewPacks/${PUB}/entries/pubHiddenOrb0001`, entry('Orb Nobody Should See', 'item', 'dm'));
const legacy = entry('Legacy Ring Following Default', 'item', 'players');
delete legacy.visibility;
legacy.visibilityChoice = null;
await seed(`homebrewPacks/${PUB}/entries/pubLegacyRing001`, legacy);
await seed(`homebrewPacks/${PUB}/entries/pubLegacyPower01`, { ...entry('Legacy Power Not An Item', 'power', 'players'), visibility: null, visibilityChoice: null });
const page = async (pid, eid) => {
  const r = await fetch(`${API}/homebrew/${pid}/entry/${eid}`);
  const html = await r.text();
  return {
    status: r.status, html,
    title: (/<title>([^<]*)<\/title>/.exec(html) ?? [])[1] ?? '',
    canonical: /<link[^>]+rel="canonical"[^>]*href="[^"]*\/homebrew\//.test(html),
  };
};
const open = await page(PUB, 'pubOpenAxe000001');
check('a players entry: named in the title, with a canonical link', open.status === 200 && open.title.includes('Axe Everyone Sees') && open.canonical, `${open.status} ${open.title}`);
const hidden = await page(PUB, 'pubHiddenOrb0001');
check('a DM-only entry: generic title, no canonical', hidden.status === 200 && !hidden.title.includes('Orb') && /Heroic 4e Homebrew/.test(hidden.title) && !hidden.canonical, `${hidden.status} ${hidden.title}`);
check('…and neither its name nor its text anywhere in the page', !/Orb Nobody Should See|Orb Nobody Should See text|Orb Nobody Should See short/.test(hidden.html));
const legacyPage = await page(PUB, 'pubLegacyRing001');
check("a pre-backfill item following the pack's hide-items default reads as unknown", !legacyPage.html.includes('Legacy Ring Following Default') && !legacyPage.canonical, legacyPage.title);
const legacyPower = await page(PUB, 'pubLegacyPower01');
check('a pre-backfill power (the default covers items only) is still named', legacyPower.title.includes('Legacy Power Not An Item'), legacyPower.title);
const priv = await page(VAULT, 'openShield00001');
check('a private pack: never named, whatever the entry', !priv.html.includes('Plain Shield of Openness') && !priv.canonical, priv.title);

await app.close();
console.log(`\n${bad === 0 ? 'ALL HIDDEN-HOMEBREW API CHECKS PASS' : `${bad} HIDDEN-HOMEBREW API CHECK(S) FAILED`} (${total})`);
process.exit(bad === 0 ? 0 : 1);
