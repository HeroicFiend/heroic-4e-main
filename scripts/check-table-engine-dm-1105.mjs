/**
 * V-TABLE-A (0.8.351): the DM's hand at an engine table — a headless click-through of owed item 22's items 1–4 (and the
 * engine half of 5–6), against the emulators (auth + Firestore + Storage, the real firestore.rules). The dev client runs
 * in its VITE_FIREBASE_EMULATORS mode; the character's derivation goes through the dev proxy to the production API,
 * read-only. Accounts are created in the auth emulator with a random password — no real login, nothing hard-coded.
 * Built on scripts/check-table-engine-browser.mjs (F-TABLE, 0.8.348).
 *
 * Cast: Dana (DM, owner) · Kael (player, "Kael Stormborn", a level 1 fighter) · a Kobold Firecaller the DM runs (Spear,
 * Fire Burst: Area burst 1 within 10) · a Town Guard on the party side whose token the DM handed to Kael.
 *
 * Steps: Start (the Guard seats as Kael's creature, its card on Kael's strip) → the DM's Plan / Encounter / Tokens
 * panels open during the run → Kael walks away from the kobold and the DM's banner asks about the kobold's
 * opportunity attack; "Let it go" declines it → the DM drags the kobold with a real mouse and the path readout shows
 * → the DM places the kobold's Fire Burst on the map from the engine panel and confirms → the engine toggle lands in
 * the run's record as SetController → End.
 *
 *   node scripts/check-table-engine-dm-1105.mjs
 * Screenshots + results.json + errors.json go to TABLE_ENGINE_OUT (default .local/probe-out/table-engine-dm-1105).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.TABLE_ENGINE_OUT || '.local/probe-out/table-engine-dm-1105';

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
  const tmp = 'firebase.tableengine-dm.json';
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
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-table-engine-dm-1105.mjs"`,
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
const PORT = Number(process.env.TABLE_ENGINE_PORT || 5232);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-table-engine-dm-1105' }) },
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

/** A Kobold Skirmisher stat block with an area card (the shape the Encounter panel's Place writes on a token). */
const KOBOLD = {
  id: 'mm-kobold-slinger', name: 'Kobold Firecaller', level: 1, role: 'artillery', groupRole: 'standard',
  origin: 'natural', type: 'humanoid', size: 'small', keywords: ['reptile'],
  abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
  hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13,
  speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
  resistances: [], immunities: [], vulnerabilities: [],
  perception: 0, senses: ['darkvision'], languages: ['Common', 'Draconic'], skills: { Acrobatics: 8, Stealth: 10 },
  equipment: ['spear'], alignment: 'evil', xp: 100, tags: [],
  createdBy: 'compendium', createdAt: 0, updatedAt: 0,
  powers: [
    { id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
      range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' },
    { id: 'p2', name: 'Fire Burst', actionType: 'standard', usage: 'encounter', keywords: ['fire'], sortOrder: 1,
      range: 'Area burst 1 within 10', attackType: 'area', attackBonus: 4, defense: 'Reflex', hitDamage: '1d6 fire damage', targets: 'Each creature in the burst' },
  ],
  traits: [],
};
/** The NPC the DM hands to Kael ("Give control to Kael") — an ally stat block. */
const GUARD = { ...KOBOLD, id: 'mm-guard', name: 'Town Guard', role: 'soldier', size: 'medium', alignment: 'good', powers: [KOBOLD.powers[0]] };

const password = randomBytes(12).toString('hex');
const cid = 'tableEngineDmCamp';
const MAP = 'tableMapDm';
const KAEL_TOK = 'tok-kael';
const KOB_TOK = 'tok-kobold';
const GUARD_TOK = 'tok-guard';
const CS = 64;
let vite;
let browser;
const errors = [];
try {
  const DM = await signUp('dana.dmhand@example.test', password);
  const KAEL = await signUp('kael.dmhand@example.test', password);
  log('uids', { DM, KAEL });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.dmhand@example.test'], [KAEL, 'Kael', 'kael.dmhand@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'Engine Table (DM hand)', description: 'V-TABLE-A probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-TBL2',
    memberUids: [DM, KAEL], sharedMonsterPackIds: [], sharedMapIds: [MAP], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: true, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar2'], joinedAt: new Date() });
  await put('characters/kaelChar2', {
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
  await put('characters/kaelChar2/live/current', {
    currentHp: 29, maxHp: 29, tempHp: 0, surgesUsed: 0, maxSurges: 11, surgeValue: 7, actionPoints: 1, milestones: 0,
    conditions: [], ongoingDamage: [], powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '',
    updatedAt: new Date(), updatedBy: KAEL,
  });
  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Crossroads', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [KAEL] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: {}, walls: [], doors: [],
    objects: [], lights: [], effects: [], labels: [], terrainMarkers: [{ cell: '4,4', type: 'difficult' }], traps: [], elevations: {},
    tokens: [], fog: { mode: 'manual', revealedCells: [], exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Crossroads' });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 6, ...o,
  });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, tok({
    id: KAEL_TOK, name: 'Kael Stormborn', x: 2, y: 3, size: 'medium', color: 4491468, initials: 'K', currentHp: 29, maxHp: 29,
    characterId: 'kaelChar2', ownerId: KAEL, isPlayerControlled: true, initiativeModifier: 1, monsterData: null,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`, tok({
    id: KOB_TOK, name: 'Kobold Firecaller', x: 3, y: 3, size: 'small', color: 13382451, initials: 'KF', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, encounterLabel: 'Kobold Firecaller',
    monsterData: JSON.stringify(KOBOLD),
  }));
  // The NPC the DM handed to Kael: party side (Add to Party) + Give control to Kael (ownerId).
  await put(`campaigns/${cid}/session/current/tokens/${GUARD_TOK}`, tok({
    id: GUARD_TOK, name: 'Town Guard', x: 9, y: 8, size: 'medium', color: 3381606, initials: 'TG', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: KAEL, isPlayerControlled: true, alignment: 'ally', initiativeModifier: 2,
    monsterData: JSON.stringify(GUARD),
  }));
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set TABLE_ENGINE_PORT`);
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
  const dmState = () => hook(dm, () => window.__h4eEngine.state());

  const dm = await seat('dm', 'dana.dmhand@example.test');
  const kael = await seat('kael', 'kael.dmhand@example.test');

  /** End turns (and default stray windows, as the clock would) until `id` acts. */
  async function advanceTo(id) {
    for (let i = 0; i < 12; i++) {
      const s = await dmState();
      const turn = s.order[s.turnIndex];
      if (s.pendingDecisions.length) {
        await hook(dm, async (ids) => { for (const d of ids) await window.__h4eEngine.host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d, choice: 'default' }); }, s.pendingDecisions.map(d => d.id));
        await pause(800);
        continue;
      }
      if (turn === id) return;
      if (turn === KOB_TOK) await dm.locator('[data-testid="table-engine-endturn"]').click({ timeout: 10_000 });
      else {
        const r = await hook(kael, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn);
        if (!r.accepted) throw new Error(`EndTurn for ${turn} refused: ${r.reasons.join('; ')}`);
      }
      await pause(1500);
    }
    throw new Error(`never reached ${id}'s turn`);
  }

  await step('both seats open the campaign table', async () => {
    await dm.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await kael.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    for (const p of [dm, kael]) {
      await p.waitForSelector('canvas', { timeout: 120_000 });
      await p.waitForFunction(() => !!window.__h4eEngine, null, { timeout: 60_000 });
    }
    await pause(5000);
  });

  await step('the DM starts "Run with the engine"; the Guard handed to Kael is seated on Kael\'s seat (item 6)', async () => {
    const enc = dm.locator('.panel-toggle', { hasText: 'Enc' }).first();
    await enc.waitFor({ timeout: 60_000 });
    if (!(await enc.getAttribute('class'))?.includes('panel-toggle--active')) await enc.click();
    await dm.locator('[data-testid="run-with-engine-open"]').click({ timeout: 30_000 });
    await dm.locator('[data-testid="sf-monsters-dm"]').click(); await dm.locator('[data-testid="sf-engine"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'active' ? c.tableEngine : null; }, 120_000);
    if (!block) throw new Error('no active run block');
    await dm.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 30_000 });
    const s = await dmState();
    facts.controllers = Object.fromEntries(Object.values(s.combatants).map(c => [c.id, `${c.side}/${c.controller}`]));
    if (s.combatants[GUARD_TOK]?.controller !== `player:${KAEL}`) throw new Error(`guard controller ${s.combatants[GUARD_TOK]?.controller}`);
    if (s.combatants[KOB_TOK]?.controller !== 'host') throw new Error(`kobold controller ${s.combatants[KOB_TOK]?.controller}`);
    await kael.waitForSelector('[data-testid="seat-creature-bar"]', { timeout: 60_000 });
    facts.seatCreatureBar = (await kael.locator('[data-testid="seat-creature-bar"]').innerText()).replace(/\s+/g, ' ').slice(0, 200);
    await shot(kael, '01-kael-seat-creature-bar');
  });

  await step('item 4: the DM\'s Plan, Encounter and Tokens panels stay reachable during the run', async () => {
    const labels = await dm.locator('.panel-toggle').allInnerTexts();
    facts.dmToggles = labels.map(t => t.trim());
    for (const want of ['Plan', 'Enc', 'Tokens']) if (!facts.dmToggles.includes(want)) throw new Error(`no ${want} toggle during the run: ${facts.dmToggles.join(',')}`);
    await dm.locator('.panel-toggle', { hasText: 'Tokens' }).first().click();
    await dm.waitForSelector('[data-panel="tokens"]', { timeout: 15_000 });
    await shot(dm, '02-dm-tokens-panel');
    await dm.locator('.panel-toggle', { hasText: 'Plan' }).first().click();
    await dm.waitForSelector('[data-panel="plan"]', { timeout: 15_000 });
    await shot(dm, '03-dm-plan-panel');
    // Close what is open so the map has its width back for the canvas steps.
    for (const p of ['Plan', 'Tokens', 'Enc']) {
      const t = dm.locator('.panel-toggle', { hasText: p }).first();
      if ((await t.getAttribute('class'))?.includes('panel-toggle--active')) await t.click();
    }
    const kaelToggles = (await kael.locator('.panel-toggle').allInnerTexts()).map(t => t.trim());
    facts.playerToggles = kaelToggles;
    await pause(1500);
  });

  await step('item 1: the kobold\'s opportunity attack is the DM\'s window on the banner; "Let it go" declines it', async () => {
    await advanceTo(KAEL_TOK);
    const before = await dmState();
    const res = await hook(kael, () => window.__h4eEngine.move([{ x: 1, y: 3 }, { x: 0, y: 3 }], 'walk'));
    facts.kaelMove = res;
    const banner = dm.locator('.pab', { hasText: 'opportunity attack' });
    await banner.waitFor({ timeout: 20_000 });
    facts.dmBanner = (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 300);
    await shot(dm, '04-dm-oa-banner');
    const pending = (await dmState()).pendingDecisions;
    if (!pending.some(d => d.forId === KOB_TOK && d.kind === 'opportunityAttack')) throw new Error(`no kobold OA pending: ${JSON.stringify(pending.map(d => [d.kind, d.forId]))}`);
    await banner.locator('.pab-btn', { hasText: 'Let it go' }).click();
    const s = await until(async () => { const x = await dmState(); return x.pendingDecisions.length === 0 ? x : null; }, 15_000);
    if (!s) throw new Error('the window did not close');
    const kaelNow = s.combatants[KAEL_TOK];
    facts.afterDecline = { pos: kaelNow.pos, hp: kaelNow.hp, hpBefore: before.combatants[KAEL_TOK].hp };
    if (kaelNow.hp !== before.combatants[KAEL_TOK].hp) throw new Error('Kael was hit — the OA was taken');
    if (kaelNow.pos.x !== 0 || kaelNow.pos.y !== 3) throw new Error(`Kael at ${JSON.stringify(kaelNow.pos)}`);
  });

  await step('item 3: the DM\'s drag of the kobold shows the path and its cost, then moves it', async () => {
    await advanceTo(KOB_TOK);
    const from = await hook(dm, (c) => window.__h4eEngine.cellPoint(c), { x: 3, y: 3 });
    const mid = await hook(dm, (c) => window.__h4eEngine.cellPoint(c), { x: 3, y: 4 });
    const to = await hook(dm, (c) => window.__h4eEngine.cellPoint(c), { x: 4, y: 5 });
    if (!from || !to) throw new Error('no canvas coordinates');
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down();
    await dm.mouse.move(mid.x, mid.y, { steps: 6 });
    await dm.mouse.move(to.x, to.y, { steps: 6 });
    const hint = await until(async () => { const t = await dm.locator('.drag-hint').first().innerText().catch(() => ''); return t || null; }, 5_000, 200);
    facts.dragHint = hint;
    await shot(dm, '05-dm-drag-preview');
    await dm.mouse.up();
    if (!hint || !/square/.test(hint)) throw new Error(`no path readout during the drag: ${hint}`);
    const s = await until(async () => { const x = await dmState(); const p = x.combatants[KOB_TOK].pos; return p.x === 4 && p.y === 5 ? x : null; }, 15_000);
    if (!s) throw new Error(`the kobold did not move: ${JSON.stringify((await dmState()).combatants[KOB_TOK].pos)}`);
  });

  await step('item 2: the DM places the kobold\'s Fire Burst on the map and the engine resolves it', async () => {
    await dm.locator('[data-testid^="table-engine-power-"]', { hasText: 'Fire Burst' }).first().click({ timeout: 15_000 });
    await dm.locator('[data-testid="table-engine-place"]').click({ timeout: 10_000 });
    await dm.waitForSelector('.aoe-bar', { timeout: 10_000 });
    for (let i = 0; i < 3; i++) {
      await hook(dm, (c) => window.__h4eEngine.hoverCell(c), { x: 1, y: 3 });
      await pause(300);
      await hook(dm, (c) => window.__h4eEngine.tapCell(c), { x: 1, y: 3 });
      await pause(500);
      if (await dm.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Roll vs|Confirm/ }).count()) break;
    }
    await shot(dm, '06-dm-burst-placed');
    const confirm = dm.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Roll vs|Confirm/ }).first();
    facts.burstConfirm = await confirm.innerText();
    await confirm.click({ timeout: 10_000 });
    const s = await until(async () => { const x = await dmState(); const p = x.combatants[KOB_TOK].powers.find(q => q.def.name === 'Fire Burst'); return p?.expended ? x : null; }, 15_000);
    if (!s) throw new Error('Fire Burst was not used');
    const log = await list(`campaigns/${cid}/combatLog`);
    facts.burstLog = log.filter(e => e.power?.name === 'Fire Burst').map(e => `${e.actor?.name}: ${(e.targets ?? []).map(t => `${t.name}=${t.outcome}`).join(', ')}`);
    await pause(1500);
    await shot(dm, '07-dm-after-burst');
  });

  await step('item 5: "Let the engine play it" is a SetController command in the run\'s record', async () => {
    await dm.locator('.tep__toggle input[type="checkbox"]').first().check();
    const s = await until(async () => { const x = await dmState(); return x.combatants[KOB_TOK].controller === 'brain' ? x : null; }, 10_000);
    if (!s) throw new Error('the kobold is not the brain\'s');
    // The record is published on the host's next flush (~120 ms batches): poll for it.
    let cmds = [];
    await until(async () => {
      const batches = await list(`campaigns/${cid}/engine/events/batches`);
      cmds = batches.flatMap(b => { try { return JSON.parse(b.json); } catch { return []; } })
        .filter(e => e.body?.type === 'CommandExecuted').map(e => e.body.command);
      return cmds.some(c => c.type === 'SetController');
    }, 15_000);
    facts.recordHasSetController = cmds.some(c => c.type === 'SetController');
    facts.setControllerCommand = cmds.find(c => c.type === 'SetController') ?? null;
    cmds = cmds.map(c => c.type);
    if (!facts.recordHasSetController) throw new Error(`no SetController in the record (${[...new Set(cmds)].join(',')})`);
  });

  // 0.8.353 (F-SCHED2, F-MISC's gap): the DM's misc number on an ENGINE-played monster's attack.
  await step('item 7 (0.8.353): the DM sets "+2 on its next attack" for the engine-played kobold; its own attack carries it', async () => {
    const recordCmds = async () => {
      const batches = await list(`campaigns/${cid}/engine/events/batches`);
      return batches.flatMap(b => { try { return JSON.parse(b.json); } catch { return []; } })
        .filter(e => e.body?.type === 'CommandExecuted').map(e => e.body.command);
    };
    const kobAttacksBefore = (await recordCmds()).filter(c => c.actorId === KOB_TOK && ['Attack', 'UsePower', 'Charge'].includes(c.type)).length;
    // Pick the kobold on the panel (it is the brain's now, so its focus block shows the misc fields).
    const s0 = await dmState();
    if (s0.order[s0.turnIndex] !== KOB_TOK) {
      await dm.locator('.tep__list summary').click().catch(() => {});
      await dm.locator('.tep__pick', { hasText: /Kobold/ }).first().click({ timeout: 10_000 });
    }
    const box = dm.locator('[data-testid="table-engine-brain-misc"]');
    await box.waitFor({ timeout: 15_000 });
    await box.getByRole('button', { name: 'Attack misc plus 1' }).click();
    await box.getByRole('button', { name: 'Attack misc plus 1' }).click();
    await box.locator('[data-testid="table-engine-brain-misc-set"]').click();
    const pending = await until(async () => { const t = await box.locator('[data-testid="table-engine-brain-misc-pending"]').innerText().catch(() => ''); return /\+2 attack · next attack/.test(t) ? t : null; }, 5_000, 200);
    facts.brainMiscPending = pending;
    if (!pending) throw new Error('no pending line on the panel');
    await shot(dm, '08-dm-brain-misc-set');
    // Play the round round to the kobold: the engine runs its turn by itself.
    let attack = null;
    for (let i = 0; i < 16 && !attack; i++) {
      const cmds = await recordCmds();
      const kob = cmds.filter(c => c.actorId === KOB_TOK && ['Attack', 'UsePower', 'Charge'].includes(c.type));
      if (kob.length > kobAttacksBefore) { attack = kob.at(-1); break; }
      const s = await dmState();
      const turn = s.order[s.turnIndex];
      if (s.pendingDecisions.length) {
        await hook(dm, async (ids) => { for (const d of ids) await window.__h4eEngine.host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d, choice: 'default' }); }, s.pendingDecisions.map(d => d.id));
      } else if (turn !== KOB_TOK) {
        await hook(kael, (actor) => window.__h4eEngine.client.send({ type: 'EndTurn', actorId: actor }), turn);
      }
      await pause(2500);
    }
    facts.brainMiscAttack = attack;
    if (!attack) throw new Error('the engine-played kobold made no attack within a round and a half');
    if (attack.options?.miscAttack !== 2) throw new Error(`the kobold's attack did not carry the DM's +2: ${JSON.stringify(attack.options ?? null)}`);
    const resolved = await until(async () => {
      const batches = await list(`campaigns/${cid}/engine/events/batches`);
      const evs = batches.flatMap(b => { try { return JSON.parse(b.json); } catch { return []; } });
      return evs.find(e => e.body?.type === 'AttackResolved' && e.body.attackerId === KOB_TOK && (e.body.terms ?? []).some(t => t.label === 'by hand' && t.value === 2)) ?? null;
    }, 10_000);
    facts.brainMiscResolvedTerms = resolved?.body?.terms ?? null;
    if (!resolved) throw new Error('no AttackResolved with the "by hand +2" term for the kobold');
    const gone = await until(async () => (await box.locator('[data-testid="table-engine-brain-misc-pending"]').count().catch(() => 0)) === 0 || !(await box.count()), 5_000, 200);
    if (!gone) throw new Error('the one-shot number is still pending after the attack');
    const rows = (await list(`campaigns/${cid}/combatLog`)).filter(e => e.actor?.name && /Kobold/.test(e.actor.name)).flatMap(e => e.targets ?? []);
    facts.brainMiscLogRows = rows.map(t => ({ name: t.name, outcome: t.outcome, byHand: t.byHand ?? null }));
    if (!rows.some(t => t.byHand === 'by hand +2')) throw new Error('the public log row does not say "by hand +2"');
    await shot(dm, '09-dm-after-brain-attack');
  });

  await step('End hands the table back', async () => {
    await dm.locator('[data-testid="table-engine-end"]').click();
    await dm.locator('[data-testid="table-engine-end-confirm"]').click();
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
