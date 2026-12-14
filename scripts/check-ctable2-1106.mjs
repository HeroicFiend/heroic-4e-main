/**
 * 0.8.353 (V-CTABLE2) — derived from scripts/check-campaign-table-1105.mjs: the by-hand campaign table items V-CTABLE
 * left "not driven in a browser", plus this lane's new paths (a card teleport's count, group surge offers, once per
 * round, the DM's undo on a character token, a monster card's heal). Its OWN emulator port set (auth 9391, firestore
 * 8381, storage 9491, hub 4631, logging 4731; Vite 5337 — the client reads VITE_FIREBASE_EMULATOR_*_PORT) so it runs
 * beside another lane's emulators; it stops only the JVMs it started (this checkout's, by command line).
 *
 * (original header follows)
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
const OUT = process.env.CTABLE_OUT || '.local/probe-out/ctable2-1106';

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  delete cfg.functions;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9391 },
    firestore: { host: '127.0.0.1', port: 8381 },
    storage: { host: '127.0.0.1', port: 9491 },
    hub: { host: '127.0.0.1', port: 4631 },
    logging: { host: '127.0.0.1', port: 4731 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.ctable2-1106.json';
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
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8381,9391,9491,4631,4731,5337 }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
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
      `firebase emulators:exec --only auth,firestore,storage --project ${PROJECT} --config ${tmp} "node scripts/check-ctable2-1106.mjs"`,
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
const AUTH = 'http://127.0.0.1:9391';
const PORT = Number(process.env.CTABLE_PORT || 5337);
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
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-ctable2-1106' }),
      VITE_FIREBASE_EMULATOR_AUTH_PORT: '9391', VITE_FIREBASE_EMULATOR_FIRESTORE_PORT: '8381', VITE_FIREBASE_EMULATOR_STORAGE_PORT: '9491',
      // Same-origin /api through the dev proxy (unset, the client calls http://localhost:3000 — a local API server).
      VITE_API_URL: '' },
  });
  child.stderr.on('data', d => { const s = String(d).trim(); if (s) log('vite err:', s.slice(0, 300)); });
  child.stdout.on('data', d => { const s = String(d).trim(); if (/proxy|error|optimi|reload/i.test(s)) log('vite:', s.slice(0, 300)); });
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


/**
 * 0.8.353 (V-CTABLE2) — derived from scripts/check-campaign-table-1105.mjs: the by-hand campaign table items V-CTABLE
 * left "not driven in a browser", plus this lane's new paths (a card teleport's count, group surge offers, once per
 * round, the DM's undo on a character token, a monster card's heal). Its OWN emulator port set (auth 9391, firestore
 * 8381, storage 9491, hub 4631, logging 4731; Vite 5337 — the client reads VITE_FIREBASE_EMULATOR_*_PORT) so it runs
 * beside another lane's emulators; it stops only the JVMs it started (this checkout's, by command line).
 *
 * (original header follows) Kobold stat block (AC 1: Strike of Hope always hits but on a natural 1). */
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
    range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' },
    // 0.8.353 (V-CTABLE2): a power with no attack roll that heals the kobold (the DM-side heal path).
    { id: 'p3', name: 'Kobold Rally', actionType: 'minor', usage: 'encounter', keywords: ['healing'], sortOrder: 1, effect: 'The kobold skirmisher regains 5 hit points.' }],
  traits: [],
};
const ALLY = { ...KOBOLD, id: 'mm-guard', name: 'Town Guard', size: 'medium', alignment: 'good', ac: 16, powers: KOBOLD.powers.slice(0, 1) };

