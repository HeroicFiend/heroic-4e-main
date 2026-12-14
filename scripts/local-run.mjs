#!/usr/bin/env node
/**
 * npm run local — the whole application on this machine, against the Firebase emulators. Run `npm run setup` once
 * first.
 *
 * Starts, in order: the local PostgreSQL (or uses the one already running on its port), the Firebase emulators
 * (Auth, Firestore, Storage and, unless --no-functions, Cloud Functions; their data is imported from
 * .local/emulator-data at start and exported there at stop, so accounts and campaigns stay between runs), the API
 * server (pointed at the emulators and the local database; it applies new migrations as it starts), and the web
 * client's development server in emulator mode. The first run makes two made-up accounts and a sample campaign
 * (scripts/local/seed.mjs). Then it prints the address to open and the sign-in. It never opens a browser.
 *
 * Ctrl+C stops everything it started, and nothing else. A database that was already running is left running.
 *
 * Options:
 *   --no-functions   leave the Cloud Functions emulator out (no notifications, message inboxes or rating counts)
 *   --no-ui          no emulator UI (also: LOCAL_EMULATOR_UI=off)
 *   --seed           run the seed again even when it has run before
 *   --no-seed        never run the seed
 * Ports: LOCAL_DB_PORT, LOCAL_API_PORT, LOCAL_CLIENT_PORT, LOCAL_AUTH_PORT, LOCAL_FIRESTORE_PORT,
 *   LOCAL_FIRESTORE_WS_PORT, LOCAL_STORAGE_PORT, LOCAL_FUNCTIONS_PORT, LOCAL_EVENTARC_PORT, LOCAL_TASKS_PORT,
 *   LOCAL_HUB_PORT, LOCAL_LOGGING_PORT, LOCAL_UI_PORT (defaults in scripts/local/config.mjs). The database folder:
 *   LOCAL_DB_DIR (default .pg-data).
 *
 * Another program can ask a running copy to stop by creating the file .local/run/stop-request (the first-run check
 * does): it stops as it does on Ctrl+C.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_PROJECT_ID, LOCAL_STORAGE_BUCKET, PORTS, emulatorBlock, resolvePorts } from './local/config.mjs';
import {
  interrupt, isPortFree, processTree, startChild, stopTree, waitExit, waitForHttp,
} from './local/procs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const args = new Set(process.argv.slice(2));
for (const a of args) {
  if (!['--no-functions', '--no-ui', '--seed', '--no-seed', '--help', '-h'].includes(a)) { console.error(`Unknown option: ${a} (try --help)`); process.exit(2); }
}
if (args.has('--help') || args.has('-h')) {
  console.log('npm run local [-- --no-functions] [--no-ui] [--seed] [--no-seed]   (the header of scripts/local-run.mjs says more)');
  process.exit(0);
}
const FUNCTIONS = !args.has('--no-functions');
const UI = !args.has('--no-ui') && String(process.env.LOCAL_EMULATOR_UI ?? '').toLowerCase() !== 'off';

const RUN_DIR = join(ROOT, '.local', 'run');
const LOCK = join(RUN_DIR, 'local-run.json');
const STOP_REQUEST = join(RUN_DIR, 'stop-request');
const DATA_DIR = join(ROOT, '.local', 'emulator-data');
const CONFIG = join(ROOT, 'firebase.local-run.json');   // beside firebase.json: the CLI reads paths relative to it
const DB_DIR = resolve(ROOT, process.env.LOCAL_DB_DIR || '.pg-data');
const t0 = Date.now();
const log = (text) => console.log(`[local +${String(Math.round((Date.now() - t0) / 1000)).padStart(3)}s] ${text}`);
function fail(text) { console.error(`\nnpm run local stopped: ${text}`); }

let ports;
try { ports = resolvePorts(); } catch (e) { fail(e.message); process.exit(1); }

// ── Before anything starts ──────────────────────────────────────────────────────────────────────────────────────────
const { installedFirebaseCli } = await import('./local/firebase-cli.mjs');
const cli = installedFirebaseCli(ROOT);
const missing = [];
if (!existsSync(join(ROOT, 'node_modules', '.package-lock.json'))) missing.push('the npm dependencies');
if (!cli) missing.push('the pinned Firebase CLI');
if (!existsSync(join(ROOT, 'packages', 'shared', 'dist', 'index.js'))) missing.push('the build of packages/shared');
if (FUNCTIONS && !existsSync(join(ROOT, 'functions', 'node_modules', 'firebase-functions'))) missing.push('the Cloud Functions dependencies (or start with --no-functions)');
if (missing.length) { fail(`${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} missing. Run npm run setup first.`); process.exit(1); }

if (existsSync(LOCK)) {
  const other = JSON.parse(readFileSync(LOCK, 'utf8') || '{}');
  let alive = false;
  try { process.kill(other.pid, 0); alive = true; } catch { /* gone */ }
  if (alive) { fail(`another npm run local (process ${other.pid}) is running from this folder. Stop it first (Ctrl+C in its window).`); process.exit(1); }
}
const busy = [];
for (const [key, port] of Object.entries(ports)) {
  if (key === 'db') continue;
  if (!FUNCTIONS && ['functions', 'eventarc', 'tasks'].includes(key)) continue;
  if (!UI && key === 'ui') continue;
  if (!(await isPortFree(port))) busy.push(`${port} (${PORTS[key].label}; change it with ${PORTS[key].env})`);
}
if (busy.length) { fail(`these ports are in use:\n  ${busy.join('\n  ')}`); process.exit(1); }

