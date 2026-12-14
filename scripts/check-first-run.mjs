#!/usr/bin/env node
/**
 * The first-run check: does a fresh copy of this repository run on a machine that has never seen it, with the two
 * commands the README gives (npm run setup, npm run local)?
 *
 *   node scripts/check-first-run.mjs                    the "no data" level: empty compendium tables
 *   node scripts/check-first-run.mjs --pack <file>      also loads a data pack, builds a character and starts a
 *                                                       practice delve
 *   options: --keep (leave the copy), --reuse <dir> (reuse a copy this check made and kept: files are copied over
 *            again and `npm ci` runs again only when package-lock.json changed), --base <dir> (where the copy goes;
 *            default C:\tmp on Windows, the system temp folder elsewhere), --out <dir> (screenshots and logs;
 *            default .local/first-run-check/<time>), --no-functions (run without the Functions emulator)
 *
 * What it does:
 *  1. copies the repository's files (tracked files and new files git does not ignore, as they are on disk) into a
 *     new folder outside the repository, leaving out what the public copy will not have: the licensed map art, the
 *     map textures, the production settings files and the generated start-up data;
 *  2. installs there (npm ci) and runs `npm run setup` there, twice (the second run must change nothing);
 *  3. starts `npm run local` there on its OWN ports (LOCAL_* variables) with its OWN database folder (the copy's
 *     .pg-data), and checks that the seed ran and that a second seed changes nothing;
 *  4. in a headless browser: opens the app, signs in with the seeded DM through the sign-in form, opens the sample
 *     campaign, its table, and the map editor; with --pack also builds a character through the builder's first
 *     steps and starts a practice delve;
 *  5. with the Functions emulator: a session recap written to the campaign gives the player a notification;
 *  6. stops it the way a developer's Ctrl+C does, starts it again (the accounts must still be there, and the seed
 *     must not run again), stops it again;
 *  7. checks that every port it used is free, and deletes the copy (only a folder that holds the marker file this
 *     check wrote).
 * Exit 0 only when every step passed. A step that could not run counts as a failure.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync,
} from 'node:fs';
import os from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_PROJECT_ID, PORTS } from './local/config.mjs';
import { isPortFree, npmCli, pause, processTree, startChild, stopTree, waitExit } from './local/procs.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const MARKER = '.first-run-check-marker';

// ── Arguments ───────────────────────────────────────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const KEEP = argv.includes('--keep');
const FUNCTIONS = !argv.includes('--no-functions');
const PACK = opt('--pack') ? resolve(opt('--pack')) : null;
const REUSE = opt('--reuse') ? resolve(opt('--reuse')) : null;
const BASE = resolve(opt('--base') ?? process.env.FIRST_RUN_BASE ?? (WIN ? 'C:\\tmp' : os.tmpdir()));
const OUT = resolve(opt('--out') ?? join(REPO, '.local', 'first-run-check', new Date().toISOString().replace(/[:.]/g, '-')));
for (const a of argv) {
  if (a.startsWith('--') && !['--keep', '--no-functions', '--pack', '--reuse', '--base', '--out'].includes(a)) {
    console.error(`Unknown option: ${a}`); process.exit(2);
  }
}
if (PACK && !existsSync(PACK)) { console.error(`--pack: no file at ${PACK}`); process.exit(2); }

/** This check's own ports: never the defaults, so it can run beside a developer's npm run local. */
const P = {
  db: 5543, api: 3191, client: 5191, auth: 9291, firestore: 8281, firestoreWs: 9192, storage: 9391,
  functions: 5091, eventarc: 9591, tasks: 9691, hub: 4639, logging: 4739, ui: 4091,
};
const portEnv = Object.fromEntries(Object.entries(P).map(([k, v]) => [PORTS[k].env, String(v)]));

