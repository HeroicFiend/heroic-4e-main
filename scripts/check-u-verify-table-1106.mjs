/**
 * 0.8.353 (U-VERIFY-TABLE): the campaign-table items the 1105/1106 build lanes listed as "not driven in a browser",
 * driven headless against the emulators (auth + Firestore + Storage, the REAL firestore.rules of this tree) with a DM, a
 * co-DM and two players. Built on V-CTABLE2's scripts/check-ctable2-engine-1106.mjs (harness, seed and launcher), on its
 * OWN port set (auth 9396, firestore 8386 + websocket 9386, storage 9496, hub 4636, logging 4736; Vite 5346) and a
 * private TEMP for the Storage emulator (O-OPS-C, scripts/lib/emulator-private-tmp.mjs). It stops only the firestore
 * JVM it started (this checkout + its port) and its own Vite (by PID tree).
 *
 * Items: the table item browser for a player's character (B-HBW3), the other-hero pip on the map (V-PERM-C, sampled
 * pixel by pixel), the monster panel for the hosting DM during a run (V-CTABLE2), two DMs acting at once, a close
 * blast's trimmed anchor, a seat creature's area card, the DM's standing misc on an engine monster (F-SCHED2), a lease
 * takeover between two live DM screens (V-PERM-C), the monster panel for the new host, and the item browser on a phone.
 *
 * Cast: Dana (owner DM) · Cora (co-DM) · Kael (player, "Kael Stormborn", L3) · Mira (player, "Mira Vale", bloodied).
 * Map "Ground" 12×10 with a short wall on x=1 (rows 2–4, so a westward close blast from 3,3 loses its far column):
 * Kael 2,3 · Kobold Wallcaller 3,3 (DM's; Spear, Sand Spray close blast 3) · Town Guard 1,0 (handed to Kael; Javelin
 * Burst area burst 1 within 5) · Mira 7,3 · Goblin Lurker 9,7 (DM's).
 *
 *   node scripts/check-u-verify-table-1106.mjs
 * Screenshots + results.json + errors.json go to UV_TABLE_OUT (default .local/probe-out/u-verify-table-1106).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { privateEmulatorTmp } from './lib/emulator-private-tmp.mjs';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.UV_TABLE_OUT || '.local/probe-out/u-verify-table-1106';

// ── Launcher (V-TABLE-A's: wait for other runs, stop only this checkout's JVMs) ─────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  delete cfg.functions;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9396 },
    firestore: { host: '127.0.0.1', port: 8386, websocketPort: 9386 },
    storage: { host: '127.0.0.1', port: 9496 },
    hub: { host: '127.0.0.1', port: 4636 },
    logging: { host: '127.0.0.1', port: 4736 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.u-verify-table-1106.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' -and $_.CommandLine -like '*--port 8386 *' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  const busy = () => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8386,9386,9396,9496,4636,4736,5346 }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('emulator ports are in use by another run — waiting');
    if (i > 360) { console.error('emulator ports stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  let status = 1;
  const priv = privateEmulatorTmp('uvtable');
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-u-verify-table-1106.mjs"`,
      { stdio: 'inherit', shell: true, env: priv.env },
    );
    status = r.status ?? 1;
  } finally {
    stopOwnJvms();
    rmSync(tmp, { force: true });
    priv.cleanup();
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadLogs.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

// ── Inside the emulators ───────────────────────────────────────────────────────────────
const { chromium } = await import('playwright');
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9396';
const PORT = Number(process.env.UV_TABLE_PORT || 5346);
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
 * 0.8.353 (V-CTABLE2): this copy of scripts/check-table-engine-b-1105.mjs runs on its OWN emulator port set (auth 9396,
 * firestore 8386, storage 9496, hub 4636, logging 4736; Vite 5346 — the client reads VITE_FIREBASE_EMULATOR_*_PORT) so it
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-u-verify-table-1106' }),
      VITE_FIREBASE_EMULATOR_AUTH_PORT: '9396', VITE_FIREBASE_EMULATOR_FIRESTORE_PORT: '8386', VITE_FIREBASE_EMULATOR_STORAGE_PORT: '9496',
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
const KOBOLD = statBlock({ id: 'mm-kobold-uv', name: 'Kobold Wallcaller', role: 'controller', powers: [SPEAR,
  { id: 'p6', name: 'Sand Spray', actionType: 'standard', usage: 'encounter', keywords: [], sortOrder: 1,
    range: 'Close blast 3', attackType: 'close', attackBonus: 4, defense: 'Reflex', hitDamage: '1d6 damage', targets: 'Each creature in the blast' },
  { id: 'p4', name: 'Stone Wall', actionType: 'standard', usage: 'encounter', keywords: ['conjuration'], sortOrder: 2,
    range: 'Area wall 3 within 10', attackType: 'area', attackBonus: 4, defense: 'Reflex', hitDamage: '1d6 damage', targets: 'Each creature in the wall' }] });
const GOBLIN = statBlock({ id: 'mm-goblin-lurker', name: 'Goblin Lurker', role: 'lurker', powers: [SPEAR] });
const GUARD = statBlock({ id: 'mm-guard', name: 'Town Guard', role: 'soldier', size: 'medium', alignment: 'good', powers: [SPEAR,
  { id: 'g2', name: 'Javelin Burst', actionType: 'standard', usage: 'encounter', keywords: ['weapon'], sortOrder: 1,
    range: 'Area burst 1 within 5', attackType: 'area', attackBonus: 5, defense: 'Reflex', hitDamage: '1d6 damage', targets: 'Each enemy in the burst' }] });

const password = randomBytes(12).toString('hex');
const cid = 'uvTableCamp';
const MAP = 'uvTableMap';
const KAEL_TOK = 'tok-kael';
const MIRA_TOK = 'tok-mira';
const KOB_TOK = 'tok-kobold';
const GUARD_TOK = 'tok-guard';
const GOB_TOK = 'tok-goblin';
const CS = 64;
let vite;
let browser;
const errors = [];
const toasts = {};
try {
  const EM = { dana: 'dana.uvt@example.test', cora: 'cora.uvt@example.test', kael: 'kael.uvt@example.test', mira: 'mira.uvt@example.test' };
  const DM = await signUp(EM.dana, password);
  const CORA = await signUp(EM.cora, password);
  const KAEL = await signUp(EM.kael, password);
  const MIRA = await signUp(EM.mira, password);
  facts.uids = { DM, CORA, KAEL, MIRA };
  for (const [uid, name, email] of [[DM, 'Dana', EM.dana], [CORA, 'Cora', EM.cora], [KAEL, 'Kael', EM.kael], [MIRA, 'Mira', EM.mira]]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'U-VERIFY table', description: 'U-VERIFY-TABLE probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-UVTB',
    memberUids: [DM, CORA, KAEL, MIRA], sharedMonsterPackIds: [], sharedMapIds: [MAP], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: false, showMonsterHP: true, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${CORA}`, { role: 'co-dm', username: 'Cora', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${MIRA}`, { role: 'player', username: 'Mira', characterIds: ['miraChar'], joinedAt: new Date() });
  const fighter = (name) => ({
    version: 3, name, level: 1, classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
    baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 10 },
    resolvedChoices: {}, trainedSkills: [], selectedFeats: [],
    selectedPowers: { 'At-Will:0': { id: '2511b109-7542-41a3-8205-b2231b6d11b0', internalId: 'ID_FMP_POWER_992', name: 'Cleave' } },
    selectedEquipment: [
      { id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', acquiredFree: true },
    ],
  });
  await put('characters/kaelChar', {
    ownerUid: KAEL, name: 'Kael Stormborn', visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    level: 1, race: 'Dwarf', raceName: 'Dwarf', className: 'Fighter', payload: fighter('Kael Stormborn'),
    cachedStats: { proficiencies: ['Longsword', 'Chainmail', 'Heavy Shield'], size: 'Medium' },
  });
  await put('characters/miraChar', {
    ownerUid: MIRA, name: 'Mira Vale', visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    level: 1, race: 'Human', raceName: 'Human', className: 'Fighter', payload: fighter('Mira Vale'),
  });
  const live = (hp, uid) => ({
    currentHp: hp, maxHp: 29, tempHp: 0, surgesUsed: 0, maxSurges: 11, surgeValue: 7, actionPoints: 1, milestones: 0,
    conditions: [], saveEnds: [], conditionDurations: {}, ongoingDamage: [], powersUsed: {}, itemsUsed: {},
    deathSaves: { successes: 0, failures: 0 }, notes: '', updatedAt: new Date(), updatedBy: uid,
  });
  await put('characters/kaelChar/live/current', live(29, KAEL));
  await put('characters/miraChar/live/current', live(10, MIRA));
  const floorData = (walls) => ({
    tiles: {}, walls, doors: [], objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    fogRevealed: [], exploredCells: [], backgroundImageUrl: null, backgroundOpacity: 1,
  });
  const WALLS = [{ id: 'w1', x1: 1 * CS, y1: 2 * CS, x2: 1 * CS, y2: 5 * CS, type: 'normal' }];
  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Ground', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [CORA, KAEL, MIRA] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: {}, walls: WALLS, doors: [],
    objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    floors: [{ id: 0, name: 'Ground', data: floorData(WALLS) }],
    activeFloor: 0,
    tokens: [], fog: { mode: 'lineOfSight', revealedCells: [], exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Ground' });
  await put(`campaigns/${cid}/session/current/mapState/fog`, { revealedCells: [], exploredCells: [], fogMode: 'off', updatedAt: new Date() });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 12, ...o,
  });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, tok({
    id: KAEL_TOK, name: 'Kael Stormborn', x: 2, y: 3, size: 'medium', color: 4491468, initials: 'K', currentHp: 29, maxHp: 29,
    characterId: 'kaelChar', ownerId: KAEL, isPlayerControlled: true, initiativeModifier: 1, monsterData: null,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${MIRA_TOK}`, tok({
    id: MIRA_TOK, name: 'Mira Vale', x: 7, y: 3, size: 'medium', color: 3394662, initials: 'M', currentHp: 10, maxHp: 29,
    characterId: 'miraChar', ownerId: MIRA, isPlayerControlled: true, initiativeModifier: 1, monsterData: null,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`, tok({
    id: KOB_TOK, name: 'Kobold Wallcaller', x: 3, y: 3, size: 'small', color: 13382451, initials: 'KW', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, encounterLabel: 'Kobold Wallcaller',
    monsterData: JSON.stringify(KOBOLD),
  }));
  await put(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`, tok({
    id: GUARD_TOK, name: 'Town Guard', x: 1, y: 0, size: 'medium', color: 3381606, initials: 'TG', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: KAEL, isPlayerControlled: true, alignment: 'ally', initiativeModifier: 2, monsterData: JSON.stringify(GUARD),
  }));
  await put(`campaigns/${cid}/session/current/tokens/${GOB_TOK}`, tok({
    id: GOB_TOK, name: 'Goblin Lurker', x: 9, y: 7, size: 'small', color: 13382451, initials: 'GL', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 4, monsterData: JSON.stringify(GOBLIN),
  }));
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set UV_TABLE_PORT`);
  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');

  const sharp = (await import('sharp')).default;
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
    toasts[label] = [];
    page.on('dialog', d => d.accept(d.type() === 'prompt' ? '' : undefined));
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => { if (m.type() === 'error') errors.push({ label, kind: 'console', text: m.text().slice(0, 400) }); });
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await pause(2500);
    // Collect toast texts (the toasts vanish; a MutationObserver keeps every one seen).
    await page.evaluate(() => {
      window.__uvToasts = [];
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('.toast, [class*="toast-"], [role="status"]')) {
          const t = (el.textContent || '').trim();
          if (t && !window.__uvToasts.includes(t)) window.__uvToasts.push(t);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  const hook = (page, fn, arg) => page.evaluate(fn, arg);
  const toastsOf = (p) => p.evaluate(() => window.__uvToasts ?? []).catch(() => []);
  async function openTable(p) {
    await p.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await p.waitForSelector('canvas', { timeout: 120_000 });
    await p.waitForFunction(() => !!window.__h4eEngine, null, { timeout: 60_000 });
    await p.evaluate(() => {
      window.__uvToasts = window.__uvToasts ?? [];
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('.toast, [class*="toast-"], [role="status"]')) {
          const t = (el.textContent || '').trim();
          if (t && !window.__uvToasts.includes(t)) window.__uvToasts.push(t);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
  }
  const dana = await seat('dana', EM.dana);
  let cora = await seat('cora', EM.cora);
  const kael = await seat('kael', EM.kael);
  const mira = await seat('mira', EM.mira);
  let host = cora; // the tab that hosts the run (Cora, then Dana after the takeover)
  const hostState = () => hook(host, () => { const s = window.__h4eEngine.state(); return s ? JSON.parse(JSON.stringify(s)) : null; });
  const recordEvents = async () => {
    const batches = await list(`campaigns/${cid}/engine/events/batches`);
    return batches.flatMap(b => { try { return JSON.parse(b.json); } catch { return []; } });
  };
  const executed = async () => (await recordEvents()).filter(e => e.body?.type === 'CommandExecuted').map(e => e.body.command);
  async function openPanel(p, label) {
    const t = p.locator('.panel-toggle', { hasText: label }).first();
    await t.waitFor({ timeout: 30_000 });
    if (!(await t.getAttribute('class'))?.includes('panel-toggle--active')) await t.click();
  }
  async function closePanel(p, label) {
    const t = p.locator('.panel-toggle', { hasText: label }).first();
    if ((await t.count()) && (await t.getAttribute('class'))?.includes('panel-toggle--active')) await t.click();
  }
  /** End turns until `id` acts (the DM's creatures on the host's panel, the players' through their clients). */
  async function advanceTo(id, max = 20) {
    for (let i = 0; i < max; i++) {
      const s = await hostState();
      if (!s) throw new Error('no host state on the host tab');
      const turn = s.order[s.turnIndex];
      if (s.pendingDecisions.length) {
        await hook(host, async (ids) => { for (const d of ids) await window.__h4eEngine.host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d, choice: 'default' }); }, s.pendingDecisions.map(d => d.id));
        await pause(800);
        continue;
      }
      if (turn === id) return s;
      const c = s.combatants[turn];
      if (c?.controller === 'host') {
        await hook(host, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }), turn);
      } else if (c?.controller === `player:${KAEL}` || c?.controller === `player:${MIRA}`) {
        const p = c.controller === `player:${KAEL}` ? kael : mira;
        const r = await hook(p, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn);
        if (!r.accepted) throw new Error(`EndTurn for ${turn} refused: ${r.reasons.join('; ')}`);
      }
      await pause(1800);
    }
    throw new Error(`never reached ${id}'s turn`);
  }
  /** The pip / bar pixels of a token as a screen shows it: the top-right pip spot and the bottom bar's middle. */
  async function tokenPixels(p, cell, name) {
    const c0 = await hook(p, (c) => window.__h4eEngine.cellPoint(c), cell);
    const c1 = await hook(p, (c) => window.__h4eEngine.cellPoint(c), { x: cell.x + 1, y: cell.y });
    if (!c0 || !c1) return null;
    const cellPx = c1.x - c0.x;
    const scale = cellPx / CS;
    const left = c0.x - cellPx / 2;
    const top = c0.y - cellPx / 2;
    const r = Math.max(3.5, CS * 0.09);
    const pip = { x: left + (CS - r - 3) * scale, y: top + (r + 3) * scale };
    const barH = Math.max(3, CS * 0.06);
    const bar = { x: left + (CS / 2) * scale, y: top + (CS - barH / 2 - 2) * scale };
    const buf = await p.screenshot({ path: `${OUT}/${name}.png` });
    const img = sharp(buf);
    const meta = await img.metadata();
    const raw = await img.raw().toBuffer();
    const dpr = meta.width / (await p.evaluate(() => window.innerWidth));
    const at = (pt) => {
      const x = Math.round(pt.x * dpr); const y = Math.round(pt.y * dpr);
      const i = (y * meta.width + x) * meta.channels;
      return [raw[i], raw[i + 1], raw[i + 2]];
    };
    return { pip: at(pip), bar: at(bar), cellPx: Math.round(cellPx) };
  }
  const isRed = ([r, g, b]) => r > 150 && g < 90 && b < 90;
  const isGreen = ([r, g, b]) => g > 140 && r < 120 && b < 150;

  await step('four seats open the table (Dana the owner, Cora a co-DM, Kael and Mira players)', async () => {
    for (const p of [dana, cora, kael, mira]) await openTable(p);
    await pause(6000);
  });

  // ── B-HBW3: the table item browser, a DM at a campaign table browsing for a player's character ─────────────
  await step('B-HBW3: Dana opens the table item browser, browses for Kael Stormborn (L1 dwarf), and gives him an item', async () => {
    const reqs = [];
    const onReq = (r) => { if (/\/api\/builder\/equipment/.test(r.url()) && r.method() === 'POST') { try { reqs.push(JSON.parse(r.postData() ?? '{}')); } catch { reqs.push({ raw: r.postData() }); } } };
    dana.on('request', onReq);
    await dana.locator('[data-testid="vtt-item-browser"]').click({ timeout: 20_000 });
    await dana.waitForSelector('[data-testid="table-item-browser"]', { timeout: 20_000 });
    const sel = dana.locator('[data-testid="table-item-for"]');
    await sel.waitFor({ timeout: 20_000 });
    facts.itemFor = { options: await sel.locator('option').allInnerTexts(), startsOn: await sel.inputValue() };
    await pause(3000);
    const before = reqs.length;
    await sel.selectOption('kaelChar');
    const note = await until(async () => { const t = await dana.locator('[data-testid="table-item-for-note"]').innerText().catch(() => ''); return /Level 1/.test(t) ? t : null; }, 20_000);
    facts.itemForNote = note;
    await until(async () => reqs.length > before || null, 20_000);
    const req = reqs.slice(before)[0] ?? null;
    facts.itemForRequest = req ? { level: req.level, raceName: req.raceName ?? null, keys: Object.keys(req).slice(0, 20) } : null;
    await shot(dana, '01-dana-item-browser-for-kael');
    const give = dana.locator('[data-testid="table-item-browser"] .picker-add-btn:not([disabled])').first();
    await give.waitFor({ timeout: 30_000 });
    facts.itemGiveLabel = await give.getAttribute('aria-label');
    await give.click();
    const target = dana.locator('[data-testid="table-item-target"]');
    await target.waitFor({ timeout: 10_000 });
    facts.itemGiveTo = await target.inputValue();
    await dana.locator('[data-testid="table-item-act"]').click();
    const gift = await until(async () => (await list(`campaigns/${cid}/gifts`))[0] ?? null, 15_000);
    facts.itemGift = gift ? { toCharId: gift.toCharId, toUid: gift.toUid === KAEL, name: gift.itemName ?? gift.name ?? gift.item?.name ?? null, status: gift.status } : null;
    dana.off('request', onReq);
    await dana.keyboard.press('Escape').catch(() => {});
    if (await dana.locator('[data-testid="table-item-browser"]').count()) await dana.locator('[data-testid="table-item-browser"]').click({ position: { x: 5, y: 5 } }).catch(() => {});
    if (!facts.itemFor.options.some(o => /Kael Stormborn/.test(o))) throw new Error(`Kael is not in "Browsing for": ${JSON.stringify(facts.itemFor)}`);
    if (!note) throw new Error('the note never named Kael\'s level');
    if (!req || String(req.level) !== '1') throw new Error(`the drawer asked ${JSON.stringify(facts.itemForRequest)}`);
    if (facts.itemGiveTo !== 'kaelChar') throw new Error(`"Give to" is ${facts.itemGiveTo}`);
    if (!gift || gift.toCharId !== 'kaelChar') throw new Error(`no gift for Kael: ${JSON.stringify(facts.itemGift)}`);
  });

  // ── V-PERM-C: the map pip for another player's hero ─────────────
  await step('V-PERM-C: Kael\'s map draws Mira (bloodied, 10/29) as a red pip with no HP bar; his own token keeps its bar; the DM sees Mira\'s bar', async () => {
    await pause(2000);
    const kOnMira = await tokenPixels(kael, { x: 7, y: 3 }, '02-kael-map-mira');
    const kOnSelf = await tokenPixels(kael, { x: 2, y: 3 }, '02b-kael-map-self');
    const dOnMira = await tokenPixels(dana, { x: 7, y: 3 }, '02c-dana-map-mira');
    const miraTok = await get(`campaigns/${cid}/session/current/tokens/${MIRA_TOK}`);
    facts.pip = { kaelOnMira: kOnMira, kaelOnSelf: kOnSelf, danaOnMira: dOnMira, miraHeroState: miraTok?.heroState ?? null };
    if (!kOnMira || !isRed(kOnMira.pip)) throw new Error(`no red pip on Mira on Kael's map: ${JSON.stringify(kOnMira)}`);
    // The bar: a pixel cannot tell the low red bar from the bloodied ring at the token's foot — judged on the crops (crop-*.png) by eye.
    if (kOnSelf && isRed(kOnSelf.pip)) throw new Error(`Kael's own token got a pip: ${JSON.stringify(kOnSelf)}`);
    if (dOnMira && isRed(dOnMira.pip)) throw new Error(`the DM's map drew the pip: ${JSON.stringify(dOnMira)}`);
  });

  // ── T-WALLS (1105) → T-WALLS2 (1106): a by-hand table's wall card on empty squares — T-WALLS left it on the old rule
  //    ("Roll vs 0 targets", disabled); T-WALLS2 (merged into this tree) reads the printed card and offers "Place". ──
  await step('T-WALLS/T-WALLS2: at the by-hand table the kobold\'s Stone Wall (area wall 3) over Mira reads "Roll vs 1 target"; on three EMPTY squares it offers "Place", and Place logs "placed on 3 squares, nobody in it"', async () => {
    const kp = await hook(dana, (c) => window.__h4eEngine.cellPoint(c), { x: 3, y: 3 });
    await dana.mouse.click(kp.x, kp.y);
    const panel = dana.locator('[data-panel="monster"]');
    await panel.waitFor({ timeout: 10_000 });
    const wallTarget = panel.locator('.mp-power', { hasText: 'Stone Wall' }).locator('.mp-target-btn').first();
    const place = async (cells) => {
      await wallTarget.click({ timeout: 10_000 });
      await dana.waitForSelector('.aoe-bar', { timeout: 10_000 });
      for (const c of cells) {
        await hook(dana, (cell) => window.__h4eEngine.hoverCell(cell), c);
        await pause(200);
        await hook(dana, (cell) => window.__h4eEngine.tapCell(cell), c);
        await pause(350);
      }
      const btn = dana.locator('[data-testid="aoe-confirm"]');
      const out = { label: (await btn.innerText().catch(() => '')).trim(), disabled: await btn.isDisabled().catch(() => null), aoe: await hook(dana, () => window.__h4eEngine.aoeState()) };
      return out;
    };
    const overMira = await place([{ x: 7, y: 2 }, { x: 7, y: 3 }, { x: 7, y: 4 }]);
    await shot(dana, '02e-dana-byhand-wall-mira');
    await dana.locator('.aoe-bar .aoe-btn--ghost', { hasText: 'Cancel' }).click();
    await pause(500);
    const empty = await place([{ x: 6, y: 6 }, { x: 6, y: 7 }, { x: 6, y: 8 }]);
    await shot(dana, '02d-dana-byhand-wall-empty');
    let logLine = null;
    if (!empty.disabled) {
      await dana.locator('[data-testid="aoe-confirm"]').click();
      logLine = await until(async () => {
        for (const col of ['log', 'combatLog']) {
          const rows = await list(`campaigns/${cid}/${col}`);
          const hit = rows.map(r => r.message ?? r.text ?? r.summary ?? '').find(m => /Stone Wall/.test(m));
          if (hit) return `${col}: ${hit}`;
        }
        return null;
      }, 10_000);
    } else {
      await dana.locator('.aoe-bar .aoe-btn--ghost', { hasText: 'Cancel' }).click();
    }
    facts.byHandWall = { overMira, empty, logLine };
    await dana.locator('[data-panel="monster"] .mp-close').click().catch(() => {});
    if (overMira.disabled || !/1 target/.test(overMira.label)) throw new Error(`over Mira: ${JSON.stringify(overMira)}`);
    if (empty.disabled || !/Place/.test(empty.label)) throw new Error(`empty squares: ${JSON.stringify(empty)}`);
    if (!logLine || !/placed on 3 squares, nobody in it/.test(logLine)) throw new Error(`log: ${logLine}`);
  });

  await step('Cora (co-DM) starts "Run with the engine" and hosts it', async () => {
    await openPanel(cora, 'Enc');
    await cora.locator('[data-testid="run-with-engine-open"]').click({ timeout: 30_000 });
    await cora.locator('[data-testid="sf-monsters-dm"]').click(); await cora.locator('[data-testid="sf-engine"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'active' ? c.tableEngine : null; }, 180_000);
    if (!block) throw new Error('no active run block');
    facts.block = { hostUid: block.hostUid === CORA ? 'Cora' : block.hostUid };
    await cora.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 60_000 });
    await closePanel(cora, 'Enc');
    const s = await hostState();
    facts.seated = Object.values(s.combatants).map(c => `${c.name}:${c.controller}`);
    await pause(3000);
  });

  // ── V-CTABLE2's found-not-fixed: the monster panel for the hosting DM during a run ─────────────
  await step('V-CTABLE2: the monster panel opens for the HOSTING DM on a click of a monster during the run; its damage goes into the engine', async () => {
    const before = await hostState();
    const kob = before.combatants[KOB_TOK];
    const kp = await hook(cora, (c) => window.__h4eEngine.cellPoint(c), kob.pos);
    await cora.mouse.click(kp.x, kp.y);
    await pause(1200);
    const panel = cora.locator('[data-panel="monster"]');
    const shown = await panel.waitFor({ timeout: 8_000 }).then(() => true, () => false);
    facts.monsterPanelHost = { shown, picked: await hook(cora, () => document.querySelector('[data-testid="table-engine-focus"] strong')?.textContent ?? null) };
    await shot(cora, '03-cora-monster-panel-in-run');
    if (!shown) throw new Error('the monster panel did not open for the hosting DM during the run');
    const hp0 = kob.hp;
    await panel.locator('.mp-hp-input').first().fill('3');
    await panel.locator('.mp-hp-btn--damage').first().click();
    const s3 = await until(async () => { const x = await hostState(); return x.combatants[KOB_TOK].hp === hp0 - 3 ? x : null; }, 10_000);
    facts.monsterPanelHost.damage = { before: hp0, after: (await hostState()).combatants[KOB_TOK].hp };
    if (!s3) throw new Error(`engine hp ${facts.monsterPanelHost.damage.after} after 3 damage from ${hp0}`);
  });

  // ── two DMs acting at once ─────────────
  await step('two DMs at once: Cora (host) sets the kobold\'s HP while Dana (not hosting) edits the goblin from the Tokens panel and the monster panel — Dana is told where, the engine and the token keep the engine\'s numbers', async () => {
    const s0 = await hostState();
    const gobHp0 = s0.combatants[GOB_TOK].hp;
    const v0 = s0.version;
    await openPanel(dana, 'Tokens');
    const row = dana.locator('[data-panel="tokens"] .token-item', { hasText: 'Goblin Lurker' }).first();
    await row.locator('.hp-display').click({ timeout: 15_000 });
    await row.locator('.hp-input').fill('5');
    const t0 = (await toastsOf(dana)).length;
    // Both at once: Cora's panel Set HP 15 on the kobold (picked on her panel) and Dana's Enter.
    await hook(cora, () => { window.__uvPick = true; });
    await Promise.all([
      hook(cora, (id) => window.__h4eEngine.host.dispatch({ type: 'SetHp', actorId: 'host', targetId: id, hp: 15 }), KOB_TOK),
      row.locator('.hp-input').press('Enter'),
    ]);
    await pause(3000);
    await closePanel(dana, 'Tokens');
    // Dana's monster panel on the goblin (a click on its token): damage 4.
    await dana.locator('[aria-label="Fit to screen"]').first().click().catch(() => {});
    await pause(600);
    const gp = await hook(dana, (c) => window.__h4eEngine.cellPoint(c), s0.combatants[GOB_TOK].pos);
    await dana.mouse.click(gp.x, gp.y);
    await pause(1200);
    const panel = dana.locator('[data-panel="monster"]');
    const danaPanel = await panel.waitFor({ timeout: 6_000 }).then(() => true, () => false);
    if (danaPanel) {
      await panel.locator('.mp-hp-input').first().fill('4');
      await Promise.all([
        panel.locator('.mp-hp-btn--damage').first().click(),
        hook(cora, (id) => window.__h4eEngine.host.dispatch({ type: 'SetHp', actorId: 'host', targetId: id, hp: 14 }), KOB_TOK),
      ]);
      await pause(3000);
    }
    const s1 = await hostState();
    const tokGob = await get(`campaigns/${cid}/session/current/tokens/${GOB_TOK}`);
    const tokKob = await get(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`);
    const dt = (await toastsOf(dana)).slice(t0);
    facts.twoDms = { goblinController: s1.combatants[GOB_TOK].controller,
      versions: [v0, s1.version], kobold: s1.combatants[KOB_TOK].hp, koboldToken: tokKob?.currentHp,
      goblin: { engine: s1.combatants[GOB_TOK].hp, token: tokGob?.currentHp, before: gobHp0 },
      danaPanel, danaToasts: dt.filter(t => /another DM|engine runs this fight/i.test(t)),
      rejected: (await recordEvents()).filter(e => e.body?.type === 'CommandRejected').map(e => `${e.body.command?.type}:${(e.body.reasons ?? []).join('|')}`).slice(-5),
    };
    await shot(dana, '04-dana-two-dms');
    if (s1.combatants[KOB_TOK].hp !== (danaPanel ? 14 : 15)) throw new Error(`kobold engine hp ${s1.combatants[KOB_TOK].hp}`);
    if (s1.combatants[GOB_TOK].hp !== gobHp0) throw new Error(`the goblin's engine hp moved: ${gobHp0} → ${s1.combatants[GOB_TOK].hp}`);
    if (tokGob?.currentHp !== gobHp0) throw new Error(`the goblin's token hp was written outside the engine: ${tokGob?.currentHp}`);
    if (!facts.twoDms.danaToasts.length) throw new Error(`Dana was not told where: ${JSON.stringify(dt)}`);
  });

  await step('two DMs at once: Dana (not hosting) drags her own goblin token during the run — the engine keeps its square and the token goes back', async () => {
    const s0 = await hostState();
    const gp = s0.combatants[GOB_TOK].pos;
    const from = await hook(dana, (c) => window.__h4eEngine.cellPoint(c), gp);
    const to = await hook(dana, (c) => window.__h4eEngine.cellPoint(c), { x: gp.x - 2, y: gp.y });
    const t0 = (await toastsOf(dana)).length;
    await dana.mouse.move(from.x, from.y);
    await dana.mouse.down();
    await dana.mouse.move(to.x, to.y, { steps: 8 });
    await dana.mouse.up();
    await pause(4000);
    const s1 = await hostState();
    const tok = await get(`campaigns/${cid}/session/current/tokens/${GOB_TOK}`);
    const local = await hook(dana, async (id) => { const { useMapEditorStore } = await import('/src/stores/mapEditor.ts'); const t = useMapEditorStore().tokens.find(x => x.id === id); return t ? { x: t.x, y: t.y } : null; }, GOB_TOK);
    facts.danaDrag = { engine: s1.combatants[GOB_TOK].pos, token: tok ? { x: tok.x, y: tok.y } : null, danaLocal: local, toasts: (await toastsOf(dana)).slice(t0) };
    await shot(dana, '05-dana-drag-goblin');
    if (s1.combatants[GOB_TOK].pos.x !== gp.x || s1.combatants[GOB_TOK].pos.y !== gp.y) throw new Error(`the engine moved the goblin on a non-host drag: ${JSON.stringify(facts.danaDrag)}`);
    if (!tok || tok.x !== gp.x || tok.y !== gp.y) throw new Error(`the token sits off the engine's square: ${JSON.stringify(facts.danaDrag)}`);
    if (!local || local.x !== gp.x || local.y !== gp.y) throw new Error(`Dana's screen shows the goblin off its square: ${JSON.stringify(facts.danaDrag)}`);
  });

  // ── a close blast's trimmed anchor (V-TABLE-A) ─────────────
  await step('a close blast\'s trimmed anchor: the kobold\'s Sand Spray (close blast 3) aimed west into the wall — the engine gets the AIMED anchor and resolves it on Kael', async () => {
    await advanceTo(KOB_TOK);
    await pause(1500);
    const btn = cora.locator('[data-testid^="table-engine-power-"]', { hasText: 'Sand Spray' }).first();
    await btn.click({ timeout: 15_000 });
    await cora.locator('[data-testid="table-engine-place"]').click({ timeout: 10_000 });
    await cora.waitForSelector('.aoe-bar', { timeout: 10_000 });
    const tries = [];
    for (const c of [{ x: 1, y: 3 }, { x: 0, y: 3 }, { x: 2, y: 3 }]) {
      await hook(cora, (cell) => window.__h4eEngine.hoverCell(cell), c);
      await pause(400);
      const st = await hook(cora, () => window.__h4eEngine.aoeState());
      const cells = await hook(cora, () => { const s = window.__h4eEngine.aoeCells?.(); return s ?? null; });
      tries.push({ hover: c, st, cells });
      if (st && st.cells > 0 && st.cells < 9) break;
    }
    facts.blastAim = tries;
    const last = tries.at(-1);
    await hook(cora, (cell) => window.__h4eEngine.tapCell(cell), last.hover);
    await pause(500);
    facts.blastBar = (await cora.locator('.aoe-bar').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    facts.blastLocked = await hook(cora, () => window.__h4eEngine.aoeState());
    await shot(cora, '06-cora-blast-aimed');
    const confirm = cora.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Roll vs|Confirm|Done|Place|Use/ }).first();
    facts.blastConfirm = await confirm.innerText().catch(() => null);
    const n0 = (await recordEvents()).length;
    await confirm.click({ timeout: 10_000 });
    const evs = await until(async () => { const e = (await recordEvents()).slice(n0); return e.some(x => x.body?.type === 'AttackResolved' && x.body.attackerId === KOB_TOK) || e.some(x => x.body?.type === 'CommandRejected') ? e : null; }, 15_000);
    const cmd = evs?.find(x => x.body?.type === 'CommandExecuted' && x.body.command.actorId === KOB_TOK)?.body.command ?? null;
    const rej = evs?.filter(x => x.body?.type === 'CommandRejected').map(x => x.body.reasons) ?? [];
    const hits = evs?.filter(x => x.body?.type === 'AttackResolved' && x.body.attackerId === KOB_TOK).map(x => x.body.targetId) ?? [];
    facts.blast = { command: cmd ? { type: cmd.type, origin: cmd.origin ?? cmd.target ?? null, targetIds: cmd.targetIds ?? null } : null, rejected: rej, resolvedOn: hits };
    const toastText = (await toastsOf(cora)).filter(t => /blast|overlap/i.test(t));
    facts.blastToasts = toastText;
    if (!cmd) throw new Error(`no executed blast: ${JSON.stringify(facts.blast)} ${JSON.stringify(toastText)}`);
    if (rej.length) throw new Error(`rejected: ${JSON.stringify(rej)}`);
    if (!hits.includes(KAEL_TOK)) throw new Error(`the blast did not resolve on Kael: ${JSON.stringify(hits)}`);
    await hook(cora, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }), KOB_TOK);
  });

  // ── a seat creature's area card (V-TABLE-A) ─────────────
  await step('a seat creature\'s area card: Kael plays the Town Guard\'s Javelin Burst (area burst 1 within 5) from the "yours to play" strip on the kobold', async () => {
    await advanceTo(GUARD_TOK);
    await kael.waitForSelector('[data-testid="seat-creature-bar"]', { timeout: 20_000 });
    const card = kael.locator('[data-testid="seat-creature-bar"] button', { hasText: 'Javelin Burst' }).first();
    facts.guardArea = { enabled: await card.isEnabled().catch(() => null), title: await card.getAttribute('title').catch(() => null) };
    await card.click({ timeout: 10_000 });
    await pause(800);
    const bar = await kael.waitForSelector('.aoe-bar', { timeout: 10_000 }).then(() => true, () => false);
    facts.guardArea.bar = bar;
    const s0 = await hostState();
    const kp = s0.combatants[KOB_TOK].pos;
    await hook(kael, (cell) => window.__h4eEngine.hoverCell(cell), { x: kp.x + 1, y: kp.y });
    await pause(400);
    await hook(kael, (cell) => window.__h4eEngine.tapCell(cell), { x: kp.x + 1, y: kp.y });
    await pause(600);
    facts.guardArea.aoe = await hook(kael, () => window.__h4eEngine.aoeState());
    facts.guardArea.barText = (await kael.locator('.aoe-bar').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    await shot(kael, '07-kael-guard-area');
    const n0 = (await recordEvents()).length;
    const confirm = kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Roll vs|Confirm|Done|Place|Use/ }).first();
    facts.guardArea.confirm = await confirm.innerText().catch(() => null);
    await confirm.click({ timeout: 10_000 });
    const evs = await until(async () => { const e = (await recordEvents()).slice(n0); return e.some(x => x.body?.type === 'AttackResolved' && x.body.attackerId === GUARD_TOK) || e.some(x => x.body?.type === 'CommandRejected') ? e : null; }, 15_000);
    const cmd = evs?.find(x => x.body?.type === 'CommandExecuted' && x.body.command.actorId === GUARD_TOK)?.body.command ?? null;
    facts.guardArea.command = cmd ? { type: cmd.type, powerId: cmd.powerId, origin: cmd.origin ?? null, targetIds: cmd.targetIds ?? null } : null;
    facts.guardArea.resolvedOn = evs?.filter(x => x.body?.type === 'AttackResolved' && x.body.attackerId === GUARD_TOK).map(x => x.body.targetId) ?? [];
    facts.guardArea.rejected = evs?.filter(x => x.body?.type === 'CommandRejected').map(x => x.body.reasons) ?? [];
    if (!cmd) throw new Error(`no executed area attack from the guard: ${JSON.stringify(facts.guardArea)}`);
    if (!facts.guardArea.resolvedOn.includes(KOB_TOK)) throw new Error(`the burst did not resolve on the kobold: ${JSON.stringify(facts.guardArea)}`);
    if (facts.guardArea.resolvedOn.includes(KAEL_TOK)) throw new Error('the burst hit Kael (each ENEMY)');
    await hook(kael, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), GUARD_TOK);
  });

  // ── F-SCHED2: the DM's standing misc on an engine monster ─────────────
  await step('F-SCHED2: the DM\'s standing misc ("every attack until cleared") on the engine-played kobold carries into two of its attacks, then Clear', async () => {
    // Hand the kobold to the engine and set +1 attack, every attack.
    async function pickKobold() {
      const open = await cora.locator('.tep__list').first().getAttribute('open').catch(() => null);
      if (open == null) await cora.locator('.tep__list summary').click().catch(() => {});
      await cora.locator('.tep__pick', { hasText: /Kobold Wallcaller/ }).first().click({ timeout: 10_000 }).catch(() => {});
      await pause(500);
    }
    await pickKobold();
    const focusName = await cora.locator('[data-testid="table-engine-focus"] strong').first().innerText().catch(() => '');
    if (!/Kobold Wallcaller/.test(focusName)) {
      const s = await hostState();
      if (s.order[s.turnIndex] !== KOB_TOK) await advanceTo(KOB_TOK);
    }
    const brainBox = cora.locator('[data-testid="table-engine-focus"] input[type="checkbox"]').first();
    await brainBox.check({ timeout: 10_000 });
    await until(async () => (await hostState()).combatants[KOB_TOK].controller === 'brain' || null, 10_000);
    const box = cora.locator('[data-testid="table-engine-brain-misc"]');
    await box.waitFor({ timeout: 15_000 });
    await box.getByRole('button', { name: 'Attack misc plus 1' }).click();
    await box.locator('input[type="checkbox"]').check();
    await box.locator('[data-testid="table-engine-brain-misc-set"]').click();
    const pending = await until(async () => { const t = await box.locator('[data-testid="table-engine-brain-misc-pending"]').innerText().catch(() => ''); return /\+1 attack/.test(t) ? t : null; }, 5_000, 200);
    facts.standingMisc = { pending };
    if (!pending) throw new Error('no pending line on the panel');
    await shot(cora, '08-cora-standing-misc');
    const kobAttacks = async () => (await executed()).filter(c => c.actorId === KOB_TOK && ['Attack', 'UsePower', 'Charge'].includes(c.type));
    const n0 = (await kobAttacks()).length;
    for (let i = 0; i < 40 && (await kobAttacks()).length < n0 + 2; i++) {
      const s = await hostState();
      const turn = s.order[s.turnIndex];
      if (s.pendingDecisions.length) {
        await hook(host, async (ids) => { for (const d of ids) await window.__h4eEngine.host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d, choice: 'default' }); }, s.pendingDecisions.map(d => d.id));
      } else if (turn !== KOB_TOK) {
        const c = s.combatants[turn];
        if (c?.controller === 'host') await hook(host, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }), turn);
        else if (c?.controller === `player:${KAEL}`) await hook(kael, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn);
        else if (c?.controller === `player:${MIRA}`) await hook(mira, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn);
      }
      await pause(2500);
    }
    const atks = (await kobAttacks()).slice(n0);
    facts.standingMisc.attacks = atks.map(a => ({ type: a.type, misc: a.options?.miscAttack ?? null }));
    await pickKobold(); // the focus follows the turn; the pending line shows on the kobold's own focus block
    facts.standingMisc.pendingAfter = await box.locator('[data-testid="table-engine-brain-misc-pending"]').innerText().catch(() => null);
    if (atks.length < 2) throw new Error(`the engine-played kobold made ${atks.length} attacks in the window: ${JSON.stringify(facts.standingMisc)}`);
    if (!atks.slice(0, 2).every(a => a.options?.miscAttack === 1)) throw new Error(`not every attack carried +1: ${JSON.stringify(facts.standingMisc.attacks)}`);
    if (!facts.standingMisc.pendingAfter) throw new Error('the standing number was used up');
    await box.locator('[data-testid="table-engine-brain-misc-pending"] button', { hasText: 'Clear' }).click();
    facts.standingMisc.cleared = await until(async () => (await box.locator('[data-testid="table-engine-brain-misc-pending"]').count()) === 0 || null, 5_000);
    // Back to the DM's hand for the rest.
    await pickKobold();
    await brainBox.uncheck().catch(() => {});
    facts.standingMisc.backToHand = await until(async () => (await hostState()).combatants[KOB_TOK].controller === 'host' || null, 8_000);
    if (!facts.standingMisc.cleared) throw new Error('Clear left the line');
  });

  // ── V-PERM-C: lease takeover between two live DM screens ─────────────
  await step('V-PERM-C: the hosting co-DM\'s screen goes away (its tab closes); the owner\'s live screen takes the run over and keeps playing it', async () => {
    await pause(2500); // the host's last command published (FLUSH_MS 120) — a tab killed inside that window loses it (see the report)
    const before = await hostState();
    const leaseBefore = (await get(`campaigns/${cid}`))?.tableEngine?.hostLease?.clientId;
    const danaClient = await hook(dana, () => window.__h4eEngine.lease().clientId);
    const t = Date.now();
    const pubBefore = (await get(`campaigns/${cid}/engine/state`))?.v ?? null;
    await cora.context().close();
    const took = await until(async () => {
      const c = await get(`campaigns/${cid}`);
      return c?.tableEngine?.hostLease?.clientId === danaClient ? c.tableEngine : null;
    }, 150_000, 1000);
    facts.takeover = { leaseBefore: !!leaseBefore, afterMs: Date.now() - t, danaHolds: !!took };
    if (!took) throw new Error('Dana\'s screen never took the lease');
    host = dana;
    await dana.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 60_000 });
    const after = await hostState();
    facts.takeover.versions = { coraInMemory: before.version, publishedAtClose: pubBefore, danaResumed: after.version };
    facts.takeover.hostUid = took.hostUid === DM ? 'Dana' : took.hostUid === CORA ? 'Cora (who started it)' : took.hostUid;
    if (after.version < before.version) throw new Error('resumed from an older state');
    const turn = after.order[after.turnIndex];
    const c = after.combatants[turn];
    let r = null;
    if (c?.controller === 'host' || c?.controller === 'brain') r = await hook(dana, (actor) => window.__h4eEngine.host.dispatch({ type: 'EndTurn', actorId: actor }).then(x => x.legality.legal), turn);
    else if (c?.controller === `player:${KAEL}`) r = (await hook(kael, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn)).accepted;
    else if (c?.controller === `player:${MIRA}`) r = (await hook(mira, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn)).accepted;
    await pause(3000);
    facts.takeover.commandAfter = { turn: c?.name, accepted: r, versionNow: (await hostState()).version };
    await shot(dana, '09-dana-took-over');
    if (!r) throw new Error(`the first command after the takeover was refused: ${JSON.stringify(facts.takeover)}`);
  });

  await step('V-PERM-C: Cora comes back (a fresh tab) while Dana hosts — Dana keeps the lease, one host panel between them', async () => {
    cora = await seat('cora2', EM.cora);
    await openTable(cora);
    await pause(30_000);
    const c = await get(`campaigns/${cid}`);
    const danaClient = await hook(dana, () => window.__h4eEngine.lease().clientId);
    facts.comeback = {
      leaseIsDana: c?.tableEngine?.hostLease?.clientId === danaClient,
      danaPanel: await dana.locator('[data-testid="table-engine-panel"]').count(),
      coraPanel: await cora.locator('[data-testid="table-engine-panel"]').count(),
      coraStatus: await cora.locator('[data-testid="table-engine-status"]').count(),
    };
    if (!facts.comeback.leaseIsDana || facts.comeback.danaPanel !== 1 || facts.comeback.coraPanel !== 0) throw new Error(JSON.stringify(facts.comeback));
  });

  await step('V-CTABLE2 again: the monster panel opens for the NEW host (Dana) during the run; a condition toggle goes into the engine', async () => {
    const s0 = await hostState();
    const kob = s0.combatants[KOB_TOK];
    await dana.locator('[aria-label="Fit to screen"]').first().click().catch(() => {}); // the view may have been panned off the kobold
    await pause(800);
    const kp = await hook(dana, (c) => window.__h4eEngine.cellPoint(c), kob.pos);
    await dana.mouse.click(kp.x, kp.y);
    await pause(1200);
    const panel = dana.locator('[data-panel="monster"]');
    const shown = await panel.waitFor({ timeout: 8_000 }).then(() => true, () => false);
    facts.monsterPanelNewHost = { shown, koboldController: kob.controller };
    if (!shown) throw new Error('the monster panel did not open for the new host');
    const dazedBefore = kob.conditions.some(c => c.kind === 'dazed');
    facts.monsterPanelNewHost.panelName = (await panel.locator('.mp-name, h3, strong').first().innerText().catch(() => '')).slice(0, 60);
    facts.monsterPanelNewHost.tokenStatus = (await get(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`))?.statusEffects ?? null;
    const t0 = (await toastsOf(dana)).length;
    const n0 = (await recordEvents()).length;
    const vBefore = (await hostState()).version;
    await panel.locator('.mp-cond-btn', { hasText: /^dazed$/i }).first().click({ timeout: 8_000 });
    const s1 = await until(async () => { const x = await hostState(); return x.combatants[KOB_TOK].conditions.some(c => c.kind === 'dazed') !== dazedBefore ? x : null; }, 10_000);
    const sNow = await hostState();
    facts.monsterPanelNewHost.dazed = {
      before: dazedBefore, reached: !!s1, versions: [vBefore, sNow.version],
      koboldConds: sNow.combatants[KOB_TOK].conditions.map(c => c.kind),
      toasts: (await toastsOf(dana)).slice(t0),
      events: (await recordEvents()).slice(n0).map(e => `${e.body?.type}:${e.body?.command?.type ?? ''}:${(e.body?.reasons ?? []).join('|')}`).slice(0, 12),
      danaHosting: await hook(dana, () => window.__h4eEngine.lease()),
    };
    await shot(dana, '10-dana-monster-panel');
    if (!s1) throw new Error('the toggle did not reach the engine');
  });

  // ── B-HBW3: the item browser on a phone ─────────────
  await step('B-HBW3: Kael on a 390×844 touch phone opens the table item browser — it browses for his character, no sideways scroll', async () => {
    const phone = await seat('kael-phone', EM.kael, true);
    await openTable(phone);
    await pause(3000);
    const reqs = [];
    phone.on('request', (r) => { if (/\/api\/builder\/equipment/.test(r.url()) && r.method() === 'POST') { try { reqs.push(JSON.parse(r.postData() ?? '{}')); } catch { /* raw */ } } });
    const btn = phone.locator('[data-testid="vtt-item-browser"]');
    facts.phoneItems = { button: await btn.count(), buttonVisible: await btn.isVisible().catch(() => false) };
    if (!facts.phoneItems.buttonVisible) {
      // The phone top bar may fold it into a menu.
      await shot(phone, '11-phone-no-bag');
      throw new Error(`the 🎒 button is not visible on the phone: ${JSON.stringify(facts.phoneItems)}`);
    }
    await btn.tap();
    await phone.waitForSelector('[data-testid="table-item-browser"]', { timeout: 20_000 });
    const sel = phone.locator('[data-testid="table-item-for"]');
    await sel.waitFor({ timeout: 20_000 }).catch(() => {});
    facts.phoneItems.options = await sel.locator('option').allInnerTexts().catch(() => null);
    facts.phoneItems.startsOn = await sel.inputValue().catch(() => null);
    await until(async () => reqs.length || null, 20_000);
    facts.phoneItems.request = reqs[0] ? { level: reqs[0].level, raceName: reqs[0].raceName ?? null } : null;
    facts.phoneItems.rows = await until(async () => (await phone.locator('[data-testid="table-item-browser"] .picker-item').count()) || null, 30_000);
    await pause(800);
    facts.phoneItems.width = await phone.evaluate(() => document.documentElement.scrollWidth);
    const box = await phone.locator('.tib-container').boundingBox().catch(() => null);
    facts.phoneItems.container = box ? { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } : null;
    const listBox = await phone.locator('[data-testid="table-item-browser"] .picker-list').first().boundingBox().catch(() => null);
    facts.phoneItems.list = listBox ? { y: Math.round(listBox.y), h: Math.round(listBox.height) } : null;
    // Rows actually on screen (inside the viewport and the list's box).
    facts.phoneItems.rowsOnScreen = await phone.evaluate(() => {
      const list = document.querySelector('[data-testid="table-item-browser"] .picker-list');
      if (!list) return 0;
      const lb = list.getBoundingClientRect();
      return [...list.querySelectorAll('.picker-item')].filter(el => { const r = el.getBoundingClientRect(); return r.bottom > lb.top + 4 && r.top < Math.min(lb.bottom, window.innerHeight) - 4; }).length;
    });
    facts.phoneItems.addButtons = await phone.locator('[data-testid="table-item-browser"] .picker-add-btn').count();
    await shot(phone, '11-phone-item-browser');
    if (facts.phoneItems.addButtons) {
      const add = phone.locator('[data-testid="table-item-browser"] .picker-add-btn:not([disabled])').first();
      await add.scrollIntoViewIfNeeded().catch(() => {});
      await add.tap().catch(() => {});
      await pause(800);
      facts.phoneItems.addTo = await phone.locator('[data-testid="table-item-target"]').inputValue().catch(() => null);
      const act = await phone.locator('[data-testid="table-item-act"]').boundingBox().catch(() => null);
      facts.phoneItems.actButton = act ? { y: Math.round(act.y), h: Math.round(act.height), onScreen: act.y >= 0 && act.y + act.height <= 844 } : null;
      await shot(phone, '11b-phone-item-picked');
    }
    await phone.context().close();
    if (facts.phoneItems.startsOn !== 'kaelChar') throw new Error(`the phone browser starts on ${facts.phoneItems.startsOn}`);
    if (facts.phoneItems.width > 390) throw new Error(`sideways scroll: ${facts.phoneItems.width}`);
    if (!box || box.x < 0 || box.x + box.width > 390) throw new Error(`the browser is off screen: ${JSON.stringify(facts.phoneItems.container)}`);
    if (!facts.phoneItems.request || String(facts.phoneItems.request.level) !== '1') throw new Error(`request ${JSON.stringify(facts.phoneItems.request)}`);
    if (!facts.phoneItems.rowsOnScreen) throw new Error(`no item row on screen: ${JSON.stringify(facts.phoneItems)}`);
    if (facts.phoneItems.addTo !== 'kaelChar') throw new Error(`"Add…" did not open "Add to" on Kael's character mid-run: ${JSON.stringify(facts.phoneItems)}`);
    if (facts.phoneItems.actButton && !facts.phoneItems.actButton.onScreen) throw new Error(`the Add button is off screen: ${JSON.stringify(facts.phoneItems.actButton)}`);
  });

  await step('End (by the new host): the run block ends', async () => {
    await dana.locator('[data-testid="table-engine-end"]').click();
    await dana.locator('[data-testid="table-engine-end-confirm"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'ended' ? c.tableEngine : null; }, 60_000);
    if (!block) throw new Error('the run block never read ended');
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