mkdirSync(RUN_DIR, { recursive: true });
rmSync(STOP_REQUEST, { force: true });
writeFileSync(LOCK, JSON.stringify({ pid: process.pid, started: new Date().toISOString(), ports }, null, 2));
const tmpDir = join(RUN_DIR, `tmp-${process.pid}`);
mkdirSync(tmpDir, { recursive: true });

// ── Stopping ────────────────────────────────────────────────────────────────────────────────────────────────────────
const children = {};
let remembered = [];
let db = null;
let stopping = null;

/** Stop everything this run started. On Windows a Ctrl+C reaches the Firebase CLI too, and it exports by itself. */
function shutdown(code, reason) {
  if (stopping) return stopping;
  stopping = (async () => {
    log(`stopping (${reason})...`);
    for (const name of ['client', 'api', 'seed']) if (children[name]) stopTree(children[name]);
    const emu = children.emulators;
    const cliExportsItself = WIN && reason === 'Ctrl+C';
    if (emu?.alive() && !cliExportsItself) await exportEmulatorData();
    if (emu) {
      // Linux and macOS: SIGINT, and the CLI stops its emulators. Windows has no signal to send: after a Ctrl+C the CLI
      // is already stopping (and exporting); otherwise the data was exported above and the tree is stopped at once.
      interrupt(emu);
      if (!WIN || cliExportsItself) {
        const exited = await waitExit(emu, cliExportsItself ? 90_000 : 20_000);
        if (!exited) log('the emulators did not stop by themselves: stopping them');
      }
      stopTree(emu, remembered);
    }
    if (db?.started) { await db.stop(); log('database stopped'); }
    rmSync(CONFIG, { force: true });
    rmSync(STOP_REQUEST, { force: true });
    rmSync(LOCK, { force: true });
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* a stopped process may still hold a file for a moment */ }
    for (const f of ['firebase-debug.log', 'firestore-debug.log', 'database-debug.log', 'pubsub-debug.log', 'ui-debug.log']) {
      if (!preexistingLogs.has(f)) rmSync(join(ROOT, f), { force: true });
    }
    log(code === 0 ? 'stopped' : 'stopped after an error');
    process.exit(code);
  })();
  return stopping;
}

/** Ask the emulator hub to export into a new folder, then put it in place of the old one. */
async function exportEmulatorData() {
  const fresh = `${DATA_DIR}.new`;
  rmSync(fresh, { recursive: true, force: true });
  try {
    const r = await fetch(`http://127.0.0.1:${ports.hub}/_admin/export`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: fresh, initiatedBy: 'local-run' }), signal: AbortSignal.timeout(120_000),
    });
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    const old = `${DATA_DIR}.old`;
    rmSync(old, { recursive: true, force: true });
    if (existsSync(DATA_DIR)) renameSync(DATA_DIR, old);
    renameSync(fresh, DATA_DIR);
    rmSync(old, { recursive: true, force: true });
    log(`emulator data saved in ${rel(DATA_DIR)}`);
  } catch (e) {
    log(`could not save the emulator data (${e.message}); the previous copy is kept`);
    rmSync(fresh, { recursive: true, force: true });
  }
}

const preexistingLogs = new Set(['firebase-debug.log', 'firestore-debug.log', 'database-debug.log', 'pubsub-debug.log', 'ui-debug.log'].filter(f => existsSync(join(ROOT, f))));
process.on('SIGINT', () => shutdown(0, 'Ctrl+C'));
process.on('SIGBREAK', () => shutdown(0, 'Ctrl+C'));
process.on('SIGTERM', () => shutdown(0, 'asked to stop'));
process.on('SIGHUP', () => shutdown(0, 'the terminal closed'));
process.on('uncaughtException', (e) => { console.error(e); shutdown(1, 'an error'); });
const stopWatch = setInterval(() => { if (existsSync(STOP_REQUEST)) shutdown(0, 'a stop request'); }, 1000);

