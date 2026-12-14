/**
 * 0.8.368 (the safety pass): the site's own pages, driven in headless Chromium against the NEW firestore.rules and
 * storage.rules outside campaigns — sign-up and names, the profile, the public tracker, homebrew packs (ratings,
 * endorsements, subscriptions, the featured mark), 'unlisted' characters and packs, crash telemetry and content
 * reports. scripts/check-site-rules.mjs proves the rule text with hand-built requests; this proves the forms that send
 * the real requests still work end to end. Same shape as scripts/check-messaging-browser.mjs.
 *
 * Run it (boots its own emulators on the client's emulator ports, starts the dev client, cleans up):
 *   node scripts/check-site-browser.mjs
 * One PASS/FAIL line per check and a summary; exit 1 on any FAIL. Screenshots + results.json + errors.json go to
 * SITE_BROWSER_OUT (default .local/probe-out/site-browser).
 *
 * Auth, Firestore, Storage and the Functions emulator run, so a pack's rating numbers come from the real
 * onPackRatingWritten trigger. The functions folder needs its node_modules: a worktree has none, so the launcher runs
 * a copy of this checkout's functions/*.js from .local/ with node_modules linked (a junction) to the first of
 * functions/node_modules here or in the main checkout; with neither, the run goes on without the Functions emulator
 * and the rating recount is reported "not checked". The two Discord webhook secrets point at a stand-in this script
 * serves on 127.0.0.1 (it answers at once, the way Discord does: a message id for a post, 200 for an edit). A dead
 * address there made every tracker trigger wait out its retries, and the rating trigger queued behind them for
 * longer than step 5c waits. The bot token is a dummy; nothing here reaches Discord.
 * The dev client's /api proxy points at a closed local port too: nothing here talks to the production site.
 * Accounts are created in the auth emulator with a random password — no real login.
 *
 * Cast: Owen (the site owner: meta/site ownerUid; seeded profile, signs in through the form) · Ava (signs up through
 * the form; owns the packs and characters) · Ben (signs up through the form; files the issue, rates, endorses,
 * subscribes, reports) · Cal (an auth account with no profile: the "Choose Username" path) · a signed-out visitor.
 */
import { spawnSync } from 'node:child_process';
import {
  readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, readdirSync, copyFileSync, symlinkSync, unlinkSync,
  lstatSync, rmdirSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateEmulatorTmp } from './lib/emulator-private-tmp.mjs';
import { innerCommand, guardInner, killInnerOrphans } from './lib/emulator-inner-guard.mjs';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.SITE_BROWSER_OUT || '.local/probe-out/site-browser';
const FN_COPY = '.local/site-browser-fn';
const HOOK_PORT = 9782;   // the stand-in Discord webhook (inner run)

/** functions/node_modules of this checkout, else of the main checkout this worktree belongs to; null when neither. */
function functionsNodeModules() {
  if (existsSync('functions/node_modules/firebase-functions')) return resolve('functions/node_modules');
  const r = spawnSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const main = dirname(resolve(r.stdout.trim()));
  const nm = join(main, 'functions', 'node_modules');
  return existsSync(join(nm, 'firebase-functions')) ? nm : null;
}