/** What the public copy leaves out (and what must never travel into a copy). */
const LEAVE_OUT = [
  /^plans\//, /^\.claude\//, /^\.local\//,
  /^packages\/client\/public\/assets\/dndungeon(_whimsical)?\//, /^packages\/client\/src\/data\/site-art\//,
  /^packages\/client\/public\/images\/dndungeon_/, /^packages\/client\/public\/textures\//,
  /(^|\/)\.env(\.[^/]*)?$/, /^functions\/\.secret\.local$/,
  /^packages\/client\/public\/data\/(manifest\.json|name-map\.[^/]*\.json|scaffolding\.[^/]*\.json|coverage-residual\.[^/]*\.json)$/,
];
const KEEP_ENV_EXAMPLE = /(^|\/)\.env\.example$/;

mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const log = (text) => {
  const line = `[first-run +${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s] ${text}`;
  console.log(line);
  appendFileSync(join(OUT, 'check.log'), line + '\n');
};
const results = [];
const facts = {};
let failed = false;
async function step(name, fn, { needs = true } = {}) {
  if (!needs || failed) {
    results.push({ name, ok: false, ms: 0, detail: 'not run: an earlier step failed' });
    log(`SKIP ${name} (not run: an earlier step failed; counts as a failure)`);
    return undefined;
  }
  const s = Date.now();
  log(`.... ${name}`);
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - s, detail: detail ?? '' });
    log(`ok   ${name} (${((Date.now() - s) / 1000).toFixed(1)} s)${detail ? ` — ${detail}` : ''}`);
    return detail;
  } catch (e) {
    failed = true;
    if (dmPage) await shot(dmPage, `FAILED-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}`);
    results.push({ name, ok: false, ms: Date.now() - s, detail: String(e?.message ?? e).slice(0, 1500) });
    log(`FAIL ${name} — ${String(e?.message ?? e).slice(0, 1500)}`);
    return undefined;
  }
}
/** A step that must run whatever happened before (stopping, cleaning up). */
async function always(name, fn) {
  const was = failed;
  failed = false;
  await step(name, fn);
  failed = failed || was;
}

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function run(name, command, args, { cwd, env, timeoutMs = 30 * 60_000 } = {}) {
  const file = join(OUT, `${name}.log`);
  return new Promise((resolvePromise, reject) => {
    const child = startChild(name, command, args, { cwd, env, quiet: true, onLine: (l) => appendFileSync(file, l + '\n') });
    const timer = setTimeout(() => { stopTree(child); reject(new Error(`${name} took longer than ${timeoutMs / 60000} minutes`)); }, timeoutMs);
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
    // 'close', not 'exit': the output is read only once the child's streams have ended.
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise(readFileSync(file, 'utf8'));
      else reject(new Error(`${name} exited with ${code}. Last lines:\n${tail(file, 25)}`));
    });
  });
}
function tail(file, n) {
  try { return readFileSync(file, 'utf8').trim().split('\n').slice(-n).join('\n'); } catch { return '(no output)'; }
}
function dirSizeMb(dir) {
  let total = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { try { total += statSync(p).size; } catch { /* gone */ } }
    }
  };
  walk(dir);
  return Math.round(total / 1048576);
}
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

// Firestore and Auth emulator calls for checking (the emulators' own "owner" access, accepted by nothing real).
const FS = `http://127.0.0.1:${P.firestore}/v1/projects/${LOCAL_PROJECT_ID}/databases/(default)/documents`;
const OWNER = { Authorization: 'Bearer owner' };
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
async function fsList(path) {
  const r = await fetch(`${FS}/${path}?pageSize=300`, { headers: OWNER });
  if (!r.ok) return [];
  const j = await r.json();
  return (j.documents ?? []).map(d => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, dec(v)])) }));
}
async function fsGet(path) {
  const r = await fetch(`${FS}/${path}`, { headers: OWNER });
  if (!r.ok) return null;
  const j = await r.json();
  return Object.fromEntries(Object.entries(j.fields ?? {}).map(([k, v]) => [k, dec(v)]));
}
async function fsCreate(path, fields) {
  const enc = (v) => typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { booleanValue: !!v };
  const r = await fetch(`${FS}/${path}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...OWNER },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, enc(v)])) }),
  });
  if (!r.ok) throw new Error(`write ${path}: ${r.status} ${await r.text()}`);
}
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out after ${Math.round(ms / 1000)} s waiting for ${what}`);
    await pause(500);
  }
}

