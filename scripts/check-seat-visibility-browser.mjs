/**
 * 0.8.351 V-SIGHT-SEAT: per-seat token visibility and the engine-sight fog of a campaign table run with the engine —
 * the THREE-seat browser check, HEADLESS, against the emulators (auth + Firestore + Storage, the real firestore.rules).
 * Built on scripts/check-table-engine-browser.mjs (F-TABLE): the dev client runs in its VITE_FIREBASE_EMULATORS mode;
 * compendium reads go through the dev proxy to the production API, read-only. Accounts are created in the auth
 * emulator with a random password — no real login, nothing hard-coded, no production writes.
 *
 * Cast: Dana (DM, owner) · Kael (player, "Kael Stormborn") · Mira (player, "Mira Vale").
 * Table: a 12×10 map whose DM fogs BY HAND with nothing revealed; a wall down x=6 (rows 0–5) with a closed door.
 * Kael stands west of the wall beside Kobold A; Mira stands east of it beside Kobold B.
 *
 * Steps: before the run each player's fog is the DM's manual fog (nothing computed); the DM starts "Run with the
 * engine"; each player's fog is now the engine's sight from that player's OWN hero (Kael lit west, Mira lit east), the
 * DM's fog mode is not written over; Kobold A is then made hidden from Kael alone (the host state, as a Hide result
 * records it, published through the host's own flush): Kael's seat drops it from its token layer, Mira's and the DM's
 * keep it, the party view still places it; End clears the seat lists.
 *
 *   node scripts/check-seat-visibility-browser.mjs
 * Screenshots + results.json + errors.json go to SEAT_VIS_OUT (default .local/probe-out/seat-visibility-browser).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.SEAT_VIS_OUT || '.local/probe-out/seat-visibility-browser';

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
  const tmp = 'firebase.seatvis.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-seat-visibility-browser.mjs"`,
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
const PORT = Number(process.env.SEAT_VIS_PORT || 5233);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-seat-visibility-browser' }) },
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

/** A Kobold Skirmisher stat block in the Monster shape the VTT stores on a token (Encounter panel → Place). */
const KOBOLD = {
  id: 'mm-kobold-skirmisher', name: 'Kobold Skirmisher', level: 1, role: 'skirmisher', groupRole: 'standard',
  origin: 'natural', type: 'humanoid', size: 'small', keywords: ['reptile'],
  abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
  hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13,
  speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
  resistances: [], immunities: [], vulnerabilities: [],
  perception: 0, senses: ['darkvision'], languages: ['Common', 'Draconic'], skills: { Acrobatics: 8, Stealth: 10 },
  equipment: ['hide armor', 'spear'], alignment: 'evil', xp: 100, tags: [],
  createdBy: 'compendium', createdAt: 0, updatedAt: 0,
  powers: [
    { id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
      range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' },
  ],
  traits: [],
};


const password = randomBytes(12).toString('hex');
const cid = 'seatVisCamp';
const MAP = 'seatVisMap';
const KAEL_TOK = 'tok-kael';
const MIRA_TOK = 'tok-mira';
const KOB_A = 'tok-kobold-a';
const KOB_B = 'tok-kobold-b';
const CS = 64;
let vite;
let browser;
const errors = [];
const fighter = (name) => ({
  version: 3, name, level: 1, classInternalId: 'ID_FMP_CLASS_3', raceInternalId: 'ID_FMP_RACE_7',
  baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 10 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [],
  selectedPowers: { 'At-Will:0': { id: '2511b109-7542-41a3-8205-b2231b6d11b0', internalId: 'ID_FMP_POWER_992', name: 'Cleave' } },
  selectedEquipment: [
    { id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', equippedSlot: 'mainHand', acquiredFree: true },
  ],
});
try {
  const DM = await signUp('dana.seatvis@example.test', password);
  const KAEL = await signUp('kael.seatvis@example.test', password);
  const MIRA = await signUp('mira.seatvis@example.test', password);
  log('uids', { DM, KAEL, MIRA });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.seatvis@example.test'], [KAEL, 'Kael', 'kael.seatvis@example.test'], [MIRA, 'Mira', 'mira.seatvis@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'Seat Sight Table', description: 'V-SIGHT-SEAT probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-SV01',
    memberUids: [DM, KAEL, MIRA], sharedMonsterPackIds: [], sharedMapIds: [MAP], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: true, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${MIRA}`, { role: 'player', username: 'Mira', characterIds: ['miraChar'], joinedAt: new Date() });
  for (const [charId, owner, name] of [['kaelChar', KAEL, 'Kael Stormborn'], ['miraChar', MIRA, 'Mira Vale']]) {
    await put(`characters/${charId}`, {
      ownerUid: owner, name, visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
      level: 1, race: 'Human', className: 'Fighter', payload: fighter(name),
    });
    await put(`characters/${charId}/live/current`, {
      currentHp: 29, maxHp: 29, tempHp: 0, surgesUsed: 0, maxSurges: 11, surgeValue: 7, actionPoints: 1, milestones: 0,
      conditions: [], ongoingDamage: [], powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '',
      updatedAt: new Date(), updatedBy: owner,
    });
  }
  // 12×10, a wall down x=6 (rows 0–5) with a closed door on it; the DM fogs BY HAND and has revealed nothing.
  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Split Hall', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [KAEL, MIRA] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: { '0,0': 'floor:stone', '1,0': 'floor:stone' },
    walls: [{ id: 'w1', x1: 6 * CS, y1: 0, x2: 6 * CS, y2: 6 * CS, type: 'normal' }],
    doors: [{ id: 'd1', wallId: 'w1', position: 4.5 * CS, state: 'closed', isLocked: false, type: 'regular' }],
    objects: [], lights: [], effects: [], labels: [], terrainMarkers: [], traps: [], elevations: {},
    tokens: [], fog: { mode: 'manual', revealedCells: [], exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Split Hall' });
  await put(`campaigns/${cid}/session/current/mapState/fog`, { revealedCells: [], exploredCells: [], fogMode: 'manual', updatedAt: new Date() });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 6, ...o,
  });
  const hero = (id, name, x, y, charId, owner, initials) => tok({ id, name, x, y, size: 'medium', color: 4491468, initials, currentHp: 29, maxHp: 29,
    characterId: charId, ownerId: owner, isPlayerControlled: true, initiativeModifier: 1, monsterData: null });
  const kob = (id, name, x, y) => tok({ id, name, x, y, size: 'small', color: 13382451, initials: 'KS', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, encounterLabel: 'Kobold Skirmisher',
    monsterData: JSON.stringify(KOBOLD) });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, hero(KAEL_TOK, 'Kael Stormborn', 2, 3, 'kaelChar', KAEL, 'K'));
  await put(`campaigns/${cid}/session/current/tokens/${MIRA_TOK}`, hero(MIRA_TOK, 'Mira Vale', 9, 3, 'miraChar', MIRA, 'M'));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_A}`, kob(KOB_A, 'Kobold A', 3, 3));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_B}`, kob(KOB_B, 'Kobold B', 10, 3));
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set SEAT_VIS_PORT`);
  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');

  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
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
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await pause(2500);
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  /** What this tab's map store holds: the fog it computed, the tokens it draws, the ones it keeps from this viewer. */
  const seatState = (page) => page.evaluate(async () => {
    const { useMapEditorStore } = await import('/src/stores/mapEditor.ts');
    const s = useMapEditorStore();
    const v = window.__h4eEngine?.client?.view?.value ?? null;
    return {
      fogMode: s.fogMode,
      visible: [...s.currentlyVisibleCells],
      explored: [...s.exploredCells],
      drawn: s.tokensOnActiveFloor().map(t => t.id),
      keptFromMe: [...s.renderHiddenIds],
      mine: [...(window.__h4eEngine?.client?.myCombatantIds?.value ?? [])],
      viewPlaces: v ? v.combatants.map(c => c.id) : null,
      unseenIds: v?.unseenIds ?? null,
    };
  });

  const dm = await seat('dm', 'dana.seatvis@example.test');
  const kael = await seat('kael', 'kael.seatvis@example.test');
  const mira = await seat('mira', 'mira.seatvis@example.test');

  await step('all three seats open the table; before the run each player has the DM\'s manual fog (nothing computed)', async () => {
    for (const p of [dm, kael, mira]) await p.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
    for (const p of [dm, kael, mira]) {
      await p.waitForSelector('canvas', { timeout: 120_000 });
      await p.waitForFunction(() => !!window.__h4eEngine, null, { timeout: 60_000 });
    }
    await pause(5000);
    const k = await seatState(kael);
    facts.kaelBefore = { fogMode: k.fogMode, visible: k.visible.length, drawn: k.drawn };
    if (k.fogMode !== 'manual') throw new Error(`Kael's fog mode ${k.fogMode}`);
    if (k.visible.length) throw new Error(`manual fog computed ${k.visible.length} visible squares`);
    await shot(kael, '01-kael-before');
  });

  await step('the DM starts Run with the engine', async () => {
    const enc = dm.locator('.panel-toggle', { hasText: 'Enc' }).first();
    await enc.waitFor({ timeout: 60_000 });
    if (!(await enc.getAttribute('class'))?.includes('panel-toggle--active')) await enc.click();
    await dm.locator('[data-testid="run-with-engine-open"]').click({ timeout: 30_000 });
    await dm.locator('[data-testid="sf-monsters-dm"]').click(); await dm.locator('[data-testid="sf-engine"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'active' ? c.tableEngine : null; }, 120_000);
    if (!block) throw new Error('no active run block');
    const view = await until(() => get(`campaigns/${cid}/engine/view`), 30_000);
    if (!view?.json) throw new Error('the host never published engine/view');
    const v = JSON.parse(view.json);
    facts.startView = { phase: v.phase, order: v.order, combatants: v.combatants.map(c => ({ id: c.id, controller: c.controller })), unseenIds: v.unseenIds ?? null };
    await dm.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 30_000 });
  });

  await step('each player\'s fog is now the engine\'s sight from their OWN hero; the DM\'s manual mode is not written over', async () => {
    const lit = (st, k) => st.visible.includes(k);
    // Sample both seats for a few seconds from the moment the run starts: the other side of the wall must never be lit
    // (nor stamped explored) for a player, not even in the moment before the seat's first view lands.
    const leaks = [];
    let k = null, m = null;
    for (let i = 0; i < 40; i++) {
      const ks = await seatState(kael), ms = await seatState(mira);
      if (lit(ks, '10,3') || ks.explored.includes('10,3')) leaks.push({ seat: 'kael', i, mine: ks.mine, view: !!ks.viewPlaces });
      if (lit(ms, '3,3') || ms.explored.includes('3,3')) leaks.push({ seat: 'mira', i, mine: ms.mine, view: !!ms.viewPlaces });
      if (lit(ks, '3,3') && ks.mine.length) k = ks;
      if (lit(ms, '10,3') && ms.mine.length) m = ms;
      if (k && m && i >= 10) break;
      await pause(500);
    }
    facts.fogLeaks = leaks.slice(0, 6);
    if (!k) throw new Error('Kael\'s fog never lit his own side from his own seat');
    if (!m) throw new Error('Mira\'s fog never lit her own side from her own seat');
    facts.kaelFog = { mode: k.fogMode, visible: k.visible.length, sees33: lit(k, '3,3'), sees103: lit(k, '10,3'), explored: k.explored.length, mine: k.mine };
    facts.miraFog = { mode: m.fogMode, visible: m.visible.length, sees103: lit(m, '10,3'), sees33: lit(m, '3,3'), explored: m.explored.length, mine: m.mine };
    if (leaks.length) throw new Error(`the other side of the wall was lit or explored for a player: ${JSON.stringify(leaks.slice(0, 3))}`);
    if (k.fogMode !== 'manual' || m.fogMode !== 'manual') throw new Error('a player store\'s fog mode was written over');
    const fogDoc = await get(`campaigns/${cid}/session/current/mapState/fog`);
    facts.fogDocMode = fogDoc?.fogMode;
    if (fogDoc?.fogMode !== 'manual') throw new Error(`the fog doc now reads ${fogDoc?.fogMode}`);
    await shot(kael, '02-kael-engine-fog');
    await shot(mira, '03-mira-engine-fog');
    await shot(dm, '04-dm-engine-fog');
  });

  await step('Kobold A hides from Kael alone: off Kael\'s token layer; Mira and the DM keep it; the party view still places it', async () => {
    const ok = await dm.evaluate(async ({ kob, kael }) => {
      const h = window.__h4eEngine.host;
      const s = JSON.parse(JSON.stringify(h.state.value));
      const c = s.combatants[kob];
      if (!c) return false;
      c.status.hidden = true;
      c.conditions.push({ id: 'hid-probe', kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, data: { vsId: kael } });
      h.adopt(s);
      await h.flush();
      return true;
    }, { kob: KOB_A, kael: KAEL_TOK });
    if (!ok) throw new Error('Kobold A not in the host state');
    const k = await until(async () => { const st = await seatState(kael); return st.keptFromMe.includes(KOB_A) ? st : null; }, 30_000);
    const m = await seatState(mira);
    const d = await seatState(dm);
    facts.afterHide = {
      kael: { keptFromMe: k?.keptFromMe, drawsKobA: k?.drawn.includes(KOB_A), viewPlacesKobA: k?.viewPlaces?.includes(KOB_A) },
      mira: { keptFromMe: m.keptFromMe, drawsKobA: m.drawn.includes(KOB_A) },
      dm: { keptFromMe: d.keptFromMe, drawsKobA: d.drawn.includes(KOB_A) },
    };
    if (!k) throw new Error('Kael\'s seat never kept Kobold A from him');
    if (k.drawn.includes(KOB_A)) throw new Error('Kael\'s token layer still draws Kobold A');
    if (!k.viewPlaces?.includes(KOB_A)) throw new Error('the party view no longer places Kobold A (Mira sees it)');
    if (m.keptFromMe.includes(KOB_A) || !m.drawn.includes(KOB_A)) throw new Error('Mira lost Kobold A');
    if (d.keptFromMe.includes(KOB_A) || !d.drawn.includes(KOB_A)) throw new Error('the DM lost Kobold A');
    const pill = await kael.locator('[data-testid="table-engine-status"]').innerText().catch(() => '');
    const turnNow = await dm.evaluate(() => { const s = window.__h4eEngine.state(); return s.order[s.turnIndex]; });
    facts.kaelStatusPill = { text: pill, turnNow };
    if (/Kobold A/.test(pill)) throw new Error(`Kael's status pill names Kobold A: ${pill}`);
    const tokDoc = await get(`campaigns/${cid}/session/current/tokens/${KOB_A}`);
    facts.kobATokenHidden = tokDoc?.hidden;
    if (tokDoc?.hidden) throw new Error('the shared token flag was written (it is the DM\'s at a table)');
    await shot(kael, '05-kael-kobold-a-hidden');
    await shot(mira, '06-mira-kobold-a-kept');
  });

  await step('End: the run is over, every seat\'s list is empty again', async () => {
    await dm.locator('[data-testid="table-engine-end"]').click();
    await dm.locator('[data-testid="table-engine-end-confirm"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'ended' ? c.tableEngine : null; }, 60_000);
    if (!block) throw new Error('the run block never read ended');
    const k = await until(async () => { const st = await seatState(kael); return st.keptFromMe.length === 0 ? st : null; }, 30_000);
    if (!k) throw new Error('Kael\'s seat still keeps tokens after End');
    facts.kaelAfterEnd = { keptFromMe: k.keptFromMe, drawsKobA: k.drawn.includes(KOB_A), fogMode: k.fogMode };
    await shot(kael, '07-kael-after-end');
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