/** Remove the functions copy: the node_modules junction FIRST (unlink never follows it), then the folder. */
function removeFunctionsCopy() {
  const link = join(FN_COPY, 'node_modules');
  try {
    if (lstatSync(link, { throwIfNoEntry: false })) {
      try { unlinkSync(link); } catch { rmdirSync(link); }
    }
  } catch { /* already gone */ }
  if (existsSync(link)) throw new Error(`could not remove the junction ${link} — remove it by hand before deleting ${FN_COPY}`);
  rmSync(FN_COPY, { recursive: true, force: true });
}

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
  const tmp = 'firebase.sitebrowser.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  // Only THIS checkout's JVMs (another worktree's probe shares the project id), and wait for any other emulator run
  // on this machine to finish first (the client's emulator ports are fixed).
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  const count = (ps) => (process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }).stdout.trim()
    : '0');
  const runUp = () => count(`@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`) !== '0';
  const portsHeld = () => count(`@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8080,9099,9199,5389,4439,5198,${HOOK_PORT} }).Count`) !== '0';
  for (let i = 0; ; i++) {
    const up = runUp();
    // Ports held while no emulator run is alive anywhere are a JVM a crashed run left behind. This checkout's own
    // are stopped here: waiting for them would be waiting on itself (seen: a run that sat out the whole half hour
    // behind the Firestore emulator its own earlier run had left).
    if (!up) stopOwnJvms();
    if (!up && !portsHeld()) break;
    if (i === 0) console.log('the emulator ports are in use — waiting');
    if (i > 360) { console.error('emulators stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }

  // The functions: a copy of this checkout's functions/*.js with node_modules linked, and dummy secrets beside it.
  const nm = functionsNodeModules();
  let only = 'auth,firestore,storage,functions';
  if (nm) {
    removeFunctionsCopy();
    mkdirSync(FN_COPY, { recursive: true });
    for (const f of readdirSync('functions')) {
      if (f.endsWith('.js') || f === 'package.json') copyFileSync(join('functions', f), join(FN_COPY, f));
    }
    symlinkSync(nm, join(FN_COPY, 'node_modules'), 'junction');
    writeFileSync(join(FN_COPY, '.secret.local'), [
      `BUG_WEBHOOK_URL=http://127.0.0.1:${HOOK_PORT}/tracker-hook`,
      `CRASH_ALERT_WEBHOOK_URL=http://127.0.0.1:${HOOK_PORT}/crash-hook`,
      'DISCORD_BOT_TOKEN=site-browser-dummy',
      '',
    ].join('\n'));
    cfg.functions = [{ source: FN_COPY, codebase: 'default' }];
    console.log(`functions: ${FN_COPY} (node_modules → ${nm})`);
  } else {
    only = 'auth,firestore,storage';
    delete cfg.functions;
    delete cfg.emulators.functions;
    console.log('functions: no functions/node_modules here or in the main checkout — running WITHOUT the Functions emulator');
  }
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  const emuTmp = privateEmulatorTmp('sitebrowser');
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only ${only} --project ${PROJECT} --config ${tmp} "${innerCommand('scripts/check-site-browser.mjs')}"`,
      { stdio: 'inherit', shell: true, env: { ...emuTmp.env, SITE_BROWSER_FUNCTIONS: nm ? '1' : '0' } },
    );
    status = r.status ?? 1;
  } finally {
    killInnerOrphans();   // an orphaned inner run would write into the next run's emulators
    stopOwnJvms();
    emuTmp.cleanup();
    rmSync(tmp, { force: true });
    try { removeFunctionsCopy(); } catch (e) { console.error(String(e?.message ?? e)); }
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadLogs.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

// ── Inside the emulators ───────────────────────────────────────────────────────────────
let viteServer = null;
let hookServer = null;
guardInner(() => { try { viteServer?.close(); } catch { /* exiting */ } try { hookServer?.close(); } catch { /* exiting */ } });
const { chromium } = await import('playwright');
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9099';
const ST = `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199'}/v0/b/${PROJECT}.appspot.com/o`;
const BASE = 'http://127.0.0.1:5198';
const WITH_FUNCTIONS = process.env.SITE_BROWSER_FUNCTIONS === '1';
mkdirSync(OUT, { recursive: true });

// ── Stand-in Discord webhook: the tracker mirror and the crash alert post here ──────────
const hookCalls = [];
if (WITH_FUNCTIONS) {
  hookServer = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      hookCalls.push(`${req.method} ${String(req.url).split('?')[0]}`);
      // A post answers with the new message's id (the tracker stamps it on the issue); an edit answers 200.
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: `standin-${hookCalls.length}` }));
    });
  });
  await new Promise((r) => hookServer.listen(HOOK_PORT, '127.0.0.1', r));
}
const pause = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[+${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s]`, ...a);

// ── Results ────────────────────────────────────────────────────────────────────────────
const results = [];
const notes = [];
let currentStep = 'setup';
/** Steps whose permission errors are the point of the step (the screenshot address the emulator cannot give). */
const expectDeniedIn = new Set();
async function check(id, name, fn, { expectDenied = false } = {}) {
  currentStep = id;
  if (expectDenied) expectDeniedIn.add(id);
  const r = { id, name, ok: false, detail: '' };
  try {
    const detail = await fn();
    r.ok = true;
    r.detail = typeof detail === 'string' ? detail : '';
  } catch (e) {
    r.detail = String(e?.message ?? e).slice(0, 600);
  }
  results.push(r);
  log(`${r.ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${r.detail ? ` — ${r.detail}` : ''}`);
  currentStep = `after ${id}`;
  return r.ok;
}
function note(text) { notes.push(text); log(`NOTE  ${text}`); }
function skip(id, name, why) {
  results.push({ id, name, ok: null, detail: why });
  log(`SKIP  ${id}  ${name} — ${why}`);
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

// ── Emulator REST (admin bypass) ───────────────────────────────────────────────────────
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
async function storageObjects(prefix) {
  const r = await fetch(`${ST}?prefix=${encodeURIComponent(prefix)}`, { headers: OWNER });
  return r.ok ? ((await r.json()).items ?? []).map(i => i.name) : [];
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
async function authSignUp(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-local-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.localId) throw new Error(`signUp ${email}: ${JSON.stringify(j)}`);
  return j.localId;
}

// ── Dev client (in this process; fs.allow reaches the node_modules a worktree falls through to) ─────────────
async function startVite() {
  const { createServer, createLogger } = await import('vite');
  // The closed /api port makes the dev server log a proxy error per compendium request; those say nothing here.
  const logger = createLogger('warn');
  const logError = logger.error.bind(logger);
  logger.error = (msg, opts) => { if (!/http proxy error/.test(String(msg))) logError(msg, opts); };
  const root = resolve('packages/client');
  // Where `vite` itself resolved from: in a worktree that is the main checkout's node_modules, outside this tree.
  // The folder holding that node_modules is allowed too (the dev server refuses files outside its allow list).
  const vitePath = fileURLToPath(import.meta.resolve('vite'));
  const nmAt = vitePath.lastIndexOf(`${sep}node_modules${sep}`);
  const depsRoot = nmAt > 0 ? vitePath.slice(0, nmAt) : resolve('.');
  Object.assign(process.env, {
    VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT,
    // The /api proxy goes to a closed local port: nothing in this check reaches the production API.
    DEV_API_TARGET: 'http://127.0.0.1:9',
    VITE_API_URL: process.env.VITE_API_URL ?? '',
  });
  viteServer = await createServer({
    configFile: join(root, 'vite.config.ts'),
    root,
    cacheDir: resolve('.local/site-browser-vite-cache'),
    customLogger: logger,
    clearScreen: false,
    server: { host: '127.0.0.1', port: 5198, strictPort: true, fs: { allow: [resolve('.'), depsRoot] } },
  });
  await viteServer.listen();
}
async function waitHttp(url, ms = 180_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not yet */ }
    await pause(1000);
  }
  throw new Error(`timeout waiting for ${url}`);
}

// ── Browser seats ──────────────────────────────────────────────────────────────────────
const password = randomBytes(12).toString('hex');
const PERMISSION = /permission-denied|permission_denied|missing or insufficient permissions|insufficient permissions/i;
/** An answer from the emulators themselves that refuses the caller (Storage answers 403; Firestore REST would too). */
const EMULATOR_REFUSAL = /^http 40[13]$/;
const EMULATOR_HOSTS = /^(GET|POST|PUT|PATCH|DELETE) http:\/\/127\.0\.0\.1:(8080|9199|9099)\//;
const PROBE = 'site-browser crash probe';
let browser;
const consoleErrors = [];   // every console error / page error / failed request, with its seat, page and step
const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];

async function seat(label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript((done) => { try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); } catch { /* ignore */ } }, TUTORIALS);
  // The Firebase SDK pins an "emulator mode" banner over the page bottom in emulator mode only.
  await context.addInitScript(() => {
    const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
    if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
  });
  // A refusal the page catches (a form showing the error, a best-effort write that falls back) never reaches the
  // console. Watch the Firestore channel itself: every response that says PERMISSION_DENIED is logged as a warning
  // the console listener below picks up. The SDK streams the channel over fetch here (seen: no XHR at all), so the
  // watch reads a CLONE of each channel response; the page reads its own copy untouched.
  await context.addInitScript(() => {
    const realFetch = window.fetch;
    window.fetch = function (input, init) {
      const u = String(input?.url ?? input);
      const p = realFetch.apply(this, arguments);
      if (!u.includes('google.firestore.v1.Firestore')) return p;
      p.then((res) => {
        const body = res.clone().body;
        if (!body) return;
        const channel = /\/(Listen|Write)\//.exec(u)?.[1] ?? 'request';
        const reader = body.getReader();
        const dec = new TextDecoder();
        let tail = '';
        const pump = () => reader.read().then(({ done, value }) => {
          if (done) return;
          const t = tail + dec.decode(value, { stream: true });
          const at = t.indexOf('PERMISSION_DENIED');
          if (at >= 0) console.warn(`[site-check] Firestore ${channel} answered PERMISSION_DENIED: ${t.slice(Math.max(0, at - 40), at + 260).replace(/\s+/g, ' ')}`);
          tail = at >= 0 ? '' : t.slice(-40);
          return pump();
        });
        pump().catch(() => { /* the channel closed */ });
      }, () => { /* the page sees its own failure */ });
      return p;
    };
  });
  const page = await context.newPage();
  const where = () => page.url().replace(BASE, '') || '/';
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => consoleErrors.push({ label, step: currentStep, kind: 'pageerror', page: where(), text: String(e?.message ?? e).slice(0, 500) }));
  page.on('console', m => {
    const t = m.type();
    if (t === 'error' || (t === 'warning' && PERMISSION.test(m.text()))) {
      consoleErrors.push({ label, step: currentStep, kind: `console.${t}`, page: where(), text: m.text().slice(0, 500) });
    }
  });
  page.on('requestfailed', req => {
    const u = req.url();
    if (/\/(channel|Listen|Write)\b/.test(u) && /aborted|ERR_ABORTED/i.test(req.failure()?.errorText ?? '')) return;   // Firestore long-poll teardown
    consoleErrors.push({ label, step: currentStep, kind: 'requestfailed', page: where(), text: `${req.method()} ${u.slice(0, 200)} — ${req.failure()?.errorText ?? ''}` });
  });
  page.on('response', res => {
    if (res.status() >= 400) consoleErrors.push({ label, step: currentStep, kind: `http ${res.status()}`, page: where(), text: `${res.request().method()} ${res.url().slice(0, 200)}` });
  });
  return { label, context, page };
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false }).catch(() => {});
async function open(page, path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app-header', { timeout: 120_000 });
}
const signedInMarker = 'button[aria-label^="Messages"]';
async function openAuthModal(page) {
  await page.locator('.auth-btn--primary', { hasText: 'Sign In' }).click({ timeout: 30_000 });
  await page.locator('.email-form').waitFor({ timeout: 15_000 });
}
/** The site's own sign-in form (AuthModal). */
async function signInViaForm(page, email) {
  await openAuthModal(page);
  await page.fill('.email-form input[type="email"]', email);
  await page.fill('.email-form input[type="password"]', password);
  await page.locator('.email-form .submit-btn').click();
  await page.locator('.email-form').waitFor({ state: 'detached', timeout: 30_000 });
  await page.waitForSelector(signedInMarker, { timeout: 30_000 });
}
/** The site's own sign-up form (AuthModal, "Create Account" with a username). */
async function signUpViaForm(page, email, username) {
  await openAuthModal(page);
  await page.locator('.mode-links .link-btn', { hasText: 'Sign up' }).click();
  await page.locator('.username-input').waitFor({ timeout: 10_000 });
  await page.fill('.email-form input[type="email"]', email);
  await page.fill('.email-form input[type="password"]', password);
  await page.locator('.email-form .username-input').pressSequentially(username);
  await page.waitForSelector('.email-form .username-hint--ok', { timeout: 20_000 });   // "Available!"
  await page.locator('.email-form .submit-btn', { hasText: 'Create Account' }).click();
  await page.locator('.email-form').waitFor({ state: 'detached', timeout: 45_000 });
  await page.waitForSelector(signedInMarker, { timeout: 30_000 });
}
const pageUid = (page) => page.evaluate(async () => (await import('/src/firebase.ts')).useFirebaseAuth().currentUser.value?.uid ?? null);
/** The app's own unhandled-rejection path (main.ts reportError listens for unhandledrejection). */
const throwInPage = (page, message) => page.evaluate((m) => { setTimeout(() => { Promise.reject(new Error(m)); }, 0); }, message);

// ── The run ────────────────────────────────────────────────────────────────────────────
const U = { ava: 'AvaSite', ben: 'ben_site', owen: 'owen_site', cal: 'cal_site' };
const EMAIL = { ava: 'ava.site@example.test', ben: 'ben.site@example.test', owen: 'owen.site@example.test', cal: 'cal.site@example.test' };
const ids = {};
try {
  // The site owner and Cal exist in the auth emulator only; the owner gets a profile, a claimed name and meta/site.
  ids.owen = await authSignUp(EMAIL.owen, password);
  ids.cal = await authSignUp(EMAIL.cal, password);
  await put(`users/${ids.owen}`, { username: U.owen, displayName: U.owen, email: EMAIL.owen, createdAt: new Date(), preferences: { showHomebrew: false, theme: 'dark' } });
  await put(`usernames/${U.owen}`, { uid: ids.owen });
  await put('meta/site', { ownerUid: ids.owen, adminUids: [], qaViewerUids: [] });
  log('seeded: site owner and meta/site');

  await startVite();
  await waitHttp(`${BASE}/`);
  log('dev client up');
  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  // Warm the dev server's first transforms on a throwaway page so the first real step is not the slow one.
  {
    const warm = await seat('warmup');
    await open(warm.page, '/about').catch(() => {});
    await warm.context.close();
  }

  const ava = await seat('ava');
  const ben = await seat('ben');
  const owen = await seat('owen');
  const cal = await seat('cal');
  const visitor = await seat('visitor');

  // ── 1. Sign-up with a username ───────────────────────────────────────────────────────
  for (const [key, s, cid] of [['ava', ava, '1a'], ['ben', ben, '1b']]) {
    await check(cid, `sign-up form: ${U[key]} gets users/{uid} with the username and usernames/${U[key].toLowerCase()}`, async () => {
      await open(s.page, '/about');
      await signUpViaForm(s.page, EMAIL[key], U[key]);
      const uid = await pageUid(s.page);
      must(uid, 'no signed-in uid on the page');
      ids[key] = uid;
      const claim = await until(() => get(`usernames/${U[key].toLowerCase()}`));
      must(claim?.uid === uid, `usernames/${U[key].toLowerCase()} = ${JSON.stringify(claim)}`);
      const user = await until(async () => { const u = await get(`users/${uid}`); return u?.username === U[key] ? u : null; });
      must(user, `users/${uid}.username = ${JSON.stringify((await get(`users/${uid}`))?.username)}`);
      // What the page shows right after sign-up (observations, not part of the verdict).
      await pause(1500);
      const nudge = await s.page.locator('.modal-title', { hasText: 'Choose Username' }).count();
      const storeName = await s.page.evaluate(() => window.__pinia?._s?.get('auth')?.userProfile?.username ?? null);
      if (nudge) note(`${cid}: right after sign-up as ${U[key]}, the "Choose Username" prompt is open over the page (the session's profile still reads username ${JSON.stringify(storeName)})`);
      else if (storeName !== U[key]) note(`${cid}: right after sign-up the session's profile reads username ${JSON.stringify(storeName)} (stored: ${U[key]})`);
      await shot(s.page, `01-${key}-after-signup`);
      if (nudge) await s.page.locator('.username-btn', { hasText: 'Skip for now' }).click().catch(() => {});
      const mirror = await get(`publicProfiles/${uid}`);
      if (!mirror) note(`${cid}: sign-up wrote no publicProfiles/${uid} mirror (updateUserProfile writes it on the first profile save; claimUsername does not)`);
      return `uid ${uid.slice(0, 6)}…`;
    });
  }

  // ── 2. Username modal (an account with no username) ───────────────────────────────────
  await check('2a', 'Choose Username: a name another account holds is refused with the page\'s message', async () => {
    await open(cal.page, '/about');
    await signInViaForm(cal.page, EMAIL.cal);
    await cal.page.locator('.modal-title', { hasText: 'Choose Username' }).waitFor({ timeout: 30_000 });
    const profile = await until(() => get(`users/${ids.cal}`));
    must(profile && profile.username === '', `users/${ids.cal} = ${JSON.stringify(profile)}`);
    const input = cal.page.locator('[role="dialog"] .username-input');
    await input.pressSequentially(U.ava.toLowerCase());
    const hint = cal.page.locator('[role="dialog"] .username-hint');
    await cal.page.locator('[role="dialog"] .username-hint--error').waitFor({ timeout: 20_000 });
    const text = (await hint.innerText()).trim();
    must(/already taken/i.test(text), `hint reads "${text}"`);
    must(await cal.page.locator('.username-btn--primary').isDisabled(), 'Confirm Username is enabled for a taken name');
    await shot(cal.page, '02-cal-name-taken');
    // The same refusal one layer down: the page's claimUsername transaction (what Confirm calls) for that name.
    const txErr = await cal.page.evaluate(async ({ uid, name }) => {
      try { await (await import('/src/firebase.ts')).claimUsername(uid, name); return null; } catch (e) { return String(e?.message ?? e); }
    }, { uid: ids.cal, name: U.ava.toLowerCase() });
    must(txErr, 'claimUsername for a held name went through');
    const after = await get(`usernames/${U.ava.toLowerCase()}`);
    must(after?.uid === ids.ava, 'the held name changed hands');
    return `hint "${text}"; claimUsername (via page.evaluate) threw "${txErr}"`;
  });
  await check('2b', 'Choose Username: claiming a free name works (users + usernames)', async () => {
    const input = cal.page.locator('[role="dialog"] .username-input');
    await input.fill('');
    await input.pressSequentially(U.cal);
    await cal.page.locator('[role="dialog"] .username-hint--ok').waitFor({ timeout: 20_000 });
    await cal.page.locator('.username-btn--primary').click();
    await cal.page.locator('.modal-title', { hasText: 'Choose Username' }).waitFor({ state: 'detached', timeout: 20_000 });
    const claim = await until(() => get(`usernames/${U.cal}`));
    must(claim?.uid === ids.cal, `usernames/${U.cal} = ${JSON.stringify(claim)}`);
    const user = await get(`users/${ids.cal}`);
    must(user?.username === U.cal, `users.username = ${user?.username}`);
  });

  // ── 3. Profile page ──────────────────────────────────────────────────────────────────
  await check('3a', 'Profile: saving the bio writes users and the publicProfiles mirror', async () => {
    await open(ava.page, '/profile');
    await ava.page.locator('.identity-name', { hasText: `@${U.ava}` }).waitFor({ timeout: 30_000 });
    await ava.page.locator('.identity-bio .link-btn').click();
    await ava.page.fill('.identity-bio-input', 'Runs a homebrew table on Thursdays.');
    await ava.page.locator('.identity-bio-actions .btn-primary').click();
    await ava.page.locator('.identity-bio', { hasText: 'Runs a homebrew table' }).waitFor({ timeout: 20_000 });
    const user = await until(async () => { const u = await get(`users/${ids.ava}`); return u?.bio?.startsWith('Runs a homebrew') ? u : null; });
    must(user, 'users.bio not saved');
    const mirror = await until(async () => { const m = await get(`publicProfiles/${ids.ava}`); return m?.bio?.startsWith('Runs a homebrew') ? m : null; });
    must(mirror, `publicProfiles mirror = ${JSON.stringify(await get(`publicProfiles/${ids.ava}`))}`);
    must(mirror.username === U.ava, `mirror username ${mirror.username}`);
  });
  await check('3b', 'Profile: the public-profile toggle writes users and the mirror; a visitor then sees the profile', async () => {
    const box = ava.page.locator('.identity-visibility input.toggle-checkbox');
    must(!(await box.isChecked()), 'already public');
    await box.click();
    await ava.page.locator('.toggle-label', { hasText: 'Public profile' }).waitFor({ timeout: 20_000 });
    const user = await until(async () => (await get(`users/${ids.ava}`))?.publicProfile === true);
    must(user, 'users.publicProfile not true');
    const mirror = await until(async () => (await get(`publicProfiles/${ids.ava}`))?.publicProfile === true);
    must(mirror, `mirror = ${JSON.stringify(await get(`publicProfiles/${ids.ava}`))}`);
    await open(visitor.page, `/user/${U.ava}`);
    await visitor.page.locator('text=Runs a homebrew table on Thursdays.').waitFor({ timeout: 30_000 });
    await shot(visitor.page, '03-visitor-public-profile');
  });

  // ── 4. Tracker ───────────────────────────────────────────────────────────────────────
  const TITLE_SHOT = 'Site check: report with a screenshot';
  const TITLE = 'Site check: the sheet forgets my notes';
  let issueId = null;
  await check('4g', 'Report page with a screenshot: the upload reaches issue-screenshots/<issueId>/ (the issue write is refused in the emulator, see notes)', async () => {
    await open(ben.page, '/bugs');
    await ben.page.locator('.submit-btn', { hasText: 'Report Issue' }).click({ timeout: 30_000 });
    await ben.page.waitForURL(u => u.pathname === '/bugs/new', { timeout: 15_000 });
    await ben.page.fill('#issue-title', TITLE_SHOT);
    await ben.page.fill('#issue-desc', 'Attaching a screenshot of what the sheet shows after a reload.');
    const png = await ben.page.screenshot({ clip: { x: 0, y: 0, width: 320, height: 200 } });
    const before = await storageObjects('issue-screenshots/');
    await ben.page.setInputFiles('.screenshot-add input[type="file"]', { name: 'sheet.png', mimeType: 'image/png', buffer: png });
    await ben.page.locator('.screenshot-thumb').waitFor({ timeout: 10_000 });
    await ben.page.locator('form.issue-form .submit-btn').click();
    const err = ben.page.locator('.form-error');
    const shown = await err.waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    await shot(ben.page, '04g-ben-issue-with-screenshot');
    const added = (await storageObjects('issue-screenshots/')).filter(n => !before.includes(n));
    must(added.length === 1 && /^issue-screenshots\/[A-Za-z0-9]{20}\/0\.png$/.test(added[0]), `new storage objects: ${JSON.stringify(added)}`);
    const stored = (await list('issues')).find(i => i.title === TITLE_SHOT);
    const msg = shown ? (await err.innerText()).trim() : '(no error shown)';
    note(`4g: the issue WITH a screenshot ${stored ? 'WAS stored' : 'was refused'}; the page shows: "${msg}" (still on ${ben.page.url().replace(BASE, '')}); the upload ${added[0]} stays in Storage`);
    must(!stored || /^https:\/\/firebasestorage\.googleapis\.com\//.test(stored.screenshots?.[0] ?? ''), 'an issue was stored with a non-https screenshot address');
    return `upload ${added[0]}`;
  }, { expectDenied: true });

  await check('4a', 'Report page without a screenshot: the issue is stored and listed', async () => {
    if (await ben.page.locator('.screenshot-remove').count()) await ben.page.locator('.screenshot-remove').first().click();
    await ben.page.fill('#issue-title', TITLE);
    await ben.page.fill('#issue-desc', 'After a reload the notes box on the sheet is empty again.');
    await ben.page.locator('form.issue-form .submit-btn').click();
    await ben.page.waitForURL(u => u.pathname === '/bugs', { timeout: 30_000 });
    await ben.page.locator('.issue-row .issue-title', { hasText: TITLE }).waitFor({ timeout: 30_000 });
    await shot(ben.page, '04a-ben-issue-listed');
    const issue = (await list('issues')).find(i => i.title === TITLE);
    must(issue, 'no issue document');
    must(issue.reporterUid === ids.ben && issue.votes === 1 && issue.status === 'reported' && issue.screenshots.length === 0, JSON.stringify(issue).slice(0, 300));
    issueId = issue.id;
    return `issues/${issueId}`;
  });

  if (issueId) {
    await check('4b', 'Tracker: non-owners see no owner controls; a user upvotes and takes it back, the reporter un-votes and re-votes', async () => {
      await open(ava.page, `/bugs/${issueId}`);
      await ava.page.locator('.issue-title-row h1', { hasText: TITLE }).waitFor({ timeout: 30_000 });
      await pause(1500);   // meta/site read
      must(await ava.page.locator('.admin-panel').count() === 0, 'Ava (not the owner) is shown Admin Controls');
      const vote = ava.page.locator('.vote-btn');
      await vote.click();
      const up = await until(async () => { const i = await get(`issues/${issueId}`); return i?.votes === 2 && i.voters.includes(ids.ava) ? i : null; });
      must(up, `after upvote: ${JSON.stringify(await get(`issues/${issueId}`))}`);
      await ava.page.locator('.vote-btn.voted:not([disabled])').waitFor({ timeout: 10_000 });
      await vote.click();
      const down = await until(async () => { const i = await get(`issues/${issueId}`); return i?.votes === 1 && !i.voters.includes(ids.ava) ? i : null; });
      must(down, `after un-vote: ${JSON.stringify(await get(`issues/${issueId}`))}`);
      await open(ben.page, `/bugs/${issueId}`);
      await ben.page.locator('.issue-title-row h1', { hasText: TITLE }).waitFor({ timeout: 30_000 });
      await pause(1500);
      must(await ben.page.locator('.admin-panel').count() === 0, 'Ben (not the owner) is shown Admin Controls');
      // The reporter's own vote (filed with the issue): taken back, then given again.
      await ben.page.locator('.vote-btn.voted:not([disabled])').click({ timeout: 10_000 });
      const none = await until(async () => { const i = await get(`issues/${issueId}`); return i?.votes === 0 && i.voters.length === 0 ? i : null; });
      must(none, `after the reporter's un-vote: ${JSON.stringify(await get(`issues/${issueId}`))}`);
      await ben.page.locator('.vote-btn:not(.voted):not([disabled])').click({ timeout: 10_000 });
      const again = await until(async () => { const i = await get(`issues/${issueId}`); return i?.votes === 1 && i.voters.includes(ids.ben) ? i : null; });
      must(again, `after the reporter's re-vote: ${JSON.stringify(await get(`issues/${issueId}`))}`);
      return 'Ava 1→2→1, Ben (reporter) 1→0→1';
    });
    await check('4c', 'Tracker: a non-owner\'s comment is stored with isAdmin false and shows no DEV badge', async () => {
      const text = 'Same here on Firefox — notes vanish after a reload.';
      await ava.page.fill('.comment-form textarea', text);
      await ava.page.locator('.comment-form .submit-btn').click();
      const row = ava.page.locator('.comment', { has: ava.page.locator('.comment-body', { hasText: text }) });
      await row.waitFor({ timeout: 20_000 });
      const c = await until(async () => (await list(`issues/${issueId}/comments`)).find(x => x.authorUid === ids.ava));
      must(c, 'no comment document');
      must(c.isAdmin === false, `isAdmin ${c.isAdmin}`);
      must(await row.locator('.admin-badge').count() === 0, 'DEV badge on a non-owner comment');
    });
    await check('4d', 'Tracker: the site owner gets Admin Controls, changes the status; the owner\'s comment carries DEV (isAdmin true)', async () => {
      await open(owen.page, '/about');
      await signInViaForm(owen.page, EMAIL.owen);
      await open(owen.page, `/bugs/${issueId}`);
      await owen.page.locator('.admin-panel').waitFor({ timeout: 30_000 });
      await owen.page.locator('.admin-toggle').click();
      await owen.page.selectOption('.admin-controls select', 'resolved');
      await owen.page.fill('.admin-controls input[placeholder^="Resolution"]', 'Notes are saved with the sheet again.');
      await owen.page.fill('.admin-controls input[placeholder^="Version"]', '0.8.368');
      await owen.page.locator('.admin-controls .submit-btn').click();
      const resolved = await until(async () => (await get(`issues/${issueId}`))?.status === 'resolved');
      must(resolved, `status ${(await get(`issues/${issueId}`))?.status}`);
      const text = 'Fixed in 0.8.368 — thanks for the report.';
      await owen.page.fill('.comment-form textarea', text);
      await owen.page.locator('.comment-form .submit-btn').click();
      const c = await until(async () => (await list(`issues/${issueId}/comments`)).find(x => x.authorUid === ids.owen));
      must(c, 'no owner comment document');
      must(c.isAdmin === true, `owner comment isAdmin ${c.isAdmin}`);
      await open(owen.page, `/bugs/${issueId}`);
      const row = owen.page.locator('.comment', { has: owen.page.locator('.comment-body', { hasText: text }) });
      await row.locator('.admin-badge', { hasText: 'DEV' }).waitFor({ timeout: 20_000 });
      await shot(owen.page, '04d-owner-resolved-dev-comment');
    });
    await check('4e', 'Tracker: a non-owner reopens the resolved issue (status back to reported, reopen comment)', async () => {
      await open(ben.page, `/bugs/${issueId}`);
      await ben.page.locator('.reopen-btn').click({ timeout: 30_000 });
      const back = await until(async () => (await get(`issues/${issueId}`))?.status === 'reported');
      must(back, `status ${(await get(`issues/${issueId}`))?.status}`);
      const c = (await list(`issues/${issueId}/comments`)).find(x => x.authorUid === ids.ben && x.action === 'reopen');
      must(c && c.isAdmin === false, `reopen comment ${JSON.stringify(c)}`);
      await ben.page.locator('.status-badge', { hasText: 'reported' }).waitFor({ timeout: 10_000 });
      await shot(ben.page, '04e-ben-reopened');
    });
  } else {
    for (const [id, n] of [['4b', 'votes / no owner controls'], ['4c', 'non-owner comment'], ['4d', 'owner status + DEV'], ['4e', 'reopen']]) skip(id, n, 'no issue was filed in 4a');
  }

  // ── 5. Homebrew packs ────────────────────────────────────────────────────────────────
  async function createPackViaPage(page, name, visibility) {
    await open(page, '/homebrew');
    await page.locator('.hb-create-btn').click({ timeout: 30_000 });
    const modal = page.locator('.modal', { hasText: 'New Homebrew Pack' });
    await modal.locator('input.form-input').first().fill(name);
    await modal.locator('textarea.form-textarea').fill(`${name}: made by the site check.`);
    await modal.locator('select.form-select').selectOption(visibility);
    await modal.locator('.modal-btn--confirm').click();
    await page.waitForURL(u => /^\/homebrew\/[A-Za-z0-9]{20}$/.test(u.pathname), { timeout: 30_000 });
    return new URL(page.url()).pathname.split('/').pop();
  }
  const PACK = 'Site Check Feats';
  let packId = null;
  await check('5a', 'Homebrew: the owner makes a public pack and adds one entry through the pages', async () => {
    await open(ava.page, '/about');   // a fresh page load: the session's profile is read again
    packId = await createPackViaPage(ava.page, PACK, 'public');
    const pack = await get(`homebrewPacks/${packId}`);
    must(pack?.visibility === 'public' && pack.ownerUid === ids.ava && pack.ownerUsername === U.ava, JSON.stringify(pack).slice(0, 300));
    await open(ava.page, `/homebrew/${packId}/new/feat`);
    await ava.page.locator('.editor-form input.form-input[maxlength="120"]').first().fill('Steady Hands');
    await ava.page.locator('.editor-btn--save').click();
    await ava.page.waitForURL(u => u.pathname === `/homebrew/${packId}`, { timeout: 30_000 }).catch(async () => {
      throw new Error(`the editor stayed: "${(await ava.page.locator('.editor-error').innerText().catch(() => '(no error)')).trim()}"`);
    });
    const entries = await until(async () => { const e = await list(`homebrewPacks/${packId}/entries`); return e.length ? e : null; });
    must(entries?.length === 1 && entries[0].name === 'Steady Hands', `entries ${JSON.stringify(entries)?.slice(0, 200)}`);
    const counted = await until(async () => (await get(`homebrewPacks/${packId}`))?.entryCount === 1);
    must(counted, `entryCount ${(await get(`homebrewPacks/${packId}`))?.entryCount}`);
    return `homebrewPacks/${packId}`;
  });

  if (packId) {
    await check('5b', 'Homebrew: the pack\'s owner is not offered rating, endorsing or subscribing, nor Featured', async () => {
      await open(ava.page, `/pack/${packId}`);
      await ava.page.locator('.pack-header h1', { hasText: PACK }).waitFor({ timeout: 30_000 });
      await pause(1500);
      await ava.page.locator('.owner-note', { hasText: "Can't rate your own pack" }).waitFor({ timeout: 10_000 });
      const actions = await ava.page.locator('.pack-actions').innerText();
      must(!/Subscribe|Worked at my table|Feature/.test(actions), `owner sees: ${actions.replace(/\s+/g, ' ')}`);
    });
    await check('5c', `Homebrew: a reader rates 4 stars; onPackRatingWritten sets ratingCount 1 / ratingAverage 4`, async () => {
      await open(ben.page, `/pack/${packId}`);
      await ben.page.locator('.pack-header h1', { hasText: PACK }).waitFor({ timeout: 30_000 });
      await ben.page.locator('.rating-stars .star-btn').nth(3).click();
      await ben.page.locator('.confirm-input').fill('Ran it last week; the feat reads cleanly.');
      await ben.page.locator('.confirm-actions .btn--primary').click();
      const rating = await until(() => get(`homebrewPacks/${packId}/ratings/${ids.ben}`));
      must(rating?.stars === 4 && rating.uid === ids.ben, `rating ${JSON.stringify(rating)}`);
      await ben.page.locator('.your-rating', { hasText: '4' }).waitFor({ timeout: 10_000 });
      if (!WITH_FUNCTIONS) return 'rating stored; the recount is NOT CHECKED (no Functions emulator)';
      const pack = await until(async () => { const p = await get(`homebrewPacks/${packId}`); return p?.ratingCount === 1 ? p : null; }, 90_000, 1000);
      must(pack, `ratingCount ${(await get(`homebrewPacks/${packId}`))?.ratingCount} after 90 s`);
      must(pack.ratingAverage === 4, `ratingAverage ${pack.ratingAverage}`);
      await open(ben.page, `/pack/${packId}`);
      await ben.page.locator('.rating-text', { hasText: '4.0' }).waitFor({ timeout: 20_000 });
      return 'ratingCount 1, ratingAverage 4 (written by the function), page shows 4.0';
    });
    await check('5d', 'Homebrew: a reader endorses ("Worked at my table") and un-endorses; endorseCount 0 → 1 → 0', async () => {
      must(((await get(`homebrewPacks/${packId}`))?.endorseCount ?? 0) === 0, 'endorseCount not 0 at the start');
      const btn = ben.page.locator('.pack-actions .action-btn', { hasText: 'Worked at my table' });
      await btn.click();
      const one = await until(async () => (await get(`homebrewPacks/${packId}`))?.endorseCount === 1);
      must(one, `after endorse: endorseCount ${(await get(`homebrewPacks/${packId}`))?.endorseCount}`);
      must(await get(`homebrewPacks/${packId}/endorsements/${ids.ben}`), 'no endorsement document');
      await ben.page.locator('.pack-actions .action-btn--subscribed', { hasText: 'Worked at my table' }).waitFor({ timeout: 10_000 });
      await ben.page.locator('.pack-actions .action-btn:not([disabled])', { hasText: 'Worked at my table' }).click();
      const zero = await until(async () => (await get(`homebrewPacks/${packId}`))?.endorseCount === 0);
      must(zero, `after un-endorse: endorseCount ${(await get(`homebrewPacks/${packId}`))?.endorseCount}`);
      must(!(await get(`homebrewPacks/${packId}/endorsements/${ids.ben}`)), 'the endorsement document is still there');
    });
    await check('5e', 'Homebrew: a reader subscribes and unsubscribes; subscriberCount 0 → 1 → 0', async () => {
      const sub = ben.page.locator('.pack-actions .action-btn').filter({ hasText: /^\s*Subscribe\s*$/ });
      await sub.click();
      const one = await until(async () => (await get(`homebrewPacks/${packId}`))?.subscriberCount === 1);
      must(one, `after subscribe: subscriberCount ${(await get(`homebrewPacks/${packId}`))?.subscriberCount}`);
      must((await get(`users/${ids.ben}`))?.subscribedPackIds?.includes(packId), 'users.subscribedPackIds misses the pack');
      must(await get(`homebrewPacks/${packId}/subscribers/${ids.ben}`), 'no subscriber document');
      await ben.page.locator('.pack-actions .action-btn', { hasText: 'Subscribed' }).click({ timeout: 15_000 });
      const zero = await until(async () => (await get(`homebrewPacks/${packId}`))?.subscriberCount === 0);
      must(zero, `after unsubscribe: subscriberCount ${(await get(`homebrewPacks/${packId}`))?.subscriberCount}`);
      must(!(await get(`users/${ids.ben}`))?.subscribedPackIds?.includes(packId), 'users.subscribedPackIds still has the pack');
    });
    await check('8', 'Content report: a reader reports the pack through its Report control; reports/{id} is stored with status new', async () => {
      await ben.page.locator('.pack-report').click();
      const modal = ben.page.locator('.modal-backdrop .modal', { hasText: 'Report Content' });
      await modal.waitFor({ timeout: 10_000 });
      await modal.locator('.reason-option', { hasText: 'Spam' }).click();
      await modal.locator('.form-textarea').fill('Looks like a copy of an official feat list.');
      await modal.locator('.btn--danger').click();
      await modal.locator('.submitted-msg').waitFor({ timeout: 20_000 });
      await shot(ben.page, '08-ben-report-sent');
      const r = await until(async () => (await list('reports')).find(x => x.reporterUid === ids.ben && x.targetId === packId));
      must(r, 'no reports document');
      must(r.status === 'new' && r.targetType === 'pack' && r.reason === 'spam' && r.reporterUsername === U.ben, JSON.stringify(r).slice(0, 300));
      await modal.locator('.btn--primary', { hasText: 'Close' }).click();
    });
    await check('5f', 'Homebrew: only the site owner is shown Feature, and toggling it sets featured', async () => {
      await ben.page.reload({ waitUntil: 'domcontentloaded' });
      await ben.page.locator('.pack-header h1', { hasText: PACK }).waitFor({ timeout: 30_000 });
      await pause(1500);
      must(!/Feature/.test(await ben.page.locator('.pack-actions').innerText()), 'a reader is shown Feature');
      await open(owen.page, `/pack/${packId}`);
      await owen.page.locator('.pack-actions .action-btn', { hasText: '☆ Feature' }).click({ timeout: 30_000 });
      const featured = await until(async () => (await get(`homebrewPacks/${packId}`))?.featured === true);
      must(featured, `featured ${(await get(`homebrewPacks/${packId}`))?.featured}`);
      await owen.page.locator('.featured-badge').waitFor({ timeout: 10_000 });
      await shot(owen.page, '05f-owner-featured');
    });
  } else {
    for (const [id, n] of [['5b', 'owner not offered rating'], ['5c', 'rating + recount'], ['5d', 'endorse'], ['5e', 'subscribe'], ['8', 'content report'], ['5f', 'featured']]) skip(id, n, 'no pack was made in 5a');
  }

  // ── 6. Unlisted content ──────────────────────────────────────────────────────────────
  const UNLISTED_PACK = 'Site Check Link-Only Pack';
  let unlistedPackId = null;
  await check('6a', 'Unlisted pack: made through the page; a reader and a signed-out visitor open it by its link', async () => {
    unlistedPackId = await createPackViaPage(ava.page, UNLISTED_PACK, 'unlisted');
    must((await get(`homebrewPacks/${unlistedPackId}`))?.visibility === 'unlisted', 'not stored as unlisted');
    for (const s of [ben, visitor]) {
      await open(s.page, `/pack/${unlistedPackId}`);
      await s.page.locator('.pack-header h1', { hasText: UNLISTED_PACK }).waitFor({ timeout: 30_000 });
    }
    await shot(visitor.page, '06a-visitor-unlisted-pack');
  });
  await check('6b', 'Unlisted pack: not on Homebrew → Browse nor Community → Homebrew Packs (the public pack is)', async () => {
    await open(ben.page, '/homebrew');
    await ben.page.locator('.hb-tab', { hasText: 'Browse' }).click({ timeout: 30_000 });
    await ben.page.locator(`text=${PACK}`).first().waitFor({ timeout: 30_000 });
    must(await ben.page.locator(`text=${UNLISTED_PACK}`).count() === 0, 'the unlisted pack is listed on Browse');
    await open(visitor.page, '/community');
    await visitor.page.locator('.tab-btn', { hasText: 'Homebrew Packs' }).click({ timeout: 30_000 });
    await visitor.page.locator('.pack-name', { hasText: PACK }).first().waitFor({ timeout: 30_000 });
    must(await visitor.page.locator(`text=${UNLISTED_PACK}`).count() === 0, 'the unlisted pack is listed on Community');
  });

  const CHAR_UNLISTED = 'Site Check Link Hero';
  const CHAR_PUBLIC = 'Site Check Gallery Hero';
  let charId = null;
  let charPublicId = null;
  let shareVia = '';
  await check('6c', 'Unlisted character: the owner\'s sheet "Copy Share Link" makes it unlisted; a reader and a visitor open /character/<id>', async () => {
    // Making a character means running the builder, which needs the compendium API; the check saves it with the
    // builder's own save function (saveCharacter) and an empty builder payload, through page.evaluate.
    const made = await ava.page.evaluate(async ({ uid, names }) => {
      const fb = await import('/src/firebase.ts');
      const { useBuilderV3Store } = await import('/src/stores/builder-v3.ts');
      const payload = { ...useBuilderV3Store().serializePayload(), level: 1 };
      const out = [];
      for (const name of names) out.push(await fb.saveCharacter(uid, null, { name, level: 1, raceName: null, className: null, payload }));
      return out;
    }, { uid: ids.ava, names: [CHAR_UNLISTED, CHAR_PUBLIC] });
    [charId, charPublicId] = made;
    must((await get(`characters/${charId}`))?.visibility === 'private', 'a new character is not private');
    await open(ava.page, `/sheet?load=${charId}`);
    const share = ava.page.locator('.sb-btn', { hasText: 'Copy Share Link' });
    const usable = await share.waitFor({ timeout: 30_000 }).then(() => share.isEnabled()).catch(() => false);
    if (usable) {
      await share.click();
      shareVia = 'the sheet\'s Copy Share Link';
    } else {
      // Fallback, said in the report: the function that button calls.
      await ava.page.evaluate(async (id) => (await import('/src/firebase.ts')).updateCharacterVisibility(id, 'unlisted'), charId);
      shareVia = 'page.evaluate updateCharacterVisibility (Copy Share Link was not usable on this sheet)';
    }
    const unl = await until(async () => (await get(`characters/${charId}`))?.visibility === 'unlisted');
    must(unl, `visibility ${(await get(`characters/${charId}`))?.visibility} via ${shareVia}`);
    await shot(ava.page, '06c-ava-sheet-share');
    for (const s of [ben, visitor]) {
      await open(s.page, `/character/${charId}`);
      const found = await s.page.locator('.sb-char-name', { hasText: CHAR_UNLISTED }).waitFor({ state: 'attached', timeout: 45_000 }).then(() => true).catch(() => false);
      if (!found) {
        await shot(s.page, `06c-${s.label}-character-FAILED`);
        const nf = await s.page.locator('text=This character is not here').count();
        throw new Error(`${s.label}: ${nf ? '"This character is not here"' : 'the character never showed'}`);
      }
    }
    await shot(visitor.page, '06c-visitor-unlisted-character');
    return `made unlisted via ${shareVia}`;
  });
  await check('6d', 'Unlisted character: not on Community → Characters (a public one made through My Characters is)', async () => {
    must(charPublicId, 'no second character');
    await open(ava.page, '/characters');
    const card = ava.page.locator('.char-card', { has: ava.page.locator('.char-name', { hasText: CHAR_PUBLIC }) });
    await card.locator('.char-menu-btn').click({ timeout: 30_000 });
    await card.locator('.char-menu-item', { hasText: 'Make Public' }).click();
    await ava.page.locator('.confirm-actions .btn--primary', { hasText: 'Publish' }).click();
    const pub = await until(async () => (await get(`characters/${charPublicId}`))?.visibility === 'public');
    must(pub, 'Make Public did not store visibility public');
    await open(visitor.page, '/community');
    await visitor.page.locator('.char-card-name', { hasText: CHAR_PUBLIC }).waitFor({ timeout: 30_000 });
    must(await visitor.page.locator('.char-card-name', { hasText: CHAR_UNLISTED }).count() === 0, 'the unlisted character is on Community');
    await shot(visitor.page, '06d-visitor-community-characters');
  });

  // ── 7. Crash telemetry ───────────────────────────────────────────────────────────────
  const crashes = async (nonce) => (await list('error_reports')).filter(r => String(r.message ?? '').includes(nonce));
  await check('7a', 'Crash telemetry signed out: the app\'s reporter files error_reports (uid null)', async () => {
    const nonce = `${PROBE} (signed out) ${randomBytes(3).toString('hex')}`;
    await open(visitor.page, '/about');
    await pause(1000);
    await throwInPage(visitor.page, nonce);
    const got = await until(async () => { const c = await crashes(nonce); return c.length ? c : null; });
    must(got?.length === 1, `error_reports with the probe: ${got?.length ?? 0}`);
    must(got[0].uid === null && got[0].type === 'auto' && got[0].source === 'unhandledrejection', JSON.stringify(got[0]).slice(0, 300));
  });
  await check('7b', 'Crash telemetry signed in: the app\'s reporter files error_reports (uid = the account)', async () => {
    const nonce = `${PROBE} (signed in) ${randomBytes(3).toString('hex')}`;
    await open(ben.page, '/about');
    await ben.page.waitForSelector(signedInMarker, { timeout: 30_000 });
    await throwInPage(ben.page, nonce);
    const got = await until(async () => { const c = await crashes(nonce); return c.length ? c : null; });
    must(got?.length === 1, `error_reports with the probe: ${got?.length ?? 0}`);
    must(got[0].uid === ids.ben, `uid ${got[0].uid}`);
  });

  // ── 9. Permission errors on ordinary pages ─────────────────────────────────────────────
  currentStep = 'final';
  await pause(1500);
  const reports = (await list('error_reports')).filter(r => !String(r.message ?? '').includes(PROBE));
  const deniedReports = reports.filter(r => PERMISSION.test(`${r.message} ${r.stack ?? ''}`));
  const isProbe = (e) => e.text.includes(PROBE);
  const denied = consoleErrors.filter(e => !isProbe(e)
    && (PERMISSION.test(e.text) || (EMULATOR_REFUSAL.test(e.kind) && EMULATOR_HOSTS.test(e.text))));
  const unexpected = denied.filter(e => !expectDeniedIn.has(e.step));
  const expected = denied.filter(e => expectDeniedIn.has(e.step));
  for (const e of expected) note(`expected refusal in ${e.step} (${e.label} on ${e.page}): ${e.text.slice(0, 220)}`);
  await check('9', 'No permission-denied / "Missing or insufficient permissions" on the pages driven (console, page errors, filed crash reports)', async () => {
    const lines = [
      ...unexpected.map(e => `[${e.step}] ${e.label} ${e.page} ${e.kind}: ${e.text.slice(0, 240)}`),
      ...deniedReports.map(r => `[error_reports] ${r.route ?? r.url}: ${String(r.message).slice(0, 200)} (component ${r.component ?? '-'})`),
    ];
    must(lines.length === 0, `${lines.length} seen:\n      ${lines.join('\n      ')}`);
    // The positive control: 4g's refused issue write must have been seen, or the watch is blind and a zero means nothing.
    must(!expectDeniedIn.has('4g') || expected.length > 0, 'the watch saw no refusal even in 4g (where one is certain) — it cannot be trusted');
    return `none outside 4g; the watch saw 4g's expected refusal ${expected.length}×; ${reports.length} other crash report(s) filed`;
  });
  if (reports.length) for (const r of reports) note(`crash report filed by the app during the run: ${r.route ?? r.url} — ${String(r.message).slice(0, 200)}`);
} catch (e) {
  log('HARNESS ERROR', e?.stack ?? e);
  results.push({ id: 'harness', name: 'harness', ok: false, detail: String(e?.message ?? e) });
} finally {
  writeFileSync(`${OUT}/results.json`, JSON.stringify({ results, notes, ids: Object.keys(ids) }, null, 2));
  writeFileSync(`${OUT}/errors.json`, JSON.stringify(consoleErrors, null, 2));
  try { await browser?.close(); } catch { /* closed */ }
  try { await viteServer?.close(); } catch { /* closed */ }
  try { hookServer?.close(); } catch { /* closed */ }
  if (WITH_FUNCTIONS) notes.push(`the stand-in Discord webhook took ${hookCalls.length} call(s): ${[...new Set(hookCalls.map(c => c.replace(/standin-\d+/, '<id>')))].join(', ') || 'none'}`);
  const failed = results.filter(r => r.ok === false);
  const skipped = results.filter(r => r.ok === null);
  console.log('\n── site browser check ──');
  for (const r of results) console.log(`${r.ok === true ? 'PASS' : r.ok === false ? 'FAIL' : 'SKIP'}  ${r.id.padEnd(3)} ${r.name}${r.ok === true || !r.detail ? '' : ` — ${r.detail}`}`);
  if (notes.length) { console.log('\nnotes:'); for (const n of notes) console.log(`  - ${n}`); }
  console.log(`\n${results.length - failed.length - skipped.length}/${results.length} PASS${failed.length ? ` · ${failed.length} FAIL` : ''}${skipped.length ? ` · ${skipped.length} SKIP` : ''} · ${Math.round((Date.now() - t0) / 1000)} s · console/page/request errors logged: ${consoleErrors.length} (${OUT}/errors.json)`);
  process.exit(failed.length ? 1 : 0);
}
