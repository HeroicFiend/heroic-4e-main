/**
 * 0.8.353 (V-CTABLE2): this copy of scripts/check-table-engine-b-1105.mjs runs on its OWN emulator port set (auth 9392,
 * firestore 8382, storage 9492, hub 4632, logging 4732; Vite 5338 — the client reads VITE_FIREBASE_EMULATOR_*_PORT) so it
 * can run beside another lane's emulators, and adds one step: the monster panel's condition toggle and damage during the
 * run go into the engine. It stops only the JVMs it started (this checkout's, by command line).
 *
 * (original header follows)
 * V-TABLE-B (0.8.351): "Run with the engine" at a campaign table, part two — a headless click-through against the
 * emulators (auth + Firestore + Storage, the REAL firestore.rules) of the paths no probe had driven: the Encounter
 * panel's Place, a co-DM hosting, the saved HP/surge numbers on the strip, a lapsed DM reaction window answered by the
 * monster's AI, the DM's mouse drag, the DM's misc numbers, a seat-hidden attacker unnamed on that seat, a wall card
 * placed on the map, the brain toggle, reinforcements, Tokens-panel HP, floors (bring a creature here, switch the
 * fight's floor), per-seat explored squares across a reload, the DM's fog brush mid-run, a reload of the HOST tab
 * mid-run, a player-seat creature's own turn, a phone viewport, and End's write-back.
 *
 * The dev client runs in VITE_FIREBASE_EMULATORS mode; compendium reads (the Encounter panel's search, the character's
 * derivation) go through the dev proxy to the production API, read-only. Accounts are created in the auth emulator with a
 * random password — nothing hard-coded, no production writes. Built on scripts/check-table-engine-dm-1105.mjs
 * (V-TABLE-A): it waits while another emulator run is up and stops only THIS checkout's emulator JVMs.
 *
 * Cast: Dana (owner DM) · Cora (co-DM, member row 'co-dm') · Kael (player, "Kael Stormborn"). Map "Two Floors": Ground
 * (12×10, open) and Cellar (a wall down x=6). Ground: Kael 2,3 · Kobold Wallcaller 3,3 (DM's; slowed save ends, grabbed,
 * marked by Kael on its token) · Town Guard 1,1 (party side, handed to Kael). Cellar: Goblin Lurker 5,5.
 *
 *   node scripts/check-table-engine-b-1105.mjs
 * Screenshots + results.json + errors.json go to TABLE_B_OUT (default .local/probe-out/table-engine-b-1105).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.TABLE_B_OUT || '.local/probe-out/ctable2-engine-1106';

// ── Launcher (V-TABLE-A's: wait for other runs, stop only this checkout's JVMs) ─────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  delete cfg.functions;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9392 },
    firestore: { host: '127.0.0.1', port: 8382 },
    storage: { host: '127.0.0.1', port: 9492 },
    hub: { host: '127.0.0.1', port: 4632 },
    logging: { host: '127.0.0.1', port: 4732 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.ctable2-engine-1106.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  const busy = () => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8382,9392,9492,4632,4732,5338 }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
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
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-ctable2-engine-1106.mjs"`,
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
const AUTH = 'http://127.0.0.1:9392';
const PORT = Number(process.env.TABLE_B_PORT || 5338);
const BASE = `http://127.0.0.1:${PORT}`;
mkdirSync(OUT, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[+${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s]`, ...a);
const results = [];
const facts = {};
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); log('ok  ', name); }
  catch (e) { results.push({ name, ok: false, error: String(e?.message ?? e).slice(0, 700) }); log('FAIL', name, '—', String(e?.message ?? e).slice(0, 700)); }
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
/**
 * 0.8.353 (V-CTABLE2): this copy of scripts/check-table-engine-b-1105.mjs runs on its OWN emulator port set (auth 9392,
 * firestore 8382, storage 9492, hub 4632, logging 4732; Vite 5338 — the client reads VITE_FIREBASE_EMULATOR_*_PORT) so it
 * can run beside another lane's emulators, and adds one step: the monster panel's condition toggle and damage during the
 * run go into the engine. It stops only the JVMs it started (this checkout's, by command line).
 *
 * (original header follows) A partial update (only the named fields), as a client's updateDoc. */
