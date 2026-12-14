/**
 * V-PERM (0.8.351): the campaign table's permission paths in a headless browser, against the emulators (auth +
 * Firestore + Storage, the REAL firestore.rules). The dev client runs in its VITE_FIREBASE_EMULATORS mode; character
 * derivation goes through the dev proxy to the production API, read-only. Accounts are created in the auth emulator
 * with a random password — no real login, nothing hard-coded. Launcher: scripts/check-table-engine-dm-1105.mjs's (waits
 * while another emulator run holds the ports; stops only THIS checkout's JVMs).
 *
 * Cast: Dana (owner DM) · Cora (co-DM, member row 'co-dm') · Kael (player, "Kael Stormborn", a level 1 ranger) · Lio
 * (a player who joined AFTER the map was shared — not in its sharedWith — whose character the DM has HIDDEN).
 *
 * Steps:
 *   1. Dana opens the table: her tab stamps the campaign onto the shared map (meta.campaignIds) and flags Lio's token
 *      `hidden` + `hiddenWithCharacter` (the character is hidden). Dana leaves — the co-DM is the only DM at the table.
 *   2. Cora (co-DM) and Kael open the table.
 *   3. The hidden-character board: Kael's board does not draw Lio's token; Cora's (DM view) draws it dimmed.
 *   4. The late joiner: Lio opens the table — the map loads for him with no re-share, and his own token is drawn.
 *   5. The designation relay to a co-DM: Kael uses Hunter's Quarry from his power bar on the orc (🎯 Target → click →
 *      confirm). The relay reaches Cora's tab (the owner's tab is closed), which writes the quarry onto the orc's token
 *      document; no relay is left behind; Kael's console has no permission errors.
 *   5b. (V-PERM-B) The co-DM alone receives a player's damage request and a heal by token click: Kael's Melee Basic
 *      Attack on the orc sends its damage to the table's DMs and Cora's tab applies it (auto-apply, the campaign
 *      default); Kael's Inspiring Word → burst → the pick banner → a click on the DM's Town Guard (an NPC with no
 *      character, which Kael's screen may not write) sends the heal to the table's DMs and Cora's tab writes it. Nothing
 *      is left addressed to the owner's uid or to the DMs.
 *   6. Death saves through a reload: Kael (dying) rolls 💀 Death Save on the tracker until a failure lands; the count
 *      is on his character's live doc, Cora's tracker shows it, and after Kael reloads his tracker still shows it.
 *   7. The dead-map clear: a second campaign's session points at a deleted map; Kael opens it — the table opens (no
 *      "Failed to load map"), and the session's map pointer is cleared by his client.
 *
 *   node scripts/check-vtt-perm-1105.mjs
 * Screenshots + results.json + errors.json go to VTT_PERM_OUT (default .local/probe-out/vtt-perm-1105).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.VTT_PERM_OUT || '.local/probe-out/vtt-perm-1105';

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  delete cfg.functions;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9099 },
    firestore: { host: '127.0.0.1', port: 8080 },
    storage: { host: '127.0.0.1', port: 9199 },
    hub: { host: '127.0.0.1', port: 4439 },
    logging: { host: '127.0.0.1', port: 4539 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.vttperm.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  // Only THIS checkout's emulator JVMs (their --rules path names it): another worktree's probe shares the project id
  // and the ports, and killing its JVMs kills its run.
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  // One emulator suite at a time on this machine: wait for another worktree's run to finish rather than fight it.
  const busy = () => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8080,9099,9199,4439,9150 }).Count + @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('emulator ports are in use by another run — waiting');
    if (i > 360) { console.error('emulator ports stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-vtt-perm-1105.mjs"`,
      { stdio: 'inherit', shell: true },
    );
    status = r.status ?? 1;
  } finally {
    stopOwnJvms();
    rmSync(tmp, { force: true });
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadLogs.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

// ── Inside the emulators ───────────────────────────────────────────────────────────────
const { chromium } = await import('playwright');
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9099';
const PORT = Number(process.env.VTT_PERM_PORT || 5236);
const BASE = `http://127.0.0.1:${PORT}`;
mkdirSync(OUT, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[+${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s]`, ...a);
const results = [];
const facts = {};
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); log('ok  ', name); }
  catch (e) { results.push({ name, ok: false, error: String(e?.message ?? e).slice(0, 600) }); log('FAIL', name, '—', String(e?.message ?? e).slice(0, 600)); }
}

const enc = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
};
const dec = (v) => {
  if (!v) return undefined;
  if ('nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x)]));
  return undefined;
};
const OWNER = { Authorization: 'Bearer owner' };
async function put(path, data) {
  const r = await fetch(`${FS}/${path}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...OWNER },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)])) }),
  });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
async function get(path) {
  const r = await fetch(`${FS}/${path}`, { headers: OWNER });
  if (!r.ok) return null;
  const j = await r.json();
  return Object.fromEntries(Object.entries(j.fields ?? {}).map(([k, v]) => [k, dec(v)]));
}
async function list(path) {
  const r = await fetch(`${FS}/${path}?pageSize=300`, { headers: OWNER });
  if (!r.ok) return [];
  const j = await r.json();
  return (j.documents ?? []).map(d => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, dec(v)])) }));
}
async function until(fn, ms = 30_000, every = 400) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await pause(every);
  }
}
async function signUp(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-local-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.localId) throw new Error(`signUp ${email}: ${JSON.stringify(j)}`);
  return j.localId;
}
function startVite() {
  const child = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: 'packages/client', shell: true,
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-vtt-perm-1105' }) },
  });
  child.stderr.on('data', d => { const s = String(d).trim(); if (s) log('vite err:', s.slice(0, 300)); });
  return child;
}
async function waitHttp(url, ms = 180_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not yet */ }
    await pause(1000);
  }
  throw new Error(`timeout waiting for ${url}`);
}
function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