// ── The copy ────────────────────────────────────────────────────────────────────────────────────────────────────────
let COPY = REUSE;
let token = null;
const copyEnv = () => {
  const env = { ...process.env, ...portEnv, LOCAL_EMULATOR_UI: 'off' };
  for (const k of Object.keys(env)) if (/^(npm_config_|npm_package_|npm_lifecycle_|INIT_CWD$)/i.test(k)) delete env[k];
  for (const k of ['GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_SERVICE_ACCOUNT_KEY', 'DATABASE_URL', 'DEV_API_TARGET', 'LOCAL_DB_DIR']) delete env[k];
  return env;
};

function copyFiles() {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'buffer', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${r.stderr}`);
  const files = [...new Set(r.stdout.toString('utf8').split('\0').filter(Boolean))];
  let n = 0; let skipped = 0; let bytes = 0;
  const outRel = relative(REPO, OUT).replace(/\\/g, '/');
  const inOut = (f) => !outRel.startsWith('..') && (f === outRel || f.startsWith(`${outRel}/`));
  for (const f of files) {
    if (inOut(f)) continue;
    if (LEAVE_OUT.some(re => re.test(f)) && !KEEP_ENV_EXAMPLE.test(f)) { skipped++; continue; }
    const src = join(REPO, f);
    let st;
    try { st = statSync(src); } catch { continue; }   // deleted in the working tree
    if (!st.isFile()) continue;
    const dst = join(COPY, f);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    n++; bytes += st.size;
  }
  return `${n} files (${Math.round(bytes / 1048576)} MB), ${skipped} left out as the public copy will not have them`;
}

let local = null;            // the running npm run local
let localTree = [];
let ready = null;

async function startLocal(label) {
  const file = join(OUT, `${label}.log`);
  const lines = [];
  ready = null;
  local = startChild(label, process.execPath, [join('scripts', 'local-run.mjs'), ...(FUNCTIONS ? [] : ['--no-functions'])], {
    cwd: COPY, env: copyEnv(), quiet: true,
    onLine: (l) => {
      appendFileSync(file, l + '\n');
      lines.push(l);
      if (l.startsWith('LOCAL-READY ')) ready = JSON.parse(l.slice('LOCAL-READY '.length));
    },
  });
  await until(() => ready || !local.alive(), 15 * 60_000, 'npm run local to report ready');
  if (!ready) throw new Error(`npm run local stopped before it was ready. Last lines:\n${tail(file, 30)}`);
  localTree = processTree(local.pid);
  return lines;
}

async function stopLocal(label) {
  if (!local) throw new Error('npm run local is not running');
  mkdirSync(join(COPY, '.local', 'run'), { recursive: true });
  writeFileSync(join(COPY, '.local', 'run', 'stop-request'), 'first-run check\n');
  const exited = await waitExit(local, 4 * 60_000);
  const code = local.exitCode;
  if (!exited) { stopTree(local, localTree); local = null; throw new Error(`${label}: npm run local did not stop within 4 minutes (stopped by force)`); }
  local = null;
  if (code !== 0) throw new Error(`${label}: npm run local exited with ${code}`);
  const busy = [];
  for (const [k, port] of Object.entries(P)) if (!(await isPortFree(port))) busy.push(`${k} ${port}`);
  if (busy.length) throw new Error(`ports still in use after the stop: ${busy.join(', ')}`);
  return 'stopped by request; every port free';
}

/** Windows: processes whose command line names the copy's folder (they can only be this check's). */
function leftoverProcesses() {
  if (!WIN || !COPY) return [];
  const needle = COPY.replace(/'/g, "''");
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${needle}') -and $_.ProcessId -ne ${process.pid} -and $_.ProcessId -ne $PID } | ForEach-Object { '{0}|{1}' -f $_.ProcessId, $_.Name }`],
  { encoding: 'utf8', windowsHide: true });
  return String(r.stdout ?? '').split(/\r?\n/).filter(Boolean);
}

