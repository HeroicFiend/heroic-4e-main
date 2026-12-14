/**
 * 0.8.353 (U-VERIFY-BUILDER): the 1105/1106 lanes' emulator-only leftovers, HEADLESS, against the emulators with the
 * NEW firestore.rules and THIS branch's API server run locally (scripts/u-verify-api-1106.mts, no boot
 * migrations). Its OWN port set — auth 9395, firestore 8385, hub 4635, logging 4735; Vite 5341; API 3095 — so it runs
 * beside other lanes' checks (the client reads VITE_FIREBASE_EMULATOR_*_PORT). Accounts are made in the auth emulator
 * with a random password; nothing touches production (the dev client's /api goes to the local server).
 *
 *   1. B-RULES4 — the foreign-viewer advisory, POSITIVE case: Kael's character carries a stamp from 0.8.300; Dana (DM)
 *      opens his sheet → the read-only note "Saved before the current rules…"; her campaign page's Party Readiness ⓘ.
 *   2. H-GIFT2 — the co-DM's view of hidden homebrew: Cora (member row role 'co-dm'). Dana's campaign page writes her
 *      reader document (all), Cora's pack page then lists the DM-only entries; Kael's lists the charm only.
 *   3. H-GIFT2 — the live two-tab race: Kael has the builder open on his character (tab B) while he accepts a gift on
 *      the campaign page (tab A); tab B's next save must keep the gift row.
 *   4. V-PERM-C — the join route against a LIVE API server: Quinn joins a campaign that reveals a hidden entry → his
 *      reader document is written; Pip joins with a malformed reader document in the way → the join still succeeds,
 *      the DM gets ONE "Hidden homebrew not opened…" notification, and it shows in Dana's bell.
 *
 * Run: node scripts/check-u-verify-builder-1106.mjs   (screens + results.json → .local/probe-out/u-verify-builder/emu)
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';
const OUT = process.env.UVB_OUT || '.local/probe-out/u-verify-builder/emu';
const P = { auth: 9395, firestore: 8385, hub: 4635, logging: 4735, vite: 5341, api: 3095 };

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const { privateEmulatorTmp } = await import('./lib/emulator-private-tmp.mjs');
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: P.auth },
    firestore: { host: '127.0.0.1', port: P.firestore, websocketPort: 9493 },
    hub: { host: '127.0.0.1', port: P.hub },
    logging: { host: '127.0.0.1', port: P.logging },
    ui: { enabled: false },
  };
  const tmp = 'firebase.uverifybuilder.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  const priv = privateEmulatorTmp('uvb');
  // Only the JVM this run starts: the firestore emulator JVM's command line names this config's port.
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${P.firestore}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore --project ${PROJECT} --config ${tmp} "node scripts/check-u-verify-builder-1106.mjs"`,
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
const AUTH = `http://127.0.0.1:${P.auth}`;
const BASE = `http://127.0.0.1:${P.vite}`;
const API = `http://127.0.0.1:${P.api}`;
mkdirSync(OUT, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[+${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s]`, ...a);
const results = [];
async function step(name, fn) {
  try { const detail = await fn(); results.push({ name, ok: true, detail: detail ?? null }); log('ok  ', name, detail ? `— ${String(detail).slice(0, 300)}` : ''); }
  catch (e) { results.push({ name, ok: false, error: String(e?.message ?? e).slice(0, 500) }); log('FAIL', name, '—', String(e?.message ?? e).slice(0, 500)); }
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
const fields = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)]));
async function put(path, data) {
  const r = await fetch(`${FS}/${path}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...OWNER }, body: JSON.stringify({ fields: fields(data) }) });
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
async function until(fn, ms = 20_000, every = 400) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await pause(every); }
}
async function signUp(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-local-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.localId) throw new Error(`signUp ${email}: ${JSON.stringify(j)}`);
  return { uid: j.localId, token: j.idToken };
}
async function waitHttp(url, ms = 180_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const r = await fetch(url); if (r.status < 500) return; } catch { /* not yet */ } await pause(1000); }
  throw new Error(`timeout waiting for ${url}`);
}
/** The local compendium DB's URL, read at run time from an existing script (no credential added here). */
function localDbUrl() {
  for (const f of readdirSync('scripts').filter(n => n.endsWith('.mjs'))) {
    const m = readFileSync(`scripts/${f}`, 'utf8').match(/postgresql:\/\/postgres:[^@'"\s]+@localhost:5433\/heroic4e/);
    if (m) return m[0];
  }
  throw new Error('no local DB URL found');
}
const children = [];
function startApi() {
  const child = spawn('node', ['--import', 'tsx', 'scripts/u-verify-api-1106.mts'], {
    shell: true,
    env: { ...process.env, PORT: String(P.api), DATABASE_URL: localDbUrl(), FIREBASE_PROJECT_ID: PROJECT, FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${P.auth}`, LOG_LEVEL: 'warn' },
  });
  child.stdout.on('data', d => { const s = String(d).trim(); if (/listening|error|join:/i.test(s)) log('api:', s.slice(0, 400)); });
  child.stderr.on('data', d => { const s = String(d).trim(); if (s && !/ExperimentalWarning|DeprecationWarning|trace-deprecation/.test(s)) log('api err:', s.slice(0, 400)); });
  children.push(child);
  return child;
}
function startVite() {
  const child = spawn('npx', ['vite', '--port', String(P.vite), '--strictPort', '--host', '127.0.0.1'], {
    cwd: 'packages/client', shell: true,
    env: {
      ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT,
      VITE_FIREBASE_EMULATOR_AUTH_PORT: String(P.auth), VITE_FIREBASE_EMULATOR_FIRESTORE_PORT: String(P.firestore), VITE_FIREBASE_EMULATOR_STORAGE_PORT: '9595',
      VITE_API_URL: '', DEV_API_TARGET: API,
    },
  });
  child.stderr.on('data', d => { const s = String(d).trim(); if (s) log('vite err:', s.slice(0, 300)); });
  children.push(child);
  return child;
}
function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

const password = randomBytes(12).toString('hex');
const RUN = randomBytes(3).toString('hex');
const CID = 'uvbCamp';
const JOIN = 'uvbJoin';
const PACK = 'pkUvbVault';
let browser;
const errors = [];
try {
  const who = {};
  for (const [k, name] of [['dana', 'Dana'], ['cora', 'Cora'], ['kael', 'Kael'], ['quinn', 'Quinn'], ['pip', 'Pip']]) {
    const email = `${k}.uvb${RUN}@example.test`;   // the local API's requireAuth keeps a users row per email in the local DB
    who[k] = { ...(await signUp(email, password)), email, name };
    await put(`users/${who[k].uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: true, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid: who[k].uid });
  }
  const DM = who.dana.uid, CORA = who.cora.uid, KAEL = who.kael.uid;
  const settings = {
    showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: false, showMonsterNames: true,
    allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
    playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
    lockToTurn: false, homebrewAllowed: true, allowedPackIds: [PACK], allowSpectators: true,
  };
  await put(`campaigns/${CID}`, { name: 'The Verify Job', description: 'U-VERIFY-BUILDER', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-UVBA', memberUids: [DM, CORA, KAEL], sharedMonsterPackIds: [], sharedMapIds: [], createdAt: new Date(), updatedAt: new Date(), settings });
  await put(`campaigns/${CID}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${CID}/members/${CORA}`, { role: 'co-dm', username: 'Cora', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${CID}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  // Kael's character: a stamp from 0.8.300 (outdated at 0.8.353) with every number Party Readiness reads.
  await put('characters/kaelChar', {
    ownerUid: KAEL, name: 'Kael Stormborn', visibility: 'campaign', campaignIds: [CID], createdAt: new Date(), updatedAt: new Date(),
    level: 1, raceName: 'Human', className: 'Fighter',
    cachedStats: { stampVersion: '0.8.300', maxHp: 29, surgesPerDay: 11, surgeValue: 7, initiative: 1, speed: 6, defenses: { ac: 17, fortitude: 15, reflex: 11, will: 11 }, passivePerception: 11, passiveInsight: 11 },
    payload: {
      version: 3, level: 1, raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3', characterName: 'Kael Stormborn',
      baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 10 },
      resolvedChoices: { 'Race Ability Bonus:ID_FMP_RACE_7': 'Strength' }, trainedSkills: ['Athletics', 'Endurance', 'Intimidate'], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
    },
  });
  await put(`homebrewPacks/${PACK}`, {
    ownerUid: DM, ownerUsername: 'Dana', name: 'Verify Vault', description: 'Loot', visibility: 'private', sharedWith: [CORA, KAEL],
    tags: [], categories: ['item', 'monster'], entryCount: 3, hiddenEntryCount: 2, subscriberCount: 0, createdAt: new Date(), updatedAt: new Date(),
  });
  const ENTRY = { level: 5, tier: 'heroic', keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null, className: null, displayText: null, rarity: 'Rare', itemSlot: null, goldCost: 1000, shortDescription: null, printPrereqs: null, flavor: null, description: '', rulesText: null, createdAt: new Date(), updatedAt: new Date() };
  await put(`homebrewPacks/${PACK}/entries/secret`, { ...ENTRY, name: 'Blade of Secrets', category: 'item', magicItemType: 'Wondrous Item', fields: { Property: 'You gain a +2 item bonus to Stealth checks.' }, visibility: 'dm', visibilityChoice: 'dm' });
  await put(`homebrewPacks/${PACK}/entries/charm`, { ...ENTRY, name: 'Plain Charm', category: 'item', magicItemType: 'Wondrous Item', fields: {}, visibility: 'players', visibilityChoice: null });
  await put(`homebrewPacks/${PACK}/entries/lich`, { ...ENTRY, name: 'Vault Lich', category: 'monster', magicItemType: null, rarity: null, goldCost: null, fields: {}, visibility: 'dm', visibilityChoice: 'dm' });
  // The join campaign: reveals the hidden item by entry id; Pip has a malformed reader document in the way.
  await put(`campaigns/${JOIN}`, { name: 'The Join Test', description: 'V-PERM-C', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-UVBJ', memberUids: [DM], sharedMonsterPackIds: [], sharedMapIds: [], createdAt: new Date(), updatedAt: new Date(), settings: { ...settings, revealHomebrew: { entryIds: [`homebrew:${PACK}:secret`] } } });
  await put(`campaigns/${JOIN}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put('inviteCodes/H4E-UVBJ', { campaignId: JOIN, createdAt: new Date() });

  startApi();
  await waitHttp(`${API}/api/health`).catch(async () => waitHttp(`${API}/`));
  log('api up');
  startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');
  browser = await chromium.launch({ channel: 'chromium', headless: true });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email, viewport = { width: 1280, height: 860 }) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript((done) => { try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); } catch { /* ignore */ } }, TUTORIALS);
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    const page = await context.newPage();
    page.on('dialog', d => d.accept());
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', url: page.url(), text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => { if (m.type() === 'error') errors.push({ label, kind: 'console', url: page.url(), text: m.text().slice(0, 400) }); });
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await page.waitForFunction(async () => { const fb = await import('/src/firebase.ts'); return !!fb.useFirebaseAuth().currentUser.value; }, null, { timeout: 60_000 });
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  const charDoc = () => get('characters/kaelChar');
  const rowsOf = (c) => (c?.payload?.selectedEquipment ?? []);

  const dm = await seat('dana', who.dana.email);
  const cora = await seat('cora', who.cora.email);
  const kaelA = await seat('kael-A', who.kael.email);

  // ── 1. B-RULES4: the foreign-viewer advisory, positive ───────────────────────────────
  await step('B-RULES4: Dana (DM) opens Kael\'s sheet (stamp 0.8.300): the read-only note "Saved before the current rules…"', async () => {
    await dm.goto(`${BASE}/sheet?load=kaelChar`, { waitUntil: 'domcontentloaded' });
    const n = dm.locator('[data-testid=foreign-stamp-note]');
    await n.waitFor({ timeout: 90_000 });
    const t = (await n.innerText()).trim();
    await shot(dm, '01-dana-foreign-sheet');
    if (!/^Saved before the current rules/.test(t)) throw new Error(`note reads "${t}"`);
    return t;
  });
  await step('B-RULES4: Dana\'s campaign page — Party Readiness marks Kael ⓘ with the note and counts it', async () => {
    await dm.goto(`${BASE}/campaign/${CID}`, { waitUntil: 'domcontentloaded' });
    // Party Readiness sits on the Overview tab, below the party.
    const i = dm.locator('[data-testid=stamp-note]').first();
    await i.waitFor({ timeout: 45_000 }).catch(async (e) => {
      await dm.locator('.readiness').first().scrollIntoViewIfNeeded().catch(() => {});
      await shot(dm, '02a-dana-campaign-no-note');
      const rows = await dm.evaluate(async () => {
        const found = [];
        const walk = (vn) => { if (!vn) return; if (vn.component) { const c = vn.component; if (c.type?.__name === 'PartyReadiness') found.push(c); walk(c.subTree); } if (Array.isArray(vn.children)) vn.children.forEach(x => x && typeof x === 'object' && walk(x)); if (vn.suspense) walk(vn.suspense.activeBranch); };
        walk(document.querySelector('#app').__vue_app__._instance.subTree);
        const pc = found[0]?.props?.partyChars ?? [];
        const sv = await import('/src/utils/stampVersion.ts');
        const fb = await import('/src/firebase.ts');
        return { n: found.length, me: fb.useFirebaseAuth().currentUser.value?.uid ?? null, current: sv.currentStampVersion(), rows: pc.map(c => ({ owner: c.ownerUid, note: c.stampNote ?? null, v: c.cachedStats?.stampVersion ?? null, keys: Object.keys(c.cachedStats ?? {}).slice(0, 12) })) };
      }).catch(err => String(err));
      throw new Error(`${String(e.message).slice(0, 80)} — readiness rows: ${JSON.stringify(rows)}`);
    });
    const title = await i.getAttribute('title');
    const foot = (await dm.locator('text=saved before the current rules').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    await shot(dm, '02-dana-party-readiness');
    if (!/Saved before the current rules/.test(title ?? '')) throw new Error(`title "${title}"`);
    return `ⓘ title "${title}" | footer "${foot.slice(0, 120)}"`;
  });

  await step('B-RULES4: the owner sees no note on his own sheet (his visit refreshes the stamp, so this runs after the DM-side checks)', async () => {
    await kaelA.goto(`${BASE}/sheet?load=kaelChar`, { waitUntil: 'domcontentloaded' });
    await kaelA.locator('text=Kael Stormborn').first().waitFor({ timeout: 90_000 });
    await pause(4000);
    const n = await kaelA.locator('[data-testid=foreign-stamp-note]').count();
    if (n) throw new Error('the owner got the foreign note');
    const v = await until(async () => { const d = await charDoc(); return d?.cachedStats?.stampVersion !== '0.8.300' ? d.cachedStats.stampVersion : null; }, 30_000, 1000);
    return `owner: 0 notes; his stamp after the visit: ${v ?? 'still 0.8.300'}`;
  });
  // ── 2. H-GIFT2: the co-DM's view ─────────────────────────────────────────────────────
  await step('H-GIFT2: Dana\'s campaign page writes Cora\'s (co-DM) reader document: all hidden entries', async () => {
    const g = await until(async () => { const d = await get(`homebrewPacks/${PACK}/hiddenReaders/${CORA}`); return d?.all === true ? d : null; }, 60_000, 1000);
    if (!g) throw new Error(`Cora's reader doc: ${JSON.stringify(await get(`homebrewPacks/${PACK}/hiddenReaders/${CORA}`))}`);
    const k = await get(`homebrewPacks/${PACK}/hiddenReaders/${KAEL}`);
    if (k?.all === true || (k?.entryIds ?? []).length) throw new Error(`Kael got a grant: ${JSON.stringify(k)}`);
    return `Cora ${JSON.stringify({ all: g.all, campaignIds: g.campaignIds })}; Kael ${JSON.stringify(k)}`;
  });
  await step('H-GIFT2: Cora\'s pack page lists the DM-only item and monster (3 entries); Kael\'s lists the charm only', async () => {
    await cora.goto(`${BASE}/pack/${PACK}`, { waitUntil: 'domcontentloaded' });
    await cora.locator('.entry-card', { hasText: 'Plain Charm' }).waitFor({ timeout: 60_000 });
    await until(async () => (await cora.locator('.entry-card', { hasText: 'Blade of Secrets' }).count()) > 0, 20_000);
    const coraNames = await cora.locator('.entry-card').allInnerTexts();
    await shot(cora, '03-cora-pack-page');
    await kaelA.goto(`${BASE}/pack/${PACK}`, { waitUntil: 'domcontentloaded' });
    await kaelA.locator('.entry-card', { hasText: 'Plain Charm' }).waitFor({ timeout: 60_000 });
    await pause(2000);
    const kaelNames = await kaelA.locator('.entry-card').allInnerTexts();
    const has = (arr, n) => arr.some(t => t.includes(n));
    if (!has(coraNames, 'Blade of Secrets') || !has(coraNames, 'Vault Lich') || !has(coraNames, 'Plain Charm')) throw new Error(`Cora sees ${coraNames.length}: ${coraNames.map(t => t.split('\n')[0]).join(', ')}`);
    if (has(kaelNames, 'Blade of Secrets') || has(kaelNames, 'Vault Lich')) throw new Error(`Kael sees ${kaelNames.map(t => t.split('\n')[0]).join(', ')}`);
    return `Cora ${coraNames.length} cards, Kael ${kaelNames.length}`;
  });

  // ── 3. H-GIFT2: the live two-tab race ────────────────────────────────────────────────
  let giftId = null;
  await step('H-GIFT2 race: Dana gives "Plain Charm" to Kael Stormborn from the campaign page', async () => {
    await dm.goto(`${BASE}/campaign/${CID}`, { waitUntil: 'domcontentloaded' });
    await dm.locator('[data-testid="gift-open"]').click({ timeout: 60_000 });
    await dm.locator('[data-testid="gift-character"]').selectOption('kaelChar');
    const opt = dm.locator('.item-row', { hasText: 'Plain Charm' });
    await opt.waitFor({ timeout: 30_000 });
    await opt.click();
    await dm.locator('[data-testid="gift-give"]').click();
    const g = await until(async () => (await list(`campaigns/${CID}/gifts`)).find(x => x.itemName === 'Plain Charm'));
    if (!g) throw new Error('no gift document');
    giftId = g.id;
    return giftId;
  });
  const kaelB = await seat('kael-B', who.kael.email);
  await step('H-GIFT2 race: tab B holds the builder on Kael Stormborn; tab A accepts; tab B\'s next save keeps the gift row', async () => {
    await kaelB.goto(`${BASE}/builder?char=kaelChar`, { waitUntil: 'domcontentloaded' });
    await kaelB.waitForFunction(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3')?.charId === 'kaelChar', null, { timeout: 90_000 });
    await pause(4000);
    const before = await kaelB.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3').selectedEquipmentList.length);
    await kaelA.goto(`${BASE}/campaign/${CID}`, { waitUntil: 'domcontentloaded' });
    await kaelA.locator('[data-testid="gift-accept"]').first().click({ timeout: 60_000 });
    const accepted = await until(async () => { const d = await charDoc(); return rowsOf(d).some(r => r.giftId === giftId) ? d : null; }, 90_000, 1000);
    if (!accepted) throw new Error('tab A\'s accept did not land the row');
    // Tab B: the inbox sees the offer flip to accepted and re-applies into its store; then the player saves there.
    const inB = await until(async () => kaelB.evaluate((gid) => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3').selectedEquipmentList.some(r => r.giftId === gid), giftId), 30_000, 500);
    const toast = await kaelB.locator('.toast-item', { hasText: /Put back|Plain Charm/ }).first().innerText().catch(() => null);
    await kaelB.evaluate(async () => { const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3'); s.characterName = 'Kael Stormborn'; await s.save(); });
    await pause(3000);
    const after = await charDoc();
    await shot(kaelB, '04-kael-tabB-after-save');
    const kept = rowsOf(after).some(r => r.giftId === giftId) && (after.payload.giftsApplied ?? []).includes(giftId);
    if (!kept) throw new Error(`tab B's save dropped the gift (store had it: ${!!inB}; rows ${JSON.stringify(rowsOf(after).map(r => r.name))})`);
    return `store rows before ${before}; tab B store got it live: ${!!inB}; toast "${(toast ?? '').replace(/\s+/g, ' ').slice(0, 100)}"; after B's save the doc keeps the row + ledger`;
  });

  // ── 4. V-PERM-C: the join route against the live local API ───────────────────────────
  const join = async (tok) => {
    const r = await fetch(`${API}/api/campaigns/join`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: JSON.stringify({ inviteCode: 'H4E-UVBJ' }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  await step('V-PERM-C: Quinn joins a campaign that reveals a hidden entry — 200, his reader document carries it, no DM notice', async () => {
    const r = await join(who.quinn.token);
    if (r.status !== 200) throw new Error(`join ${r.status} ${JSON.stringify(r.body)}`);
    const g = await get(`homebrewPacks/${PACK}/hiddenReaders/${who.quinn.uid}`);
    if (!(g?.entryIds ?? []).includes('secret')) throw new Error(`reader doc ${JSON.stringify(g)}`);
    const n = await get(`users/${DM}/notifications/join-grant-failed-${JOIN}`);
    if (n) throw new Error('a notice on a successful grant');
    return `reader doc ${JSON.stringify({ all: g.all, entryIds: g.entryIds })}`;
  });
  await step('V-PERM-C: Pip joins with a malformed reader document in the way — the join succeeds, the DM gets one notice (kind error)', async () => {
    // The fault: a reader document the rules would never let a client write (entryIds a number), put in Pip's way by
    // the admin path just before he joins, and removed right after (the DM's own client sync reads these too).
    await put(`homebrewPacks/${PACK}/hiddenReaders/${who.pip.uid}`, { all: false, entryIds: 5, campaignIds: [] });
    const r = await join(who.pip.token);
    await fetch(`${FS}/homebrewPacks/${PACK}/hiddenReaders/${who.pip.uid}`, { method: 'DELETE', headers: OWNER });
    if (r.status !== 200) throw new Error(`join ${r.status} ${JSON.stringify(r.body)}`);
    const camp = await get(`campaigns/${JOIN}`);
    if (!(camp.memberUids ?? []).includes(who.pip.uid)) throw new Error('Pip is not a member');
    const n = await until(async () => get(`users/${DM}/notifications/join-grant-failed-${JOIN}`), 10_000);
    if (!n) throw new Error('no notice');
    if (n.kind !== 'error' || !/Hidden homebrew not opened to a new player in The Join Test/.test(n.title)) throw new Error(`notice ${JSON.stringify(n)}`);
    // A second failing join (the same player again is "already a member"; re-run the failing grant with another joiner).
    const again = await join(who.pip.token);
    const all = (await list(`users/${DM}/notifications`)).filter(x => x.id.startsWith('join-grant-failed-'));
    return `notice "${n.title}" / ${n.kind}; second call ${again.status} ${JSON.stringify(again.body)}; join-grant notices: ${all.length}`;
  });
  await step('V-PERM-C: the notice shows in Dana\'s notification bell', async () => {
    await dm.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await dm.locator('.notif-bell').click({ timeout: 60_000 });
    const item = dm.locator('.notif-item', { hasText: 'Hidden homebrew not opened' }).first();
    await item.waitFor({ timeout: 30_000 });
    await shot(dm, '05-dana-bell-notice');
    return (await item.innerText()).replace(/\s+/g, ' ').slice(0, 200);
  });
} catch (e) {
  results.push({ name: 'setup', ok: false, error: String(e?.message ?? e).slice(0, 500) });
  log('SETUP FAIL', String(e?.message ?? e).slice(0, 500));
} finally {
  await browser?.close().catch(() => {});
  for (const c of children) killTree(c);
}
const noisy = (t) => /favicon|Failed to load resource|ERR_CONNECTION_REFUSED|504 \(Outdated Optimize Dep\)|net::ERR_ABORTED/i.test(t);
const realErrors = errors.filter(e => !noisy(e.text));
writeFileSync(`${OUT}/results.json`, JSON.stringify({ results, errors: realErrors, allErrors: errors.length }, null, 2));
for (const e of realErrors.slice(0, 15)) log(`  ${e.label} ${e.kind}: ${e.text.slice(0, 200)}`);
const pass = results.filter(r => r.ok).length;
log(`${pass}/${results.length} steps passed · console/page errors ${realErrors.length}`);
process.exit(pass === results.length ? 0 : 1);