const ORC = {
  id: 'mm-orc', name: 'Orc Raider', level: 3, role: 'skirmisher', groupRole: 'standard', origin: 'natural', type: 'humanoid',
  size: 'medium', keywords: [], abilities: { str: 17, con: 13, dex: 14, int: 8, wis: 10, cha: 9 },
  // Defenses lowered (V-PERM-B, step 5b): Kael's basic attack must hit for its damage request to be sent (a natural 1
  // still misses — the step retries).
  hp: 46, bloodiedValue: 23, ac: 5, fortitude: 5, reflex: 5, will: 5, speed: 6, speedModifiers: [], initiative: 5,
  actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [], perception: 1, senses: [],
  languages: ['Common'], skills: {}, equipment: ['greataxe'], alignment: 'chaotic evil', xp: 150, tags: [],
  createdBy: 'compendium', createdAt: 0, updatedAt: 0,
  powers: [{ id: 'p1', name: 'Greataxe', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
    range: 'Melee 1', attackType: 'melee', attackBonus: 8, defense: 'AC', hitDamage: '1d12+3 damage', targets: 'One creature' }],
  traits: [],
};

const password = randomBytes(12).toString('hex');
const cid = 'vttPermCamp';
const cid2 = 'vttPermDeadMap';
const MAP = 'vttPermMap';
const KAEL_TOK = 'tok-kael';
const ORC_TOK = 'tok-orc';
const LIO_TOK = 'tok-lio';
const GUARD_TOK = 'tok-guard';
// V-PERM-B (step 5b): the heal card (prod entry, the same id V-CTABLE's probe uses) and the weapon for a basic attack.
const INSPIRING_WORD = { id: 'bd222769-cfa8-43af-966e-389742f32c76', internalId: 'ID_FMP_POWER_1590', name: 'Inspiring Word' };
const LONGSWORD = { id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', acquiredFree: true };
const ORC_CELL = { x: 3, y: 3 };     // next to Kael (2,3): his basic attack reaches it (step 5b)
const GUARD_CELL = { x: 1, y: 3 };
const KAEL_CELL = { x: 2, y: 3 };
const CS = 64;
let vite;
let browser;
const errors = [];
const EMAILS = { dm: 'dana.vperm@example.test', cora: 'cora.vperm@example.test', kael: 'kael.vperm@example.test', lio: 'lio.vperm@example.test' };
try {
  const DM = await signUp(EMAILS.dm, password);
  const CORA = await signUp(EMAILS.cora, password);
  const KAEL = await signUp(EMAILS.kael, password);
  const LIO = await signUp(EMAILS.lio, password);
  log('uids', { DM, CORA, KAEL, LIO });
  for (const [uid, name, email] of [[DM, 'Dana', EMAILS.dm], [CORA, 'Cora', EMAILS.cora], [KAEL, 'Kael', EMAILS.kael], [LIO, 'Lio', EMAILS.lio]]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  const settings = {
    showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: true, showMonsterNames: true,
    allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
    playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
    lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
  };
  await put(`campaigns/${cid}`, {
    name: 'Permissions Table', description: 'V-PERM probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-PRM1',
    memberUids: [DM, CORA, KAEL, LIO], sharedMonsterPackIds: [], sharedMapIds: [MAP], hiddenCharacterIds: ['lioChar'],
    createdAt: new Date(), updatedAt: new Date(), settings,
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${CORA}`, { role: 'co-dm', username: 'Cora', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${LIO}`, { role: 'player', username: 'Lio', characterIds: ['lioChar'], joinedAt: new Date() });
  // A second campaign whose session still points at a map deleted from Dana's My Content.
  await put(`campaigns/${cid2}`, {
    name: 'Dead Map Table', description: 'V-PERM probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-PRM2',
    memberUids: [DM, KAEL], sharedMonsterPackIds: [], sharedMapIds: [], createdAt: new Date(), updatedAt: new Date(), settings,
  });
  await put(`campaigns/${cid2}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid2}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid2}/session/current`, { mapId: 'vttPermGoneMap', mapName: 'The Old Crypt', dmUid: DM, state: 'active' });

  const ALL_CELLS = Array.from({ length: 12 * 10 }, (_, i) => `${i % 12},${Math.floor(i / 12)}`);
  const character = (owner, name, cls, extra = {}) => ({
    ownerUid: owner, name, visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    level: 1, race: 'Human', className: cls,
    payload: {
      version: 3, name, level: 1, classInternalId: cls === 'Ranger' ? 'ID_FMP_CLASS_5' : 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
      baseAbilities: { Str: 14, Con: 12, Dex: 16, Int: 10, Wis: 14, Cha: 10 },
      resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: [], ...extra,
    },
  });
  // A builder save stamps the class's granted powers on cachedStats; Hunter's Quarry is the ranger's (prod entry
  // 5e0b6ec6…, ID_FMP_POWER_5598).
  await put('characters/kaelChar', {
    // V-PERM-B (step 5b): Inspiring Word for the heal by token click, a longsword for the basic attack.
    ...character(KAEL, 'Kael Stormborn', 'Ranger', { selectedPowers: { 'Encounter:0': INSPIRING_WORD }, selectedEquipment: [LONGSWORD] }),
    cachedStats: { maxHp: 24, surgesPerDay: 7, surgeValue: 6, speed: 6, grantedPowers: [{ id: '5e0b6ec6-ed88-47e9-83fe-11ef1b952dc7', name: "Hunter's Quarry" }] },
  });
  await put('characters/lioChar', character(LIO, 'Lio Ashveil', 'Fighter'));
  const live = (hp) => ({
    currentHp: hp, maxHp: 24, tempHp: 0, surgesUsed: 0, maxSurges: 7, surgeValue: 6, actionPoints: 1, milestones: 0,
    conditions: hp <= 0 ? ['dying'] : [], ongoingDamage: [], powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '',
    campaignId: cid, updatedAt: new Date(), updatedBy: 'seed',
  });
  await put('characters/kaelChar/live/current', live(24));   // dropped to 0 before step 6
  await put('characters/lioChar/live/current', live(24));
  // The map was shared when Lio was not yet a member: he is not in sharedWith, and it carries no campaignIds yet
  // (shared before 0.8.351) — Dana's table stamps it.
  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Crossroads', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [KAEL, CORA] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: {}, walls: [], doors: [], objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    tokens: [], fog: { mode: 'manual', revealedCells: ALL_CELLS, exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Crossroads', dmUid: DM, state: 'active' });
  // The DM has revealed the whole room (manual fog with nothing revealed hides the orc from Kael — nothing to target).
  await put(`campaigns/${cid}/session/current/mapState/fog`, { fogMode: 'manual', revealedCells: ALL_CELLS, exploredCells: [] });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 6, size: 'medium', monsterData: null, ...o,
  });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, tok({
    id: KAEL_TOK, name: 'Kael Stormborn', x: 2, y: 3, color: 4491468, initials: 'K', currentHp: 24, maxHp: 24,
    characterId: 'kaelChar', ownerId: KAEL, isPlayerControlled: true, initiativeModifier: 3,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${ORC_TOK}`, tok({
    id: ORC_TOK, name: 'Orc Raider', x: 3, y: 3, color: 13382451, initials: 'OR', currentHp: 46, maxHp: 46,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, encounterLabel: 'Orc Raider',
    monsterData: JSON.stringify(ORC),
  }));
  await put(`campaigns/${cid}/session/current/tokens/${LIO_TOK}`, tok({
    id: LIO_TOK, name: 'Lio Ashveil', x: 8, y: 6, color: 4491468, initials: 'L', currentHp: 24, maxHp: 24,
    characterId: 'lioChar', ownerId: LIO, isPlayerControlled: true, initiativeModifier: 1,
  }));
  // V-PERM-B (step 5b): the DM's Town Guard — an ally NPC with no character, owned by the DM, so Kael's screen may not
  // write it: his Inspiring Word on it goes to the table's DMs. 10 of 27 HP (surge value 6, + 1d6 → 17..22).
  await put(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`, tok({
    id: GUARD_TOK, name: 'Town Guard', x: 1, y: 3, color: 3381606, initials: 'TG', currentHp: 10, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, alignment: 'ally', initiativeModifier: 2,
    monsterData: JSON.stringify({ ...ORC, id: 'mm-guard', name: 'Town Guard', hp: 27, bloodiedValue: 13, alignment: 'lawful good' }),
  }));
  // A second DM-run ally in the burst, so Inspiring Word's "one ally" is a pick (a click on the guard), not automatic.
  await put(`campaigns/${cid}/session/current/tokens/tok-acolyte`, tok({
    id: 'tok-acolyte', name: 'Mira Acolyte', x: 2, y: 1, color: 3381606, initials: 'MA', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, alignment: 'ally', initiativeModifier: 2,
    monsterData: JSON.stringify({ ...ORC, id: 'mm-acolyte', name: 'Mira Acolyte', hp: 27, bloodiedValue: 13, alignment: 'good' }),
  }));
  // An active fight; Kael's row is the one a player's own initiative roll adds (token, no charId). He goes down before step 6.
  await put(`campaigns/${cid}/encounter/current`, {
    active: true, round: 2, turnIndex: 0, groupInitiative: false, interruptingCombatantId: null, updatedBy: DM, updatedAt: new Date(),
    combatants: [
      { id: 'row-kael', name: 'Kael Stormborn', type: 'pc', initiative: 15, initiativeModifier: 3, charId: null, tokenId: KAEL_TOK,
        hp: 24, maxHp: 24, conditions: [], isDelayed: false, isReadied: false, isHidden: false, isDefeated: false,
        immediateUsedThisRound: false, ownerId: KAEL },
      { id: 'row-orc', name: 'Orc Raider', type: 'monster', initiative: 12, initiativeModifier: 5, charId: null, tokenId: ORC_TOK,
        hp: 46, maxHp: 46, conditions: [], isDelayed: false, isReadied: false, isHidden: false, isDefeated: false,
        immediateUsedThisRound: false, ownerId: DM },
    ],
  });
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set VTT_PERM_PORT`);
  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');

  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  const contexts = {};
  async function seat(label, email) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts[label] = context;
    await context.addInitScript((done) => {
      try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); localStorage.setItem('heroic4e_dice3d_on', '0'); } catch { /* ignore */ }
    }, TUTORIALS);
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    const page = await context.newPage();
    watch(page, label);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await pause(2500);
    return page;
  }
  function watch(page, label) {
    page.on('dialog', d => d.accept());
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => {
      const t = m.text();
      if (m.type() === 'error') errors.push({ label, kind: 'console', text: t.slice(0, 400) });
      // Not an error by itself (a deleted map answers a player permission-denied, which the table reads as
      // "unavailable" and logs) — kept as a fact so the report can say which permission lines appeared.
      if (/insufficient permissions|permission-denied/i.test(t)) (facts.permissionLines ??= []).push(`${label} ${m.type()}: ${t.slice(0, 160)}`);
    });
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  const openTable = async (page, campaign = cid) => {
    await page.goto(`${BASE}/campaign/${campaign}/vtt`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('canvas', { timeout: 120_000 });
    await page.waitForFunction(() => !!window.__heroic4eEngine, null, { timeout: 60_000 });
  };
  /** What this tab's board holds for one token: in the store, kept from this viewer, its container drawn. */
  const board = (page, id) => page.evaluate(async (tokenId) => {
    const { useMapEditorStore } = await import('/src/stores/mapEditor.ts');
    const s = useMapEditorStore();
    const eng = window.__heroic4eEngine;
    const c = eng?.tokenContainers?.get(tokenId);
    return {
      inStore: s.tokens.some(t => t.id === tokenId),
      keptFromMe: !!eng?.playerHiddenTokenIds?.has(tokenId),
      drawn: !!c && c.visible !== false,
      alpha: c ? c.alpha : null,
      grid: [s.gridWidth, s.gridHeight],
      isDMView: s.isDMView,
    };
  }, id);

  const dm = await seat('dm', EMAILS.dm);

  await step('1. the owner opens the table: the map gets the campaign stamp, the hidden character\'s token its flag', async () => {
    await openTable(dm);
    const map = await until(async () => { const m = await get(`users/${DM}/editorMaps/${MAP}`); return (m?.meta?.campaignIds ?? []).includes(cid) ? m : null; }, 30_000);
    if (!map) throw new Error('the map never got meta.campaignIds');
    facts.mapMeta = { campaignIds: map.meta.campaignIds, sharedWith: map.meta.sharedWith.length };
    const lio = await until(async () => { const t = await get(`campaigns/${cid}/session/current/tokens/${LIO_TOK}`); return t?.hidden === true ? t : null; }, 30_000);
    if (!lio) throw new Error('Lio\'s token was not flagged hidden');
    facts.lioTokenDoc = { hidden: lio.hidden, hiddenWithCharacter: lio.hiddenWithCharacter };
    if (lio.hiddenWithCharacter !== true) throw new Error('hiddenWithCharacter missing');
    await shot(dm, '01-owner-table');
    await dm.close();
  });

  const cora = await seat('cora', EMAILS.cora);
  const kael = await seat('kael', EMAILS.kael);

  await step('2. the co-DM and Kael open the table (the owner has left)', async () => {
    await openTable(cora);
    await openTable(kael);
    await until(async () => (await board(cora, ORC_TOK)).inStore && (await board(kael, ORC_TOK)).inStore, 30_000);
    await pause(3000);
  });

  await step('3. the hidden-character board: Kael\'s board does not draw Lio\'s token; the co-DM\'s draws it dimmed', async () => {
    const k = await until(async () => { const b = await board(kael, LIO_TOK); return b.keptFromMe ? b : null; }, 15_000);
    const c = await board(cora, LIO_TOK);
    facts.hiddenBoard = { kael: k ?? await board(kael, LIO_TOK), cora: c };
    if (!k) throw new Error('Kael\'s board does not keep Lio\'s token from him');
    if (k.drawn) throw new Error('Kael\'s board still draws Lio\'s token');
    if (!c.isDMView || c.keptFromMe || !c.drawn || c.alpha !== 0.4) throw new Error(`the co-DM's board: ${JSON.stringify(c)}`);
    await shot(kael, '03-kael-board-no-lio');
  });

  const lio = await seat('lio', EMAILS.lio);
  await step('4. the late joiner: Lio\'s table loads the map with no re-share, and he sees his own token', async () => {
    await openTable(lio);
    const b = await until(async () => { const x = await board(lio, LIO_TOK); return x.inStore && x.grid[0] === 12 ? x : null; }, 30_000);
    facts.lateJoiner = b ?? await board(lio, LIO_TOK);
    if (!b) throw new Error(`the map did not load for Lio: ${JSON.stringify(facts.lateJoiner)}`);
    if (b.keptFromMe || !b.drawn) throw new Error('Lio cannot see his own token');
    const toast = await lio.locator('text=could not be opened from your account').count();
    const failed = await lio.locator('text=Failed to load map').count();
    if (toast || failed) throw new Error('Lio was told the map is not shared with him');
    await shot(lio, '04-lio-late-joiner');
  });

  await step('5. the designation relay: Kael\'s Hunter\'s Quarry on the orc is written by the co-DM\'s tab', async () => {
    const card = kael.locator('.power-card', { hasText: "Hunter's Quarry" }).first();
    try { await card.waitFor({ timeout: 60_000 }); } catch (e) {
      facts.kaelPowerCards = await kael.locator('.power-card').allInnerTexts().catch(() => []);
      throw e;
    }
    await card.click();
    await kael.locator('.roll-btn', { hasText: 'Target' }).first().click({ timeout: 10_000 });
    facts.aimBefore = await kael.evaluate(() => window.__h4eEngine.aoeState?.() ?? null);
    for (let i = 0; i < 3; i++) {
      // A real mouse over the orc's square (the canvas's own pointer path), then a click.
      const pt = await kael.evaluate((c) => window.__h4eEngine.cellPoint(c), ORC_CELL);
      if (pt) {
        await kael.mouse.move(pt.x - 6, pt.y - 6);
        await kael.mouse.move(pt.x, pt.y, { steps: 4 });
        await pause(300);
        await kael.mouse.click(pt.x, pt.y);
      } else {
        await kael.evaluate((c) => window.__h4eEngine.hoverCell(c), ORC_CELL);
        await kael.evaluate((c) => window.__h4eEngine.tapCell(c), ORC_CELL);
      }
      await pause(600);
      if (await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Roll vs|Confirm|Use/ }).count()) break;
    }
    facts.aimAfter = await kael.evaluate(() => window.__h4eEngine.aoeState?.() ?? null);
    facts.aoeBar = await kael.locator('.aoe-bar').first().innerText({ timeout: 2000 }).catch(() => null);
    facts.toasts = await kael.locator('.toast, [class*="toast"]').allInnerTexts().catch(() => []);
    await shot(kael, '05a-kael-aim');
    const confirm = kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Roll vs|Confirm|Use/ }).first();
    facts.designationConfirm = await confirm.innerText().catch(() => null);
    await confirm.click({ timeout: 10_000 });
    const orc = await until(async () => {
      const t = await get(`campaigns/${cid}/session/current/tokens/${ORC_TOK}`);
      return (t?.activeConditions ?? []).some(c => c.conditionId === 'quarry') ? t : null;
    }, 30_000);
    facts.orcConditions = (orc ?? await get(`campaigns/${cid}/session/current/tokens/${ORC_TOK}`))?.activeConditions;
    if (!orc) throw new Error('the quarry never reached the orc\'s token document');
    const left = (await list(`campaigns/${cid}/session/current/prompts`)).filter(p => p.toUid === 'table-dms');
    facts.relaysLeft = left.length;
    if (left.length) throw new Error(`${left.length} relay(s) left unclaimed`);
    const coraSees = await cora.evaluate(async (id) => {
      const { useMapEditorStore } = await import('/src/stores/mapEditor.ts');
      return (useMapEditorStore().tokens.find(t => t.id === id)?.activeConditions ?? []).map(c => `${c.conditionId}<${c.source}`);
    }, ORC_TOK);
    facts.coraSeesOrc = coraSees;
    const logLines = (await list(`campaigns/${cid}/log`)).map(l => l.message);
    facts.designationLog = logLines.filter(m => /quarry/i.test(m));
    await shot(kael, '05-kael-quarry');
  });

  // ── V-PERM-B ───────────────────────────────────────────────────────────────────────────────────────────────────────
  const promptsLeft = async () => {
    const all = await list(`campaigns/${cid}/session/current/prompts`);
    return { toOwner: all.filter(p => p.toUid === DM).map(p => p.kind), toDms: all.filter(p => p.toUid === 'table-dms').map(p => p.kind) };
  };
  /** The turn's action budget asks before a second standard / minor ("Use anyway") — the table allows it here. */
  const useAnyway = async (page) => {
    const b = page.locator('.toast-item button', { hasText: 'Use anyway' }).first();
    if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await pause(600); return true; }
    return false;
  };
  await step('5b. the co-DM alone: Kael\'s damage request and his heal by token click are written by the co-DM\'s tab', async () => {
    await kael.keyboard.press('Escape').catch(() => {});
    await pause(500);
    // (a) the damage request: Melee Basic Attack on the orc (selected) → Roll Attack → the request goes to the DMs.
    const orcHp = async () => (await get(`campaigns/${cid}/session/current/tokens/${ORC_TOK}`))?.currentHp ?? null;
    const before = await orcHp();
    facts.orcHpBefore = before;
    let after = null;
    for (let i = 0; i < 4 && after == null; i++) {
      await kael.evaluate((ids) => window.__h4eEngine.select(ids), [ORC_TOK]);
      await pause(400);
      const mba = kael.locator('.power-card', { hasText: 'Melee Basic Attack' }).first();
      try { await mba.waitFor({ timeout: 30_000 }); } catch (e) {
        facts.kaelPowerCards5b = await kael.locator('.power-card').allInnerTexts().catch(() => []);
        throw e;
      }
      await mba.click();
      await pause(500);
      if (await useAnyway(kael)) await pause(300);
      const roll = kael.locator('.roll-btn', { hasText: 'Roll Attack' }).first();
      if (await roll.isVisible().catch(() => false)) await roll.click({ timeout: 10_000 });
      await pause(800);
      await useAnyway(kael);
      after = await until(async () => { const hp = await orcHp(); return hp != null && before != null && hp < before ? hp : null; }, 12_000);
      facts[`attack5b_${i + 1}`] = after == null ? 'no damage landed (a miss?)' : `orc ${before} → ${after}`;
      await kael.keyboard.press('Escape').catch(() => {});
    }
    facts.orcHpAfter = after;
    await shot(cora, '05b-cora-orc-damaged');
    if (after == null) throw new Error('no damage request reached the orc in 4 attacks');
    const logLines = (await list(`campaigns/${cid}/log`)).map(l => l.message);
    facts.damageLog = logLines.filter(m => /applies .*damage/i.test(m));
    facts.promptsAfterDamage = await promptsLeft();
    if (facts.promptsAfterDamage.toOwner.length) throw new Error(`a prompt still waits for the closed owner's tab: ${facts.promptsAfterDamage.toOwner}`);
    if (facts.promptsAfterDamage.toDms.length) throw new Error(`a prompt to the DMs was left unclaimed: ${facts.promptsAfterDamage.toDms}`);

    // (b) the heal by token click: Inspiring Word → Target → burst on Kael's square → Confirm → the pick banner →
    //     a click on the DM's Town Guard.
    await kael.evaluate(() => window.__h4eEngine.select([]));
    // The attack's result bar ("1 hit · Ask DM to apply · Dismiss") stays up and keeps the basic attack selected.
    for (const b of await kael.locator('button', { hasText: /^\s*Dismiss\s*$/ }).all()) {
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    }
    await pause(500);
    const guardBefore = (await get(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`))?.currentHp ?? 0;
    facts.guardHpBefore = guardBefore;
    // Arm the card and open its burst; retried — the card's Target button can take a moment to appear after the
    // attack's result bar closes.
    let aiming = false;
    for (let i = 0; i < 3 && !aiming; i++) {
      const card = kael.locator('.power-card', { hasText: 'Inspiring Word' }).first();
      await card.click({ timeout: 30_000 });
      const target = kael.locator('.roll-btn', { hasText: 'Target' }).first();
      if (!(await target.waitFor({ timeout: 5_000 }).then(() => true, () => false))) { facts[`healArm${i + 1}`] = 'no Target button'; continue; }
      await target.click({ timeout: 10_000 });
      await pause(600);
      // The turn's action budget may ask first (Hunter's Quarry, step 5, is a minor action too).
      if (await useAnyway(kael)) facts.healBudgetAsked = true;
      aiming = await kael.waitForSelector('.aoe-bar', { timeout: 5_000 }).then(() => true, () => false);
      facts[`healArm${i + 1}`] = aiming ? 'aiming' : 'no burst bar';
    }
    if (!aiming) {
      facts.kaelToasts5bAim = await kael.locator('.toast-item').allInnerTexts().catch(() => []);
      await shot(kael, '05b-kael-heal-no-aim');
      throw new Error('Inspiring Word never opened its burst');
    }
    // The token click: aim the burst's one target at the guard's square (a real mouse click on its token). Tapping
    // Kael's own square picks Kael — the heal then lands on him, which an earlier run showed.
    for (let i = 0; i < 3; i++) {
      const pt = await kael.evaluate((c) => window.__h4eEngine.cellPoint(c), GUARD_CELL);
      if (pt) {
        await kael.mouse.move(pt.x - 6, pt.y - 6);
        await kael.mouse.move(pt.x, pt.y, { steps: 4 });
        await pause(300);
        await kael.mouse.click(pt.x, pt.y);
      } else {
        await kael.evaluate((c) => window.__h4eEngine.hoverCell(c), GUARD_CELL);
        await kael.evaluate((c) => window.__h4eEngine.tapCell(c), GUARD_CELL);
      }
      await pause(500);
      if (await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).count()) break;
    }
    facts.aoeBarAimed5b = await kael.locator('.aoe-bar').first().innerText({ timeout: 1000 }).catch(() => null);
    await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).first().click({ timeout: 10_000 });
    await pause(500);
    await useAnyway(kael);
    // With the guard picked the heal lands at once; with several allies still open, the pick banner asks — then the
    // click on the guard's token answers it.
    const banner = kael.locator('.token-pick-banner');
    const guardHp = async () => (await get(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`))?.currentHp ?? 0;
    const asked = await until(async () => (await banner.isVisible().catch(() => false)) || (await guardHp()) > guardBefore, 15_000);
    if (!asked) {
      facts.kaelToasts5bConfirm = await kael.locator('.toast-item').allInnerTexts().catch(() => []);
      facts.allyHp5b = [await guardHp(), (await get(`campaigns/${cid}/session/current/tokens/tok-acolyte`))?.currentHp];
      facts.prompts5b = await list(`campaigns/${cid}/session/current/prompts`).then(l => l.map(p => `${p.kind}>${p.toUid === 'table-dms' ? 'dms' : p.toUid}`));
      facts.log5b = (await list(`campaigns/${cid}/log`)).map(l => l.message).slice(-8);
      await shot(kael, '05b-kael-heal-nothing');
      throw new Error('after Confirm: no pick banner and no heal on the guard');
    }
    if (await banner.isVisible().catch(() => false)) {
      facts.healPath = 'pick banner, then a click on the guard';
      facts.healBanner = (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 260);
      await shot(kael, '05b-kael-heal-pick');
      const p = await kael.evaluate((c) => window.__h4eEngine.cellPoint(c), GUARD_CELL);
      if (p) await kael.mouse.click(p.x, p.y);
      else await kael.evaluate((c) => window.__h4eEngine.tapCell(c), GUARD_CELL);
    } else {
      facts.healPath = 'the guard clicked as the burst\'s target';
    }
    const healed = await until(async () => { const t = await get(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`); return (t?.currentHp ?? 0) > guardBefore ? t.currentHp : null; }, 15_000);
    facts.guardHpAfter = healed ?? (await get(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`))?.currentHp ?? null;
    facts.kaelToasts5b = await kael.locator('.toast-item').allInnerTexts().catch(() => []);
    await shot(cora, '05b-cora-guard-healed');
    if (healed == null) throw new Error(`the guard was not healed (${guardBefore})`);
    // a sheet-less 27-HP ally: surge value 6, + 1d6 → 7..12 (capped at 27)
    if (healed < Math.min(27, guardBefore + 7) || healed > Math.min(27, guardBefore + 12)) throw new Error(`heal ${guardBefore} → ${healed} outside 7..12`);
    facts.promptsAfterHeal = await promptsLeft();
    if (facts.promptsAfterHeal.toOwner.length || facts.promptsAfterHeal.toDms.length) throw new Error(`prompts left: ${JSON.stringify(facts.promptsAfterHeal)}`);
    const coraSeesGuard = await cora.evaluate(async (id) => {
      const { useMapEditorStore } = await import('/src/stores/mapEditor.ts');
      return useMapEditorStore().tokens.find(t => t.id === id)?.currentHp ?? null;
    }, GUARD_TOK);
    facts.coraSeesGuardHp = coraSeesGuard;
    await kael.keyboard.press('Escape').catch(() => {});
  });

  const deathPips = (page) => page.evaluate(() => {
    const el = [...document.querySelectorAll('.ds-pips')][0];
    return el ? (el.textContent ?? '').trim() : null;
  });
  await step('6. a player\'s death save: kept on the live doc, shown on the co-DM\'s tracker, and still there after a reload', async () => {
    let fails = 0;
    await kael.keyboard.press('Escape').catch(() => {});   // nothing left aiming from the step before
    // Kael goes down (the DM's damage, written with the emulator's owner bypass): his live doc at 0 and dying, his
    // tracker row defeated — the row's 💀 Death Save appears.
    await put('characters/kaelChar/live/current', { ...live(0), updatedBy: DM });
    const encNow = await get(`campaigns/${cid}/encounter/current`);
    encNow.combatants[0] = { ...encNow.combatants[0], hp: 0, isDefeated: true, conditions: ['dying'] };
    await put(`campaigns/${cid}/encounter/current`, encNow);
    await kael.locator('.death-save-btn').first().waitFor({ timeout: 30_000 });
    for (let i = 0; i < 12 && fails < 1; i++) {
      await kael.locator('.death-save-btn').first().click({ timeout: 15_000 });
      await pause(1800);
      const live = await get('characters/kaelChar/live/current');
      fails = live?.deathSaves?.failures ?? 0;
      facts.deathSaveClicks = i + 1;
    }
    if (fails < 1) throw new Error('no failed death save landed on the live doc in 12 rolls');
    facts.liveFailures = fails;
    const want = '✖'.repeat(Math.min(3, fails));
    const coraPips = await until(async () => { const p = await deathPips(cora); return p?.startsWith(want) ? p : null; }, 15_000);
    facts.coraPips = coraPips ?? await deathPips(cora);
    if (!coraPips) throw new Error(`the co-DM's tracker shows ${facts.coraPips}, the live doc ${fails}`);
    await kael.reload({ waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('canvas', { timeout: 120_000 });
    const kaelPips = await until(async () => { const p = await deathPips(kael); return p?.startsWith(want) ? p : null; }, 30_000);
    facts.kaelPipsAfterReload = kaelPips ?? await deathPips(kael);
    if (!kaelPips) throw new Error(`after a reload Kael's tracker shows ${facts.kaelPipsAfterReload}`);
    const enc = await get(`campaigns/${cid}/encounter/current`);
    facts.encounterRowFails = enc?.combatants?.[0]?.deathSaveFails ?? null;
    await shot(kael, '06-kael-death-save-after-reload');
  });

  await step('7. the dead-map clear: Kael opens a table whose map was deleted; the table opens and the pointer clears', async () => {
    await kael.goto(`${BASE}/campaign/${cid2}/vtt`, { waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('canvas', { timeout: 120_000 });
    const sess = await until(async () => { const s = await get(`campaigns/${cid2}/session/current`); return s && s.mapId == null ? s : null; }, 30_000);
    facts.deadMapSession = sess ? { mapId: sess.mapId, mapName: sess.mapName } : await get(`campaigns/${cid2}/session/current`);
    if (!sess) throw new Error('the session still points at the deleted map');
    if (await kael.locator('text=Failed to load map').count()) throw new Error('the page error replaced the table');
    await shot(kael, '07-kael-dead-map');
  });
} catch (e) {
  results.push({ name: 'harness', ok: false, error: String(e?.stack ?? e).slice(0, 1200) });
  log('HARNESS FAIL', e);
} finally {
  try { await browser?.close(); } catch { /* fine */ }
  killTree(vite);
  const relevant = errors.filter(e => !/favicon|analytics|snapshot listener|ERR_CONNECTION_REFUSED|Failed to load resource/i.test(e.text));
  writeFileSync(`${OUT}/results.json`, JSON.stringify({ results, facts }, null, 2));
  writeFileSync(`${OUT}/errors.json`, JSON.stringify(relevant, null, 2));
  const failed = results.filter(r => !r.ok);
  log(`${results.length - failed.length}/${results.length} steps ok; ${relevant.length} console/page errors`);
  for (const e of relevant.slice(0, 20)) log('  err', e.label, e.kind, e.text.slice(0, 200));
  console.log(JSON.stringify(facts, null, 2));
  process.exitCode = failed.length || relevant.length ? 1 : 0;
}