// ── The browser ─────────────────────────────────────────────────────────────────────────────────────────────────────
let browser = null;
let dmPage = null;
const pageErrors = [];
const consoleErrors = [];
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${page.url()}: ${String(e).slice(0, 300)}`));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${page.url()}: ${m.text().slice(0, 300)}`); });
  return page;
}
let shotN = 0;
async function shot(page, name) {
  const file = join(OUT, `${String(++shotN).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file, fullPage: false }).catch(() => {});
  return file;
}
/** A first visit opens a guided tour a moment after the page loads: skip it as a person would (its button). */
async function skipTour(page) {
  const skip = page.locator('.tut-skip');
  for (let i = 0; i < 8; i++) {
    if (await skip.isVisible().catch(() => false)) { await skip.click().catch(() => {}); await pause(400); return true; }
    await pause(500);
  }
  return false;
}

// ── Run ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
log(`first-run check${PACK ? ' with a data pack' : ' (no data)'}; out ${OUT}`);
const busyBefore = [];
for (const [k, port] of Object.entries(P)) if (!(await isPortFree(port))) busyBefore.push(`${k} ${port}`);

await step('this check\'s ports are free', async () => {
  if (busyBefore.length) throw new Error(`in use: ${busyBefore.join(', ')} (another first-run check?)`);
  return Object.values(P).join(', ');
});

await step('copy the repository into a new folder', async () => {
  if (REUSE) {
    const m = existsSync(join(REUSE, MARKER)) ? JSON.parse(readFileSync(join(REUSE, MARKER), 'utf8')) : null;
    if (!m?.token) throw new Error(`${REUSE} is not a copy this check made (no ${MARKER})`);
    token = m.token;
    // What a fresh copy would not have: the saved emulator data, the seeded accounts and the files setup writes.
    // The installs (node_modules, the pinned CLI, functions/node_modules) stay; so does the database when a pack is
    // given (setup makes it again from empty before it loads the pack).
    for (const p of ['emulator-data', 'emulator-data.new', 'emulator-data.old', 'local-accounts.json', 'run']) {
      rmSync(join(REUSE, '.local', p), { recursive: true, force: true });
    }
    rmSync(join(REUSE, 'packages', 'client', '.env.development.local'), { force: true });
    rmSync(join(REUSE, 'functions', '.secret.local'), { force: true });
    // Without a pack the database starts from nothing too, as in a fresh copy.
    if (!PACK) rmSync(join(REUSE, '.pg-data'), { recursive: true, force: true });
  } else {
    mkdirSync(BASE, { recursive: true });
    let n = 1;
    while (existsSync(join(BASE, `h4e-first-run-${n}`))) n++;
    COPY = join(BASE, `h4e-first-run-${n}`);
    mkdirSync(COPY);
    token = randomBytes(16).toString('hex');
    writeFileSync(join(COPY, MARKER), JSON.stringify({ token, made: new Date().toISOString(), by: 'scripts/check-first-run.mjs' }) + '\n');
  }
  facts.copy = COPY;
  if (!relative(REPO, COPY).startsWith('..')) throw new Error('the copy must be outside the repository');
  return `${COPY}: ${copyFiles()}`;
});

await step('npm ci in the copy', async () => {
  const lock = join(COPY, 'package-lock.json');
  const m = JSON.parse(readFileSync(join(COPY, MARKER), 'utf8'));
  if (REUSE && m.installedLock === sha(lock) && existsSync(join(COPY, 'node_modules', '.package-lock.json'))) return 'skipped: package-lock.json unchanged since the install in this copy';
  const npm = npmCli();
  if (!npm) throw new Error('npm was not found beside this Node');
  await run('npm-ci', npm.command, [...npm.prefix, 'ci', '--no-audit', '--no-fund'], { cwd: COPY, env: copyEnv() });
  writeFileSync(join(COPY, MARKER), JSON.stringify({ ...m, installedLock: sha(lock) }) + '\n');
  facts.nodeModulesMb = dirSizeMb(join(COPY, 'node_modules'));
  return `node_modules ${facts.nodeModulesMb} MB`;
});

await step(`npm run setup in the copy${PACK ? ' (with the data pack)' : ''}`, async () => {
  const hadCli = existsSync(join(COPY, '.local', 'tools', 'firebase-tools', 'node_modules', 'firebase-tools'));
  const s = Date.now();
  const out = await run('setup-1', process.execPath, [join('scripts', 'setup.mjs'), ...(PACK ? ['--pack', PACK] : []), ...(FUNCTIONS ? [] : ['--no-functions'])], { cwd: COPY, env: copyEnv() });
  const cliLine = /installed in (\d+) s/.exec(out);
  if (!hadCli) {
    facts.firebaseCli = { seconds: cliLine ? Number(cliLine[1]) : null, mb: dirSizeMb(join(COPY, '.local', 'tools', 'firebase-tools')) };
  }
  if (FUNCTIONS) facts.functionsNodeModulesMb = dirSizeMb(join(COPY, 'functions', 'node_modules'));
  if (!existsSync(join(COPY, 'packages', 'client', '.env.development.local'))) throw new Error('setup did not write the client settings file');
  return `${Math.round((Date.now() - s) / 1000)} s${facts.firebaseCli ? `; Firebase CLI ${facts.firebaseCli.mb} MB in ${facts.firebaseCli.seconds} s` : ''}`;
});

await step('npm run setup again changes nothing', async () => {
  const settings = join(COPY, 'packages', 'client', '.env.development.local');
  const before = readFileSync(settings, 'utf8');
  const out = await run('setup-2', process.execPath, [join('scripts', 'setup.mjs'), ...(PACK ? ['--pack', PACK] : []), ...(FUNCTIONS ? [] : ['--no-functions'])], { cwd: COPY, env: copyEnv() });
  if (readFileSync(settings, 'utf8') !== before) throw new Error('the second setup rewrote the client settings');
  if (/applying:/.test(out)) throw new Error('the second setup applied a migration again');
  if (/Installing the Firebase CLI/.test(out)) throw new Error('the second setup installed the CLI again');
  if (PACK && !/not loading/.test(out)) throw new Error('the second setup did not recognise the loaded pack');
  return 'every step reported "already done"';
});

await step('npm run setup -- --dry-run changes nothing', async () => {
  const out = await run('setup-dry', process.execPath, [join('scripts', 'setup.mjs'), '--dry-run'], { cwd: COPY, env: copyEnv() });
  if (!/Dry run finished: nothing was changed/.test(out)) throw new Error('no dry-run ending');
  return 'ok';
});

await step('npm run local starts everything (first run, with the seed)', async () => {
  const lines = await startLocal('local-1');
  if (!lines.some(l => /seeding \(first run\)/.test(l))) throw new Error('the first run did not seed');
  const seedResult = lines.find(l => l.includes('SEED-RESULT'));
  facts.firstSeed = seedResult ? JSON.parse(seedResult.slice(seedResult.indexOf('{'))) : null;
  if (!ready.campaignId || !ready.mapId) throw new Error('no sample campaign or map in the ready line');
  if (!lines.some(l => /password local-only-/.test(l))) throw new Error('the seeded passwords were not printed');
  return `ready at ${ready.url}; seed made ${facts.firstSeed?.changes ?? '?'} changes`;
});

const accounts = () => JSON.parse(readFileSync(join(COPY, '.local', 'local-accounts.json'), 'utf8'));

await step('the seed run again changes nothing', async () => {
  const env = { ...copyEnv(), DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${P.db}/heroic4e` };
  const out = await run('seed-2', process.execPath, ['--import', 'tsx', '--import', './scripts/local/seed-env.mjs', 'scripts/local/seed.mjs'], { cwd: COPY, env });
  const line = out.split('\n').find(l => l.startsWith('SEED-RESULT '));
  const r = line ? JSON.parse(line.slice('SEED-RESULT '.length)) : null;
  if (!r) throw new Error('no SEED-RESULT line');
  if (r.changes !== 0) throw new Error(`the second seed made ${r.changes} change(s):\n${out.split('\n').filter(l => l.startsWith('  + ')).join('\n')}`);
  const a = accounts();
  const camp = await fsGet(`campaigns/${a.campaignId}`);
  if (!camp) throw new Error('the sample campaign is not in Firestore');
  if (!(camp.memberUids ?? []).includes(a.accounts.player.uid)) throw new Error('the player is not a member of the sample campaign');
  if (!(camp.sharedMapIds ?? []).includes(a.mapId)) throw new Error('the sample map is not shared with the campaign');
  const campaigns = await fsList('campaigns');
  if (campaigns.length !== 1) throw new Error(`${campaigns.length} campaigns (expected 1)`);
  return `0 changes; 1 campaign with ${camp.memberUids.length} members, map shared`;
});

