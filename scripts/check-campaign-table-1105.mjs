/**
 * V-CTABLE (0.8.351): a headless click-through of the BY-HAND campaign table (no engine), against the emulators (auth +
 * Firestore + Storage, the real firestore.rules) - OWED-1105 item 25's "no browser click-through": Start, a drag past
 * the move budget (and the DM's drag on the player's turn), the ally pick (temporary hit points by token click), a heal
 * by token click, the power bar's countdown with powerUsesSpent, the "every monster is down" bar with a custom NPC enemy
 * and an NPC ally, and End. Built on V-TABLE-A's emulator probe (the launcher waits while another worktree's emulator
 * run holds the ports and stops only this checkout's JVMs). Accounts are made in the auth emulator with a random
 * password; the character's cards come through the dev proxy from the production API, read-only.
 *
 *   node scripts/check-campaign-table-1105.mjs
 * Screenshots + results.json + errors.json go to CTABLE_OUT (default .local/probe-out/campaign-table-1105).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.CTABLE_OUT || '.local/probe-out/campaign-table-1105';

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
  const tmp = 'firebase.ctable-1105.json';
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
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-campaign-table-1105.mjs"`,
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
const PORT = Number(process.env.CTABLE_PORT || 5263);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-campaign-table-1105' }) },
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


/** Kobold stat block (AC 1: Strike of Hope always hits but on a natural 1). */
const KOBOLD = {
  id: 'mm-kobold', name: 'Kobold Skirmisher', level: 1, role: 'skirmisher', groupRole: 'standard',
  origin: 'natural', type: 'humanoid', size: 'small', keywords: ['reptile'],
  abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
  hp: 27, bloodiedValue: 13, ac: 1, fortitude: 11, reflex: 14, will: 13,
  speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
  resistances: [], immunities: [], vulnerabilities: [],
  perception: 0, senses: [], languages: ['Common'], skills: {},
  equipment: ['spear'], alignment: 'evil', xp: 100, tags: [], createdBy: 'compendium', createdAt: 0, updatedAt: 0,
  powers: [{ id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
    range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' }],
  traits: [],
};
const ALLY = { ...KOBOLD, id: 'mm-guard', name: 'Town Guard', size: 'medium', alignment: 'good', ac: 16 };

const password = randomBytes(12).toString('hex');
const cid = 'ctableCamp1105';
const MAP = 'ctableMap';
const KAEL_TOK = 'tok-kael';
const KOB_TOK = 'tok-kobold';
const GUARD_TOK = 'tok-guard';
const MIRA_TOK = 'tok-mira';
const STRIKE_OF_HOPE = { id: '21a95a9b-6fad-4bc5-a17d-ce0fb8cd05ab', internalId: 'ID_FMP_POWER_13575', name: 'Strike of Hope' };
const INSPIRING_WORD = { id: 'bd222769-cfa8-43af-966e-389742f32c76', internalId: 'ID_FMP_POWER_1590', name: 'Inspiring Word' };
const CS = 64;
let vite;
let browser;
const errors = [];
try {
  const DM = await signUp('dana.ctable@example.test', password);
  const KAEL = await signUp('kael.ctable@example.test', password);
  log('uids', { DM, KAEL });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.ctable@example.test'], [KAEL, 'Kael', 'kael.ctable@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'By-hand table (V-CTABLE)', description: 'V-CTABLE probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-CTB5',
    memberUids: [DM, KAEL], sharedMonsterPackIds: [], sharedMapIds: [MAP], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: true, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelCt'], joinedAt: new Date() });
  await put('characters/kaelCt', {
    ownerUid: KAEL, name: 'Kael Brightshield', visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    level: 1, race: 'Human', className: 'Paladin',
    cachedStats: {
      maxHp: 29, surgesPerDay: 11, surgeValue: 7, speed: 6, initiative: 1,
      abilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 16 },
      defenses: { ac: 17, fortitude: 14, reflex: 11, will: 14 },
    },
    payload: {
      version: 3, name: 'Kael Brightshield', level: 1, classInternalId: 'ID_FMP_CLASS_6', raceInternalId: 'ID_FMP_RACE_7',
      baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 16 },
      resolvedChoices: {}, trainedSkills: [], selectedFeats: [],
      selectedPowers: { 'At-Will:0': STRIKE_OF_HOPE, 'Encounter:0': INSPIRING_WORD },
      selectedEquipment: [
        { id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', acquiredFree: true },
      ],
    },
  });
  await put('characters/kaelCt/live/current', {
    currentHp: 29, maxHp: 29, tempHp: 0, surgesUsed: 0, maxSurges: 11, surgeValue: 7, actionPoints: 1, milestones: 0,
    conditions: [], ongoingDamage: [], powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '',
    campaignId: cid, updatedAt: new Date(), updatedBy: KAEL,
  });
  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Hall', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [KAEL] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: {}, walls: [], doors: [], objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    tokens: [], fog: { mode: 'manual', revealedCells: [], exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Hall' });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 8, ...o,
  });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, tok({
    id: KAEL_TOK, name: 'Kael Brightshield', x: 2, y: 3, size: 'medium', color: 4491468, initials: 'K', currentHp: 29, maxHp: 29,
    characterId: 'kaelCt', ownerId: KAEL, isPlayerControlled: true, initiativeModifier: 1, monsterData: null,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`, tok({
    id: KOB_TOK, name: 'Kobold Skirmisher', x: 4, y: 3, size: 'small', color: 13382451, initials: 'KS', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, monsterData: JSON.stringify(KOBOLD),
  }));
  // Two party-side NPCs the DM handed to Kael (Add to Party + Give control): the temp HP and heal picks' choices.
  await put(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`, tok({
    id: GUARD_TOK, name: 'Town Guard', x: 1, y: 1, size: 'medium', color: 3381606, initials: 'TG', currentHp: 10, maxHp: 27,
    characterId: null, ownerId: KAEL, isPlayerControlled: true, alignment: 'ally', initiativeModifier: 2, monsterData: JSON.stringify(ALLY),
  }));
  await put(`campaigns/${cid}/session/current/tokens/${MIRA_TOK}`, tok({
    id: MIRA_TOK, name: 'Mira Acolyte', x: 4, y: 1, size: 'medium', color: 3381606, initials: 'MA', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: KAEL, isPlayerControlled: true, alignment: 'ally', initiativeModifier: 2, monsterData: JSON.stringify({ ...ALLY, name: 'Mira Acolyte' }),
  }));
  const row = (o) => ({ initiativeModifier: 0, charId: null, tokenId: null, hp: 10, maxHp: 10, conditions: [], isDelayed: false, isReadied: false,
    readiedTrigger: null, isHidden: false, isDefeated: false, immediateUsedThisRound: false, ownerId: DM, surprised: false, ...o });
  await put(`campaigns/${cid}/encounter/current`, {
    active: false, round: 0, turnIndex: 0, groupInitiative: false, interruptingCombatantId: null, surpriseRound: false,
    combatants: [
      row({ id: 'r-kael', name: 'Kael Brightshield', type: 'pc', initiative: 20, charId: 'kaelCt', tokenId: KAEL_TOK, hp: 29, maxHp: 29, ownerId: KAEL }),
      row({ id: 'r-kob', name: 'Kobold Skirmisher', type: 'monster', initiative: 10, tokenId: KOB_TOK, hp: 27, maxHp: 27 }),
      row({ id: 'r-guard', name: 'Town Guard', type: 'npc', initiative: 5, tokenId: GUARD_TOK, hp: 10, maxHp: 27, ownerId: KAEL }),
      // A DM-added custom NPC enemy (no token): the all-down bar must wait for it.
      row({ id: 'r-bandit', name: 'Bandit (custom)', type: 'npc', initiative: 3, hp: 12, maxHp: 12 }),
    ],
    updatedAt: new Date(), updatedBy: DM,
  });
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set CTABLE_PORT`);
  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');

  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript((done) => {
      try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); localStorage.setItem('heroic4e_dice3d_on', '0'); } catch { /* ignore */ }
    }, TUTORIALS);
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    const page = await context.newPage();
    page.on('dialog', d => d.accept());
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
  const encDoc = () => get(`campaigns/${cid}/encounter/current`);
  const tokDoc = (id) => get(`campaigns/${cid}/session/current/tokens/${id}`);
  const point = (page, cell) => hook(page, (c) => window.__h4eEngine.cellPoint(c), cell);
  async function drag(page, from, to) {
    const a = await point(page, from);
    const b = await point(page, to);
    if (!a || !b) throw new Error('no canvas coordinates');
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
    await pause(1500);
  }
  const at = async (id) => { const t = await tokDoc(id); return t ? `${t.x},${t.y}` : null; };

  const dm = await seat('dm', 'dana.ctable@example.test');
  const kael = await seat('kael', 'kael.ctable@example.test');

  await step('both seats open the campaign table (by hand, no engine)', async () => {
    await dm.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await kael.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    for (const p of [dm, kael]) {
      await p.waitForSelector('canvas', { timeout: 120_000 });
      await p.waitForFunction(() => !!window.__h4eEngine, null, { timeout: 60_000 });
    }
    await kael.waitForSelector('.power-card', { timeout: 60_000 });
    await pause(4000);
  });

  await step('Start: the DM\'s tracker Start begins round 1 with Kael up', async () => {
    const start = dm.locator('.tracker-btn--start').first();
    await start.waitFor({ timeout: 30_000 });
    await start.click();
    const e = await until(async () => { const d = await encDoc(); return d?.active ? d : null; }, 20_000);
    if (!e) throw new Error('the encounter did not start');
    facts.start = { active: e.active, round: e.round, turn: e.combatants?.[e.turnIndex]?.id, rows: e.combatants.map(c => c.id) };
    if (e.combatants[e.turnIndex]?.id !== 'r-kael') throw new Error(`turn is ${e.combatants[e.turnIndex]?.id}`);
    await kael.waitForSelector('.your-turn-banner', { timeout: 20_000 }).catch(() => {});
    await shot(dm, '01-dm-started');
  });

  await step('a drag past the budget: move → standard pays the second → the third is asked ("Use anyway")', async () => {
    await drag(kael, { x: 2, y: 3 }, { x: 2, y: 7 });
    facts.drag1 = await at(KAEL_TOK);
    await drag(kael, { x: 2, y: 7 }, { x: 2, y: 3 });
    facts.drag2 = await at(KAEL_TOK);
    await drag(kael, { x: 2, y: 3 }, { x: 2, y: 6 });
    const toast = kael.locator('.toast-item', { hasText: 'no move action left' }).first();
    await toast.waitFor({ timeout: 8_000 });
    facts.drag3Toast = (await toast.innerText()).replace(/\s+/g, ' ').slice(0, 240);
    facts.drag3Pos = await at(KAEL_TOK);
    await shot(kael, '02-kael-drag-refused');
    if (facts.drag1 !== '2,7' || facts.drag2 !== '2,3' || facts.drag3Pos !== '2,3') throw new Error(`positions ${facts.drag1} ${facts.drag2} ${facts.drag3Pos}`);
    await toast.locator('button', { hasText: 'Use anyway' }).click();
    const moved = await until(async () => (await at(KAEL_TOK)) === '2,6', 10_000);
    facts.useAnyway = await at(KAEL_TOK);
    if (!moved) throw new Error(`Use anyway did not move the token: ${facts.useAnyway}`);
  });

  await step('the DM drags Kael back on Kael\'s turn (no budget question on either screen)', async () => {
    await drag(dm, { x: 2, y: 6 }, { x: 2, y: 3 });
    const back = await until(async () => (await at(KAEL_TOK)) === '2,3', 10_000);
    facts.dmDrag = await at(KAEL_TOK);
    facts.dmDragToast = await dm.locator('.toast-item', { hasText: 'no move action left' }).count();
    if (!back) throw new Error(`the DM's drag did not land: ${facts.dmDrag}`);
    if (facts.dmDragToast) throw new Error('the DM was asked about Kael\'s move budget');
  });

  await step('round 2: the DM\'s Next passes kobold, guard, bandit back to Kael', async () => {
    for (let i = 0; i < 4; i++) { await dm.locator('.tracker-btn--next').first().click(); await pause(900); }
    const e = await until(async () => { const d = await encDoc(); return d?.round === 2 && d.combatants[d.turnIndex]?.id === 'r-kael' ? d : null; }, 15_000);
    if (!e) { const d = await encDoc(); throw new Error(`round ${d?.round} turn ${d?.combatants?.[d?.turnIndex]?.id}`); }
  });

  await step('the ally pick: Strike of Hope hits, the banner asks, a click on Mira lands her temporary hit points', async () => {
    await hook(kael, (ids) => window.__h4eEngine.select(ids), [KOB_TOK]);
    await pause(500);
    await kael.locator('.power-card', { hasText: 'Strike of Hope' }).first().click();
    await kael.locator('.roll-btn', { hasText: 'Roll Attack' }).first().click({ timeout: 10_000 });
    const banner = kael.locator('.token-pick-banner');
    const shown = await banner.waitFor({ timeout: 15_000 }).then(() => true, () => false);
    facts.allyPickBanner = shown ? (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 240) : null;
    await shot(kael, '03-kael-ally-pick');
    if (!shown) throw new Error('no pick banner (a natural 1 misses: re-run)');
    const p = await point(kael, { x: 4, y: 1 });
    await kael.mouse.click(p.x, p.y);
    const t = await until(async () => { const d = await tokDoc(MIRA_TOK); return (d?.tempHp ?? 0) > 0 ? d : null; }, 10_000);
    facts.miraTempHp = (await tokDoc(MIRA_TOK))?.tempHp ?? null;
    if (!t) throw new Error('Mira got no temporary hit points');
    if (facts.miraTempHp !== 3) throw new Error(`Mira temp HP ${facts.miraTempHp} (Cha 16 → 3)`);
    await hook(kael, () => window.__h4eEngine.select([]));
  });

  async function inspiringWordOnGuard(tag) {
    await kael.locator('.power-card', { hasText: 'Inspiring Word' }).first().click();
    await kael.locator('.roll-btn', { hasText: 'Target' }).first().click({ timeout: 10_000 });
    await kael.waitForSelector('.aoe-bar', { timeout: 10_000 });
    for (let i = 0; i < 3; i++) {
      await hook(kael, (c) => window.__h4eEngine.hoverCell(c), { x: 2, y: 3 });
      await pause(300);
      await hook(kael, (c) => window.__h4eEngine.tapCell(c), { x: 2, y: 3 });
      await pause(500);
      if (await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).count()) break;
    }
    await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).first().click({ timeout: 10_000 });
    const banner = kael.locator('.token-pick-banner');
    await banner.waitFor({ timeout: 15_000 });
    facts[`healBanner${tag}`] = (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 260);
    await shot(kael, `04-kael-heal-pick-${tag}`);
    const before = (await tokDoc(GUARD_TOK))?.currentHp ?? 0;
    const p = await point(kael, { x: 1, y: 1 });
    await kael.mouse.click(p.x, p.y);
    const after = await until(async () => { const d = await tokDoc(GUARD_TOK); return (d?.currentHp ?? 0) > before ? d.currentHp : null; }, 10_000);
    facts[`guardHp${tag}`] = { before, after };
    if (!after) throw new Error(`the guard was not healed (${before})`);
    // surge value of a 27-HP sheet-less ally = 6, plus 1d6 → 7..12
    // (capped at the guard's 27 maximum hit points)
    if (after < Math.min(27, before + 7) || after > Math.min(27, before + 12)) throw new Error(`heal ${before} → ${after} outside 7..12 (cap 27)`);
  }

  await step('a heal by token click: Inspiring Word → the burst → the banner → a click on the guard heals it', async () => {
    await inspiringWordOnGuard('1');
  });

  await step('the power bar counts down: Inspiring Word "1 of 2 left", the live doc carries powerUsesSpent', async () => {
    const note = await kael.locator('.power-card', { hasText: 'Inspiring Word' }).first().innerText();
    facts.barAfterOne = note.replace(/\s+/g, ' ').trim();
    const live = await until(async () => { const l = await get('characters/kaelCt/live/current'); return Object.keys(l?.powerUsesSpent ?? {}).length ? l : null; }, 10_000);
    facts.liveAfterOne = { powerUsesSpent: live?.powerUsesSpent ?? null, powersUsed: live?.powersUsed ?? null };
    if (!/1 of 2 left/.test(note)) throw new Error(`bar reads "${facts.barAfterOne}"`);
    if (!live) throw new Error('no powerUsesSpent on the live doc');
    await inspiringWordOnGuard('2');
    const used = await until(async () => /used/i.test(await kael.locator('.power-card', { hasText: 'Inspiring Word' }).first().innerText()), 8_000);
    facts.barAfterTwo = (await kael.locator('.power-card', { hasText: 'Inspiring Word' }).first().innerText()).replace(/\s+/g, ' ').trim();
    const live2 = await until(async () => { const l = await get('characters/kaelCt/live/current'); return Object.values(l?.powersUsed ?? {}).some(Boolean) ? l : null; }, 10_000);
    facts.liveAfterTwo = { powerUsesSpent: live2?.powerUsesSpent ?? null, powersUsed: live2?.powersUsed ?? null };
    await shot(kael, '05-kael-bar-used');
    if (!used) throw new Error(`bar reads "${facts.barAfterTwo}" after the second use`);
    if (!live2) throw new Error('powersUsed not set after the second use');
  });

  await step('every monster down waits for the custom NPC enemy, not the NPC ally; End clears the defeated', async () => {
    const d = await encDoc();
    const set = async (fn) => { const cur = await encDoc(); await patch(`campaigns/${cid}/encounter/current`, { combatants: cur.combatants.map(fn) }); await pause(2000); };
    await set(c => (c.id === 'r-kob' ? { ...c, hp: 0, isDefeated: true } : c));
    facts.barWithBanditUp = await dm.locator('.tracker-alldown').count();
    await set(c => (c.id === 'r-bandit' ? { ...c, hp: 0, isDefeated: true } : c));
    const shown = await until(async () => (await dm.locator('.tracker-alldown').count()) > 0, 8_000);
    facts.barWithAllFoesDown = shown ? 1 : 0;
    await shot(dm, '06-dm-all-down');
    if (facts.barWithBanditUp) throw new Error('the bar showed while the custom NPC enemy stood');
    if (!shown) throw new Error('no bar with every foe down (the NPC ally standing)');
    void d;
    await dm.locator('.tracker-alldown .tracker-btn--end').click();
    const e = await until(async () => { const x = await encDoc(); return x && !x.active ? x : null; }, 15_000);
    facts.afterEnd = e ? { active: e.active, rows: e.combatants.map(c => c.id) } : null;
    if (!e) throw new Error('End did not end the encounter');
    if (e.combatants.some(c => c.id === 'r-kob' || c.id === 'r-bandit')) throw new Error(`defeated rows stayed: ${facts.afterEnd.rows}`);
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