const password = randomBytes(12).toString('hex');
const cid = 'ctable2Camp1106';
const MAP = 'ctableMap';
const KAEL_TOK = 'tok-kael';
const KOB_TOK = 'tok-kobold';
const GUARD_TOK = 'tok-guard';
const MIRA_TOK = 'tok-mira';
const STRIKE_OF_HOPE = { id: '21a95a9b-6fad-4bc5-a17d-ce0fb8cd05ab', internalId: 'ID_FMP_POWER_13575', name: 'Strike of Hope' };
const INSPIRING_WORD = { id: 'bd222769-cfa8-43af-966e-389742f32c76', internalId: 'ID_FMP_POWER_1590', name: 'Inspiring Word' };
const FEY_STEP = { id: 'd9a87154-43d3-475a-8232-b5236897bf4a', internalId: 'ID_FMP_POWER_1449', name: 'Fey Step' };
const ANTHEM = { id: '8c004ce6-1051-46da-a8bc-4394aa6ce271', internalId: 'ID_FMP_POWER_2859', name: 'Anthem of the First Dawn' };
const CS = 64;
let vite;
let browser;
const errors = [];
try {
  const DM = await signUp('dana.ctable2@example.test', password);
  const KAEL = await signUp('kael.ctable2@example.test', password);
  log('uids', { DM, KAEL });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.ctable2@example.test'], [KAEL, 'Kael', 'kael.ctable2@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'By-hand table (V-CTABLE2)', description: 'V-CTABLE2 probe', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-CTB5',
    memberUids: [DM, KAEL], sharedMonsterPackIds: [], sharedMapIds: [MAP], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: true, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
      enforceActions: false,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelCt'], joinedAt: new Date() });
  await put('characters/kaelCt', {
    ownerUid: KAEL, name: 'Kael Brightshield', visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    level: 1, race: 'Human', className: 'Paladin',
    cachedStats: {
      // A stamp of the running version: no re-derivation at load (a re-derived stamp's power-card fetches failed in this
      // probe — "Failed to fetch" on every /api/entries call after it; reported, not this lane's).
      stampVersion: process.env.CTABLE_STAMP_VERSION ?? '0.8.352',
      maxHp: 29, surgesPerDay: 11, surgeValue: 7, speed: 6, initiative: 1,
      abilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 16 },
      defenses: { ac: 17, fortitude: 14, reflex: 11, will: 14 },
    },
    payload: {
      version: 3, name: 'Kael Brightshield', level: 1, classInternalId: 'ID_FMP_CLASS_6', raceInternalId: 'ID_FMP_RACE_7',
      baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 16 },
      resolvedChoices: {}, trainedSkills: [], selectedFeats: [],
      selectedPowers: { 'At-Will:0': STRIKE_OF_HOPE, 'Encounter:0': INSPIRING_WORD, 'Encounter:1': FEY_STEP, 'Daily:0': ANTHEM },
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
    page.on('response', r => { const u = r.url(); if (/\/api\//.test(u)) (facts[`api-${label}`] ??= []).push(`${r.status()} ${u.replace(/^https?:\/\/[^/]+/, '').slice(0, 120)}`); });
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => { if (m.type() === 'error' || /Failed to switch|Power details|\[stamp\]|\[vct2\]/.test(m.text())) errors.push({ label, kind: m.type(), text: m.text().slice(0, 600) }); });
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

  const dm = await seat('dm', 'dana.ctable2@example.test');
  const kael = await seat('kael', 'kael.ctable2@example.test');

  await step('both seats open the campaign table (by hand, no engine)', async () => {
    await dm.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await kael.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    for (const p of [dm, kael]) {
      await p.waitForSelector('canvas', { timeout: 120_000 });
      await p.waitForFunction(() => !!window.__h4eEngine, null, { timeout: 60_000 });
    }
    await kael.waitForSelector('.power-card', { timeout: 60_000 });
    // The cards' text comes through the dev proxy from the production API; a burst of "Failed to fetch" at load leaves
    // the bar on names only (seen in this probe's runs). Reload until the cards have their text (at most 3 times).
    for (let i = 0; i < 3; i++) {
      facts.kaelPowers = await hook(kael, () => window.__h4eEngine.tablePowers());
      if (facts.kaelPowers.details > 0) break;
      facts.kaelReloads = i + 1;
      await hook(kael, () => window.__h4eEngine.tablePowersReload());
      await pause(3000);
    }
    facts.apiProbe = await kael.evaluate(async () => {
      const out = {};
      for (const u of ['/api/entries/d9a87154-43d3-475a-8232-b5236897bf4a', '/api/entries/bd222769-cfa8-43af-966e-389742f32c76', '/api/entries/ID_FMP_POWER_1590']) {
        try { const r = await fetch(u); const t = await r.text(); out[u] = `${r.status} ${t.slice(0, 120)}`; } catch (e) { out[u] = String(e); }
      }
      return out;
    });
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

  // ── V-CTABLE2 steps ─────────────────────────────────────────────────────────────────────
  const live = () => get('characters/kaelCt/live/current');
  const card = (page, name) => page.locator('.power-card', { hasText: name }).first();
  async function openCard(page, name) {
    await card(page, name).click();
    await pause(400);
  }
  const toastWith = (page, re) => page.locator('.toast-item', { hasText: re }).first();

  await step('2. a card\'s teleport is checked against its printed count: Fey Step (5) — a 6-square drag is asked, Move anyway lands it', async () => {
    // A Personal card with no attack: "Target" on the bar uses it (0.8.353; it used to refuse).
    await openCard(kael, 'Fey Step');
    await kael.locator('.roll-btn', { hasText: 'Target' }).first().click({ timeout: 10_000 });
    await pause(800);
    await shot(kael, 'dbg-feystep-after');
    facts.feyToasts = await kael.locator('.toast-item').allInnerTexts();
    const mode = await hook(kael, () => window.__h4eEngine.moveMode());
    facts.feyStepMode = mode;
    if (mode !== 'teleport') throw new Error(`Fey Step did not arm the teleport (mode ${mode})`);
    await drag(kael, { x: 2, y: 3 }, { x: 2, y: 9 });
    const t = toastWith(kael, /teleports you 5 squares/);
    await t.waitFor({ timeout: 8_000 });
    facts.teleportToast = (await t.innerText()).replace(/\s+/g, ' ').slice(0, 200);
    facts.teleportRefusedAt = await at(KAEL_TOK);
    await shot(kael, '10-teleport-refused');
    if (facts.teleportRefusedAt !== '2,3') throw new Error(`snapped to ${facts.teleportRefusedAt}`);
    await t.locator('button', { hasText: 'Move anyway' }).click();
    const moved = await until(async () => (await at(KAEL_TOK)) === '2,9', 10_000);
    facts.teleportAnyway = await at(KAEL_TOK);
    if (!moved) throw new Error(`Move anyway did not land: ${facts.teleportAnyway}`);
    // Back next to the party for the heals (the DM's drag never costs Kael's move).
    await drag(dm, { x: 2, y: 9 }, { x: 2, y: 3 });
    await until(async () => (await at(KAEL_TOK)) === '2,3', 10_000);
  });

  await step('7. stand up from prone (the strip\'s mode) pays the move and takes prone off; Ctrl+Z puts prone back', async () => {
    await patch('characters/kaelCt/live/current', { conditions: ['prone'] });
    const offered = await until(async () => (await kael.locator('.strip-move-select option[value="standUp"]').count()) > 0, 15_000);
    if (!offered) throw new Error('no Stand up option while prone');
    await kael.locator('.strip-move-select').first().selectOption('standUp');
    const stood = await until(async () => !((await live())?.conditions ?? []).includes('prone'), 10_000);
    facts.afterStand = (await live())?.conditions ?? null;
    if (!stood) throw new Error(`still prone: ${JSON.stringify(facts.afterStand)}`);
    await kael.locator('canvas').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
    await kael.keyboard.press('Control+z');
    const back = await until(async () => ((await live())?.conditions ?? []).includes('prone'), 10_000);
    facts.afterUndo = (await live())?.conditions ?? null;
    if (!back) throw new Error(`Ctrl+Z did not put prone back: ${JSON.stringify(facts.afterUndo)}`);
    await patch('characters/kaelCt/live/current', { conditions: [] });
  });

  async function placeBurstOnKael(name) {
    await openCard(kael, name);
    facts[`btns-${name}`] = await kael.locator('.roll-btn').allInnerTexts();
    await kael.locator('.roll-btn', { hasText: 'Target' }).first().click({ timeout: 10_000 });
    await pause(600);
    await shot(kael, `dbg-${name.slice(0, 6)}-after-target`);
    facts[`toasts-${name}`] = await kael.locator('.toast-item').allInnerTexts();
    await kael.waitForSelector('.aoe-bar', { timeout: 10_000 });
    for (let i = 0; i < 3; i++) {
      await hook(kael, (c) => window.__h4eEngine.hoverCell(c), { x: 2, y: 3 });
      await pause(300);
      await hook(kael, (c) => window.__h4eEngine.tapCell(c), { x: 2, y: 3 });
      await pause(500);
      if (await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).count()) break;
    }
    await kael.locator('.aoe-bar .aoe-btn:not(.aoe-btn--ghost)', { hasText: /Confirm|Roll vs/ }).first().click({ timeout: 10_000 });
  }

  await step('1. "each ally in the burst can spend a healing surge" (Anthem of the First Dawn): each ally\'s seat is offered its own surge; Spend heals that one', async () => {
    await placeBurstOnKael('Anthem of the First Dawn');
    const offers = kael.locator('.turn-prompts--incoming .turn-prompt', { hasText: /can spend a healing surge/ });
    const two = await until(async () => (await offers.count()) >= 2, 15_000);
    facts.surgeOffers = await offers.allInnerTexts().then(a => a.map(x => x.replace(/\s+/g, ' ').slice(0, 140)));
    await shot(kael, '11-group-surge-offers');
    if (!two) throw new Error(`offers: ${JSON.stringify(facts.surgeOffers)}`);
    const before = (await tokDoc(GUARD_TOK))?.currentHp ?? 0;
    await kael.locator('.turn-prompts--incoming .turn-prompt', { hasText: 'Town Guard' }).first().locator('button', { hasText: 'Spend surge' }).click();
    const healed = await until(async () => { const d = await tokDoc(GUARD_TOK); return (d?.currentHp ?? 0) > before ? d.currentHp : null; }, 10_000);
    facts.guardSurge = { before, after: (await tokDoc(GUARD_TOK))?.currentHp ?? null };
    if (!healed) throw new Error('Spend did not heal the guard');
    // Mira's offer is Dismissed: nothing changes for her.
    const miraBefore = (await tokDoc(MIRA_TOK))?.currentHp;
    await kael.locator('.turn-prompts--incoming .turn-prompt', { hasText: 'Mira' }).first().locator('button', { hasText: 'Dismiss' }).click();
    await pause(1200);
    facts.miraAfterDismiss = { before: miraBefore, after: (await tokDoc(MIRA_TOK))?.currentHp };
    if (facts.miraAfterDismiss.before !== facts.miraAfterDismiss.after) throw new Error('Dismiss changed Mira');
  });

  await step('3. "only once per round": Inspiring Word used once, the second press this round is asked', async () => {
    await placeBurstOnKael('Inspiring Word');
    const banner = kael.locator('.token-pick-banner');
    if (await banner.waitFor({ timeout: 10_000 }).then(() => true, () => false)) {
      const p = await point(kael, { x: 1, y: 1 });
      await kael.mouse.click(p.x, p.y);
      await pause(1200);
    }
    await openCard(kael, 'Inspiring Word');
    await kael.locator('.roll-btn', { hasText: 'Target' }).first().click({ timeout: 10_000 });
    const asked = toastWith(kael, /only once per round/);
    const shown = await asked.waitFor({ timeout: 8_000 }).then(() => true, () => false);
    facts.oncePerToast = shown ? (await asked.innerText()).replace(/\s+/g, ' ').slice(0, 200) : null;
    facts.templateUpAfterAsk = await kael.locator('.aoe-bar').count();
    await shot(kael, '12-once-per-round');
    if (!shown) throw new Error('no once-per-round question');
    if (facts.templateUpAfterAsk) throw new Error('the template went up anyway');
  });

  // ── The DM's target card ─────────────────────────────────────────────────────────────────
  async function dmSelect(cell) {
    const p = await point(dm, cell);
    await dm.keyboard.down('Control');
    await dm.mouse.click(p.x, p.y);
    await dm.keyboard.up('Control');
    await pause(800);
  }

  await step('7. the DM\'s target card: the adjust tools damage ONE creature (kobold −5)', async () => {
    await dmSelect({ x: 4, y: 3 });
    const one = dm.locator(`[data-testid="tep-one-${KOB_TOK}"]`);
    if (!(await one.count())) {
      await dm.locator('.cnc-adjust-btn').first().click({ timeout: 10_000 });
    }
    await one.waitFor({ timeout: 10_000 });
    const kobBefore = (await tokDoc(KOB_TOK))?.currentHp ?? 0;
    facts.kobBeforeAdjust = kobBefore;
    await one.locator('[data-testid=hp-adjust-box]').fill('5');
    await one.locator('[data-testid=hp-adjust-damage]').click();
    const want = Math.max(0, kobBefore - 5);
    const hp = await until(async () => { const d = await tokDoc(KOB_TOK); return d?.currentHp === want ? want : null; }, 10_000);
    facts.kobAfterAdjust = (await tokDoc(KOB_TOK))?.currentHp;
    await shot(dm, '13-dm-target-card');
    if (!hp) throw new Error(`kobold HP ${facts.kobAfterAdjust}`);
  });

  await step('7. misc defence from the target card: AC +2 saved on the token', async () => {
    await dm.locator('button', { hasText: '± Misc defense…' }).first().click({ timeout: 10_000 });
    await dm.locator('[data-testid="misc-defense-dialog"]').waitFor({ timeout: 10_000 });
    await dm.locator('[data-testid="misc-def-ac"]').fill('2');
    await dm.locator('[data-testid="misc-def-save"]').click();
    const saved = await until(async () => (await tokDoc(KOB_TOK))?.miscDefense?.ac === 2, 10_000);
    facts.kobMisc = (await tokDoc(KOB_TOK))?.miscDefense ?? null;
    if (!saved) throw new Error(`miscDefense ${JSON.stringify(facts.kobMisc)}`);
  });

  await step('4. the DM\'s undo on a CHARACTER token puts back the live doc\'s HP, and keeps the player\'s later change', async () => {
    await hook(dm, () => window.__h4eEngine.select([]));
    await pause(400);
    await dmSelect({ x: 2, y: 3 });
    const one = dm.locator(`[data-testid="tep-one-${KAEL_TOK}"]`);
    if (!(await one.count())) await dm.locator('.cnc-adjust-btn').first().click({ timeout: 10_000 });
    await one.waitFor({ timeout: 10_000 });
    const hpBefore = (await live())?.currentHp;
    await one.locator('[data-testid=hp-adjust-box]').fill('4');
    await one.locator('[data-testid=hp-adjust-damage]').click();
    const hit = await until(async () => (await live())?.currentHp === hpBefore - 4, 10_000);
    if (!hit) throw new Error(`live HP ${(await live())?.currentHp} after 4 damage from ${hpBefore}`);
    // The player marks Second Wind used meanwhile (a field the DM's edit never touched).
    await patch('characters/kaelCt/live/current', { secondWindUsed: true });
    await pause(1500);
    await dm.locator('canvas').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
    await dm.keyboard.press('Control+z');
    const restored = await until(async () => (await live())?.currentHp === hpBefore, 10_000);
    const l = await live();
    facts.dmUndoChar = { hpBefore, hpAfterUndo: l?.currentHp, secondWindUsed: l?.secondWindUsed };
    if (!restored) throw new Error(`undo left HP ${l?.currentHp}`);
    if (l?.secondWindUsed !== true) throw new Error('the undo wiped the player\'s Second Wind mark');
  });

  await step('1. a monster\'s card heals on the DM side: the kobold\'s Second Wind-like power "regains 5 hit points"', async () => {
    await hook(dm, () => window.__h4eEngine.select([]));
    await pause(300);
    // Open the kobold's stat block (a plain click on its token selects it for the monster panel).
    const p = await point(dm, { x: 4, y: 3 });
    await dm.mouse.click(p.x, p.y);
    await pause(800);
    const pow = dm.locator('.mp-power', { hasText: 'Kobold Rally' }).first();
    await pow.waitFor({ timeout: 10_000 });
    const before = (await tokDoc(KOB_TOK))?.currentHp ?? 0;
    await pow.click();
    const healed = await until(async () => { const d = await tokDoc(KOB_TOK); return (d?.currentHp ?? 0) > before ? d.currentHp : null; }, 10_000);
    facts.kobRally = { before, after: (await tokDoc(KOB_TOK))?.currentHp };
    await shot(dm, '14-dm-monster-heal');
    if (!healed) throw new Error(`no heal: ${JSON.stringify(facts.kobRally)}`);
    if (facts.kobRally.after !== Math.min(27, before + 5)) throw new Error(`healed ${before} → ${facts.kobRally.after}, expected +5`);
  });

  await step('7. phone width 390×844 (touch): the player\'s table loads, the strip shows, no horizontal page scroll', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript((done) => { try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); localStorage.setItem('heroic4e_dice3d_on', '0'); } catch { /* ignore */ } }, TUTORIALS);
    const phone = await ctx.newPage();
    phone.on('pageerror', e => errors.push({ label: 'phone', kind: 'pageerror', text: String(e?.message ?? e).slice(0, 400) }));
    await phone.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await phone.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await phone.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email: 'kael.ctable2@example.test', pw: password });
    await pause(2000);
    await phone.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await phone.waitForSelector('canvas', { timeout: 120_000 });
    await pause(4000);
    const m = await phone.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth, strip: !!document.querySelector('.player-status-strip, .strip-move-select, [class*="status-strip"]') }));
    facts.phone = m;
    await phone.screenshot({ path: `${OUT}/15-phone.png` }).catch(() => {});
    await ctx.close();
    if (m.sw > m.w + 1) throw new Error(`horizontal scroll: ${m.sw} > ${m.w}`);
    if (!m.strip) throw new Error('no status strip on the phone');
  });

} catch (e) {
  results.push({ name: 'harness', ok: false, error: String(e?.stack ?? e).slice(0, 1200) });
  log('HARNESS FAIL', e);
} finally {
  try { await browser?.close(); } catch { /* fine */ }
  killTree(vite);
  const relevant = errors.filter(e => !/favicon|analytics|snapshot listener|ERR_CONNECTION_REFUSED|Failed to load resource/i.test(e.text));
  writeFileSync(`${OUT}/all-console.json`, JSON.stringify(errors, null, 2));
  writeFileSync(`${OUT}/results.json`, JSON.stringify({ results, facts }, null, 2));
  writeFileSync(`${OUT}/errors.json`, JSON.stringify(relevant, null, 2));
  const failed = results.filter(r => !r.ok);
  log(`${results.length - failed.length}/${results.length} steps ok; ${relevant.length} console/page errors`);
  console.log(JSON.stringify(facts, null, 2));
  process.exitCode = failed.length ? 1 : 0;
}