await step('the browser opens', async () => {
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true });
  return chromium.name();
});

let campaignId = null;
await step('open the app and sign in as the seeded DM (the sign-in form)', async () => {
  const a = accounts();
  campaignId = a.campaignId;
  dmPage = await newPage();
  await dmPage.goto(ready.url, { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await dmPage.locator('button.auth-btn--primary', { hasText: 'Sign In' }).first().click({ timeout: 90_000 });
  await dmPage.locator('input[type=email]').fill(a.accounts.dm.email);
  await dmPage.locator('input[type=password]').fill(a.accounts.dm.password);
  await dmPage.locator('form.email-form button[type=submit]').click();
  await dmPage.locator('button.auth-btn--primary', { hasText: 'Sign In' }).waitFor({ state: 'detached', timeout: 30_000 });
  await shot(dmPage, 'signed-in-home');
  return a.accounts.dm.email;
});

await step('open the sample campaign', async () => {
  await dmPage.goto(`${ready.url}campaigns`, { waitUntil: 'domcontentloaded' });
  const card = dmPage.getByText('Sample Campaign').first();
  await card.waitFor({ timeout: 60_000 });
  await shot(dmPage, 'campaign-list');
  await dmPage.goto(`${ready.url}campaign/${campaignId}`, { waitUntil: 'domcontentloaded' });
  await dmPage.getByText('Sample Campaign').first().waitFor({ timeout: 60_000 });
  await dmPage.waitForTimeout(2500);
  await shot(dmPage, 'campaign-dashboard');
  const body = await dmPage.locator('body').innerText();
  if (/sample_player/.test(body)) return 'dashboard shows the player';
  return 'dashboard open';
});

await step('open the campaign\'s table', async () => {
  await dmPage.goto(`${ready.url}campaign/${campaignId}/vtt`, { waitUntil: 'domcontentloaded' });
  await dmPage.locator('canvas').first().waitFor({ timeout: 90_000 });
  await skipTour(dmPage);
  await dmPage.waitForTimeout(3000);
  const body = await dmPage.locator('body').innerText();
  await shot(dmPage, 'table');
  if (/Failed to load map|insufficient permissions/i.test(body)) throw new Error('the table says it could not load');
  return `canvas drawn${/Sample Room/.test(body) ? '; the sample map is listed' : ''}`;
});

await step('open the map editor', async () => {
  await dmPage.goto(`${ready.url}dm-tools/map-editor`, { waitUntil: 'domcontentloaded' });
  await dmPage.locator('canvas').first().waitFor({ timeout: 90_000 });
  await skipTour(dmPage);
  await dmPage.waitForTimeout(2500);
  await shot(dmPage, 'map-editor');
  const body = await dmPage.locator('body').innerText();
  facts.mapEditorSaysNoArt = /No art pack is installed/i.test(body);
  return facts.mapEditorSaysNoArt ? 'open; it says no art pack is installed' : 'open';
});

if (FUNCTIONS) {
  await step('Cloud Functions run: a session recap notifies the player', async () => {
    const a = accounts();
    await fsCreate(`campaigns/${campaignId}/recaps/first-run-check`, { title: 'First-run check recap', text: 'Made up by the first-run check.', authorUid: a.accounts.dm.uid });
    await until(async () => (await fsList(`users/${a.accounts.player.uid}/notifications`)).some(n => n.type === 'recap'), 60_000, 'the onRecapCreated trigger');
    return 'notification written by onRecapCreated';
  });
}

if (PACK) {
  await step('build a character through the builder (class, race, save)', async () => {
    const before = (await fsList('characters')).length;
    await dmPage.goto(`${ready.url}builder`, { waitUntil: 'domcontentloaded' });
    await skipTour(dmPage);
    const fighter = dmPage.getByRole('button', { name: /^Fighter\b/ }).first();
    await fighter.waitFor({ timeout: 120_000 });
    await shot(dmPage, 'builder-classes');
    await fighter.click();
    await dmPage.waitForTimeout(2500);
    await dmPage.getByRole('button', { name: 'Race' }).first().click();
    await dmPage.getByRole('button', { name: /^Human\b/ }).first().click();
    await dmPage.waitForTimeout(2500);
    await shot(dmPage, 'builder');
    await dmPage.locator('button.act-save').first().click();
    const nameBox = dmPage.getByPlaceholder('Character name');
    if (await nameBox.isVisible({ timeout: 5000 }).catch(() => false)) {
      await nameBox.fill('First-run Hero');
      await dmPage.getByRole('button', { name: 'Save', exact: true }).last().click();
    }
    const saved = await until(async () => (await fsList('characters')).find(c => c.name === 'First-run Hero'), 60_000, 'the saved character');
    facts.builtCharacter = { id: saved.id, race: saved.raceName, class: saved.className, level: saved.level };
    await shot(dmPage, 'builder-saved');
    return `saved "${saved.name}" (${saved.raceName} ${saved.className}); characters ${before} → ${before + 1}`;
  });

  await step('start a practice delve with that character', async () => {
    const charId = facts.builtCharacter.id;
    await dmPage.goto(`${ready.url}proving-grounds`, { waitUntil: 'domcontentloaded' });
    await skipTour(dmPage);
    const card = dmPage.locator('.pg-card').filter({ hasText: 'Practice Delve' });
    // The level first: the character list offers only characters of the chosen level (the new one is level 1).
    await card.locator('select.pg-select').nth(0).selectOption(String(facts.builtCharacter.level ?? 1));
    await card.locator('select.pg-select').nth(1).locator(`option[value="${charId}"]`).waitFor({ state: 'attached', timeout: 60_000 });
    await card.locator('select.pg-select').nth(1).selectOption(charId);
    await shot(dmPage, 'proving-lobby');
    await card.locator('button').filter({ hasText: 'Start solo' }).click();
    await dmPage.waitForURL(/\/campaign\/.+\/vtt/, { timeout: 90_000 });
    await skipTour(dmPage);
    const start = dmPage.locator('button').filter({ hasText: 'Start the Delve' });
    await start.waitFor({ timeout: 120_000 });
    await skipTour(dmPage);
    await start.click({ timeout: 10_000 });
    const snap = await until(async () => {
      const s = await dmPage.evaluate(() => {
        const h = window.__h4eEngine;
        const hud = h?.delve?.hud?.value ?? null;
        const v = h?.view?.() ?? null;
        return { phase: v?.phase ?? null, hud: hud?.state ?? null, starting: hud?.starting ?? null, combatants: v?.combatants?.length ?? 0 };
      }).catch(() => null);
      return s && (s.phase === 'exploration' || s.phase === 'combat' || (s.hud === 'active' && !s.starting)) ? s : null;
    }, 180_000, 'the delve to start');
    await dmPage.waitForTimeout(2000);
    await shot(dmPage, 'practice-delve');
    facts.delve = snap;
    return `engine phase ${snap.phase ?? '?'}, ${snap.combatants} on the map`;
  });
}

await always('close the browser', async () => {
  if (browser) await browser.close();
  browser = null;
  facts.pageErrors = pageErrors;
  facts.consoleErrors = consoleErrors.slice(0, 40);
  facts.consoleErrorCount = consoleErrors.length;
  if (pageErrors.length) throw new Error(`uncaught errors in the page:\n${pageErrors.slice(0, 8).join('\n')}`);
  return `${consoleErrors.length} console error line(s) recorded (results.json)`;
});

await always('stop npm run local (as on Ctrl+C)', async () => {
  if (!local) throw new Error('not running');
  const r = await stopLocal('first stop');
  if (!existsSync(join(COPY, '.local', 'emulator-data', 'firebase-export-metadata.json'))) throw new Error('the emulator data was not saved');
  return `${r}; emulator data saved`;
});

await step('npm run local again keeps the accounts and data, without seeding', async () => {
  const lines = await startLocal('local-2');
  if (lines.some(l => /seeding \(/.test(l))) throw new Error('the second start seeded again');
  if (!lines.some(l => /with the data in \.local\/emulator-data/.test(l))) throw new Error('the second start did not import the saved data');
  const a = accounts();
  const r = await fetch(`http://127.0.0.1:${P.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-local-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: a.accounts.dm.email, password: a.accounts.dm.password, returnSecureToken: true }),
  });
  if (!r.ok) throw new Error(`the DM could not sign in after the restart: ${r.status}`);
  if (!(await fsGet(`campaigns/${a.campaignId}`))) throw new Error('the campaign is gone after the restart');
  return 'accounts and campaign still there';
});

await always('stop npm run local again', async () => {
  if (!local) throw new Error('not running');
  return stopLocal('second stop');
});

await always('nothing this check started is still running', async () => {
  const busy = [];
  for (const [k, port] of Object.entries(P)) if (!(await isPortFree(port))) busy.push(`${k} ${port}`);
  const procs = leftoverProcesses();
  if (procs.length) {
    // Only processes running from this check's own copy: stop them, and still count it as a failure.
    for (const p of procs) spawnSync('taskkill', ['/pid', p.split('|')[0], '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  }
  if (busy.length || procs.length) throw new Error(`left running: ports ${busy.join(', ') || 'none'}; processes ${procs.join(', ') || 'none'}`);
  return 'every port free; no process runs from the copy';
});

await always(KEEP ? 'keep the copy (--keep)' : 'delete the copy', async () => {
  if (!COPY) return 'there was no copy';
  if (KEEP) return COPY;
  const m = existsSync(join(COPY, MARKER)) ? JSON.parse(readFileSync(join(COPY, MARKER), 'utf8')) : null;
  if (m?.token !== token) throw new Error(`${COPY} does not hold this check's marker: not deleting it`);
  for (let i = 0; i < 10; i++) {
    try { rmSync(COPY, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 }); break; } catch { await pause(2000); }
  }
  if (existsSync(COPY)) throw new Error(`could not delete ${COPY}`);
  return `deleted ${COPY}`;
});

const passed = results.filter(r => r.ok).length;
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ pack: !!PACK, functions: FUNCTIONS, ports: P, results, facts }, null, 2));
log(`${passed}/${results.length} steps passed. Results, logs and screenshots: ${OUT}`);
process.exit(passed === results.length && results.length > 0 ? 0 : 1);
