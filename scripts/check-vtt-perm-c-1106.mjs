/**
 * V-PERM-C (0.8.353): plan decisions 7 and 8 and the queued surge change in a headless browser, against the emulators
 * (auth + Firestore + Storage, the REAL firestore.rules). The dev client runs in its VITE_FIREBASE_EMULATORS mode;
 * character derivation goes through the dev proxy to the production API, read-only. Accounts are created in the auth
 * emulator with a random password. Launcher: V-PERM's (scripts/check-vtt-perm-1105.mjs) — it waits while another
 * emulator run holds the ports and stops only THIS checkout's JVMs.
 *
 * Cast: Dana (owner DM, plays Mira Vale — a character the DMs run, linked, bloodied and prone) · Cora (co-DM, member
 * row 'co-dm') · Kael (player, "Kael Stormborn", a level 1 ranger with Inspiring Word) · Lio (player, absent at first;
 * his character is NOT linked to the campaign and has never been played — no live doc). The campaign does NOT show
 * party HP ("Show Other PC HP" off).
 *
 * Steps:
 *   1. Decision 8, the player's own mirror: Kael opens the table alone (no DM screen). His screen writes his hero's
 *      public state on his own token; his hit points drop on his sheet → the token reads bloodied, no DM involved.
 *   2. Decision 8, the DM mirror: Cora opens (the owner is away). Her screen writes Mira's state (bloodied, prone) from
 *      Mira's live doc onto Mira's token.
 *   3. Decision 8, what Kael sees: Mira's popup and Kael's Tokens panel read "Bloodied" and "Prone", never "8/30"; the
 *      battlefield hides other heroes' exact bars; Kael's own popup still shows his numbers.
 *   4. Decision 7: Kael's Inspiring Word on Mira (a character the DMs run) → "can spend a healing surge" goes to the
 *      table's DMs → Cora's screen holds it with the approval card → Cora presses Spend → Mira's live doc: one surge
 *      spent, hit points up by her surge value + 1d6; nothing left addressed to the owner or the DMs.
 *   5. Item 4: Dana opens, marks a surge spent on Lio's unlinked character from the Party panel (it cannot be written
 *      by a DM screen — it goes to Lio as a queued change) and leaves. Lio is absent: nothing applied.
 *   6. Item 4: Lio opens the table in TWO tabs at once. The change lands exactly once (surgesUsed 1, the prompt gone,
 *      one log line), and stays at once after both tabs settle.
 *   7. Item 6: Dana's My Content map chip, clicked: Shared → Public → back, each click read back from meta.visibility.
 *   8. Item 5: Kael's damage request with a rider waits on Cora's screen (auto-apply off) and its card spells the rider.
 *
 *   node scripts/check-vtt-perm-c-1106.mjs
 * Screenshots + results.json + errors.json go to VTT_PERM_C_OUT (default .local/probe-out/vtt-perm-c-1106).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.VTT_PERM_C_OUT || '.local/probe-out/vtt-perm-c-1106';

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
  const tmp = 'firebase.vttpermc.json';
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
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-vtt-perm-c-1106.mjs"`,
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
const PORT = Number(process.env.VTT_PERM_PORT || 5237);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-vtt-perm-c-1106' }) },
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
  hp: 46, bloodiedValue: 23, ac: 15, fortitude: 14, reflex: 13, will: 12, speed: 6, speedModifiers: [], initiative: 5,
  actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [], perception: 1, senses: [],
  languages: ['Common'], skills: {}, equipment: ['greataxe'], alignment: 'chaotic evil', xp: 150, tags: [],
  createdBy: 'compendium', createdAt: 0, updatedAt: 0,
  powers: [{ id: 'p1', name: 'Greataxe', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
    range: 'Melee 1', attackType: 'melee', attackBonus: 8, defense: 'AC', hitDamage: '1d12+3 damage', targets: 'One creature' }],
  traits: [],
};

const password = randomBytes(12).toString('hex');
const cid = 'vttPermCCamp';
const MAP = 'vttPermCMap';
const MAP2 = 'vttPermCMine';
const KAEL_TOK = 'tok-kael';
const MIRA_TOK = 'tok-mira';
const LIO_TOK = 'tok-lio';
const ORC_TOK = 'tok-orc';
// The heal card (prod entry, the one V-CTABLE's and V-PERM-B's probes use).
const INSPIRING_WORD = { id: 'bd222769-cfa8-43af-966e-389742f32c76', internalId: 'ID_FMP_POWER_1590', name: 'Inspiring Word' };
const KAEL_CELL = { x: 2, y: 3 };
const MIRA_CELL = { x: 1, y: 3 };
const CS = 64;
let vite;
let browser;
const errors = [];
const EMAILS = { dm: 'dana.vpermc@example.test', cora: 'cora.vpermc@example.test', kael: 'kael.vpermc@example.test', lio: 'lio.vpermc@example.test' };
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
    // Decision 8: this table does NOT show party HP.
    showOtherCharacters: true, showOtherCharacterHP: false, showMonsterHP: true, showMonsterNames: true,
    allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
    playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
    lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    // Item 5: the DM approves each damage request (the card is the thing under test).
    autoApplyDamage: false, enforceActions: false,
  };
  await put(`campaigns/${cid}`, {
    name: 'Co-DM Table', description: 'V-PERM-C probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-PRMC',
    memberUids: [DM, CORA, KAEL, LIO], sharedMonsterPackIds: [], sharedMapIds: [MAP], hiddenCharacterIds: [],
    createdAt: new Date(), updatedAt: new Date(), settings,
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: ['miraChar'], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${CORA}`, { role: 'co-dm', username: 'Cora', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${LIO}`, { role: 'player', username: 'Lio', characterIds: ['lioChar'], joinedAt: new Date() });

  const ALL_CELLS = Array.from({ length: 12 * 10 }, (_, i) => `${i % 12},${Math.floor(i / 12)}`);
  const character = (owner, name, cls, campaignIds, extra = {}) => ({
    ownerUid: owner, name, visibility: 'campaign', campaignIds, createdAt: new Date(), updatedAt: new Date(),
    level: 1, race: 'Human', className: cls,
    payload: {
      version: 3, name, level: 1, classInternalId: cls === 'Ranger' ? 'ID_FMP_CLASS_5' : 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
      baseAbilities: { Str: 14, Con: 12, Dex: 16, Int: 10, Wis: 14, Cha: 10 },
      resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: [], ...extra,
    },
  });
  await put('characters/kaelChar', {
    ...character(KAEL, 'Kael Stormborn', 'Ranger', [cid], { selectedPowers: { 'Encounter:0': INSPIRING_WORD } }),
    cachedStats: { maxHp: 24, surgesPerDay: 7, surgeValue: 6, speed: 6, grantedPowers: [] },
  });
  // Mira: the owner's character, linked to the table, bloodied and prone — a hero the DMs run.
  await put('characters/miraChar', {
    ...character(DM, 'Mira Vale', 'Fighter', [cid]),
    cachedStats: { maxHp: 30, surgesPerDay: 6, surgeValue: 7, speed: 5, grantedPowers: [] },
  });
  // Lio: never linked to the campaign, never played (no live doc) — a DM screen cannot write it.
  // (unlisted: the DMs can read the sheet and list it in the Party panel, but no campaign link lets them write its play
  // state — the case a queued change exists for)
  await put('characters/lioChar', {
    ...character(LIO, 'Lio Ashveil', 'Fighter', []), visibility: 'unlisted',
    cachedStats: { maxHp: 30, surgesPerDay: 9, surgeValue: 7, speed: 5, grantedPowers: [] },
  });
  const live = (hp, max, extra = {}) => ({
    currentHp: hp, maxHp: max, tempHp: 0, surgesUsed: 0, maxSurges: 7, surgeValue: 6, actionPoints: 1, milestones: 0,
    conditions: [], ongoingDamage: [], powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '',
    campaignId: cid, updatedAt: new Date(), updatedBy: 'seed', ...extra,
  });
  await put('characters/kaelChar/live/current', live(24, 24));
  await put('characters/miraChar/live/current', live(8, 30, { maxSurges: 6, surgeValue: 7, conditions: ['prone', 'bloodied'] }));

  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Crossroads', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [KAEL, CORA, LIO], campaignIds: [cid] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: {}, walls: [], doors: [], objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    tokens: [], fog: { mode: 'manual', revealedCells: ALL_CELLS, exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  // Item 6: a map of Dana's own in My Content, shared with nobody yet.
  await put(`users/${DM}/editorMaps/${MAP2}`, {
    version: 2,
    meta: { name: 'Sunken Vault', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now() + 1000, visibility: 'private', sharedWith: [] },
    grid: { width: 8, height: 8, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: {}, walls: [], doors: [], objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    tokens: [], fog: { mode: 'off', revealedCells: [], exploredCells: [] }, layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Crossroads', dmUid: DM, state: 'active' });
  await put(`campaigns/${cid}/session/current/mapState/fog`, { fogMode: 'manual', revealedCells: ALL_CELLS, exploredCells: [] });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 6, size: 'medium', monsterData: null, ...o,
  });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, tok({
    id: KAEL_TOK, name: 'Kael Stormborn', ...KAEL_CELL, color: 4491468, initials: 'K', currentHp: 24, maxHp: 24,
    characterId: 'kaelChar', ownerId: KAEL, isPlayerControlled: true, initiativeModifier: 3,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${MIRA_TOK}`, tok({
    id: MIRA_TOK, name: 'Mira Vale', ...MIRA_CELL, color: 4491468, initials: 'MV', currentHp: 30, maxHp: 30,
    characterId: 'miraChar', ownerId: DM, isPlayerControlled: true, initiativeModifier: 1,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${LIO_TOK}`, tok({
    id: LIO_TOK, name: 'Lio Ashveil', x: 8, y: 6, color: 4491468, initials: 'L', currentHp: 30, maxHp: 30,
    characterId: 'lioChar', ownerId: LIO, isPlayerControlled: true, initiativeModifier: 1,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${ORC_TOK}`, tok({
    id: ORC_TOK, name: 'Orc Raider', x: 3, y: 3, color: 13382451, initials: 'OR', currentHp: 46, maxHp: 46,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, encounterLabel: 'Orc Raider',
    monsterData: JSON.stringify(ORC),
  }));
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set VTT_PERM_PORT`);
  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up', vite.pid);

  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function newContext(label) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript((done) => {
      try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); localStorage.setItem('heroic4e_dice3d_on', '0'); } catch { /* ignore */ }
    }, TUTORIALS);
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    return context;
  }
  async function seat(label, email, context = null) {
    const ctx = context ?? await newContext(label);
    const page = await ctx.newPage();
    watch(page, label);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    if (!context) await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await pause(2500);
    return page;
  }
  function watch(page, label) {
    page.on('dialog', d => d.accept());
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => {
      const t = m.text();
      if (m.type() === 'error') errors.push({ label, kind: 'console', text: t.slice(0, 400) });
      if (/insufficient permissions|permission-denied/i.test(t)) (facts.permissionLines ??= []).push(`${label} ${m.type()}: ${t.slice(0, 160)}`);
    });
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  const openTable = async (page) => {
    await page.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('canvas', { timeout: 120_000 });
    await page.waitForFunction(() => !!window.__heroic4eEngine, null, { timeout: 60_000 });
  };
  const tokenDoc = (id) => get(`campaigns/${cid}/session/current/tokens/${id}`);
  const promptsLeft = async () => {
    const all = await list(`campaigns/${cid}/session/current/prompts`);
    return all.map(p => `${p.kind}>${p.toUid === 'table-dms' ? 'dms' : p.toUid === DM ? 'owner' : p.toUid === LIO ? 'lio' : p.toUid}`);
  };
  const clickCell = async (page, cell, dbl = false) => {
    const pt = await page.evaluate((c) => window.__h4eEngine.cellPoint(c), cell);
    if (!pt) return false;
    await page.mouse.move(pt.x - 6, pt.y - 6);
    await page.mouse.move(pt.x, pt.y, { steps: 4 });
    await pause(250);
    if (dbl) await page.mouse.dblclick(pt.x, pt.y); else await page.mouse.click(pt.x, pt.y);
    return true;
  };

  // ── 1. the player's own mirror (no DM screen open) ─────────────────────────────────────────────────────────────────
  const kael = await seat('kael', EMAILS.kael);
  await step('1. decision 8, Kael alone: his screen mirrors his hero onto his own token; a drop to 10 reads bloodied', async () => {
    await openTable(kael);
    const first = await until(async () => { const t = await tokenDoc(KAEL_TOK); return t?.heroState?.wound === 'healthy' ? t : null; }, 30_000);
    facts.kaelTokenFirst = first ? { heroState: first.heroState, currentHp: first.currentHp } : (await tokenDoc(KAEL_TOK))?.heroState ?? null;
    if (!first) throw new Error('Kael\'s own screen never wrote heroState on his token');
    // The DM's damage lands on his live doc (written here with the owner bypass) — no DM screen is open.
    await put('characters/kaelChar/live/current', { ...live(10, 24), updatedBy: DM });
    const after = await until(async () => { const t = await tokenDoc(KAEL_TOK); return t?.heroState?.wound === 'bloodied' && t.currentHp === 10 ? t : null; }, 30_000);
    facts.kaelTokenAfter = after ? { heroState: after.heroState, currentHp: after.currentHp } : await tokenDoc(KAEL_TOK);
    if (!after) throw new Error('the drop to 10 HP did not reach Kael\'s token as bloodied');
  });

  // ── 2. the DM mirror (co-DM only) ──────────────────────────────────────────────────────────────────────────────────
  const cora = await seat('cora', EMAILS.cora);
  await step('2. decision 8, Cora (co-DM, the owner away): her screen mirrors Mira\'s live doc onto Mira\'s token', async () => {
    await openTable(cora);
    const m = await until(async () => { const t = await tokenDoc(MIRA_TOK); return t?.heroState?.wound === 'bloodied' && (t.heroState.conditions ?? []).includes('prone') ? t : null; }, 30_000);
    facts.miraToken = m ? { heroState: m.heroState, currentHp: m.currentHp, maxHp: m.maxHp } : await tokenDoc(MIRA_TOK);
    if (!m) throw new Error('Mira\'s token never got her state from the co-DM\'s screen');
  });

  // ── 3. what Kael sees ──────────────────────────────────────────────────────────────────────────────────────────────
  await step('3. decision 8, Kael\'s view: Mira reads "Bloodied" + "Prone", never her numbers; his own popup keeps his', async () => {
    await pause(1500);
    let popup = null;
    for (let i = 0; i < 3 && !popup; i++) {
      await clickCell(kael, MIRA_CELL, true);
      popup = await kael.waitForSelector('.popup', { timeout: 4000 }).then(() => true, () => null);
    }
    if (!popup) throw new Error('no token popup on a double-click of Mira');
    const text = (await kael.locator('.popup').first().innerText()).replace(/\s+/g, ' ');
    facts.kaelMiraPopup = text.slice(0, 300);
    await shot(kael, '03-kael-mira-popup');
    if (/\b8\s*\/\s*30\b|\b30\s*\/\s*30\b/.test(text)) throw new Error(`Mira's numbers show to Kael: ${text}`);
    if (!/bloodied/i.test(text) || !/prone/i.test(text)) throw new Error(`Mira's state words missing: ${text}`);
    await kael.locator('.popup-close').first().click().catch(() => {});
    await pause(400);
    await clickCell(kael, KAEL_CELL, true);
    await kael.waitForSelector('.popup', { timeout: 6000 });
    const own = (await kael.locator('.popup').first().innerText()).replace(/\s+/g, ' ');
    facts.kaelOwnPopup = own.slice(0, 200);
    if (!/10\s*\/\s*24/.test(own)) throw new Error(`Kael's own numbers missing: ${own}`);
    await kael.locator('.popup-close').first().click().catch(() => {});
    // The Tokens panel row for Mira: the state badges.
    await kael.locator('.panel-toggle', { hasText: 'Tokens' }).first().click({ timeout: 10_000 });
    const row = kael.locator('.token-item', { hasText: 'Mira Vale' }).first();
    await row.waitFor({ timeout: 10_000 });
    const rowText = (await row.innerText()).replace(/\s+/g, ' ');
    facts.kaelTokensRowMira = rowText;
    if (!/bloodied/i.test(rowText) || !/prone/i.test(rowText) || /\d+\s*\/\s*30/.test(rowText)) throw new Error(`Tokens row: ${rowText}`);
    await shot(kael, '03-kael-tokens-panel');
    facts.kaelPolicy = await kael.evaluate(() => { const p = window.__heroic4eEngine?.playerViewPolicy; return p ? { hideOtherHeroHp: p.hideOtherHeroHp, viewerCharacterIds: p.viewerCharacterIds } : null; });
    if (!facts.kaelPolicy?.hideOtherHeroHp) throw new Error(`battlefield policy: ${JSON.stringify(facts.kaelPolicy)}`);
    facts.coraPopupPolicy = await cora.evaluate(() => window.__heroic4eEngine?.playerViewPolicy?.hideOtherHeroHp ?? null);
    await kael.locator('.panel-toggle', { hasText: 'Tokens' }).first().click().catch(() => {});
  });

  // ── 4. decision 7: the surge choice reaches the co-DM ──────────────────────────────────────────────────────────────
  await step('4. decision 7: Kael\'s Inspiring Word on Mira (a DM-run hero) → the surge choice on Cora\'s screen → Spend', async () => {
    const before = await get('characters/miraChar/live/current');
    facts.miraBefore = { hp: before.currentHp, surgesUsed: before.surgesUsed };
    let aiming = false;
    for (let i = 0; i < 3 && !aiming; i++) {
      await kael.locator('.power-card', { hasText: 'Inspiring Word' }).first().click({ timeout: 60_000 });
      const target = kael.locator('.roll-btn', { hasText: 'Target' }).first();
      if (!(await target.waitFor({ timeout: 5_000 }).then(() => true, () => false))) { facts[`surgeArm${i + 1}`] = 'no Target button'; continue; }
      await target.click({ timeout: 10_000 });
      aiming = await kael.waitForSelector('.aoe-bar', { timeout: 5_000 }).then(() => true, () => false);
    }
    if (!aiming) { await shot(kael, '04-kael-no-aim'); throw new Error('Inspiring Word never opened its burst'); }
    for (let i = 0; i < 3; i++) {
      await clickCell(kael, MIRA_CELL);
      await pause(500);
      if (await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).count()) break;
    }
    await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).first().click({ timeout: 10_000 });
    await pause(600);
    const banner = kael.locator('.token-pick-banner');
    const relayed = async () => (await list(`campaigns/${cid}/session/current/prompts`)).find(p => p.kind === 'surge' && p.toUid === 'table-dms');
    const asked = await until(async () => (await banner.isVisible().catch(() => false)) || !!(await relayed()), 15_000);
    if (!asked) { facts.kaelToasts4 = await kael.locator('.toast-item').allInnerTexts().catch(() => []); await shot(kael, '04-kael-nothing'); throw new Error('no pick banner and no surge choice sent'); }
    if (await banner.isVisible().catch(() => false)) {
      facts.surgeBanner = (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 200);
      await clickCell(kael, MIRA_CELL);
    }
    const sent = await until(relayed, 15_000);
    facts.surgePrompt = sent ? { kind: sent.kind, toUid: sent.toUid, tokenId: sent.tokenId, amount: sent.amount, label: sent.label } : null;
    if (!sent) throw new Error(`the surge choice was not sent to the table's DMs: ${JSON.stringify(await promptsLeft())}`);
    const card = cora.locator('.turn-prompts--incoming .turn-prompt', { hasText: 'can spend a healing surge' }).first();
    await card.waitFor({ timeout: 20_000 });
    facts.coraSurgeCard = (await card.innerText()).replace(/\s+/g, ' ');
    await shot(cora, '04-cora-surge-card');
    await card.locator('button', { hasText: 'Spend surge' }).click();
    const after = await until(async () => { const l = await get('characters/miraChar/live/current'); return (l?.surgesUsed ?? 0) === 1 ? l : null; }, 20_000);
    facts.miraAfter = after ? { hp: after.currentHp, surgesUsed: after.surgesUsed, conditions: after.conditions } : await get('characters/miraChar/live/current');
    if (!after) throw new Error('Mira\'s surge was not spent');
    const extra = sent.amount ?? 0;
    if (after.currentHp !== Math.min(30, 8 + 7 + extra)) throw new Error(`Mira's HP ${after.currentHp}, expected 8 + 7 + ${extra}`);
    await pause(1500);
    facts.promptsAfterSurge = await promptsLeft();
    if (facts.promptsAfterSurge.some(p => p.startsWith('surge'))) throw new Error(`a surge prompt was left: ${facts.promptsAfterSurge}`);
    facts.surgeLog = (await list(`campaigns/${cid}/log`)).map(l => l.message).filter(m => /healing surge/i.test(m));
    const m = await until(async () => { const t = await tokenDoc(MIRA_TOK); return t?.heroState?.wound === 'healthy' ? t : null; }, 15_000);
    facts.miraTokenAfterSurge = m?.heroState ?? (await tokenDoc(MIRA_TOK))?.heroState;
    await kael.keyboard.press('Escape').catch(() => {});
  });

  // ── 5–6. item 4: the queued surge change for an absent player's unlinked character ─────────────────────────────────
  const dm = await seat('dm', EMAILS.dm);
  await step('5. item 4: Dana marks a surge spent on Lio\'s unlinked character from the Party panel; Lio is absent', async () => {
    await openTable(dm);
    await dm.locator('.panel-toggle', { hasText: 'Party' }).first().click({ timeout: 15_000 });
    await dm.locator('.pp-head', { hasText: 'Lio Ashveil' }).first().click({ timeout: 15_000 });
    const box = dm.locator('[data-testid="pp-unlinked-surges"]').first();
    await box.waitFor({ timeout: 15_000 });
    await box.locator('button', { hasText: '−1' }).click();
    const queued = await until(async () => (await list(`campaigns/${cid}/session/current/prompts`)).find(p => p.kind === 'surge-adjust' && p.toUid === LIO), 15_000);
    facts.queued = queued ? { kind: queued.kind, amount: queued.amount, charId: queued.charId } : await promptsLeft();
    if (!queued) throw new Error('no queued surge change for Lio');
    await shot(dm, '05-dana-queued');
    await pause(3000);
    facts.lioLiveWhileAbsent = await get('characters/lioChar/live/current');
    if (facts.lioLiveWhileAbsent) throw new Error('something wrote Lio\'s live doc while he was away');
    await dm.close();
  });

  await step('6. item 4: Lio opens the table in two tabs at once — the change lands exactly once', async () => {
    const lio1 = await seat('lio', EMAILS.lio);
    // the second tab shares the first tab's sign-in (same browser context)
    const lio2 = await lio1.context().newPage();
    watch(lio2, 'lio2');
    await Promise.all([openTable(lio1), openTable(lio2)]);
    const landed = await until(async () => { const l = await get('characters/lioChar/live/current'); return l && (l.surgesUsed ?? 0) >= 1 ? l : null; }, 45_000);
    await pause(6000);   // both tabs settled
    const l = await get('characters/lioChar/live/current');
    facts.lioLive = l ? { surgesUsed: l.surgesUsed, maxSurges: l.maxSurges, currentHp: l.currentHp } : null;
    facts.promptsAfterLio = await promptsLeft();
    facts.lioLog = (await list(`campaigns/${cid}/log`)).map(x => x.message).filter(m => /Lio Ashveil .*surge/i.test(m));
    await shot(lio1, '06-lio-tab1');
    if (!landed) throw new Error('the queued change never landed');
    if (l.surgesUsed !== 1) throw new Error(`surgesUsed ${l.surgesUsed}, expected exactly 1`);
    if (facts.promptsAfterLio.some(p => p.startsWith('surge-adjust'))) throw new Error('the queued change is still there after it landed');
    if (facts.lioLog.length > 1) throw new Error(`logged ${facts.lioLog.length} times`);
    await lio2.close();
    await lio1.close();
  });

  // ── 7. item 6: the map chip ────────────────────────────────────────────────────────────────────────────────────────
  const dm2 = await seat('dm-mc', EMAILS.dm);
  await step('7. item 6: My Content\'s map chip writes meta.visibility (Private → Public → Private)', async () => {
    await dm2.goto(`${BASE}/my-content`, { waitUntil: 'domcontentloaded' });
    const row = dm2.locator('.mc-row', { hasText: 'Sunken Vault' }).first();
    await row.waitFor({ timeout: 60_000 });
    const chip = row.locator('.mc-chip--toggle');
    facts.chipBefore = await chip.innerText();
    await chip.click();
    const pub = await until(async () => { const m = await get(`users/${DM}/editorMaps/${MAP2}`); return m?.meta?.visibility === 'public' ? m : null; }, 15_000);
    facts.chipAfterFirst = await chip.innerText();
    facts.metaAfterFirst = pub?.meta?.visibility ?? (await get(`users/${DM}/editorMaps/${MAP2}`))?.meta?.visibility;
    facts.topLevelVisibility = pub ? ('visibility' in pub ? pub.visibility : '(none)') : null;
    if (!pub) throw new Error(`meta.visibility after the first click: ${facts.metaAfterFirst}`);
    await chip.click();
    const priv = await until(async () => { const m = await get(`users/${DM}/editorMaps/${MAP2}`); return m?.meta?.visibility === 'private' ? m : null; }, 15_000);
    facts.chipAfterSecond = await chip.innerText();
    if (!priv) throw new Error('the second click did not write private');
    // The campaign map reads "Shared" (campaign-stamped), and leaving Public on it would keep the share.
    const camp = dm2.locator('.mc-row', { hasText: 'Crossroads' }).first();
    facts.campaignMapChip = await camp.locator('.mc-chip--toggle').innerText().catch(() => null);
    await shot(dm2, '07-my-content-chip');
    await dm2.reload({ waitUntil: 'domcontentloaded' });
    await dm2.locator('.mc-row', { hasText: 'Sunken Vault' }).first().waitFor({ timeout: 60_000 });
    facts.chipAfterReload = await dm2.locator('.mc-row', { hasText: 'Sunken Vault' }).first().locator('.mc-chip--toggle').innerText();
    if (facts.chipAfterReload !== 'Private') throw new Error(`after a reload the chip reads ${facts.chipAfterReload}`);
    await dm2.close();
  });

  // ── 8. item 5: the approval card names the rider ───────────────────────────────────────────────────────────────────
  await step('8. item 5: a damage request with a rider waits on Cora\'s screen and its card names the rider; Apply lands it', async () => {
    // Kael's client sends the request through the real module (the shape his resolution sends; rules + the DM's card are
    // under test, not the d20).
    await kael.evaluate(async ({ cid, tok, kaelTok }) => {
      const { sendVttPrompt } = await import('/src/firebaseCampaigns.ts');
      const { applyDamageRelay } = await import('/src/utils/tableRelay.ts');
      const { useFirebaseAuth } = await import('/src/firebase.ts');
      const uid = useFirebaseAuth().currentUser.value.uid;
      await sendVttPrompt(cid, applyDamageRelay({
        fromUid: uid, fromName: 'Kael Stormborn', label: 'Disruptive Strike: apply 9 damage + slowed (save ends) to 1 target',
        applyTargets: [{ tokenId: tok, damage: 9, hit: true }], damageType: 'untyped',
        applyEffects: [{ kind: 'condition', conditionId: 'slowed', duration: { type: 'saveEnds' }, text: 'slowed (save ends)' }],
        alwaysEffects: [], missEffects: [], attackerTokenId: kaelTok,
      }));
    }, { cid, tok: ORC_TOK, kaelTok: KAEL_TOK });
    const card = cora.locator('.turn-prompts--incoming .turn-prompt', { hasText: 'Disruptive Strike' }).first();
    await card.waitFor({ timeout: 20_000 });
    const detail = (await card.locator('[data-apply-detail]').innerText()).replace(/\s+/g, ' ');
    facts.applyCard = detail;
    await shot(cora, '08-cora-apply-card');
    if (!/Orc Raider 9/.test(detail) || !/On a hit: slowed \(save ends\)/.test(detail)) throw new Error(`card detail: ${detail}`);
    await card.locator('button', { hasText: 'Apply' }).click();
    const orc = await until(async () => { const t = await tokenDoc(ORC_TOK); return t?.currentHp === 37 && (t.activeConditions ?? []).some(c => c.conditionId === 'slowed') ? t : null; }, 20_000);
    facts.orcAfter = orc ? { hp: orc.currentHp, conditions: (orc.activeConditions ?? []).map(c => c.conditionId) } : await tokenDoc(ORC_TOK);
    if (!orc) throw new Error('Apply did not land the damage and the slowed rider');
    facts.applyLog = (await list(`campaigns/${cid}/log`)).map(l => l.message).filter(m => /applies/i.test(m));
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
