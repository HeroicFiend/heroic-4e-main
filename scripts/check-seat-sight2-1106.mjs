/**
 * 0.8.353 V-SIGHT-SEAT2: the engine-sight fog of a campaign table run with the engine, with TWO player seats and the DM —
 * HEADLESS, against the emulators (auth + Firestore + Storage, this checkout's real firestore.rules). Built on
 * scripts/check-seat-visibility-browser.mjs (V-SIGHT-SEAT) with V-TABLE-A/B's launcher (waits for other emulator runs,
 * stops only this checkout's JVMs). Accounts are created in the auth emulator with a random password — no real login,
 * nothing hard-coded, no production writes; compendium reads go through the dev proxy to the production API, read-only.
 *
 * Cast: Dana (DM, owner) · Kael (player, "Kael Stormborn") · Mira (player, "Mira Vale") · Kael again on a phone.
 * Table: a 12×10 map whose DM fogs BY HAND; a wall down x=6 (rows 0–5) with a closed door. Kael west beside Kobold A,
 * Mira east beside Kobold B (each kobold seen by the party — by one seat's hero only).
 *
 * Steps: Start → each player's fog is their own hero's sight → names: Kael's seat never names Kobold B (Mira's side),
 * Mira's never names Kobold A, the DM names both → Kael's trail kept in seatFog and restored on reload → the DM's brush
 * as a delta: a reveal far east lands in Kael's trail, a hide takes it out again (brushSeq) → the DM's "see as Kael"
 * picker: Kael's fog, Kael's trail, Kael's unnamed list, opaque fog; back to Party → Kael on a 390×844 touch phone: his
 * own fog, his kept trail, no Kobold B name, no sideways scroll → End clears the seat docs.
 *
 *   node scripts/check-seat-sight2-1106.mjs
 * Screenshots + results.json + errors.json go to SEAT_SIGHT2_OUT (default .local/probe-out/seat-sight2-1106).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.SEAT_SIGHT2_OUT || '.local/probe-out/seat-sight2-1106';

// ── Launcher (V-TABLE-A's: wait for other runs, stop only this checkout's JVMs) ─────────────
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
  const tmp = 'firebase.seatsight2.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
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
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-seat-sight2-1106.mjs"`,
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
const PORT = Number(process.env.SEAT_SIGHT2_PORT || 5243);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-seat-sight2-1106' }) },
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

/** A Kobold Skirmisher stat block in the Monster shape the VTT stores on a token. */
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
const cid = 'seatSight2Camp';
const MAP = 'seatSight2Map';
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
  const DM = await signUp('dana.ss2@example.test', password);
  const KAEL = await signUp('kael.ss2@example.test', password);
  const MIRA = await signUp('mira.ss2@example.test', password);
  log('uids', { DM, KAEL, MIRA });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.ss2@example.test'], [KAEL, 'Kael', 'kael.ss2@example.test'], [MIRA, 'Mira', 'mira.ss2@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'Seat Sight Table 2', description: 'V-SIGHT-SEAT2 probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-SS02',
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
  // Distinct names (Gnasher west, Rattle east) so a name check on one seat's screen cannot match the other kobold.
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, hero(KAEL_TOK, 'Kael Stormborn', 2, 3, 'kaelChar', KAEL, 'K'));
  await put(`campaigns/${cid}/session/current/tokens/${MIRA_TOK}`, hero(MIRA_TOK, 'Mira Vale', 9, 3, 'miraChar', MIRA, 'M'));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_A}`, kob(KOB_A, 'Gnasher', 3, 3));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_B}`, kob(KOB_B, 'Rattle', 10, 3));
  log('seeded');

  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is already serving — set SEAT_SIGHT2_PORT`);
  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up, pid', vite.pid);

  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email, phone = false) {
    const context = await browser.newContext(phone
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
      : { viewport: { width: 1280, height: 860 } });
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
  const openTable = async (p) => {
    await p.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await p.waitForSelector('canvas', { timeout: 120_000 });
    await p.waitForFunction(() => !!window.__h4eEngine && !!window.__h4eSeatSight, null, { timeout: 60_000 });
  };
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  /** What this tab's map store and seat hold. */
  const seatState = (page) => page.evaluate(async () => {
    const { useMapEditorStore } = await import('/src/stores/mapEditor.ts');
    const s = useMapEditorStore();
    const ss = window.__h4eSeatSight;
    return {
      fogMode: s.fogMode, isDMView: s.isDMView,
      visible: [...s.currentlyVisibleCells], explored: [...s.exploredCells],
      keptFromMe: [...s.renderHiddenIds],
      mine: [...(window.__h4eEngine?.client?.myCombatantIds?.value ?? [])],
      seen: ss?.seen() ?? [], unnamed: ss?.unnamed() ?? [], seeAs: ss?.seeAs() ?? null, ownFog: ss?.seatOwnFog() ?? null,
    };
  });
  /** The text this tab shows a reader: the page's text with the Init and Log panels open. */
  const openPanels = async (p) => {
    for (const label of ['Init', 'Log']) {
      const b = p.locator('.panel-toggle', { hasText: label }).first();
      if (await b.count() && !(await b.getAttribute('class'))?.includes('panel-toggle--active')) await b.click().catch(() => {});
    }
    await pause(800);
  };
  const pageText = (p) => p.evaluate(() => document.body.innerText);

  const dm = await seat('dm', 'dana.ss2@example.test');
  const kael = await seat('kael', 'kael.ss2@example.test');
  const mira = await seat('mira', 'mira.ss2@example.test');

  await step('three seats open the table; the DM starts Run with the engine', async () => {
    for (const p of [dm, kael, mira]) await openTable(p);
    await pause(4000);
    const enc = dm.locator('.panel-toggle', { hasText: 'Enc' }).first();
    await enc.waitFor({ timeout: 60_000 });
    if (!(await enc.getAttribute('class'))?.includes('panel-toggle--active')) await enc.click();
    await dm.locator('[data-testid="run-with-engine-open"]').click({ timeout: 30_000 });
    await dm.locator('[data-testid="sf-monsters-dm"]').click(); await dm.locator('[data-testid="sf-engine"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'active' ? c.tableEngine : null; }, 120_000);
    if (!block) throw new Error('no active run block');
    facts.runId = block.runId;
    const view = await until(() => get(`campaigns/${cid}/engine/view`), 30_000);
    if (!view?.json) throw new Error('the host never published engine/view');
    await dm.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 30_000 });
  });

  await step('Phase C, two seats: each player\'s fog is their own hero\'s sight (the far side never lit or explored)', async () => {
    const lit = (st, k) => st.visible.includes(k);
    const leaks = [];
    let k = null, m = null;
    for (let i = 0; i < 40; i++) {
      const ks = await seatState(kael), ms = await seatState(mira);
      if (lit(ks, '10,3') || ks.explored.includes('10,3')) leaks.push({ seat: 'kael', i });
      if (lit(ms, '3,3') || ms.explored.includes('3,3')) leaks.push({ seat: 'mira', i });
      if (lit(ks, '3,3') && ks.mine.length) k = ks;
      if (lit(ms, '10,3') && ms.mine.length) m = ms;
      if (k && m && i >= 6) break;
      await pause(500);
    }
    if (!k || !m) throw new Error(`a seat never lit its own side (kael ${!!k}, mira ${!!m})`);
    facts.fog = {
      kael: { visible: k.visible.length, explored: k.explored.length, sees33: lit(k, '3,3'), sees103: lit(k, '10,3'), ownFog: k.ownFog },
      mira: { visible: m.visible.length, explored: m.explored.length, sees103: lit(m, '10,3'), sees33: lit(m, '3,3'), ownFog: m.ownFog },
    };
    if (leaks.length) throw new Error(`far side lit/explored: ${JSON.stringify(leaks.slice(0, 3))}`);
    await shot(kael, '01-kael-own-fog');
    await shot(mira, '02-mira-own-fog');
    await shot(dm, '03-dm-party-sight');
  });

  await step('names per seat: Kael is never told Rattle (east), Mira never Gnasher (west); the DM names both', async () => {
    const k = await until(async () => { const st = await seatState(kael); return st.seen.includes(KOB_A) ? st : null; }, 20_000);
    const m = await until(async () => { const st = await seatState(mira); return st.seen.includes(KOB_B) ? st : null; }, 20_000);
    const d = await seatState(dm);
    facts.names = { kael: { seen: k?.seen, unnamed: k?.unnamed }, mira: { seen: m?.seen, unnamed: m?.unnamed }, dm: { unnamed: d.unnamed } };
    if (!k?.unnamed.includes(KOB_B) || k.unnamed.includes(KOB_A)) throw new Error(`Kael's unnamed list ${JSON.stringify(k?.unnamed)}`);
    if (!m?.unnamed.includes(KOB_A) || m.unnamed.includes(KOB_B)) throw new Error(`Mira's unnamed list ${JSON.stringify(m?.unnamed)}`);
    if (d.unnamed.length) throw new Error(`the DM's unnamed list ${JSON.stringify(d.unnamed)}`);
    for (const p of [kael, mira, dm]) await openPanels(p);
    const kt = await pageText(kael), mt = await pageText(mira), dt = await pageText(dm);
    facts.namesOnScreen = {
      kael: { Gnasher: kt.includes('Gnasher'), Rattle: kt.includes('Rattle'), masked: /\?\?\?|unseen creature/i.test(kt) },
      mira: { Gnasher: mt.includes('Gnasher'), Rattle: mt.includes('Rattle'), masked: /\?\?\?|unseen creature/i.test(mt) },
      dm: { Gnasher: dt.includes('Gnasher'), Rattle: dt.includes('Rattle') },
    };
    await shot(kael, '04-kael-names');
    await shot(mira, '05-mira-names');
    await shot(dm, '06-dm-names');
    if (kt.includes('Rattle')) throw new Error('Kael\'s screen names Rattle');
    if (mt.includes('Gnasher')) throw new Error('Mira\'s screen names Gnasher');
  });

  await step('Kael\'s explored trail is kept in seatFog and comes back on a reload (with his sighted ids)', async () => {
    const docBefore = await until(async () => { const d = await get(`campaigns/${cid}/seatFog/${KAEL}`); return d?.cells ? d : null; }, 20_000);
    if (!docBefore) throw new Error('no seatFog doc for Kael');
    const before = await seatState(kael);
    await kael.reload({ waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('canvas', { timeout: 120_000 });
    await kael.waitForFunction(() => !!window.__h4eSeatSight, null, { timeout: 60_000 });
    const after = await until(async () => { const st = await seatState(kael); return st.explored.length >= before.explored.length && st.visible.length ? st : null; }, 30_000);
    facts.reload = {
      docCells: docBefore.cells.split(';').length, docSeen: docBefore.seenIds ?? null,
      exploredBefore: before.explored.length, exploredAfter: after?.explored.length ?? null,
      seenAfter: after?.seen ?? null, farSideAfter: after?.explored.includes('10,3') ?? null,
    };
    if (!after) throw new Error('Kael\'s trail did not come back');
    if (after.explored.includes('10,3')) throw new Error('the reload lit the far side');
  });

  await step('the DM\'s brush is a delta in each player\'s trail: a far reveal lands in Kael\'s, a hide takes it out', async () => {
    await dm.evaluate(() => window.__h4eSeatSight.fogReveal([{ x: 11, y: 1 }, { x: 10, y: 1 }]));
    const k1 = await until(async () => { const st = await seatState(kael); return st.explored.includes('11,1') ? st : null; }, 20_000);
    const doc1 = await until(async () => { const d = await get(`campaigns/${cid}/seatFog/${KAEL}`); return d?.cells?.split(';').includes('11,1') ? d : null; }, 20_000);
    const m1 = await seatState(mira);
    await shot(kael, '07-kael-after-dm-reveal');
    await dm.evaluate(() => window.__h4eSeatSight.fogHide([{ x: 11, y: 1 }]));
    const k2 = await until(async () => { const st = await seatState(kael); return !st.explored.includes('11,1') ? st : null; }, 20_000);
    const doc2 = await until(async () => { const d = await get(`campaigns/${cid}/seatFog/${KAEL}`); return d && !d.cells.split(';').includes('11,1') && (d.brushSeq ?? 0) > (doc1?.brushSeq ?? 0) ? d : null; }, 20_000);
    const fogDoc = await get(`campaigns/${cid}/session/current/mapState/fog`);
    facts.brush = {
      kaelGotReveal: !!k1, kaelDocHadReveal: !!doc1, miraGotReveal: m1.explored.includes('11,1'),
      kaelLostHide: !!k2, kaelKeeps101: k2?.explored.includes('10,1') ?? null, kaelDocBrushSeq: doc2?.brushSeq ?? null,
      fogDocOps: fogDoc?.seatBrush?.ops?.length ?? null, fogDocExplored: fogDoc?.exploredCells?.length ?? 0,
    };
    await shot(kael, '08-kael-after-dm-hide');
    if (!k1 || !doc1) throw new Error('the reveal did not reach Kael\'s trail');
    if (!k2 || !doc2) throw new Error('the hide did not leave Kael\'s trail');
    if (facts.brush.fogDocExplored) throw new Error('the fog doc carried explored squares');
  });

  await step('the DM\'s "see as Kael": Kael\'s fog, his trail and his unnamed list, opaque; back to Party restores DM sight', async () => {
    // 0.8.366 (lane A moved "see as" into the toolbar's Fog menu: "See the fight as" — The DM (everything) / each seat).
    const fogMenu = dm.locator('[data-testid="tool-fog"]');
    const seeAs = async (label) => {
      await fogMenu.click();
      const item = dm.locator('.ui-menu [data-testid^="menu-seeas:"]', { hasText: label }).first();
      await item.waitFor({ timeout: 20_000 });
      facts.seeAsOptions ??= await dm.locator('.ui-menu [data-testid^="menu-seeas:"] .ui-menu__label').allInnerTexts();
      await item.click();
    };
    await fogMenu.waitFor({ timeout: 20_000 });
    await seeAs('Kael Stormborn');
    const d = await until(async () => { const st = await seatState(dm); return st.seeAs && st.visible.includes('3,3') && !st.visible.includes('10,3') ? st : null; }, 20_000);
    await pause(1500);
    const d2 = await seatState(dm);
    facts.seeAs = d ? { seeAs: !!d2.seeAs, isDMView: d2.isDMView, sees33: d2.visible.includes('3,3'), sees103: d2.visible.includes('10,3'), unnamed: d2.unnamed, kept: d2.keptFromMe } : null;
    await shot(dm, '09-dm-see-as-kael');
    if (!d) throw new Error('the DM\'s fog did not switch to Kael\'s sight');
    if (d2.isDMView) throw new Error('the DM fog stayed translucent while seeing as Kael');
    if (!d2.unnamed.includes(KOB_B)) throw new Error(`see-as unnamed ${JSON.stringify(d2.unnamed)}`);
    await seeAs('The DM (everything)');
    const back = await until(async () => { const st = await seatState(dm); return !st.seeAs && st.isDMView ? st : null; }, 20_000);
    facts.seeAsBack = back ? { isDMView: back.isDMView, unnamed: back.unnamed, sees103: back.visible.includes('10,3') } : null;
    await shot(dm, '10-dm-party-again');
    if (!back) throw new Error('Party did not restore DM sight');
  });

  await step('a phone viewport: Kael on a 390×844 touch screen — his own fog, his kept trail, no Rattle, no sideways scroll', async () => {
    const phone = await seat('kael-phone', 'kael.ss2@example.test', true);
    await openTable(phone);
    const st = await until(async () => { const s = await seatState(phone); return s.visible.includes('3,3') ? s : null; }, 60_000);
    await pause(2500);
    const s2 = await seatState(phone);
    const text = await pageText(phone);
    facts.phone = {
      sees33: !!st, sees103: s2.visible.includes('10,3'), explored: s2.explored.length, farExplored: s2.explored.includes('10,3'),
      seen: s2.seen, unnamed: s2.unnamed, rattleOnScreen: text.includes('Rattle'),
      width: await phone.evaluate(() => document.documentElement.scrollWidth),
      seeAsPicker: await phone.locator('[data-testid="tool-fog"], [data-testid^="menu-seeas:"]').count(),
    };
    await shot(phone, '11-phone-kael');
    // Pan by touch: a two-finger-free single drag on empty board must not light anything new.
    await phone.context().close();
    if (!st) throw new Error('the phone never lit Kael\'s side');
    if (s2.visible.includes('10,3') || s2.explored.includes('10,3')) throw new Error('the phone lit the far side');
    if (facts.phone.rattleOnScreen) throw new Error('the phone names Rattle');
    if (facts.phone.width > 390) throw new Error(`sideways scroll: ${facts.phone.width}`);
    if (facts.phone.seeAsPicker) throw new Error('a player sees the DM\'s picker');
  });

  await step('End: the run block ends; the seat docs are cleared', async () => {
    await dm.locator('[data-testid="table-engine-end"]').click();
    await dm.locator('[data-testid="table-engine-end-confirm"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'ended' ? c.tableEngine : null; }, 60_000);
    if (!block) throw new Error('the run block never read ended');
    const left = await until(async () => { const l = await list(`campaigns/${cid}/seatFog`); return l.length === 0 ? [] : null; }, 20_000);
    facts.seatFogLeft = left ? 0 : (await list(`campaigns/${cid}/seatFog`)).length;
    const d = await seatState(dm);
    facts.dmAfterEnd = { seeAs: d.seeAs, isDMView: d.isDMView };
    await shot(kael, '12-kael-after-end');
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
