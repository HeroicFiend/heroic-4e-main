/**
 * 0.8.351 (H-GIFT2, OWED-1105 item 36): the hidden-homebrew + gift loop, HEADLESS, end to end against the emulators.
 * Auth + Firestore emulators run the real firestore.rules; the dev client runs in its VITE_FIREBASE_EMULATORS mode and
 * the compendium goes through the dev proxy to the production API (read-only). Accounts are made in the auth emulator
 * with a random password — no real login, no production data written.
 *
 * Run it (boots its own emulators on the client's emulator ports, starts the dev client, cleans up):
 *   node scripts/check-gift-browser.mjs
 * Screenshots + results.json + errors.json go to GIFT_BROWSER_OUT (default .local/probe-out/gift-browser).
 * The client's emulator ports are fixed (8080 / 9099), so this cannot run beside another emulator check.
 *
 * Cast: Dana (DM, owns the private pack "Vault", attached to the campaign) · Kael (player, owns "Kael Stormborn").
 * The loop: Dana hides an item from the pack page (the 🔒 toggle) → the rules refuse it to Kael (get, list, his
 * browser's pack page and deep link) → Dana gives it from the campaign page → Kael accepts → the character carries it
 * (row, ledger, version stamp, cachedStats) → Kael's sheet shows it → it STILL reads as hidden to Kael → a stale tab's
 * save drops it and the builder puts it back → the table's item browser: Dana gives a compendium item, Kael adds a
 * find → a reveal from Dana's campaign opens the pack to Kael through his reader document.
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.GIFT_BROWSER_OUT || '.local/probe-out/gift-browser';

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9099 },
    firestore: { host: '127.0.0.1', port: 8080 },
    hub: { host: '127.0.0.1', port: 4441 },
    logging: { host: '127.0.0.1', port: 4541 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.giftbrowser.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // Only THIS checkout's emulator JVMs (their --rules path names it): another worktree's probe shares the project id
  // and the ports, and killing its JVMs kills its run (the pattern of scripts/check-table-engine-dm-1105.mjs).
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  // One emulator suite at a time on this machine: wait for another worktree's run to finish rather than fight it.
  const busy = () => process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8080,9099,4441,4541,5198 }).Count + @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('emulator ports are in use by another run — waiting');
    if (i > 360) { console.error('emulator ports stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore --project ${PROJECT} --config ${tmp} "node scripts/check-gift-browser.mjs"`,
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
const BASE = 'http://127.0.0.1:5198';
mkdirSync(OUT, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[+${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s]`, ...a);
const results = [];
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); log('ok  ', name); }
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
async function patch(path, data, mask = Object.keys(data)) {
  const q = mask.map(m => `updateMask.fieldPaths=${encodeURIComponent(m)}`).join('&');
  const r = await fetch(`${FS}/${path}?${q}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...OWNER }, body: JSON.stringify({ fields: fields(data) }) });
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
/** A read as a signed-in user (their emulator id token) — the rules decide. */
async function getAsUser(token, path) {
  const r = await fetch(`${FS}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return r.status;
}
async function listAsUser(token, parent, collectionId, filter) {
  const structuredQuery = { from: [{ collectionId }], limit: 100 };
  if (filter) structuredQuery.where = { fieldFilter: { field: { fieldPath: filter[0] }, op: filter[1], value: enc(filter[2]) } };
  const r = await fetch(`${FS}/${parent}:runQuery`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery }) });
  const body = await r.json().catch(() => null);
  return { status: r.status, ids: Array.isArray(body) ? body.filter(x => x.document).map(x => x.document.name.split('/').pop()) : [] };
}
async function until(fn, ms = 20_000, every = 400) {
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
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.localId) throw new Error(`signUp ${email}: ${JSON.stringify(j)}`);
  return { uid: j.localId, token: j.idToken };
}
function startVite() {
  const child = spawn('npx', ['vite', '--port', '5198', '--strictPort', '--host', '127.0.0.1'], {
    cwd: 'packages/client', shell: true,
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-gift-browser' }) },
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

const password = randomBytes(12).toString('hex');
const cid = 'giftCamp';
const PACK = 'pkVault';
let vite;
let browser;
const errors = [];
try {
  const dana = await signUp('dana.gift@example.test', password);
  const kael = await signUp('kael.gift@example.test', password);
  const DM = dana.uid;
  const KAEL = kael.uid;
  log('uids', { DM, KAEL });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.gift@example.test'], [KAEL, 'Kael', 'kael.gift@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: true, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'The Vault Job', description: 'H-GIFT2 loop', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-GIFT',
    memberUids: [DM, KAEL], sharedMonsterPackIds: [], sharedMapIds: [], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: false, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [PACK], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  await put('characters/kaelChar', {
    ownerUid: KAEL, name: 'Kael Stormborn', visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    level: 1, raceName: 'Human', className: 'Fighter',
    payload: {
      version: 3, level: 1, raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3', characterName: 'Kael Stormborn',
      baseAbilities: { Str: 16, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 10 },
      resolvedChoices: {}, trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: {},
    },
  });
  // The DM's private pack, attached to the campaign (Kael is on sharedWith, as attaching does). Entries are stamped as
  // the backfill leaves them: the item and the charm for players, the lich DM only (a monster — any kind can hide).
  await put(`homebrewPacks/${PACK}`, {
    ownerUid: DM, ownerUsername: 'Dana', name: 'Vault', description: 'Loot', visibility: 'private', sharedWith: [KAEL],
    tags: [], categories: ['item', 'monster'], entryCount: 3, hiddenEntryCount: 1, subscriberCount: 0, createdAt: new Date(), updatedAt: new Date(),
  });
  const ENTRY = {
    level: 5, tier: 'heroic', keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null, className: null,
    displayText: null, rarity: 'Rare', itemSlot: null, goldCost: 1000, shortDescription: null, printPrereqs: null, flavor: null,
    description: '', rulesText: null, createdAt: new Date(), updatedAt: new Date(),
  };
  await put(`homebrewPacks/${PACK}/entries/secret`, { ...ENTRY, name: 'Blade of Secrets', category: 'item', magicItemType: 'Wondrous Item', fields: { Property: 'You gain a +2 item bonus to Stealth checks.' }, visibility: 'players', visibilityChoice: null });
  await put(`homebrewPacks/${PACK}/entries/charm`, { ...ENTRY, name: 'Plain Charm', category: 'item', magicItemType: 'Wondrous Item', fields: {}, visibility: 'players', visibilityChoice: null });
  await put(`homebrewPacks/${PACK}/entries/lich`, { ...ENTRY, name: 'Vault Lich', category: 'monster', magicItemType: null, rarity: null, goldCost: null, fields: {}, visibility: 'dm', visibilityChoice: 'dm' });

  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');
  browser = await chromium.launch({ channel: 'chromium', headless: true });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await context.addInitScript((done) => { try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); } catch { /* ignore */ } }, TUTORIALS);
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    const page = await context.newPage();
    page.on('dialog', d => d.accept());
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', url: page.url(), text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => {
      if (m.type() === 'error') errors.push({ label, kind: 'console', url: page.url(), text: m.text().slice(0, 400) });
      else if (m.type() === 'warning' && /^\[(gifts|items|homebrew)\]/.test(m.text())) log(`  ${label} warn:`, m.text().slice(0, 700));
    });
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await page.waitForFunction(async () => { const fb = await import('/src/firebase.ts'); return !!fb.useFirebaseAuth().currentUser.value; }, null, { timeout: 60_000 });
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  const charDoc = () => get('characters/kaelChar');
  const rowsOf = (c) => (c?.payload?.selectedEquipment ?? []);

  const dm = await seat('dm', 'dana.gift@example.test');
  const pl = await seat('kael', 'kael.gift@example.test');

  // ── A. The DM hides the item from the pack page ───────────────────────────────────────
  await step('the DM hides "Blade of Secrets" with the pack page’s 🔒 toggle; the entry stores visibility dm', async () => {
    await dm.goto(`${BASE}/homebrew/${PACK}`, { waitUntil: 'domcontentloaded' });
    const row = dm.locator('.entry-row', { hasText: 'Blade of Secrets' });
    await row.waitFor({ timeout: 60_000 });
    await row.locator('[data-testid="entry-hide-toggle"]').click();
    const e = await until(async () => { const d = await get(`homebrewPacks/${PACK}/entries/secret`); return d?.visibility === 'dm' ? d : null; });
    if (!e) throw new Error('the entry did not become dm');
    if (e.visibilityChoice !== 'dm') throw new Error(`visibilityChoice=${e.visibilityChoice}`);
    const p = await until(async () => { const d = await get(`homebrewPacks/${PACK}`); return d?.hiddenEntryCount === 2 ? d : null; });
    if (!p) throw new Error(`hiddenEntryCount=${(await get(`homebrewPacks/${PACK}`))?.hiddenEntryCount}`);
    await row.locator('text=DM only').first().waitFor({ timeout: 10_000 });
    await shot(dm, '01-dm-pack-hidden');
  });

  // ── B. The rules refuse it to the player ──────────────────────────────────────────────
  await step('the rules: Kael cannot get the hidden item or the hidden monster; his list must filter and returns only the charm', async () => {
    const s1 = await getAsUser(kael.token, `homebrewPacks/${PACK}/entries/secret`);
    const s2 = await getAsUser(kael.token, `homebrewPacks/${PACK}/entries/lich`);
    const s3 = await getAsUser(kael.token, `homebrewPacks/${PACK}/entries/charm`);
    if (s1 !== 403 || s2 !== 403 || s3 !== 200) throw new Error(`get secret=${s1} lich=${s2} charm=${s3}`);
    const all = await listAsUser(kael.token, `homebrewPacks/${PACK}`, 'entries');
    if (all.status !== 403) throw new Error(`unfiltered list=${all.status}`);
    const players = await listAsUser(kael.token, `homebrewPacks/${PACK}`, 'entries', ['visibility', 'EQUAL', 'players']);
    if (players.status !== 200 || players.ids.join() !== 'charm') throw new Error(`players list=${players.status} ${players.ids}`);
  });

  await step('Kael’s browser: the pack page lists the charm only (count 1), listHomebrewEntries skips both, the deep link reads not found', async () => {
    await pl.goto(`${BASE}/pack/${PACK}`, { waitUntil: 'domcontentloaded' });
    await pl.locator('.entry-card', { hasText: 'Plain Charm' }).waitFor({ timeout: 60_000 });
    if (await pl.locator('.entry-card', { hasText: 'Blade of Secrets' }).count()) throw new Error('the hidden item is listed');
    if (await pl.locator('.entry-card', { hasText: 'Vault Lich' }).count()) throw new Error('the hidden monster is listed');
    const count = (await pl.locator('[data-testid="pack-entry-count"]').innerText()).trim();
    if (!/^1 entry/.test(count)) throw new Error(`count reads "${count}"`);
    await shot(pl, '02-kael-pack-page');
    const names = await pl.evaluate(async (pack) => {
      const m = await import('/src/firebaseHomebrew.ts');
      return (await m.listHomebrewEntries(pack)).map(e => e.name);
    }, PACK);
    if (names.join() !== 'Plain Charm') throw new Error(`listHomebrewEntries → ${names}`);
    await pl.goto(`${BASE}/homebrew/${PACK}/entry/secret`, { waitUntil: 'domcontentloaded' });
    await pl.locator('text=Entry not found').waitFor({ timeout: 30_000 });
  });

  // ── C. The DM gives it ────────────────────────────────────────────────────────────────
  let giftId = null;
  await step('the DM gives the hidden item to Kael Stormborn from the campaign page', async () => {
    await dm.goto(`${BASE}/campaign/${cid}`, { waitUntil: 'domcontentloaded' });
    await dm.locator('[data-testid="gift-open"]').click({ timeout: 60_000 });
    await dm.locator('[data-testid="gift-character"]').selectOption('kaelChar');
    const opt = dm.locator('.item-row', { hasText: 'Blade of Secrets' });
    await opt.waitFor({ timeout: 30_000 });
    if (!(await opt.locator('.dm-only').count())) throw new Error('no DM only chip on the hidden item');
    await opt.click();
    await dm.locator('[data-testid="gift-give"]').click();
    const g = await until(async () => (await list(`campaigns/${cid}/gifts`)).find(x => x.itemName === 'Blade of Secrets'));
    if (!g) throw new Error('no gift document');
    giftId = g.id;
    if (g.status !== 'offered' || g.toUid !== KAEL || !(g.itemSnapshot?.entries?.length)) throw new Error(`gift=${JSON.stringify({ s: g.status, to: g.toUid, n: g.itemSnapshot?.entries?.length })}`);
    await shot(dm, '03-dm-gift-sent');
  });

  // ── D. The player accepts ─────────────────────────────────────────────────────────────
  await step('Kael accepts on the campaign page: the row, the ledger, the version stamp and cachedStats land on the character', async () => {
    await pl.goto(`${BASE}/campaign/${cid}`, { waitUntil: 'domcontentloaded' });
    await pl.locator('[data-testid="gift-accept"]').first().click({ timeout: 60_000 });
    const c = await until(async () => { const d = await charDoc(); return d?.acceptedGifts?.[giftId] ? d : null; }, 90_000);
    if (!c) throw new Error('no acceptedGifts stamp');
    const row = rowsOf(c).find(r => r.giftId === giftId);
    if (!row || row.acquiredFree !== true || row.equippedSlot) throw new Error(`row=${JSON.stringify(row)}`);
    if (!(c.payload.giftsApplied ?? []).includes(giftId)) throw new Error('no ledger entry');
    if (!(c.payload.homebrewSnapshot?.entries ?? []).some(e => e.internalId === `homebrew:${PACK}:secret`)) throw new Error('no snapshot entry');
    const g = await until(async () => { const x = await get(`campaigns/${cid}/gifts/${giftId}`); return x?.status === 'accepted' ? x : null; });
    if (!g) throw new Error('the gift did not flip to accepted');
    log(c.cachedStats ? `cachedStats written (defenses ${JSON.stringify(c.cachedStats.defenses ?? null)})` : 'cachedStats NOT written (headless derivation did not resolve)');
    if (!c.cachedStats) throw new Error('cachedStats were not refreshed by the accept');
    await shot(pl, '04-kael-accepted');
  });

  await step('Kael’s sheet shows the gifted item', async () => {
    await pl.goto(`${BASE}/sheet?load=kaelChar`, { waitUntil: 'domcontentloaded' });
    await pl.locator('text=Blade of Secrets').first().waitFor({ timeout: 90_000 });
    await shot(pl, '05-kael-sheet');
  });

  await step('after the accept the item is STILL hidden from Kael: rules refuse it, his browser lists the charm only', async () => {
    const s = await getAsUser(kael.token, `homebrewPacks/${PACK}/entries/secret`);
    if (s !== 403) throw new Error(`get secret=${s}`);
    const names = await pl.evaluate(async (pack) => {
      const m = await import('/src/firebaseHomebrew.ts');
      m.forgetEntryReadPlans();
      return (await m.listHomebrewEntries(pack)).map(e => e.name);
    }, PACK);
    if (names.join() !== 'Plain Charm') throw new Error(`listHomebrewEntries → ${names}`);
  });

  // ── E. A stale tab drops it; the builder puts it back ─────────────────────────────────
  await step('a stale tab’s save drops the row; opening the builder puts it back and saves', async () => {
    const c = await charDoc();
    const stalePayload = { ...c.payload, selectedEquipment: rowsOf(c).filter(r => r.giftId !== giftId), giftsApplied: [] };
    await patch('characters/kaelChar', { payload: stalePayload });
    const dropped = await charDoc();
    if (rowsOf(dropped).some(r => r.giftId === giftId)) throw new Error('the simulated stale save did not drop the row');
    await pl.goto(`${BASE}/builder?char=kaelChar`, { waitUntil: 'domcontentloaded' });
    const back = await until(async () => { const d = await charDoc(); return rowsOf(d).some(r => r.giftId === giftId) && (d.payload.giftsApplied ?? []).includes(giftId) ? d : null; }, 120_000, 1000);
    if (!back) throw new Error('the builder did not put the gift back');
    await pl.locator('.toast-item', { hasText: 'Put back' }).first().waitFor({ timeout: 20_000 }).catch(() => log('  (no "Put back" toast seen — the write landed)'));
    await shot(pl, '06-kael-builder-reapplied');
  });

  // ── F. The table's item browser ───────────────────────────────────────────────────────
  let compGiftId = null;
  await step('the table: the DM opens 🎒, finds a compendium item and gives it to Kael Stormborn', async () => {
    await dm.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await dm.locator('[data-testid="vtt-item-browser"]').click({ timeout: 120_000 });
    const drawer = dm.locator('[data-testid="table-item-browser"]');
    await drawer.waitFor({ timeout: 30_000 });
    await drawer.locator('input.search-input').fill('Potion of Healing');
    const row = drawer.locator('.picker-item', { hasText: 'Potion of Healing' }).first();
    await row.waitFor({ timeout: 60_000 });
    await row.locator('.picker-add-btn').click();
    await drawer.locator('[data-testid="table-item-target"]').selectOption('kaelChar');
    await drawer.locator('[data-testid="table-item-act"]').click();
    const g = await until(async () => (await list(`campaigns/${cid}/gifts`)).find(x => /Potion of Healing/.test(x.itemName ?? '') && x.status === 'offered'), 30_000);
    if (!g) throw new Error('no compendium gift');
    if (g.itemRef?.packId !== '' || !/^ID_/.test(g.itemRef?.rootId ?? '')) throw new Error(`itemRef=${JSON.stringify(g.itemRef)}`);
    compGiftId = g.id;
    await shot(dm, '07-dm-table-browser');
  });

  await step('Kael accepts the compendium gift; the row is the compendium item', async () => {
    await pl.goto(`${BASE}/campaign/${cid}`, { waitUntil: 'domcontentloaded' });
    await pl.locator('[data-testid="gift-accept"]').first().click({ timeout: 60_000 });
    const c = await until(async () => { const d = await charDoc(); return d?.acceptedGifts?.[compGiftId] ? d : null; }, 90_000);
    if (!c) throw new Error('not accepted');
    const row = rowsOf(c).find(r => r.giftId === compGiftId);
    if (!row || !/^ID_/.test(row.internalId ?? '')) throw new Error(`row=${JSON.stringify(row)}`);
  });

  await step('the table: Kael opens 🎒 and adds a find to his own character', async () => {
    await pl.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await pl.locator('[data-testid="vtt-item-browser"]').click({ timeout: 120_000 });
    const drawer = pl.locator('[data-testid="table-item-browser"]');
    await drawer.waitFor({ timeout: 30_000 });
    await drawer.locator('input.search-input').fill('Everburning Torch');
    const row = drawer.locator('.picker-item', { hasText: 'Everburning Torch' }).first();
    await row.waitFor({ timeout: 60_000 });
    await row.locator('.picker-add-btn').click();
    await drawer.locator('[data-testid="table-item-target"]').selectOption('kaelChar');
    await drawer.locator('[data-testid="table-item-act"]').click();
    const c = await until(async () => { const d = await charDoc(); return rowsOf(d).some(r => r.name === 'Everburning Torch' && String(r.giftId ?? '').startsWith('found-')) ? d : null; }, 90_000);
    if (!c) throw new Error('the find did not land');
    await shot(pl, '08-kael-table-find');
  });

  // ── G. A reveal opens it ──────────────────────────────────────────────────────────────
  await step('a reveal: the campaign reveals the pack, the DM’s campaign page writes Kael’s reader document, the rules let him read it', async () => {
    await patch(`campaigns/${cid}`, { settings: { ...(await get(`campaigns/${cid}`)).settings, revealHomebrew: { all: false, packIds: [PACK], entryIds: [] } } });
    await dm.goto(`${BASE}/campaign/${cid}`, { waitUntil: 'domcontentloaded' });
    const r = await until(() => get(`homebrewPacks/${PACK}/hiddenReaders/${KAEL}`), 60_000, 1000);
    if (!r || r.all !== true) throw new Error(`reader=${JSON.stringify(r)}`);
    const s = await getAsUser(kael.token, `homebrewPacks/${PACK}/entries/secret`);
    if (s !== 200) throw new Error(`get secret after reveal=${s}`);
    const names = await pl.evaluate(async (pack) => {
      const m = await import('/src/firebaseHomebrew.ts');
      m.forgetEntryReadPlans();
      return (await m.listHomebrewEntries(pack)).map(e => e.name).sort();
    }, PACK);
    if (names.join() !== 'Blade of Secrets,Plain Charm,Vault Lich') throw new Error(`listHomebrewEntries → ${names}`);
    // …and taking the reveal back removes the reader document.
    await patch(`campaigns/${cid}`, { settings: { ...(await get(`campaigns/${cid}`)).settings, revealHomebrew: { all: false, packIds: [], entryIds: [] } } });
    const gone = await until(async () => !(await get(`homebrewPacks/${PACK}/hiddenReaders/${KAEL}`)), 60_000, 1000);
    if (!gone) throw new Error('the reader document stayed after the reveal was taken back');
    if (await getAsUser(kael.token, `homebrewPacks/${PACK}/entries/secret`) !== 403) throw new Error('still readable');
  });

  writeFileSync(`${OUT}/errors.json`, JSON.stringify({ errors }, null, 2));
  log(`console/page errors: ${errors.length}`);
  for (const e of errors.slice(0, 60)) log('  ERR', e.label, e.kind, e.url.replace(BASE, ''), '|', e.text);
} catch (e) {
  log('HARNESS ERROR', e?.stack ?? e);
  results.push({ name: 'harness', ok: false, error: String(e?.message ?? e) });
} finally {
  writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
  try { await browser?.close(); } catch { /* closed */ }
  if (vite?.pid) { try { execSync(`taskkill /pid ${vite.pid} /T /F`, { stdio: 'ignore' }); } catch { /* gone */ } }
  const failed = results.filter(r => !r.ok).length;
  log(`${results.length - failed}/${results.length} steps passed · console/page errors ${errors.length}`);
  process.exit(failed ? 1 : 0);
}