function watchExit(name, child) {
  child.once('exit', (code) => {
    if (!stopping) { fail(`the ${name} stopped unexpectedly (exit code ${code}). Its last lines are above.`); shutdown(1, `the ${name} stopped`); }
  });
}

// ── Start ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const childEnv = { ...process.env };
// Never let a developer's own credentials or production targets leak into the local run.
for (const k of ['GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_SERVICE_ACCOUNT_KEY', 'DEV_API_TARGET', 'DATABASE_URL', 'K_SERVICE',
  'FIREBASE_TOKEN', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT', 'FIREBASE_CONFIG']) delete childEnv[k];
const emulatorHosts = {
  FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${ports.auth}`,
  FIRESTORE_EMULATOR_HOST: `127.0.0.1:${ports.firestore}`,
  FIREBASE_STORAGE_EMULATOR_HOST: `127.0.0.1:${ports.storage}`,
};

try {
  // Database
  const { startLocalDb, compendiumStatus } = await import('./local/db.mjs');
  db = await startLocalDb({ port: ports.db, dir: DB_DIR, log });
  log(db.started ? `database started on port ${ports.db} (${rel(DB_DIR)})` : `database: using the one already running on port ${ports.db}`);

  // Emulators
  const cfg = JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8'));
  delete cfg.hosting;
  if (!FUNCTIONS) delete cfg.functions;
  else cfg.functions = (Array.isArray(cfg.functions) ? cfg.functions : [cfg.functions]).map(({ predeploy: _p, ...f }) => f);
  cfg.emulators = emulatorBlock(ports, { ui: UI, functions: FUNCTIONS });
  writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
  const only = ['auth', 'firestore', 'storage', ...(FUNCTIONS ? ['functions'] : [])];
  const imported = existsSync(join(DATA_DIR, 'firebase-export-metadata.json'));
  const emuArgs = [cli, 'emulators:start', '--project', LOCAL_PROJECT_ID, '--config', CONFIG, '--only', only.join(','),
    ...(imported ? ['--import', DATA_DIR] : []), ...(WIN ? ['--export-on-exit', DATA_DIR] : [])];
  log(`starting the Firebase emulators (${only.join(', ')})${imported ? ` with the data in ${rel(DATA_DIR)}` : ''}`);
  children.emulators = startChild('emulators', process.execPath, emuArgs, {
    cwd: ROOT, env: { ...childEnv, TEMP: tmpDir, TMP: tmpDir, TMPDIR: tmpDir },
  });
  watchExit('Firebase emulators', children.emulators);
  await waitForHttp(`http://127.0.0.1:${ports.hub}/emulators`, {
    timeoutMs: 240_000, label: 'the Firebase emulators', alive: children.emulators.alive,
    ok: async (r) => { if (!r.ok) return false; const j = await r.clone().json(); return only.every(k => j[k]); },
  });
  // The hub answers once every emulator is listed; wait for their own ports too.
  for (const k of only) await waitForHttp(`http://127.0.0.1:${ports[k]}/`, { timeoutMs: 120_000, ok: () => true, label: `the ${k} emulator`, alive: children.emulators.alive });
  remembered = processTree(children.emulators.pid);
  log('emulators ready');

  // API
  children.api = startChild('api', process.execPath, ['--import', 'tsx', join('packages', 'server', 'src', 'server.ts')], {
    cwd: ROOT,
    env: {
      ...childEnv, ...emulatorHosts,
      NODE_ENV: 'development', PORT: String(ports.api), HOST: '127.0.0.1', LOG_LEVEL: process.env.LOG_LEVEL || 'warn',
      DATABASE_URL: db.url, FIREBASE_PROJECT_ID: LOCAL_PROJECT_ID, GCLOUD_PROJECT: LOCAL_PROJECT_ID,
      SITE_ORIGIN: `http://127.0.0.1:${ports.client}`,
    },
  });
  watchExit('API server', children.api);
  await waitForHttp(`http://127.0.0.1:${ports.api}/health`, { timeoutMs: 180_000, label: 'the API server', alive: children.api.alive });
  log(`API ready on port ${ports.api}`);

  // Client
  const vitePkg = createRequire(join(ROOT, 'packages', 'client', 'package.json')).resolve('vite/package.json');
  const viteBin = join(dirname(vitePkg), JSON.parse(readFileSync(vitePkg, 'utf8')).bin.vite);
  children.client = startChild('client', process.execPath, [viteBin, '--port', String(ports.client), '--strictPort', '--host', '127.0.0.1'], {
    cwd: join(ROOT, 'packages', 'client'),
    env: {
      ...childEnv,
      VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: LOCAL_PROJECT_ID,
      VITE_FIREBASE_EMULATOR_AUTH_PORT: String(ports.auth),
      VITE_FIREBASE_EMULATOR_FIRESTORE_PORT: String(ports.firestore),
      VITE_FIREBASE_EMULATOR_STORAGE_PORT: String(ports.storage),
      VITE_FIREBASE_STORAGE_BUCKET: LOCAL_STORAGE_BUCKET,
      VITE_API_URL: '', DEV_API_TARGET: `http://127.0.0.1:${ports.api}`,
    },
  });
  watchExit('web client', children.client);
  await waitForHttp(`http://127.0.0.1:${ports.client}/`, { timeoutMs: 180_000, label: 'the web client', alive: children.client.alive });
  log(`web client ready on port ${ports.client}`);

  // Seed
  const accountsFile = join(ROOT, '.local', 'local-accounts.json');
  const readAccounts = () => { try { return JSON.parse(readFileSync(accountsFile, 'utf8')); } catch { return null; } };
  let accounts = readAccounts();
  let seedReason = null;
  if (args.has('--seed')) seedReason = 'asked for (--seed)';
  else if (!args.has('--no-seed')) {
    if (!accounts?.accounts?.dm) seedReason = 'first run';
    else if (!(await accountExists(accounts.accounts.dm.email))) seedReason = 'the sample accounts are not in the emulator data';
    else if (!accounts.charactersSeeded && (await compendiumStatus(db.url)).loaded) seedReason = 'the compendium is now loaded: adding the sample characters';
  }
  let printedPasswords = false;
  if (seedReason) {
    log(`seeding (${seedReason})`);
    children.seed = startChild('seed', process.execPath, ['--import', 'tsx', '--import', './scripts/local/seed-env.mjs', 'scripts/local/seed.mjs'], {
      cwd: ROOT, env: { ...childEnv, ...emulatorHosts, DATABASE_URL: db.url },
      onLine: (l) => { if (l.includes('password')) printedPasswords = true; },
    });
    const code = await new Promise(r => children.seed.once('close', r));
    children.seed = null;
    if (code !== 0) throw new Error(`the seed failed (exit code ${code}); see its lines above`);
    accounts = readAccounts();
  }

  const a = accounts?.accounts ?? {};
  const url = `http://127.0.0.1:${ports.client}/`;
  console.log([
    '',
    '────────────────────────────────────────────────────────────────────────',
    ` The app is running. Open ${url}`,
    a.dm ? ` Sign in as the DM:     ${a.dm.email}${printedPasswords ? `  password ${a.dm.password}` : ''}` : ' (no sample accounts: --no-seed)',
    a.player ? ` or as the player:      ${a.player.email}${printedPasswords ? `  password ${a.player.password}` : ''}` : '',
    a.dm ? `   (made-up accounts in the emulator; the passwords are in ${rel(accountsFile)})` : '',
    ` API ${`http://127.0.0.1:${ports.api}`}${UI ? `   Emulator UI http://127.0.0.1:${ports.ui}` : ''}`,
    ` Accounts and data are kept between runs in ${rel(DATA_DIR)}.`,
    FUNCTIONS ? '' : ' The Functions emulator is off: no notifications, message inboxes or rating counts.',
    ' Ctrl+C stops everything.',
    '────────────────────────────────────────────────────────────────────────',
  ].filter(Boolean).join('\n'));
  console.log(`LOCAL-READY ${JSON.stringify({ url, ports, campaignId: accounts?.campaignId ?? null, mapId: accounts?.mapId ?? null, functions: FUNCTIONS })}`);
} catch (e) {
  fail(e.message ?? String(e));
  await shutdown(1, 'start-up failed');
}

async function accountExists(email) {
  try {
    const r = await fetch(`http://127.0.0.1:${ports.auth}/identitytoolkit.googleapis.com/v1/projects/${LOCAL_PROJECT_ID}/accounts:lookup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ email: [email] }),
    });
    return r.ok && ((await r.json()).users?.length ?? 0) > 0;
  } catch { return false; }
}


function rel(p) {
  return (p.startsWith(ROOT) ? p.slice(ROOT.length + 1) : p).replace(/\\/g, '/');
}

// Keep running until stopped.
await new Promise(() => {});
