/**
 * F-TABLE (0.8.348): "Run with the engine" at a campaign table — the two-seat browser check, HEADLESS, against the
 * emulators (auth + Firestore + Storage, the real firestore.rules). The dev client runs in its VITE_FIREBASE_EMULATORS
 * mode; compendium reads (the character's derivation) go through the dev proxy to the production API, read-only.
 * Accounts are created in the auth emulator with a random password — no real login, nothing hard-coded.
 *
 * Cast: Dana (DM, owner) · Kael (player, owns "Kael Stormborn", a level 1 fighter).
 * Table: a 12×10 campaign map with a wall and a closed door, Kael's token beside a Kobold Skirmisher token that
 * carries its stat block (the shape the Encounter panel's Place writes), Kael's live doc at 20 HP / 1 surge spent.
 *
 * Steps: the DM opens the Encounter panel and presses Run with the engine → Start; the player's seat shows the
 * engine hero card and the Powers bar; the DM's kobold attacks Kael from the engine panel (a real click on the card
 * and the target); Kael's seat attacks the kobold through the seat's own send path (an intent the DM's host rules
 * on); End writes HP back to Kael's live doc and the kobold's token, clears the tracker and the run block.
 *
 *   node scripts/check-table-engine-browser.mjs
 * Screenshots + results.json + errors.json go to TABLE_ENGINE_OUT (default .local/probe-out/table-engine-browser).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.TABLE_ENGINE_OUT || '.local/probe-out/table-engine-browser';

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
  const tmp = 'firebase.tableengine.json';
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
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-table-engine-browser.mjs"`,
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
const PORT = Number(process.env.TABLE_ENGINE_PORT || 5231);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-table-engine-browser' }) },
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
const cid = 'tableEngineCamp';
const MAP = 'tableMap';
const KAEL_TOK = 'tok-kael';
const KOB_TOK = 'tok-kobold';
const CS = 64;
let vite;
let browser;
const errors = [];
try {
  const DM = await signUp('dana.table@example.test', password);
  const KAEL = await signUp('kael.table@example.test', password);
  log('uids', { DM, KAEL });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.table@example.test'], [KAEL, 'Kael', 'kael.table@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'Engine Table', description: 'F-TABLE probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-TBL1',
    memberUids: [DM, KAEL], sharedMonsterPackIds: [], sharedMapIds: [MAP], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: true, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  await put('characters/kaelChar', {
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
  await put('characters/kaelChar/live/current', {
    currentHp: 20, maxHp: 29, tempHp: 0, surgesUsed: 1, maxSurges: 11, surgeValue: 7, actionPoints: 1, milestones: 0,
    conditions: [], ongoingDamage: [], powersUsed: {}, itemsUsed: {}, deathSaves: { successes: 0, failures: 0 }, notes: '',
    updatedAt: new Date(), updatedBy: KAEL,
  });
  // The campaign map: 12×10, a wall down x=6 (y 0..5) with a closed door on it, painted floor tiles only in a corner.
  await put(`users/${DM}/editorMaps/${MAP}`, {
    version: 2,
    meta: { name: 'Guard Post', createdBy: DM, createdAt: Date.now(), updatedAt: Date.now(), visibility: 'shared', sharedWith: [KAEL] },
    grid: { width: 12, height: 10, cellSize: CS, feetPerSquare: 5, showGrid: true },
    tiles: { '0,0': 'floor:stone', '1,0': 'floor:stone' },
    walls: [{ id: 'w1', x1: 6 * CS, y1: 0, x2: 6 * CS, y2: 6 * CS, type: 'normal' }],
    doors: [{ id: 'd1', wallId: 'w1', position: 4.5 * CS, state: 'closed', isLocked: false, type: 'regular' }],
    objects: [], lights: [], effects: [], labels: [], terrainMarkers: [{ cell: '3,7', type: 'difficult' }], traps: [], elevations: {},
    tokens: [], fog: { mode: 'manual', revealedCells: [], exploredCells: [] },
    layers: [], lighting: { ambientColor: 16777215, ambientIntensity: 1 }, smoothDiagonals: false,
  });
  await put(`campaigns/${cid}/session/current`, { mapId: MAP, mapName: 'Guard Post' });
  const tok = (o) => ({
    floor: 0, imageUrl: null, statusEffects: [], elevation: 0, altitude: 0, hidden: false, locked: false, alignment: null,
    markedBy: null, markSource: null, encounterLabel: null, activeConditions: [], ongoingDamage: [], gmNotes: null,
    trapData: null, lightRadius: null, usedPowers: {}, updatedAt: new Date(), visionRange: 6, ...o,
  });
  await put(`campaigns/${cid}/session/current/tokens/${KAEL_TOK}`, tok({
    id: KAEL_TOK, name: 'Kael Stormborn', x: 2, y: 3, size: 'medium', color: 4491468, initials: 'K', currentHp: 20, maxHp: 29,
    characterId: 'kaelChar', ownerId: KAEL, isPlayerControlled: true, initiativeModifier: 1, monsterData: null,
  }));
  await put(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`, tok({
    id: KOB_TOK, name: 'Kobold Skirmisher', x: 3, y: 3, size: 'small', color: 13382451, initials: 'KS', currentHp: 27, maxHp: 27,
    characterId: null, ownerId: DM, isPlayerControlled: false, initiativeModifier: 5, encounterLabel: 'Kobold Skirmisher',
    monsterData: JSON.stringify(KOBOLD),
  }));
  log('seeded');

  // Another lane's dev server on this port would answer instead of ours (not in emulator mode: real auth refuses).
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
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await pause(2500);
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  const hook = (page, fn, arg) => page.evaluate(fn, arg);

  const dm = await seat('dm', 'dana.table@example.test');
  const kael = await seat('kael', 'kael.table@example.test');

  await step('both seats open the campaign table with the map and both tokens', async () => {
    await dm.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await kael.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    for (const p of [dm, kael]) {
      await p.waitForSelector('canvas', { timeout: 120_000 });
      await p.waitForFunction(() => !!window.__h4eEngine, null, { timeout: 60_000 });
    }
    await pause(5000);
    await shot(dm, '01-dm-table');
  });

  await step('the DM presses Run with the engine on the Encounter panel and starts the fight', async () => {
    const enc = dm.locator('.panel-toggle', { hasText: 'Enc' }).first();
    await enc.waitFor({ timeout: 60_000 });
    if (!(await enc.getAttribute('class'))?.includes('panel-toggle--active')) await enc.click();
    await dm.locator('[data-testid="run-with-engine-open"]').click({ timeout: 30_000 });
    await shot(dm, '02-dm-run-card');
    const card = (await dm.locator('[data-testid="start-fight"]').innerText()).replace(/\s+/g, ' ');
    facts.runCard = card.slice(0, 400);
    await dm.locator('[data-testid="sf-monsters-dm"]').click(); await dm.locator('[data-testid="sf-engine"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'active' ? c.tableEngine : null; }, 120_000);
    if (!block) throw new Error(`no active run block; DM log: ${await dm.locator('body').innerText().then(t => t.slice(0, 300))}`);
    const view = await until(() => get(`campaigns/${cid}/engine/view`), 30_000);
    if (!view?.json) throw new Error('the host never published engine/view');
    const v = JSON.parse(view.json);
    facts.startView = { phase: v.phase, round: v.round, order: v.order, combatants: v.combatants.map(c => ({ id: c.id, side: c.side, controller: c.controller })) };
    if (v.phase !== 'combat') throw new Error(`phase ${v.phase}`);
    await dm.waitForSelector('[data-testid="table-engine-panel"]', { timeout: 30_000 });
    await shot(dm, '03-dm-engine-panel');
  });

  await step('the hero is the LIVE character: 20 HP and 1 surge spent from the live doc, walls and the door on the battlefield', async () => {
    const s = await hook(dm, () => window.__h4eEngine.state());
    const hero = s?.combatants?.[KAEL_TOK];
    if (!hero) throw new Error('Kael is not seated');
    facts.heroAtStart = { hp: hero.hp, maxHp: hero.maxHp, surges: hero.surges, surgesPerDay: hero.surgesPerDay, controller: hero.controller, powers: hero.powers.map(p => p.def.name) };
    if (hero.hp !== 20) throw new Error(`hero hp ${hero.hp}`);
    if (hero.surgesPerDay - hero.surges !== 1) throw new Error(`surges ${hero.surges}/${hero.surgesPerDay}`);
    if (hero.controller !== `player:${KAEL}`) throw new Error(`controller ${hero.controller}`);
    const kob = s.combatants[KOB_TOK];
    if (kob?.controller !== 'host') throw new Error(`kobold controller ${kob?.controller}`);
    if (!(s.battlefield.walls ?? []).length || s.battlefield.doors.length !== 1) throw new Error('walls/door missing');
    facts.battlefield = { walls: s.battlefield.walls.length, doors: s.battlefield.doors.map(d => d.state), difficult: s.battlefield.difficult };
  });

  await step('the player\'s seat shows the engine hero card and the Powers bar', async () => {
    await kael.waitForSelector('.eap-head', { timeout: 60_000 });
    await kael.waitForFunction(() => !!document.querySelector('[data-testid="table-engine-status"]'), null, { timeout: 30_000 });
    const me = await hook(kael, () => { const m = window.__h4eEngine.client.me.value; return m ? { id: m.id, hp: m.hp, powers: (m.powers ?? []).map(p => p.name) } : null; });
    if (!me || me.id !== KAEL_TOK) throw new Error(`seat me ${JSON.stringify(me)}`);
    facts.playerSeat = me;
    const bar = await kael.locator('.power-bar, [class*="power-bar"]').count();
    facts.powerBarNodes = bar;
    if (!bar) throw new Error('no Powers bar on the player seat');
    await shot(kael, '04-kael-seat');
  });

  let dmAttacked = false;
  let kaelAttacked = false;
  await step('turns run through the engine: the DM\'s kobold attacks from the engine panel; Kael attacks through the seat', async () => {
    for (let i = 0; i < 8 && !(dmAttacked && kaelAttacked); i++) {
      const s = await hook(dm, () => window.__h4eEngine.state());
      const turn = s.order[s.turnIndex];
      if (s.pendingDecisions.length) {
        // A window for the player (an opportunity attack, a reaction): let it lapse the way the clock would.
        await pause(9000);
        continue;
      }
      if (turn === KOB_TOK) {
        if (!dmAttacked) {
          const spear = dm.locator('[data-testid^="table-engine-power-"]', { hasText: 'Spear' }).first();
          await spear.click({ timeout: 20_000 });
          await dm.locator(`[data-testid="table-engine-target-${KAEL_TOK}"]`).click({ timeout: 10_000 });
          dmAttacked = true;
          await pause(2500);
          await shot(dm, '05-dm-after-kobold-attack');
        }
        await dm.locator('[data-testid="table-engine-endturn"]').click({ timeout: 10_000 });
      } else if (turn === KAEL_TOK) {
        if (!kaelAttacked) {
          const res = await hook(kael, async (target) => {
            const me = window.__h4eEngine.client.me.value;
            const mba = (me.powers ?? []).find(p => /melee basic attack/i.test(p.name)) ?? (me.powers ?? []).find(p => p.kind === 'attack');
            return window.__h4eEngine.client.send({ type: 'Attack', actorId: me.id, powerId: mba.id, targetIds: [target] });
          }, KOB_TOK);
          facts.kaelAttack = res;
          if (!res.accepted) throw new Error(`Kael's attack refused: ${res.reasons.join('; ')}`);
          kaelAttacked = true;
          await pause(2500);
          await shot(kael, '06-kael-after-attack');
        }
        const end = await hook(kael, () => { const me = window.__h4eEngine.client.me.value; return window.__h4eEngine.client.send({ type: 'EndTurn', actorId: me.id }); });
        if (!end.accepted) throw new Error(`Kael's End turn refused: ${end.reasons.join('; ')}`);
      }
      await pause(2500);
    }
    if (!dmAttacked || !kaelAttacked) throw new Error(`attacks: dm ${dmAttacked} kael ${kaelAttacked}`);
    const log = await list(`campaigns/${cid}/combatLog`);
    facts.combatLog = log.map(e => `${e.actor?.name ?? '?'}: ${e.power?.name ?? e.kind} ${(e.targets ?? []).map(t => `${t.name}=${t.outcome}${t.damage?.total != null ? ` ${t.damage.total}` : ''}`).join(', ')}`).slice(0, 12);
    if (!log.some(e => e.kind === 'power')) throw new Error('no attack entry in the combat log');
  });

  let finalHero = null;
  let finalKob = null;
  await step('the tracker shows the engine\'s order while it runs', async () => {
    const encDoc = await get(`campaigns/${cid}/encounter/current`);
    facts.trackerDuringRun = { active: encDoc?.active, order: (encDoc?.combatants ?? []).map(c => c.name) };
    if (!encDoc?.active || (encDoc.combatants ?? []).length < 2) throw new Error(`tracker ${JSON.stringify(facts.trackerDuringRun)}`);
  });

  await step('End writes HP back to the live doc and the token, clears the tracker and returns the table to free play', async () => {
    const s = await hook(dm, () => window.__h4eEngine.state());
    finalHero = s.combatants[KAEL_TOK];
    finalKob = s.combatants[KOB_TOK];
    await dm.locator('[data-testid="table-engine-end"]').click();
    await dm.locator('[data-testid="table-engine-end-confirm"]').click();
    const block = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.tableEngine?.state === 'ended' ? c.tableEngine : null; }, 60_000);
    if (!block) throw new Error('the run block never read ended');
    await pause(2500);
    const live = await get('characters/kaelChar/live/current');
    const kobTok = await get(`campaigns/${cid}/session/current/tokens/${KOB_TOK}`);
    const encDoc = await get(`campaigns/${cid}/encounter/current`);
    facts.writeBack = {
      engineHero: { hp: finalHero.hp, surges: finalHero.surges, surgesPerDay: finalHero.surgesPerDay },
      live: { currentHp: live?.currentHp, surgesUsed: live?.surgesUsed, engine: live?.engine, conditions: live?.conditions },
      engineKobold: finalKob.hp, koboldToken: kobTok?.currentHp, tracker: { active: encDoc?.active, combatants: (encDoc?.combatants ?? []).length },
    };
    if (live?.currentHp !== finalHero.hp) throw new Error(`live hp ${live?.currentHp} vs engine ${finalHero.hp}`);
    if (live?.engine !== false) throw new Error('live doc still engine:true');
    if (kobTok?.currentHp !== Math.max(0, finalKob.hp)) throw new Error(`kobold token ${kobTok?.currentHp} vs engine ${finalKob.hp}`);
    if (encDoc?.active !== false) throw new Error('tracker still active');
    await kael.waitForFunction(() => !document.querySelector('.eap-head'), null, { timeout: 30_000 });
    await shot(dm, '07-dm-after-end');
    await shot(kael, '08-kael-after-end');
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