async function patch(path, data) {
  const mask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const r = await fetch(`${FS}/${path}?${mask}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...OWNER },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)])) }),
  });
  if (!r.ok) throw new Error(`patch ${path}: ${r.status} ${await r.text()}`);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-ctable2-engine-1106' }),
      VITE_FIREBASE_EMULATOR_AUTH_PORT: '9392', VITE_FIREBASE_EMULATOR_FIRESTORE_PORT: '8382', VITE_FIREBASE_EMULATOR_STORAGE_PORT: '9492',
      VITE_API_URL: '' },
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

const statBlock = (o) => ({
  level: 1, groupRole: 'standard', origin: 'natural', type: 'humanoid', size: 'small', keywords: [],
  abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
  hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13,
  speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
  resistances: [], immunities: [], vulnerabilities: [], perception: 0, senses: [], languages: ['Common'], skills: {},
  equipment: [], alignment: 'evil', xp: 100, tags: [], createdBy: 'compendium', createdAt: 0, updatedAt: 0, traits: [], ...o,
});
const SPEAR = { id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
  range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' };
const KOBOLD = statBlock({ id: 'mm-kobold-wall', name: 'Kobold Wallcaller', role: 'controller', powers: [SPEAR,
  { id: 'p4', name: 'Stone Wall', actionType: 'standard', usage: 'encounter', keywords: ['conjuration'], sortOrder: 1,
    range: 'Area wall 3 within 10', attackType: 'area', attackBonus: 4, defense: 'Reflex', hitDamage: '1d6 damage', targets: 'Each creature in the wall' },
  { id: 'p5', name: 'Wall of Thorns', actionType: 'standard', usage: 'encounter', keywords: ['conjuration', 'primal'], sortOrder: 2,
    range: 'Area wall 3 within 5', attackType: 'area', targets: '', effect: 'The kobold conjures a wall of thorns in contiguous squares. The wall blocks movement and lasts until the end of the encounter.' }] });
const GOBLIN = statBlock({ id: 'mm-goblin-lurker', name: 'Goblin Lurker', role: 'lurker', powers: [SPEAR] });
const GUARD = statBlock({ id: 'mm-guard', name: 'Town Guard', role: 'soldier', size: 'medium', alignment: 'good', powers: [SPEAR] });

const password = randomBytes(12).toString('hex');
const cid = 'tableEngineBCamp';
const MAP = 'tableMapB';
const KAEL_TOK = 'tok-kael';
const KOB_TOK = 'tok-kobold';
const GUARD_TOK = 'tok-guard';
const GOB_TOK = 'tok-goblin';
const CS = 64;
let vite;
let browser;
const errors = [];
try {
  const DM = await signUp('dana.tableb@example.test', password);
  const CORA = await signUp('cora.tableb@example.test', password);
  const KAEL = await signUp('kael.tableb@example.test', password);
  facts.uids = { DM, CORA, KAEL };
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.tableb@example.test'], [CORA, 'Cora', 'cora.tableb@example.test'], [KAEL, 'Kael', 'kael.tableb@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'Engine Table (part two)', description: 'V-TABLE-B probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-TBLB',
    memberUids: [DM, CORA, KAEL], sharedMonsterPackIds: [], sharedMapIds: [MAP], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: true, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${CORA}`, { role: 'co-dm', username: 'Cora', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelCharB'], joinedAt: new Date() });
  // A save with NO cachedStats (F-TABLE's case): the strip used to read 30/8.
  await put('characters/kaelCharB', {
    ownerUid: KAEL, name: 'Kael Stormborn', visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    level: 1, race: 'Human', className: 'Fighter',
    payload: {
      version: 3, name: 'Kael Stormborn', level: 1, classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
      baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 10 },
      resolvedChoices: {}, trainedSkills: [], selectedFeats: [],
      selectedPowers: { 'At-Will:0': { id: '2511b109-7542-41a3-8205-b2231b6d11b0', internalId: 'ID_FMP_POWER_992', name: 'Cleave' } },
      selectedEquipment: [
        { id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', acquiredFree: true },
      ],
    },
  });
  await put('characters/kaelCharB/live/current', {
    currentHp: 20, maxHp: 29, tempHp: 0, surgesUsed: 1, maxSurges: 11, surgeValue: 7, actionPoints: 1, milestones: 0,
    conditions: ['weakened', 'mounted'], saveEnds: ['weakened'], conditionDurations: { mounted: 'encounter' },
    ongoingDamage: [], powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '',
    updatedAt: new Date(), updatedBy: KAEL,
  });
  const floorData = (walls) => ({
    tiles: {}, walls, doors: [], objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    fogRevealed: [], exploredCells: [], backgroundImageUrl: null, backgroundOpacity: 1,
  });
  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Two Floors', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [CORA, KAEL] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: {}, walls: [], doors: [],
    objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    floors: [
      { id: 0, name: 'Ground', data: floorData([]) },
      { id: 1, name: 'Cellar', data: floorData([{ id: 'cw1', x1: 6 * CS, y1: 0, x2: 6 * CS, y2: 6 * CS, type: 'normal' }]) },
    ],
    activeFloor: 0,
    tokens: [], fog: { mode: 'lineOfSight', revealedCells: [], exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Two Floors' });
  await put(`campaigns/${cid}/session/current/mapState/fog`, { revealedCells: [], exploredCells: [], fogMode: 'manual', updatedAt: new Date() });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 6, ...o,
  });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, tok({
    id: KAEL_TOK, name: 'Kael Stormborn', x: 2, y: 3, size: 'medium', color: 4491468, initials: 'K', currentHp: 20, maxHp: 29,
    characterId: 'kaelCharB', ownerId: KAEL, isPlayerControlled: true, initiativeModifier: 1, monsterData: null,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`, tok({
    id: KOB_TOK, name: 'Kobold Wallcaller', x: 3, y: 3, size: 'small', color: 13382451, initials: 'KW', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, encounterLabel: 'Kobold Wallcaller',
    monsterData: JSON.stringify(KOBOLD), markedBy: 'Kael Stormborn', markSource: 'Combat Challenge',
    activeConditions: [
      { conditionId: 'slowed', duration: { type: 'saveEnds' }, source: 'Dana' },
      { conditionId: 'grabbed', duration: { type: 'encounter' }, source: 'Dana' },
    ],
  }));
  await put(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`, tok({
    id: GUARD_TOK, name: 'Town Guard', x: 1, y: 1, size: 'medium', color: 3381606, initials: 'TG', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: KAEL, isPlayerControlled: true, alignment: 'ally', initiativeModifier: 2, monsterData: JSON.stringify(GUARD),
  }));
  await put(`campaigns/${cid}/session/current/tokens/${GOB_TOK}`, tok({
    id: GOB_TOK, name: 'Goblin Lurker', x: 5, y: 5, floor: 1, size: 'small', color: 13382451, initials: 'GL', currentHp: 19, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 4, monsterData: JSON.stringify(GOBLIN),
  }));
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set TABLE_B_PORT`);
  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');

  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email, phone = false) {
    const context = await browser.newContext(phone
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
      : { viewport: { width: 1440, height: 900 } });
    await context.addInitScript((done) => {
      try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); localStorage.setItem('heroic4e_dice3d_on', '0'); } catch { /* ignore */ }
    }, TUTORIALS);
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    const page = await context.newPage();
    page.on('dialog', d => d.accept(d.type() === 'prompt' ? '' : undefined));
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => { if (m.type() === 'error') errors.push({ label, kind: 'console', text: m.text().slice(0, 400) }); });
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await pause(2500);
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  const hook = (page, fn, arg) => page.evaluate(fn, arg);
  async function openTable(p) {
    await p.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await p.waitForSelector('canvas', { timeout: 120_000 });
    await p.waitForFunction(() => !!window.__h4eEngine, null, { timeout: 60_000 });
  }
  const dana = await seat('dana', 'dana.tableb@example.test');
  const cora = await seat('cora', 'cora.tableb@example.test');
  let kael = await seat('kael', 'kael.tableb@example.test');
  const hostState = () => hook(cora, () => { const s = window.__h4eEngine.state(); return s ? JSON.parse(JSON.stringify(s)) : null; });
  const recordCmds = async () => {
    const batches = await list(`campaigns/${cid}/engine/events/batches`);
    return batches.flatMap(b => { try { return JSON.parse(b.json); } catch { return []; } });
  };
  async function openPanel(p, label) {
    const t = p.locator('.panel-toggle', { hasText: label }).first();
    await t.waitFor({ timeout: 30_000 });
    if (!(await t.getAttribute('class'))?.includes('panel-toggle--active')) await t.click();
  }
  async function closePanel(p, label) {
    const t = p.locator('.panel-toggle', { hasText: label }).first();
    if ((await t.count()) && (await t.getAttribute('class'))?.includes('panel-toggle--active')) await t.click();
  }
  /**
 * 0.8.353 (V-CTABLE2): this copy of scripts/check-table-engine-b-1105.mjs runs on its OWN emulator port set (auth 9392,
 * firestore 8382, storage 9492, hub 4632, logging 4732; Vite 5338 — the client reads VITE_FIREBASE_EMULATOR_*_PORT) so it
 * can run beside another lane's emulators, and adds one step: the monster panel's condition toggle and damage during the
 * run go into the engine. It stops only the JVMs it started (this checkout's, by command line).
 *
 * (original header follows) End turns until `id` acts (the DM's creatures on Cora's panel, Kael's through his client, brain ones by waiting). */
  async function advanceTo(id, max = 16) {
    for (let i = 0; i < max; i++) {
      const s = await hostState();
      if (!s) throw new Error('no host state on Cora\'s tab');
      const turn = s.order[s.turnIndex];
      if (s.pendingDecisions.length) {
        await hook(cora, async (ids) => { for (const d of ids) await window.__h4eEngine.host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d, choice: 'default' }); }, s.pendingDecisions.map(d => d.id));
        await pause(800);
        continue;
      }
      if (turn === id) return s;
      const c = s.combatants[turn];
      if (c?.controller === 'host') {
        await hook(cora, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }), turn);
      } else if (c?.controller?.startsWith('player:')) {
        const r = await hook(kael, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn);
        if (!r.accepted) throw new Error(`EndTurn for ${turn} refused: ${r.reasons.join('; ')}`);
      }
      await pause(1800);
    }
    throw new Error(`never reached ${id}'s turn`);
  }

  await step('three seats open the table (Dana the owner, Cora a co-DM, Kael a player)', async () => {
    for (const p of [dana, cora, kael]) await openTable(p);
    await pause(5000);
  });

  await step('the Place UI path: Dana searches the compendium in the Encounter panel and places a Kobold Skirmisher on the map', async () => {
    await openPanel(dana, 'Enc');
    await dana.locator('.picker-search').fill('Kobold Skirmisher');
    await dana.locator('.compendium-search-btn').click({ timeout: 15_000 });
    const item = dana.locator('.picker-item', { hasText: 'Kobold Skirmisher' }).first();
    await item.waitFor({ timeout: 60_000 });
    await item.click();
    await dana.locator('.action-btn--place').click();
    const placed = await until(async () => {
      const toks = await list(`campaigns/${cid}/session/current/tokens`);
      return toks.find(t => /Kobold Skirmisher/.test(t.name ?? '') && t.monsterData) ?? null;
    }, 30_000);
    if (!placed) throw new Error('no placed token with a stat block');
    facts.placed = { id: placed.id, name: placed.name, x: placed.x, y: placed.y, floor: placed.floor, ownerId: placed.ownerId, hp: placed.currentHp };
    facts.placedTok = placed.id;
    await shot(dana, '01-dana-placed');
    await closePanel(dana, 'Enc');
  });

  await step('co-hosts: Cora (a co-DM) starts "Run with the engine" and hosts it; Dana\'s open tab does not take the lease', async () => {
    await openPanel(cora, 'Enc');
    await cora.locator('[data-testid="run-with-engine-open"]').click({ timeout: 30_000 });
    facts.readiness = (await cora.locator('[data-testid="start-fight"]').innerText()).replace(/\s+/g, ' ').slice(0, 300);
    await cora.locator('[data-testid="sf-monsters-dm"]').click(); await cora.locator('[data-testid="sf-engine"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'active' ? c.tableEngine : null; }, 180_000);
    if (!block) throw new Error('no active run block (a co-DM may not write it?)');
    facts.block = { hostUid: block.hostUid, lease: block.hostLease?.clientId };
    if (block.hostUid !== CORA) throw new Error(`hostUid ${block.hostUid}`);
    await cora.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 60_000 });
    await closePanel(cora, 'Enc');
    await pause(25_000); // one lease beat later
    const after = await get(`campaigns/${cid}`);
    const coraClient = await hook(cora, () => window.__h4eEngine.lease().clientId);
    facts.leaseAfter25s = { lease: after.tableEngine.hostLease?.clientId, cora: coraClient };
    if (after.tableEngine.hostLease?.clientId !== coraClient) throw new Error('the lease left Cora\'s tab');
    const danaPanel = await dana.locator('[data-testid="table-engine-panel"]').count();
    if (danaPanel) throw new Error('Dana\'s tab shows the host panel too');
  });

  await step('every floor seated: the Cellar\'s goblin is away; the kobold\'s token conditions rode in (slowed, Kael\'s mark, grabbed as a note)', async () => {
    const s = await hostState();
    const g = s.combatants[GOB_TOK];
    const k = s.combatants[KOB_TOK];
    facts.seating = {
      goblin: g ? { away: g.status.away, hp: g.hp } : null,
      kobold: k ? { conds: k.conditions.map(c => (c.kind === 'custom' ? `note:${c.data?.tableCarry}` : `${c.kind}:${c.duration.kind}`)), markedBy: k.marks.markedBy } : null,
      kael: { conds: s.combatants[KAEL_TOK].conditions.map(c => (c.kind === 'custom' ? `note:${c.data?.tableCarry}` : `${c.kind}:${c.duration.kind}`)), hp: s.combatants[KAEL_TOK].hp, maxHp: s.combatants[KAEL_TOK].maxHp, surges: s.combatants[KAEL_TOK].surges, surgesPerDay: s.combatants[KAEL_TOK].surgesPerDay },
      floor: s.battlefield.floor, placed: facts.placedTok ? !!s.combatants[facts.placedTok] : null,
    };
    if (g?.status.away !== 1) throw new Error(`goblin away=${g?.status.away}`);
    if (!facts.seating.kobold.conds.includes('slowed:saveEnds')) throw new Error('slowed did not ride in');
    if (!facts.seating.kobold.conds.includes('note:grabbed')) throw new Error('grabbed did not ride in as a note');
    if (k.marks.markedBy !== KAEL_TOK) throw new Error(`mark ${k.marks.markedBy}`);
    const kaelView = await hook(kael, (id) => window.__h4eEngine.client.view.value?.combatants.find(c => c.id === id)?.conditions.map(c => c.label), KOB_TOK);
    facts.kaelSeesKoboldChips = kaelView;
  });

  await step('the HP/surges mismatch: Kael\'s strip and the engine read the same numbers (20/29, surges 10/11)', async () => {
    const strip = await until(async () => {
      const hp = await kael.locator('.strip-hp-text').first().innerText().catch(() => '');
      const surges = await kael.locator('.strip-resource', { hasText: 'Surges' }).first().innerText().catch(() => '');
      return hp && /11/.test(surges) ? { hp: hp.trim(), surges: surges.replace(/\s+/g, ' ').trim() } : null;
    }, 30_000);
    facts.strip = strip ?? { hp: await kael.locator('.strip-hp-text').first().innerText().catch(() => ''), surges: await kael.locator('.strip-resource', { hasText: 'Surges' }).first().innerText().catch(() => '') };
    await shot(kael, '02-kael-strip');
    if (!strip || strip.hp !== '20/29' || !/10\/11/.test(strip.surges)) throw new Error(`strip ${JSON.stringify(facts.strip)}`);
  });

  await step('a player\'s attack, then a lapsed DM window: Kael hits the kobold, walks away, nobody answers its opportunity attack — the monster\'s AI does', async () => {
    await advanceTo(KAEL_TOK);
    const me = await hook(kael, () => window.__h4eEngine.client.me.value);
    const mba = me.powers.find(p => /Melee Basic Attack/.test(p.name)) ?? me.powers.find(p => p.kind === 'attack');
    const atk = await hook(kael, ({ id, power, target }) => window.__h4eEngine.client.send({ type: 'Attack', actorId: id, powerId: power, targetIds: [target] }), { id: KAEL_TOK, power: mba.id, target: KOB_TOK });
    facts.kaelAttack = { power: mba.name, accepted: atk.accepted, reasons: atk.reasons };
    if (!atk.accepted) throw new Error(`attack refused: ${atk.reasons.join('; ')}`);
    await pause(2000);
    const mv = await hook(kael, () => window.__h4eEngine.move([{ x: 1, y: 3 }], 'walk'));
    facts.kaelMove = { accepted: mv.accepted, reasons: mv.reasons };
    const opened = await until(async () => { const s = await hostState(); return s.pendingDecisions.find(d => d.forId === KOB_TOK) ?? null; }, 15_000);
    if (!opened) throw new Error('no opportunity window for the kobold');
    facts.dmWindow = { kind: opened.kind, deadline: opened.deadline ?? null };
    await shot(cora, '03-cora-oa-window');
    const t = Date.now();
    const closed = await until(async () => { const s = await hostState(); return s.pendingDecisions.some(d => d.id === opened.id) ? null : s; }, 40_000, 500);
    if (!closed) throw new Error('the DM window never lapsed');
    facts.lapsedAfterMs = Date.now() - t;
    await pause(1500);
    const evs = await recordCmds();
    const answer = evs.filter(e => e.body?.type === 'CommandExecuted' && 'decisionId' in (e.body.command ?? {}) && e.body.command.decisionId === opened.id).map(e => e.body.command.type);
    facts.lapsedAnswer = answer;
    if (!answer.some(a => a === 'TakeOA' || a === 'DeclineOA')) throw new Error(`the lapsed window was answered by ${answer.join(',') || 'nothing'}`);
  });

  await step('the DM\'s drag in a browser (Cora\'s mouse), the DM\'s misc +2 on the Spear, and the attacker hidden from Kael is "An unseen creature" on Kael\'s seat', async () => {
    await advanceTo(KOB_TOK);
    const s0 = await hostState();
    const kp = s0.combatants[KAEL_TOK].pos;
    const kb = s0.combatants[KOB_TOK].pos;
    const dest = { x: kp.x + 1, y: kp.y };
    const from = await hook(cora, (c) => window.__h4eEngine.cellPoint(c), { x: kb.x, y: kb.y });
    const to = await hook(cora, (c) => window.__h4eEngine.cellPoint(c), dest);
    if (from && to && !(kb.x === dest.x && kb.y === dest.y)) {
      await cora.mouse.move(from.x, from.y);
      await cora.mouse.down();
      await cora.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
      await cora.mouse.move(to.x, to.y, { steps: 5 });
      facts.dragHint = await cora.locator('.drag-hint').first().innerText().catch(() => null);
      await cora.mouse.up();
      const moved = await until(async () => { const s = await hostState(); const p = s.combatants[KOB_TOK].pos; return p.x === dest.x && p.y === dest.y ? s : null; }, 15_000);
      facts.dmDrag = { from: kb, to: dest, moved: !!moved };
      if (!moved) throw new Error(`the drag did not move the kobold: ${JSON.stringify((await hostState()).combatants[KOB_TOK].pos)}`);
    }
    // Hidden from Kael alone (as a Hide result records it), published by the host's own flush.
    await hook(cora, async ({ kob, kael, guard }) => {
      const h = window.__h4eEngine.host;
      const s = JSON.parse(JSON.stringify(h.state.value));
      s.combatants[kob].status.hidden = true;
      // Hidden from every creature of Kael's seat — Kael AND the Town Guard he plays (V-SIGHT-SEAT's rule: a seat is kept
      // from a creature only when all its own creatures are).
      s.combatants[kob].conditions.push({ id: 'hid-probe', kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, data: { vsId: kael } });
      s.combatants[kob].conditions.push({ id: 'hid-probe2', kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, data: { vsId: guard } });
      h.adopt(s);
      await h.flush();
    }, { kob: KOB_TOK, kael: KAEL_TOK, guard: GUARD_TOK });
    facts.kaelKeepsKobold = await until(async () => (await hook(kael, async (id) => {
      const { useMapEditorStore } = await import('/src/stores/mapEditor.ts');
      return [...useMapEditorStore().renderHiddenIds].includes(id);
    }, KOB_TOK)) || null, 20_000);
    // While it stays hidden from Kael, Kael's log names it "an unseen creature" — his own attack on it included (the log
    // docs are the party's; the seat reads them through its own hidden list). Attacking would reveal it, so the check is
    // made before the kobold acts.
    const kept = await until(async () => (await hook(kael, (id) => {
      const s = window.__h4eEngine.client.view.value;
      return !!s && document.querySelectorAll('canvas').length > 0 && (window.__h4eEngine.client.view.value?.combatants ?? []).some(c => c.id === id);
    }, KOB_TOK)), 5000);
    void kept;
    await pause(1500);
    await openPanel(kael, 'Log');
    await pause(2500);
    const logText = (await kael.locator('[data-panel="log"]').innerText().catch(() => '')).replace(/\s+/g, ' ');
    facts.kaelLogWhileHidden = { namesKobold: /Kobold Wallcaller/.test(logText), saysUnseen: /unseen creature/i.test(logText), sample: logText.slice(0, 300) };
    await shot(kael, '05-kael-log-hidden');
    await closePanel(kael, 'Log');
    const danaLog = await (async () => { await openPanel(dana, 'Log'); await pause(1500); const t = (await dana.locator('[data-panel="log"]').innerText().catch(() => '')).replace(/\s+/g, ' '); await closePanel(dana, 'Log'); return t; })();
    facts.danaLogNamesKobold = /Kobold Wallcaller/.test(danaLog);
    await cora.locator('[data-testid^="table-engine-power-"]', { hasText: 'Spear' }).first().click({ timeout: 15_000 });
    await cora.locator('[aria-label="Attack misc plus 1"]').first().click();
    await cora.locator('[aria-label="Attack misc plus 1"]').first().click();
    await cora.locator(`[data-testid="table-engine-target-${KAEL_TOK}"]`).click({ timeout: 10_000 });
    await pause(2500);
    const evs = await recordCmds();
    const resolved = evs.filter(e => e.body?.type === 'AttackResolved' && e.body.attackerId === KOB_TOK).pop();
    facts.dmMiscTerms = resolved?.body.terms?.map(t => `${t.label}:${t.value}`) ?? null;
    if (!resolved?.body.terms?.some(t => t.label === 'by hand' && t.value === 2)) throw new Error(`no "by hand +2" term: ${JSON.stringify(facts.dmMiscTerms)}`);
    const banner = await until(async () => { const t = await kael.locator('.pab').first().innerText().catch(() => ''); return t || null; }, 10_000, 250);
    facts.kaelBannerAfterReveal = banner?.replace(/\s+/g, ' ').slice(0, 200) ?? null;
    await shot(kael, '04-kael-attacked');
    if (facts.kaelLogWhileHidden.namesKobold || !facts.kaelLogWhileHidden.saysUnseen) throw new Error(`Kael's log while the kobold is hidden from him: ${JSON.stringify(facts.kaelLogWhileHidden)}`);
    if (!facts.danaLogNamesKobold) throw new Error('the DM\'s log lost the kobold\'s name');
    // Back in sight for the rest of the run.
    await hook(cora, async ({ kob }) => {
      const h = window.__h4eEngine.host;
      const s = JSON.parse(JSON.stringify(h.state.value));
      s.combatants[kob].status.hidden = false;
      s.combatants[kob].conditions = s.combatants[kob].conditions.filter(c => c.id !== 'hid-probe' && c.id !== 'hid-probe2');
      h.adopt(s);
      await h.flush();
    }, { kob: KOB_TOK });
    await hook(cora, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }), KOB_TOK);
  });

  await step('a wall card placed on the map: the kobold\'s Wall of Thorns, three squares, through "Place on the map"', async () => {
    {
      const s0 = await hostState();
      if (s0.order[s0.turnIndex] === KOB_TOK && !s0.combatants[KOB_TOK].actions.standard) {
        const r = await hook(cora, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }).then(x => x.legality), KOB_TOK);
        facts.wallEndPrevTurn = r;
        await pause(1500);
      }
    }
    await advanceTo(KOB_TOK);
    await pause(1500);
    const wallBtn = cora.locator('[data-testid^="table-engine-power-"]', { hasText: 'Wall of Thorns' }).first();
    facts.wallCard = { text: (await wallBtn.innerText().catch(() => '')).replace(/\s+/g, ' '), enabled: await wallBtn.isEnabled().catch(() => null) };
    const hs = await hostState();
    facts.wallCard.turn = hs.order[hs.turnIndex];
    facts.wallCard.actions = hs.combatants[KOB_TOK].actions;
    await wallBtn.click({ timeout: 15_000 });
    await cora.locator('[data-testid="table-engine-place"]').click({ timeout: 10_000 });
    await cora.waitForSelector('.aoe-bar', { timeout: 10_000 });
    for (const c of [{ x: 6, y: 1 }, { x: 6, y: 2 }, { x: 6, y: 3 }]) {
      await hook(cora, (cell) => window.__h4eEngine.hoverCell(cell), c);
      await pause(250);
      await hook(cora, (cell) => window.__h4eEngine.tapCell(cell), c);
      await pause(450);
    }
    facts.wallBar = (await cora.locator('.aoe-bar').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    await shot(cora, '06-cora-wall-placed');
    const confirm = cora.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Roll vs|Confirm|Done|Place|Use/ }).first();
    facts.wallConfirm = await confirm.innerText().catch(() => null);
    await confirm.click({ timeout: 10_000 });
    const s = await until(async () => { const x = await hostState(); return x.combatants[KOB_TOK].powers.find(q => q.def.name === 'Wall of Thorns')?.expended ? x : null; }, 15_000);
    if (!s) throw new Error('Wall of Thorns was not used');
    facts.wall = { zones: s.zones.map(z => z.cells), conjurations: s.conjurations.map(c => c.cells ?? c.squares ?? null) };
    await hook(cora, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }), KOB_TOK);
  });

  await step('the brain toggle in a browser: "engine" on the placed Kobold Skirmisher — its turns become the brain\'s (SetController in the record)', async () => {
    const id = facts.placedTok;
    if (!id) throw new Error('no placed token');
    await cora.locator('.tep__list summary').click();
    const row = cora.locator('.tep__list li', { hasText: 'Kobold Skirmisher' }).first();
    await row.locator('input[type="checkbox"]').check();
    const s = await until(async () => { const x = await hostState(); return x.combatants[id]?.controller === 'brain' ? x : null; }, 10_000);
    if (!s) throw new Error('not the brain\'s');
    const evs = await until(async () => { const e = await recordCmds(); return e.some(x => x.body?.type === 'CommandExecuted' && x.body.command.type === 'SetController') ? e : null; }, 15_000);
    facts.brainToggle = { controller: s.combatants[id].controller, recorded: !!evs };
  });

  await step('reinforcements: Dana places another monster mid-fight; Cora\'s panel adds it and it rolls into the order', async () => {
    await openPanel(dana, 'Enc');
    // Another monster than the first (Place ADOPTS a token of the same name already on the map instead of spawning one).
    await dana.locator('.action-btn--clear').click().catch(() => {});
    await dana.locator('.picker-search').fill('Goblin');
    await dana.locator('.compendium-search-btn').click({ timeout: 15_000 }).catch(() => {});
    const item = dana.locator('.picker-item', { hasText: /Goblin (Cutter|Skullcleaver|Warrior|Sharpshooter|Blackblade)/ }).first();
    await item.waitFor({ timeout: 60_000 });
    facts.reinforcementPick = (await item.innerText()).replace(/\s+/g, ' ');
    await item.click();
    const before = (await list(`campaigns/${cid}/session/current/tokens`)).length;
    await dana.locator('.action-btn--place').click();
    await until(async () => (await list(`campaigns/${cid}/session/current/tokens`)).length > before, 20_000);
    await closePanel(dana, 'Enc');
    const add = cora.locator('.tep__out button', { hasText: /^Add / }).first();
    await add.waitFor({ timeout: 30_000 });
    facts.addButton = await add.innerText();
    await add.click();
    const s = await until(async () => {
      const x = await hostState();
      const fresh = Object.values(x.combatants).find(c => /Goblin/.test(c.name) && c.id !== GOB_TOK);
      return fresh && x.order.includes(fresh.id) ? { x, fresh } : null;
    }, 15_000);
    if (!s) throw new Error('the reinforcement is not in the order');
    facts.reinforcement = { id: s.fresh.id, name: s.fresh.name, inOrder: true };
  });

  await step('Tokens-panel HP during the run is the engine\'s Set HP', async () => {
    await openPanel(cora, 'Tokens');
    const row = cora.locator('[data-panel="tokens"] .token-item', { hasText: 'Kobold Wallcaller' }).first();
    await row.locator('.hp-display').click({ timeout: 15_000 });
    await row.locator('.hp-input').fill('20');
    await row.locator('.hp-input').press('Enter');
    const s = await until(async () => { const x = await hostState(); return x.combatants[KOB_TOK].hp === 20 ? x : null; }, 10_000);
    facts.tokensPanelHp = s ? 20 : (await hostState()).combatants[KOB_TOK].hp;
    await closePanel(cora, 'Tokens');
    if (!s) throw new Error(`engine hp ${facts.tokensPanelHp}`);
    await pause(2000);
    const t = await get(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`);
    facts.tokensPanelTokenHp = t?.currentHp;
  });

  await step('floors: "Bring Goblin Lurker here" brings the Cellar\'s goblin onto the fight\'s floor', async () => {
    const btn = cora.locator('[data-testid="table-engine-away"] button', { hasText: 'Goblin Lurker' });
    await btn.waitFor({ timeout: 15_000 });
    await btn.click();
    const s = await until(async () => { const x = await hostState(); return x.combatants[GOB_TOK].status.away == null ? x : null; }, 15_000);
    if (!s) throw new Error('the goblin is still away');
    facts.goblinArrived = { pos: s.combatants[GOB_TOK].pos, inOrder: s.order.includes(GOB_TOK), hp: s.combatants[GOB_TOK].hp };
  });

  await step('floors: a token taken down to the Cellar goes away; Cora switches the table to the Cellar and the fight goes with it; back to Ground brings everyone back', async () => {
    const id = GUARD_TOK;
    // Any writer of a token's floor (here the seed's own write, as the map editor or a later "send to floor" would): the
    // Town Guard (Kael's creature, the party side) goes down to the Cellar first, so the fight has a party creature there.
    await patch(`campaigns/${cid}/session/current/tokens/${id}`, { floor: 1, x: 2, y: 2 });
    const gone = await until(async () => { const x = await hostState(); return x.combatants[id]?.status.away === 1 ? x : null; }, 15_000);
    facts.sentDown = !!gone;
    const before = await hostState();
    await cora.locator('.vtt-floor-chip', { hasText: 'Cellar' }).evaluate(el => el.click());
    const s = await until(async () => { const x = await hostState(); return x.battlefield.floor === 1 ? x : null; }, 20_000);
    if (!s) {
      const rej = (await recordCmds()).filter(e => e.body?.type === 'CommandRejected' && e.body.command?.type === 'SwitchFloor').map(e => e.body.reasons);
      const x = await hostState();
      facts.switchRefused = { rej, pending: x.pendingDecisions.map(d => `${d.kind}:${d.forId}`), suspended: !!x.suspended, guardAway: x.combatants[GUARD_TOK].status.away };
      throw new Error(`the fight did not move to the Cellar: ${JSON.stringify(facts.switchRefused)}`);
    }
    facts.cellar = {
      walls: s.battlefield.walls?.length ?? 0, turn: s.order[s.turnIndex], round: s.round,
      away: Object.values(s.combatants).filter(c => c.status.away != null).map(c => c.name),
      here: Object.values(s.combatants).filter(c => c.status.away == null && !c.status.removed && !c.status.dead).map(c => `${c.name}@${c.pos.x},${c.pos.y}`),
    };
    const note = await until(async () => ((await kael.locator('[data-testid="table-engine-away-note"]').count()) ? kael.locator('[data-testid="table-engine-away-note"]').innerText() : null), 15_000);
    facts.kaelAwayNote = note;
    facts.kaelFloorShown = await kael.evaluate(async () => { const { useMapEditorStore } = await import('/src/stores/mapEditor.ts'); return useMapEditorStore().currentFloor; });
    await shot(kael, '07-kael-away-note');
    await shot(cora, '07b-cora-cellar');
    await cora.locator('.vtt-floor-chip', { hasText: 'Ground' }).evaluate(el => el.click());
    const back = await until(async () => { const x = await hostState(); return x.battlefield.floor === 0 && x.combatants[KAEL_TOK].status.away == null ? x : null; }, 15_000);
    if (!back) throw new Error('the fight did not come back to Ground');
    facts.ground = { away: Object.values(back.combatants).filter(c => c.status.away != null).map(c => c.name), round: back.round, kaelPos: back.combatants[KAEL_TOK].pos, kaelPosBefore: before.combatants[KAEL_TOK].pos };
    if (back.round > before.round + 2) throw new Error(`rounds ran on: ${before.round} → ${back.round}`);
    // The guard back up for its own turn later.
    const bring = cora.locator('[data-testid="table-engine-away"] button', { hasText: 'Town Guard' });
    if (await bring.count()) { await bring.click(); await until(async () => (await hostState()).combatants[GUARD_TOK].status.away == null || null, 15_000); }
    facts.guardBack = (await hostState()).combatants[GUARD_TOK].status.away == null;
  });

  await step('per-seat explored squares survive Kael\'s reload; Dana\'s fog brush mid-run leaves the fog doc\'s explored squares alone', async () => {
    const seatState = (p) => p.evaluate(async () => {
      const { useMapEditorStore } = await import('/src/stores/mapEditor.ts');
      const s = useMapEditorStore();
      return { explored: [...s.exploredCells], visible: s.currentlyVisibleCells.size, fogMode: s.fogMode };
    });
    const k1 = await until(async () => { const x = await seatState(kael); return x.explored.length ? x : null; }, 20_000);
    facts.kaelExploredBefore = k1?.explored.length ?? 0;
    await pause(4500); // the seat's write debounce
    const doc = await get(`campaigns/${cid}/seatFog/${KAEL}`);
    facts.seatFogDoc = doc ? { runId: !!doc.runId, cells: (doc.cells ?? '').split(';').length } : null;
    const fogBefore = await get(`campaigns/${cid}/session/current/mapState/fog`);
    await hook(dana, (cells) => window.__h4eEngine.fogReveal(cells), [{ x: 11, y: 9 }, { x: 10, y: 9 }]);
    await pause(2000);
    const fogAfter = await get(`campaigns/${cid}/session/current/mapState/fog`);
    facts.fogBrush = { exploredBefore: (fogBefore?.exploredCells ?? []).length, exploredAfter: (fogAfter?.exploredCells ?? []).length, revealed: fogAfter?.revealedCells ?? [] };
    const kAfterBrush = await seatState(kael);
    facts.kaelExploredAfterBrush = kAfterBrush.explored.length;
    await kael.reload({ waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('canvas', { timeout: 120_000 });
    await kael.waitForFunction(() => !!window.__h4eEngine?.client?.view?.value, null, { timeout: 60_000 });
    const k2 = await until(async () => { const x = await seatState(kael); return x.explored.length >= (k1?.explored.length ?? 1) ? x : null; }, 30_000);
    facts.kaelExploredAfterReload = (await seatState(kael)).explored.length;
    if (!doc) throw new Error('no seatFog doc written');
    if ((fogAfter?.exploredCells ?? []).length !== (fogBefore?.exploredCells ?? []).length) throw new Error('the DM\'s brush wrote the explored set');
    if (!k2) throw new Error(`explored ${facts.kaelExploredBefore} → ${facts.kaelExploredAfterReload} after the reload`);
  });

  await step('a reload of the HOST tab mid-run: Cora reloads, resumes the run and keeps hosting', async () => {
    const before = await hostState();
    const pub = await get(`campaigns/${cid}/engine/state`);
    const leaseBefore = (await get(`campaigns/${cid}`))?.tableEngine?.hostLease?.clientId;
    const evs = await recordCmds();
    const hist = {};
    for (const e of evs) { const t = e.body?.type === 'CommandExecuted' || e.body?.type === 'CommandRejected' ? `${e.body.type}:${e.body.command?.type}` : null; if (t) hist[t] = (hist[t] ?? 0) + 1; }
    facts.beforeReload = { hostV: before.version, publishedV: pub?.v, leaseBefore, coraClient: await hook(cora, () => window.__h4eEngine.lease().clientId), hist };
    await cora.reload({ waitUntil: 'domcontentloaded' });
    await cora.waitForSelector('canvas', { timeout: 120_000 });
    await cora.waitForFunction(() => !!window.__h4eEngine?.state?.(), null, { timeout: 90_000 });
    await cora.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 60_000 });
    const after = await hostState();
    facts.leaseAfterReload = (await get(`campaigns/${cid}`))?.tableEngine?.hostLease?.clientId;
    facts.hostReload = { versionBefore: before.version, versionAfter: after.version, round: after.round, turn: after.order[after.turnIndex] };
    if (after.version < before.version) throw new Error('resumed from an older state');
    const turn = after.order[after.turnIndex];
    const c = after.combatants[turn];
    if (c?.controller === 'host') {
      const r = await hook(cora, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }), turn);
      facts.hostReload.commandAfter = r.legality.legal;
    }
  });

  await step('a player-seat creature\'s own turn: Kael drags the Town Guard and uses its Spear from the "yours to play" strip', async () => {
    await advanceTo(GUARD_TOK);
    const s0 = await hostState();
    const gp = s0.combatants[GUARD_TOK].pos;
    const dest = { x: gp.x + 1, y: gp.y };
    const from = await hook(kael, (c) => window.__h4eEngine.cellPoint(c), gp);
    const to = await hook(kael, (c) => window.__h4eEngine.cellPoint(c), dest);
    await kael.mouse.move(from.x, from.y);
    await kael.mouse.down();
    await kael.mouse.move(to.x, to.y, { steps: 8 });
    await kael.mouse.up();
    const moved = await until(async () => { const s = await hostState(); const p = s.combatants[GUARD_TOK].pos; return p.x === dest.x && p.y === dest.y ? s : null; }, 15_000);
    facts.guardDrag = { from: gp, to: dest, moved: !!moved };
    await kael.waitForSelector('[data-testid="seat-creature-bar"]', { timeout: 20_000 });
    facts.guardStrip = (await kael.locator('[data-testid="seat-creature-bar"]').innerText()).replace(/\s+/g, ' ').slice(0, 160);
    await kael.locator('[data-testid="seat-creature-bar"] button', { hasText: 'Spear' }).first().click({ timeout: 10_000 });
    await pause(1500);
    await shot(kael, '08-kael-guard-spear');
    const used = await until(async () => {
      const e = await recordCmds();
      return e.find(x => x.body?.type === 'CommandExecuted' && x.body.command.actorId === GUARD_TOK && (x.body.command.type === 'Attack' || x.body.command.type === 'UsePower')) ?? null;
    }, 6_000);
    facts.guardCard = used ? used.body.command.type : (await kael.locator('.etp, .proving-targets, [data-testid="engine-target-panel"]').first().innerText().catch(() => 'no target panel')).replace(/\s+/g, ' ').slice(0, 160);
    if (!moved) throw new Error('the guard did not move');
  });

  await step('a phone viewport: Kael on a 390×844 touch screen — the strip, the collapsed hero strip and its "± misc" editor', async () => {
    const phone = await seat('kael-phone', 'kael.tableb@example.test', true);
    await openTable(phone);
    await phone.waitForFunction(() => !!window.__h4eEngine?.client?.view?.value, null, { timeout: 60_000 });
    await pause(3000);
    facts.phone = {
      strip: (await phone.locator('.strip-hp-text').first().innerText().catch(() => null)),
      heroStrip: await phone.locator('.eap-strip-row').count(),
      miscBtn: await phone.locator('[data-testid="eap-strip-misc-defense"]').count(),
      width: await phone.evaluate(() => document.documentElement.scrollWidth),
    };
    await shot(phone, '09-phone');
    if (facts.phone.miscBtn) {
      await phone.locator('[data-testid="eap-strip-misc-defense"]').tap();
      facts.phone.dialog = await phone.locator('[data-testid="misc-defense-dialog"]').count();
      await shot(phone, '10-phone-misc');
    }
    await phone.context().close();
    if (!facts.phone.heroStrip || !facts.phone.dialog) throw new Error(`phone ${JSON.stringify(facts.phone)}`);
  });

  await step('V-CTABLE2 4: the monster panel during the run — a condition toggle and a damage go INTO the engine (ApplyEffect / SetHp), and the mirror does not paint them back', async () => {
    const before = await hostState();
    const kob = before.combatants[KOB_TOK];
    if (!kob) throw new Error('no kobold in the run');
    const kp = await hook(cora, (c) => window.__h4eEngine.cellPoint(c), { x: kob.pos.x, y: kob.pos.y });
    await cora.mouse.click(kp.x, kp.y);
    await pause(1200);
    const panel = cora.locator('[data-panel="monster"]');
    const shown = await panel.waitFor({ timeout: 8_000 }).then(() => true, () => false);
    facts.monsterPanelDuringRun = shown;
    if (!shown) throw new Error('the monster panel did not open for the hosting DM during the run');
    const dazedBefore = kob.conditions.some(c => c.kind === 'dazed');
    await panel.locator('.mp-cond-btn', { hasText: /^dazed$/i }).first().click({ timeout: 8_000 });
    const s1 = await until(async () => { const x = await hostState(); return x.combatants[KOB_TOK].conditions.some(c => c.kind === 'dazed') !== dazedBefore ? x : null; }, 10_000);
    facts.panelDazed = { before: dazedBefore, after: s1 ? !dazedBefore : dazedBefore };
    if (!s1) throw new Error('the toggle did not reach the engine');
    await pause(2500);
    const s2 = await hostState();
    facts.panelDazedAfterMirror = s2.combatants[KOB_TOK].conditions.some(c => c.kind === 'dazed');
    if (facts.panelDazedAfterMirror === dazedBefore) throw new Error('the mirror painted it back');
    const hp0 = s2.combatants[KOB_TOK].hp;
    await panel.locator('.mp-hp-input').first().fill('3');
    await panel.locator('.mp-hp-btn--damage').first().click();
    const s3 = await until(async () => { const x = await hostState(); return x.combatants[KOB_TOK].hp === hp0 - 3 ? x : null; }, 10_000);
    facts.panelDamage = { before: hp0, after: (await hostState()).combatants[KOB_TOK].hp };
    await shot(cora, '30-monster-panel-in-run');
    if (!s3) throw new Error(`engine hp ${facts.panelDamage.after} after 3 damage from ${hp0}`);
  });

  await step('End (by the co-DM): the run block ends; sheets and tokens get the numbers and the lasting conditions back', async () => {
    await cora.locator('[data-testid="table-engine-end"]').click();
    await cora.locator('[data-testid="table-engine-end-confirm"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'ended' ? c.tableEngine : null; }, 60_000);
    if (!block) throw new Error('the run block never read ended');
    await pause(3000);
    const live = await get('characters/kaelCharB/live/current');
    const kob = await get(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`);
    const gob = await get(`campaigns/${cid}/session/current/tokens/${GOB_TOK}`);
    const seatFog = await list(`campaigns/${cid}/seatFog`);
    facts.end = {
      kael: { hp: live?.currentHp, maxHp: live?.maxHp, surgesUsed: live?.surgesUsed, maxSurges: live?.maxSurges, conditions: live?.conditions, saveEnds: live?.saveEnds, engine: live?.engine },
      kobold: { hp: kob?.currentHp, conds: (kob?.activeConditions ?? []).map(c => c.conditionId) },
      goblin: { hp: gob?.currentHp, floor: gob?.floor },
      seatFogDocsLeft: seatFog.length,
    };
    if (live?.engine !== false) throw new Error('the live doc was not handed back');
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
  console.log(JSON.stringify(facts, null, 2));
  process.exitCode = failed.length ? 1 : 0;
}
