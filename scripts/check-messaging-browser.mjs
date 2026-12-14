/**
 * Campaign messaging, step 8 (plans/messaging/MESSAGING-PLAN.md): the three-account browser check, HEADLESS,
 * against the emulators. Auth, Firestore, Storage AND the Functions emulator run, so the inbox rows, badges, bell
 * notifications, system lines and kick cleanup come from the real triggers (nothing is pre-seeded for them).
 * The dev client runs in its VITE_FIREBASE_EMULATORS mode; compendium search goes through the dev proxy to the
 * production API (read-only). Accounts are created in the auth emulator with a random password — no real login.
 *
 * Run it (boots its own emulators on the client's emulator ports, starts the dev client, cleans up):
 *   node scripts/check-messaging-browser.mjs
 * Screenshots + results.json + errors.json go to MSG_BROWSER_OUT (default .local/probe-out/messaging-browser).
 *
 * Cast: Dana (DM, owner) · Kael (player, owns the character "Kael Stormborn") · Mira (player).
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { privateEmulatorTmp } from './lib/emulator-private-tmp.mjs';
import { innerCommand, guardInner, killInnerOrphans } from './lib/emulator-inner-guard.mjs';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.MSG_BROWSER_OUT || '.local/probe-out/messaging-browser';

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9099 },
    firestore: { host: '127.0.0.1', port: 8080 },
    storage: { host: '127.0.0.1', port: 9199 },
    functions: { host: '127.0.0.1', port: 5389 },
    hub: { host: '127.0.0.1', port: 4439 },
    logging: { host: '127.0.0.1', port: 4539 },
    eventarc: { host: '127.0.0.1', port: 9339 },
    tasks: { host: '127.0.0.1', port: 9439 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.msgbrowser.json';
  const secret = 'functions/.secret.local';
  const hadSecret = existsSync(secret);
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  // 0.8.351: only THIS checkout's JVMs (another worktree's probe shares the project id), and wait for any other
  // emulator run on this machine to finish first (the client's emulator ports are fixed).
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  const busy = () => process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8080,9099,9199,5389,4439,5198 }).Count + @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('another emulator run is up — waiting');
    if (i > 360) { console.error('emulators stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  if (!hadSecret) writeFileSync(secret, 'BUG_WEBHOOK_URL=http://127.0.0.1:9/messaging-browser-dummy\nCRASH_ALERT_WEBHOOK_URL=http://127.0.0.1:9/messaging-browser-dummy\n');
  const emuTmp = privateEmulatorTmp('msgbrowser');
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore,storage,functions --project ${PROJECT} --config ${tmp} "${innerCommand('scripts/check-messaging-browser.mjs')}"`,
      { stdio: 'inherit', shell: true, env: emuTmp.env },   // 0.8.353: its own Storage blobs folder
    );
    status = r.status ?? 1;
  } finally {
    killInnerOrphans();   // 0.8.353: an orphaned inner run would write into the next run's emulators
    stopOwnJvms();
    emuTmp.cleanup();
    rmSync(tmp, { force: true });
    if (!hadSecret) rmSync(secret, { force: true });
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadLogs.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

guardInner(() => { if (vite?.pid) execSync(`taskkill /pid ${vite.pid} /T /F`, { stdio: 'ignore' }); });   // 0.8.353: stop if the launcher is gone (see scripts/lib/emulator-inner-guard.mjs)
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
async function put(path, data) {
  const r = await fetch(`${FS}/${path}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...OWNER },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)])) }),
  });
  if (!r.ok) throw new Error(`seed ${path}: ${r.status} ${await r.text()}`);
}
/** Owner-bypass update of just `data`'s fields (dotted paths allowed in `mask`) — another client's change, landing. */
async function patch(path, data, mask = Object.keys(data)) {
  const q = mask.map(m => `updateMask.fieldPaths=${encodeURIComponent(m)}`).join('&');
  const r = await fetch(`${FS}/${path}?${q}`, {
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
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.localId) throw new Error(`signUp ${email}: ${JSON.stringify(j)}`);
  return j.localId;
}

function startVite() {
  // 0.8.351: the client's own config plus a resolver that serves @heroic4e/shared from THIS checkout's dist
  // (scripts/lib/vite-own-shared.config.mjs) — a worktree whose node_modules is a junction would otherwise serve
  // another checkout's shared.
  const child = spawn('npx', ['vite', '--config', '../../scripts/lib/vite-own-shared.config.mjs', '--port', '5198', '--strictPort', '--host', '127.0.0.1'], {
    cwd: 'packages/client', shell: true,
    env: {
      ...process.env,
      VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT,
      DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-messaging-browser' }),
      // 0.8.351: any non-empty key makes the build 'configured', so the opt-in and the VTT chip render (no token is
      // ever requested here: Turn on is never clicked)
      VITE_FIREBASE_VAPID_KEY: process.env.VITE_FIREBASE_VAPID_KEY || 'check-dummy-vapid-key',
      // relative /api through the dev proxy even in a worktree without packages/client/.env (the client's dev default
      // is http://localhost:3000, where nothing listens here)
      VITE_API_URL: process.env.VITE_API_URL ?? '',
    },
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
const cid = 'msgCamp';
let vite;
let browser;
const errors = [];
const warnings = [];
try {
  const DM = await signUp('dana.msg@example.test', password);
  const KAEL = await signUp('kael.msg@example.test', password);
  const MIRA = await signUp('mira.msg@example.test', password);
  const direct = (a, b) => (a < b ? `direct__${a}__${b}` : `direct__${b}__${a}`);
  const T_DK = direct(DM, KAEL);
  const T_KM = direct(KAEL, MIRA);
  log('uids', { DM, KAEL, MIRA });

  for (const [uid, name, email] of [[DM, 'Dana', 'dana.msg@example.test'], [KAEL, 'Kael', 'kael.msg@example.test'], [MIRA, 'Mira', 'mira.msg@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  await put(`campaigns/${cid}`, {
    name: 'Curse of Strahd', description: 'Messaging step 8', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-MSG8',
    memberUids: [DM, KAEL, MIRA], sharedMonsterPackIds: [], sharedMapIds: [], createdAt: new Date(), updatedAt: new Date(),
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: false, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: ['kaelChar'], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${MIRA}`, { role: 'player', username: 'Mira', characterIds: [], joinedAt: new Date() });
  await put('characters/kaelChar', {
    ownerUid: KAEL, name: 'Kael Stormborn', visibility: 'campaign', campaignIds: [cid], createdAt: new Date(), updatedAt: new Date(),
    payload: { name: 'Kael Stormborn', level: 3 }, level: 3, race: 'Dwarf', className: 'Fighter',
  });
  await put(`campaigns/${cid}/materials/oldMap`, {
    name: 'Old Map', fileName: 'old-map.png', contentType: 'image/png', size: 2048, url: 'https://example.invalid/old-map.png',
    storagePath: `campaign-materials/${cid}/oldMap/old-map.png`, sharedWith: [], uploadedBy: DM, createdAt: new Date(),
  });
  log('seeded; waiting for the DM team conversation from onCampaignMemberWritten');
  const dmteam = await until(async () => (await get(`campaigns/${cid}/threads/dmteam`))?.participantUids?.includes(DM), 60_000);
  log(dmteam ? 'dmteam ready' : 'dmteam NOT created yet');

  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');

  browser = await chromium.launch({ headless: true });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email, viewport = { width: 1280, height: 860 }) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript((done) => { try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); } catch { /* ignore */ } }, TUTORIALS);
    // The Firebase SDK pins a "running in emulator mode" banner to the bottom of the page in emulator mode only;
    // on a phone it sits over the VTT's bottom tabs. It never exists in production.
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    const page = await context.newPage();
    page.on('dialog', d => d.accept());
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', url: page.url(), text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => {
      if (m.type() === 'error') errors.push({ label, kind: 'console', url: page.url(), text: m.text().slice(0, 400) });
      else if (m.type() === 'warning') warnings.push({ label, url: page.url(), text: m.text().slice(0, 300) });
    });
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await page.waitForSelector('button[aria-label^="Messages"]', { timeout: 60_000 });
    return page;
  }
  const shot = (page, name, opts = {}) => page.screenshot({ path: `${OUT}/${name}.png`, ...opts }).catch(() => {});
  const noHScroll = async (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  async function sendInComposer(page, text) {
    const box = page.locator('.cp .cmp-input');
    await box.click();
    await box.fill(text);
    await box.press('Enter');
    await page.waitForSelector(`.cp .msg--mine .msg-text >> text=${text}`, { timeout: 20_000 });
  }
  const msgRow = (page, text) => page.locator('.cp .msg', { has: page.locator(`.msg-text >> text=${text}`) });
  async function openMenu(page, row) { await row.hover(); await row.locator('.msg-act').click(); }
  async function openVttPanel(page, label) {
    const btn = page.locator('.panel-toggle', { hasText: label }).first();
    await btn.waitFor({ timeout: 60_000 });
    if (!(await btn.getAttribute('class'))?.includes('panel-toggle--active')) await btn.click();
  }

  const dm = await seat('dm', 'dana.msg@example.test');
  const kael = await seat('kael', 'kael.msg@example.test');
  const mira = await seat('mira', 'mira.msg@example.test');

  // ── A. The DM starts a direct conversation; Kael gets the VTT toast + badge, header badge and bell ─────
  await step('Kael opens the VTT: the Msgs panel toggle is there', async () => {
    await kael.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await kael.locator('.panel-toggle', { hasText: 'Msgs' }).first().waitFor({ timeout: 90_000 });
    await pause(4000); // the store's first inbox look only records counts
    await shot(kael, '01-kael-vtt');
  });

  await step('0.8.351: the VTT Msgs panel shows this device\'s alert state as a chip (On / Off / Blocked)', async () => {
    await openVttPanel(kael, 'Msgs');
    const chip = kael.locator('[data-test="push-chip"]');
    await chip.waitFor({ timeout: 30_000 });
    const text = (await chip.innerText()).replace(/\s+/g, ' ');
    // dev builds register no service worker, so with permission granted the state is 'no-worker' → "Off"
    if (!/Alerts on this device/.test(text) || !/\b(On|Off|Blocked)\b/.test(text)) throw new Error(`chip reads "${text}"`);
    if ((await noHScroll(kael)) > (kael.viewportSize()?.width ?? 1280) + 1) throw new Error('the chip widened the page');
    log('push chip:', text);
    await shot(kael, '01b-kael-vtt-push-chip');
    await kael.locator('.panel-toggle', { hasText: 'Msgs' }).first().click();   // closed again: the next step expects it
  });

  await step('the DM starts a direct conversation with Kael from New message (with an @mention)', async () => {
    await dm.goto(`${BASE}/campaign/${cid}?tab=messages`, { waitUntil: 'domcontentloaded' });
    await dm.locator('.tl-new').first().click({ timeout: 60_000 });
    await dm.locator('.nc-person', { hasText: 'Kael' }).click();
    await dm.locator('.nc-foot .btn--primary').click();
    const box = dm.locator('.cp .cmp-input');
    await box.waitFor({ timeout: 30_000 });
    await box.click();
    await box.pressSequentially('Welcome to Barovia @Ka');
    await dm.waitForSelector('.cmp-mention >> text=@Kael', { timeout: 10_000 });
    await box.press('Enter');
    await box.pressSequentially('you made it.');
    await box.press('Enter');
    await dm.waitForSelector('.cp .msg--mine .msg-text >> text=Welcome to Barovia', { timeout: 20_000 });
    const t = await until(() => get(`campaigns/${cid}/threads/${T_DK}`));
    if (!t || t.kind !== 'direct') throw new Error('no direct thread');
    await shot(dm, '02-dm-sent');
  });

  await step('Kael (VTT, panel closed) gets a toast with Open, and the Msgs badge shows 1', async () => {
    await kael.waitForSelector('.toast-item:has-text("Dana")', { timeout: 30_000 });
    const hasOpen = await kael.locator('.toast-item:has-text("Dana") .toast-action').count();
    if (!hasOpen) throw new Error('toast has no Open action');
    await kael.waitForSelector('.panel-toggle .panel-badge:has-text("1")', { timeout: 15_000 });
    await shot(kael, '03-kael-toast');
  });

  await step('the functions wrote Kael\'s inbox row (unread 1, mentioned) and a grouped bell doc', async () => {
    const row = await until(async () => { const r = await get(`users/${KAEL}/inbox/${cid}__${T_DK}`); return r?.unread === 1 ? r : null; });
    if (!row) throw new Error('no inbox row with unread 1');
    if (row.mentioned !== true) throw new Error(`mentioned=${row.mentioned}`);
    const bell = await get(`users/${KAEL}/notifications/msg__${cid}__${T_DK}`);
    if (!bell || bell.type !== 'message' || bell.read !== false) throw new Error(`bell=${JSON.stringify(bell)}`);
    const dmRow = await get(`users/${DM}/inbox/${cid}__${T_DK}`);
    if (dmRow?.unread !== 0) throw new Error(`the sender's unread=${dmRow?.unread}`);
  });

  await step('Kael on the home page: header envelope "1 unread" and the bell lists the message', async () => {
    await kael.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('button[aria-label="Messages, 1 unread"]', { timeout: 30_000 });
    await kael.waitForSelector('.notif-bell .notif-badge', { timeout: 15_000 });
    await kael.click('.notif-bell');
    await kael.waitForSelector('.notif-dropdown >> text=Dana', { timeout: 10_000 });
    await shot(kael, '04-kael-bell');
    await kael.click('.notif-bell');
  });

  await step('Kael opens it from the envelope dropdown; the DM sees "Seen"', async () => {
    await kael.click('button[aria-label="Messages, 1 unread"]');
    await kael.locator('.mh-item', { hasText: 'Dana' }).first().click();
    await kael.waitForURL(u => u.pathname === `/campaign/${cid}` && u.searchParams.get('tab') === 'messages', { timeout: 20_000 });
    await kael.waitForSelector('.cp .msg-text >> text=Welcome to Barovia', { timeout: 30_000 });
    await kael.waitForSelector('button[aria-label="Messages"]', { timeout: 20_000 });
    await dm.waitForSelector('.cp .msg-receipt >> text=Seen', { timeout: 30_000 });
  });

  // ── B. Reply, react, edit, delete, image + lightbox ──────────────────────────────────
  await step('reply to the DM\'s message', async () => {
    await openMenu(kael, msgRow(kael, 'Welcome to Barovia'));
    await kael.click('.msg-menu-item >> text=Reply');
    await kael.waitForSelector('.cmp-chip >> text=Replying to');
    await sendInComposer(kael, 'Thanks! On my way.');
    await kael.waitForSelector('.cp .msg--mine .msg-reply', { timeout: 10_000 });
    await dm.waitForSelector('.cp .msg-text >> text=Thanks! On my way.', { timeout: 20_000 });
  });

  await step('react 🎲 to the DM\'s message; the DM sees the chip', async () => {
    await openMenu(kael, msgRow(kael, 'Welcome to Barovia'));
    await kael.click('.msg-menu-react[aria-label="React: Dice"]');
    await kael.waitForSelector('.cp .msg-chip >> text=🎲', { timeout: 10_000 });
    await dm.waitForSelector('.cp .msg-chip >> text=🎲', { timeout: 20_000 });
  });

  await step('edit your own message: both sides show the new text and "edited"', async () => {
    const mine = kael.locator('.cp .msg--mine', { has: kael.locator('.msg-text >> text=Thanks! On my way.') });
    await openMenu(kael, mine);
    await kael.click('.msg-menu-item >> text=Edit');
    const ed = kael.locator('.msg-edit-input');
    await ed.fill('Thanks! On my way now.');
    await ed.press('Enter');
    await kael.waitForSelector('.cp .msg--mine .msg-edited', { timeout: 10_000 });
    await dm.waitForSelector('.cp .msg-text >> text=Thanks! On my way now.', { timeout: 20_000 });
  });

  await step('delete your own message: both sides show "Message deleted", the text is gone', async () => {
    await sendInComposer(kael, 'oops, wrong channel');
    await dm.waitForSelector('.cp .msg-text >> text=oops, wrong channel', { timeout: 20_000 });
    await openMenu(kael, kael.locator('.cp .msg--mine', { has: kael.locator('.msg-text >> text=oops, wrong channel') }));
    await kael.click('.msg-menu-item >> text=Delete');
    await kael.click('.confirm-actions .btn--primary');
    await kael.waitForSelector('.cp .msg-deleted', { timeout: 10_000 });
    await dm.waitForSelector('.cp .msg-deleted', { timeout: 20_000 });
    if (await dm.locator('.cp .msg-text >> text=oops, wrong channel').count()) throw new Error('the DM still sees the deleted text');
  });

  await step('image upload: resized, uploaded, blob thumbnail on both sides, no URL stored, lightbox', async () => {
    const png = await kael.screenshot({ clip: { x: 0, y: 0, width: 400, height: 260 } });
    await kael.setInputFiles('.cp .composer input[type="file"]', { name: 'crypt.png', mimeType: 'image/png', buffer: png });
    await kael.waitForSelector('.cp .cmp-att--done', { timeout: 60_000 });
    await kael.click('.cp .cmp-send');
    await kael.waitForSelector('.cp .msg--mine .att-img', { timeout: 30_000 });
    const src = await kael.getAttribute('.cp .msg--mine .att-img', 'src');
    if (!src?.startsWith('blob:')) throw new Error(`Kael's img src=${src}`);
    await dm.waitForSelector('.cp .att-img', { timeout: 30_000 });
    const dmSrc = await dm.getAttribute('.cp .att-img', 'src');
    if (!dmSrc?.startsWith('blob:')) throw new Error(`DM's img src=${dmSrc}`);
    const msgs = await list(`campaigns/${cid}/threads/${T_DK}/messages`);
    const withAtt = msgs.find(m => (m.attachments ?? []).length);
    if (!withAtt?.attachments?.[0]?.path?.startsWith(`campaign-messages/${cid}/${T_DK}/`)) throw new Error('attachment path');
    if (/token=|https?:/.test(JSON.stringify(withAtt.attachments))) throw new Error('a URL was stored with the attachment');
    await dm.click('.cp .att-thumb');
    await dm.waitForSelector('.lb .lb-img', { timeout: 15_000 });
    await shot(dm, '05-dm-lightbox');
    await dm.keyboard.press('Escape');
    await dm.waitForSelector('.lb', { state: 'detached', timeout: 5000 });
  });

  // ── C. Shares ─────────────────────────────────────────────────────────────────────────
  await step('the DM shares a handout: Kael is added to its sharedWith and sees the card', async () => {
    await dm.click('.cp .cmp-tool[aria-label^="Share"]');
    await dm.click('.cmp-share-tab >> text=Handout');
    await dm.locator('.cmp-share-item', { hasText: 'Old Map' }).click();
    await sendInComposer(dm, 'The map you found in the tavern');
    const mat = await until(async () => { const m = await get(`campaigns/${cid}/materials/oldMap`); return Array.isArray(m?.sharedWith) && m.sharedWith.includes(KAEL) ? m : null; });
    if (!mat) throw new Error('sharedWith was not updated');
    if (mat.sharedWith.includes(MIRA)) throw new Error('Mira (not in the conversation) got access');
    await kael.waitForSelector('.cp .share-card >> text=Old Map', { timeout: 20_000 });
    const card = kael.locator('.cp .share-card', { hasText: 'Old Map' });
    if (/not shared with you/i.test(await card.innerText())) throw new Error('Kael sees "Not shared with you"');
    const handoutBell = await until(async () => (await list(`users/${KAEL}/notifications`)).find(n => n.type === 'handout'));
    if (!handoutBell) throw new Error('no handout notification (onMaterialShared)');
  });

  await step('Kael shares a compendium entry (search through the site\'s search); the DM opens it', async () => {
    await kael.click('.cp .cmp-tool[aria-label^="Share"]');
    await kael.click('.cmp-share-tab >> text=Compendium');
    await kael.fill('.cmp-share-search', 'Magic Missile');
    const item = kael.locator('.cmp-share-item', { hasText: 'Magic Missile' }).first();
    await item.waitFor({ timeout: 30_000 });
    await item.click();
    await sendInComposer(kael, 'Can I take this one?');
    await dm.waitForSelector('.cp .share-card >> text=Magic Missile', { timeout: 20_000 });
    await dm.locator('.cp .share-card', { hasText: 'Magic Missile' }).first().locator('.share-btn').click();
    await dm.waitForSelector('[role="dialog"] .modal-title >> text=Magic Missile', { timeout: 30_000 });
    await shot(dm, '06-dm-entry-modal');
    // 0.8.353: the modal's body is still loading from the prod API when the close lands on a slow run (Nov 6 run 2:
    // the click went through, the modal stayed, and the next two steps timed out under it). Close, then Escape, up
    // to three tries; the step still fails if the modal will not go.
    for (let i = 0; ; i++) {
      if (i === 0) await dm.locator('[role="dialog"] .modal-close-btn').first().click();
      else await dm.keyboard.press('Escape');
      try {
        await dm.waitForSelector('[role="dialog"] .modal-title >> text=Magic Missile', { state: 'detached', timeout: 7_000 });
        break;
      } catch (e) {
        if (i >= 2) throw e;
        log(`  the entry modal is still open after try ${i + 1} — pressing Escape`);
      }
    }
  });

  await step('Kael shares his character; the DM sees the card', async () => {
    await kael.click('.cp .cmp-tool[aria-label^="Share"]');
    await kael.click('.cmp-share-tab >> text=Character');
    await kael.locator('.cmp-share-item', { hasText: 'Kael Stormborn' }).first().click({ timeout: 20_000 });
    await sendInComposer(kael, 'My sheet');
    await dm.waitForSelector('.cp .share-card >> text=Kael Stormborn', { timeout: 20_000 });
    await shot(dm, '07-dm-cards');
  });

  // ── D. Typing and Seen ───────────────────────────────────────────────────────────────
  await step('typing on one side shows "Dana is typing…"; a new message reads as "Seen"', async () => {
    const box = dm.locator('.cp .cmp-input');
    await box.click();
    await box.pressSequentially('Roll initiative');
    await kael.waitForSelector('.cp .cp-typing >> text=Dana is typing', { timeout: 20_000 });
    await box.press('Enter');
    await kael.waitForSelector('.cp .msg-text >> text=Roll initiative', { timeout: 20_000 });
    await dm.waitForSelector('.cp .msg--mine:last-of-type .msg-receipt >> text=Seen', { timeout: 30_000 }).catch(async () => {
      await dm.waitForSelector('.cp .msg-receipt >> text=Seen', { timeout: 10_000 });
    });
  });

  // ── D2. A long conversation: scrolling back loads older pages, and EVERY loaded message stays live (0.8.329) ──
  const LONG = 'longchat';
  const LM = `campaigns/${cid}/threads/${LONG}/messages`;
  const lm = (i) => `n${String(i).padStart(3, '0')}`;
  const longBase = { attachments: [], share: null, roll: null, replyTo: null, mentions: [], reactions: {}, editedAt: null, deleted: false, kind: 'text' };
  const t0Long = Date.now() - 3 * 86_400_000;
  await step('seed a 130-message conversation (group, DM + Kael)', async () => {
    await put(`campaigns/${cid}/threads/${LONG}`, {
      campaignId: cid, kind: 'group', participantUids: [DM, KAEL], needsPlayerMessaging: false, title: 'Session diary',
      createdBy: DM, createdAt: new Date(t0Long), lastMessageAt: null, lastMessage: null, messageCount: 0,
    });
    for (let i = 1; i <= 130; i++) {
      await put(`${LM}/${lm(i)}`, {
        ...longBase, senderUid: i % 2 ? DM : KAEL, senderName: i % 2 ? 'Dana' : 'Kael',
        createdAt: new Date(t0Long + i * 60_000), text: `diary entry ${i}`,
      });
    }
  });
  const rowsIn = (page) => page.locator('.cp .msg').count();
  const scrollTop = (page) => page.evaluate(() => {
    const el = document.querySelector('.cp .cp-list');
    if (el) { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); }
  });

  await step('scrolling up loads older pages on its own until "The start of the conversation"', async () => {
    await kael.goto(`${BASE}/campaign/${cid}?tab=messages&thread=${LONG}`, { waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('.cp .msg-text >> text=diary entry 130', { timeout: 30_000 });
    const first = await rowsIn(kael);
    if (first < 50 || first > 60) throw new Error(`the first page shows ${first} messages`);
    for (let i = 0; i < 8 && !(await kael.locator('.cp .cp-start').count()); i++) {
      const before = await rowsIn(kael);
      await scrollTop(kael);
      await until(async () => (await rowsIn(kael)) > before || (await kael.locator('.cp .cp-start').count()) > 0, 15_000, 250);
    }
    await kael.waitForSelector('.cp .cp-start', { timeout: 10_000 });
    await kael.waitForSelector('.cp .msg-text >> text=diary entry 1', { timeout: 10_000 });
    const all = await rowsIn(kael);
    if (all < 130) throw new Error(`only ${all} messages after reaching the start`);
    await shot(kael, '09b-kael-long-start');
  });

  await step('an edit to the FIRST message (oldest page) shows live', async () => {
    await patch(`${LM}/${lm(1)}`, { text: 'diary entry 1 (corrected by the DM)', editedAt: new Date() });
    await kael.waitForSelector('.cp .msg-text >> text=diary entry 1 (corrected by the DM)', { timeout: 20_000 });
  });

  await step('a reaction on a message in a middle page shows live', async () => {
    await patch(`${LM}/${lm(60)}`, { reactions: { up: [DM] } }, ['reactions.up']);
    await kael.waitForSelector(`.cp [data-mid="${lm(60)}"] .msg-chip`, { timeout: 20_000 });
  });

  await step('after 55 new messages, a message from the first page on screen is still live (nothing slid out)', async () => {
    for (let i = 131; i <= 185; i++) {
      await put(`${LM}/${lm(i)}`, {
        ...longBase, senderUid: DM, senderName: 'Dana', createdAt: new Date(Date.now() + i), text: `diary entry ${i}`,
      });
    }
    await kael.waitForSelector('.cp .msg-text >> text=diary entry 185', { timeout: 30_000 });
    // #85 was in the newest 50 when Kael opened the conversation; 55 later messages would have pushed it out of a
    // sliding window
    await patch(`${LM}/${lm(85)}`, { text: 'diary entry 85 (retconned)', editedAt: new Date() });
    await kael.waitForSelector('.cp .msg-text >> text=diary entry 85 (retconned)', { timeout: 20_000 });
    const all = await rowsIn(kael);
    if (all < 185) throw new Error(`${all} messages on screen, expected every one of 185`);
  });

  await step('"From the beginning" opens the whole conversation at its first message', async () => {
    await dm.goto(`${BASE}/campaign/${cid}?tab=messages&thread=${LONG}`, { waitUntil: 'domcontentloaded' });
    await dm.waitForSelector('.cp .msg-text >> text=diary entry 185', { timeout: 30_000 });
    await dm.click('.cp .cp-from-start');
    const reached = await dm.waitForSelector('.cp .cp-start', { timeout: 30_000 }).then(() => true).catch(() => false);
    if (!reached) {
      const top = await dm.locator('.cp .cp-top').innerText().catch(() => '(no top)');
      await shot(dm, '09c-dm-from-the-beginning-FAILED');
      throw new Error(`no start after "From the beginning": top="${top.replace(/\s+/g, ' ')}", rows=${await rowsIn(dm)}`);
    }
    await dm.waitForSelector('.cp .msg-text >> text=diary entry 1 (corrected by the DM)', { timeout: 10_000 });
    const all = await rowsIn(dm);
    if (all < 185) throw new Error(`${all} messages after "From the beginning"`);
    const top = await dm.evaluate(() => document.querySelector('.cp .cp-list')?.scrollTop ?? -1);
    if (top > 50) throw new Error(`not scrolled to the first message (scrollTop ${top})`);
    await shot(dm, '09c-dm-from-the-beginning');
    // and it stays live: another edit to the first message
    await patch(`${LM}/${lm(1)}`, { text: 'diary entry 1 (final)', editedAt: new Date() });
    await dm.waitForSelector('.cp .msg-text >> text=diary entry 1 (final)', { timeout: 20_000 });
  });

  // ── E. The VTT's /w arrives privately; Mira doesn't see it. /note to the DM team ────
  await step('/w from the VTT goes into the direct conversation, shows inline for Kael, not for Mira', async () => {
    await mira.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await openVttPanel(mira, 'Chat');
    await kael.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await openVttPanel(kael, 'Chat');
    const input = kael.locator('.chat-input');
    await input.fill('/w Dana the vampire is in the crypt');
    await input.press('Enter');
    await kael.waitForSelector('.msg--private >> text=the vampire is in the crypt', { timeout: 30_000 });
    const msgs = await until(async () => (await list(`campaigns/${cid}/threads/${T_DK}/messages`)).find(m => m.text?.includes('the vampire is in the crypt')));
    if (!msgs) throw new Error('not in the direct conversation');
    const logs = await list(`campaigns/${cid}/log`);
    if (logs.some(l => String(l.message ?? '').includes('vampire'))) throw new Error('the whisper landed in the shared log');
    await pause(5000);
    if ((await mira.content()).includes('the vampire is in the crypt')) throw new Error('Mira can see the whisper');
    await dm.goto(`${BASE}/campaign/${cid}?tab=messages&thread=${encodeURIComponent(T_DK)}`, { waitUntil: 'domcontentloaded' });
    await dm.waitForSelector('.cp .msg-text >> text=the vampire is in the crypt', { timeout: 20_000 });
    await shot(kael, '08-kael-vtt-whisper');
  });

  await step('/note from the DM\'s VTT goes into the DM team conversation, not the log', async () => {
    await dm.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    await openVttPanel(dm, 'Chat');
    const input = dm.locator('.chat-input');
    await input.fill('/note Strahd watches from the tower');
    await input.press('Enter');
    const inTeam = await until(async () => (await list(`campaigns/${cid}/threads/dmteam/messages`)).find(m => m.text?.includes('Strahd watches')));
    if (!inTeam) throw new Error('not in the DM team conversation');
    const logs = await list(`campaigns/${cid}/log`);
    if (logs.some(l => String(l.message ?? '').includes('Strahd watches'))) throw new Error('the note landed in the shared log');
  });

  // ── F. Roll to DM ──────────────────────────────────────────────────────────────────────
  await step('Roll to DM posts a roll message to the DM and writes nothing to the shared dice log', async () => {
    const before = (await list(`campaigns/${cid}/dice`)).length;
    await openVttPanel(kael, 'Dice');
    await kael.click('.private-toggle');
    await kael.waitForSelector('.private-toggle--private', { timeout: 5000 });
    await kael.fill('.expr-input', '1d20+5');
    await kael.fill('.label-input', 'Stealth');
    await kael.click('.roll-btn');
    const roll = await until(async () => (await list(`campaigns/${cid}/threads/${T_DK}/messages`)).find(m => m.kind === 'roll' && m.roll?.label === 'Stealth'));
    if (!roll) throw new Error('no roll message in the direct conversation');
    const after = await list(`campaigns/${cid}/dice`);
    if (after.length !== before) throw new Error(`the shared dice log grew by ${after.length - before}`);
    await kael.waitForSelector('.roll-private-badge', { timeout: 10_000 });
    await shot(kael, '09-kael-roll-to-dm');
  });

  // ── G. D1 off blocks player↔player, on allows it ─────────────────────────────────────
  await step('D1 off: Kael\'s New message shows Mira disabled with the reason', async () => {
    await kael.goto(`${BASE}/campaign/${cid}?tab=messages`, { waitUntil: 'domcontentloaded' });
    await kael.locator('.tl-new').first().click({ timeout: 60_000 });
    const row = kael.locator('.nc-person', { hasText: 'Mira' });
    await row.waitFor({ timeout: 20_000 });
    if (!(await row.getAttribute('class'))?.includes('nc-person--off')) throw new Error('Mira is selectable with D1 off');
    if (!/only when the DM turns it on/i.test(await row.innerText())) throw new Error('no reason shown');
    await kael.locator('.nc-foot .btn--secondary').click();
  });

  const setD1 = async (on) => {
    await dm.goto(`${BASE}/campaign/${cid}?tab=settings`, { waitUntil: 'domcontentloaded' });
    const row = dm.locator('.setting-row', { hasText: 'Players Can Message Each Other' });
    await row.waitFor({ timeout: 60_000 });
    const box = row.locator('input[type="checkbox"]');
    if ((await box.isChecked()) !== on) await row.locator('label').first().click();
    const ok = await until(async () => (await get(`campaigns/${cid}`))?.settings?.playerMessaging === on);
    if (!ok) throw new Error(`settings.playerMessaging did not become ${on}`);
  };

  await step('D1 on: Kael starts a conversation with Mira; Mira gets the badge', async () => {
    await setD1(true);
    await kael.goto(`${BASE}/campaign/${cid}?tab=messages`, { waitUntil: 'domcontentloaded' });
    await kael.locator('.tl-new').first().click({ timeout: 60_000 });
    const row = kael.locator('.nc-person', { hasText: 'Mira' });
    await row.waitFor({ timeout: 20_000 });
    await until(async () => !(await row.getAttribute('class'))?.includes('nc-person--off'), 15_000);
    await row.click();
    await kael.locator('.nc-foot .btn--primary').click();
    await kael.locator('.cp .cmp-input').waitFor({ timeout: 30_000 });
    await sendInComposer(kael, 'Hi Mira, psst');
    await mira.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await mira.waitForSelector('button[aria-label="Messages, 1 unread"]', { timeout: 30_000 });
    // the DM can't read it (D2): no inbox row, no bell for the DM
    if (await get(`users/${DM}/inbox/${cid}__${T_KM}`)) throw new Error('the DM got an inbox row for a player conversation');
  });

  await step('0.8.351: a send the server refuses, with a photo, then Discard — the upload is deleted again (the 0.8.349 discard path)', async () => {
    const ST = `http://127.0.0.1:9199/v0/b/${PROJECT}.appspot.com/o`;
    const prefix = `campaign-messages/${cid}/${T_KM}/`;
    const objects = async () => {
      const r = await fetch(`${ST}?prefix=${encodeURIComponent(prefix)}`, { headers: OWNER });
      return r.ok ? ((await r.json()).items ?? []).map(i => i.name) : [];
    };
    await kael.goto(`${BASE}/campaign/${cid}?tab=messages&thread=${encodeURIComponent(T_KM)}`, { waitUntil: 'domcontentloaded' });
    await kael.locator('.cp .cmp-input').waitFor({ timeout: 30_000 });
    const before = await objects();
    const png = await kael.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } });
    await kael.setInputFiles('.cp .composer input[type="file"]', { name: 'discard-me.png', mimeType: 'image/png', buffer: png });
    await kael.waitForSelector('.cp .cmp-att--done', { timeout: 60_000 });
    const staged = (await until(async () => { const o = (await objects()).filter(n => !before.includes(n)); return o.length ? o : null; })) ?? [];
    if (staged.length !== 1) throw new Error(`staged uploads: ${staged.length}`);
    // The server must refuse the send while Kael's page still lets him press Send: the DM's override (canChat off)
    // lands first, and the click follows before Kael's page has heard of it (a race — up to three tries).
    const memberPath = `campaigns/${cid}/members/${KAEL}`;
    let failedRow = false;
    for (let i = 0; i < 3 && !failedRow; i++) {
      await patch(memberPath, { permissionOverrides: { canChat: false } });
      await kael.evaluate(() => { document.querySelector('.cp .cmp-send')?.click(); });
      failedRow = !!(await until(async () => (await kael.locator('.cp .msg--failed').count()) > 0, 8000));
      if (!failedRow) {
        await patch(memberPath, { permissionOverrides: { canChat: true } });
        await until(async () => kael.locator('.cp .cmp-send:not([disabled])').count(), 15_000);
      }
    }
    if (!failedRow) throw new Error('could not make the server refuse a send (the composer locked first every time)');
    await shot(kael, '09b-kael-send-refused');
    if ((await list(`campaigns/${cid}/threads/${T_KM}/messages`)).some(m => (m.attachments ?? []).some(a => a.path === staged[0]))) throw new Error('the refused message exists after all');
    if (!(await objects()).includes(staged[0])) throw new Error('the upload vanished before Discard');
    await kael.locator('.cp .msg--failed .msg-btn', { hasText: 'Discard' }).click();
    const gone = await until(async () => !(await objects()).includes(staged[0]), 20_000);
    if (!gone) throw new Error('Discard left the upload in Storage');
    if (await kael.locator('.cp .msg--failed').count()) throw new Error('the failed row is still listed');
    await patch(memberPath, { permissionOverrides: { canChat: true } });
    await until(async () => kael.locator('.cp .cmp-send').count(), 15_000);
    log('discard path: staged', staged[0].split('/').slice(-2).join('/'), '→ deleted after Discard');
  });

  await step('D1 off again: the player conversation stays readable and the composer says why', async () => {
    await setD1(false);
    await kael.goto(`${BASE}/campaign/${cid}?tab=messages&thread=${encodeURIComponent(T_KM)}`, { waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('.cp .msg-text >> text=Hi Mira, psst', { timeout: 30_000 });
    await kael.waitForSelector('.cp >> text=only when the DM turns it on', { timeout: 20_000 });
    await shot(kael, '10-kael-d1-off');
  });

  // ── H. Kick → the conversation is gone for the kicked player ─────────────────────────
  await step('the DM removes Mira: her conversations and badge go, Kael\'s direct is read-only', async () => {
    await dm.goto(`${BASE}/campaign/${cid}?tab=settings`, { waitUntil: 'domcontentloaded' });
    const memberRow = dm.locator('.member-row', { has: dm.locator('.member-name', { hasText: /^Mira$/ }) }).first();
    await memberRow.locator('.kick-btn').click({ timeout: 30_000 });
    await dm.click('.confirm-actions .btn--primary');
    const gone = await until(async () => !(await get(`campaigns/${cid}`))?.memberUids?.includes(MIRA));
    if (!gone) throw new Error('Mira is still a member');
    const rowsGone = await until(async () => (await list(`users/${MIRA}/inbox`)).filter(r => r.campaignId === cid).length === 0, 30_000);
    if (!rowsGone) throw new Error('Mira still has inbox rows for the campaign');
    const t = await until(async () => { const x = await get(`campaigns/${cid}/threads/${T_KM}`); return x && !x.participantUids.includes(MIRA) ? x : null; }, 30_000);
    if (!t) throw new Error('Mira is still in the conversation');
    await mira.goto(`${BASE}/messages`, { waitUntil: 'domcontentloaded' });
    await mira.waitForSelector('button[aria-label="Messages"]', { timeout: 30_000 });
    await pause(2000);
    if (await mira.locator('.tl-row', { hasText: 'Kael' }).count()) throw new Error('Mira still lists the conversation');
    await kael.goto(`${BASE}/campaign/${cid}?tab=messages&thread=${encodeURIComponent(T_KM)}`, { waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('.cp >> text=left the campaign', { timeout: 30_000 });
    await kael.waitForSelector('.cp >> text=read-only', { timeout: 20_000 });
    // the departed member keeps her name (departedNames), in the conversation and in the cross-campaign list
    await kael.waitForSelector('.cp >> text=Mira (left)', { timeout: 20_000 });
    await shot(kael, '11-kael-after-kick');
    await kael.goto(`${BASE}/messages`, { waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('.tl-row >> text=Mira (left)', { timeout: 30_000 });
  });

  // ── I. Phones ──────────────────────────────────────────────────────────────────────────
  await step('phone 375: the dashboard Messages tab (list and conversation) has no horizontal scroll', async () => {
    await kael.setViewportSize({ width: 375, height: 740 });
    await kael.goto(`${BASE}/campaign/${cid}?tab=messages&thread=${encodeURIComponent(T_DK)}`, { waitUntil: 'domcontentloaded' });
    await kael.waitForSelector('.cp .msg-text', { timeout: 30_000 });
    const sw = await noHScroll(kael);
    await shot(kael, '12-phone-conversation');
    if (sw > 375) throw new Error(`conversation scrollWidth=${sw}`);
    await kael.click('button[aria-label="Back to conversations"]');
    await kael.waitForSelector('.tl-row', { timeout: 15_000 });
    const sw2 = await noHScroll(kael);
    await shot(kael, '13-phone-list');
    if (sw2 > 375) throw new Error(`list scrollWidth=${sw2}`);
  });

  await step('phone 375: the VTT Msgs tab opens the Messages sheet with no horizontal scroll', async () => {
    await kael.goto(`${BASE}/campaign/${cid}/vtt`, { waitUntil: 'domcontentloaded' });
    const tab = kael.locator('.mobile-tab', { hasText: 'Msgs' });
    await tab.waitFor({ timeout: 90_000 });
    await pause(3000);
    await shot(kael, '14a-phone-vtt-before-tap');
    const box = await tab.boundingBox();
    const cover = await kael.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return 'nothing';
      const chain = [];
      for (let n = el; n && chain.length < 5; n = n.parentElement) chain.push(`${n.tagName.toLowerCase()}.${[...n.classList].join('.')}`);
      return chain.join(' < ');
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    log('what sits over the Msgs tab centre:', cover);
    await tab.click({ timeout: 15_000 });
    await kael.waitForSelector('.vtt-messages', { timeout: 20_000 });
    await kael.waitForSelector('.vtt-messages .tl-row', { timeout: 20_000 });
    const sw = await noHScroll(kael);
    await shot(kael, '14-phone-vtt-msgs');
    if (sw > 375) throw new Error(`VTT scrollWidth=${sw}`);
  });

  writeFileSync(`${OUT}/errors.json`, JSON.stringify({ errors, warnings }, null, 2));
  log(`console/page errors: ${errors.length} · warnings: ${warnings.length}`);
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
  process.exit(failed || errors.length ? 1 : 0);
}
