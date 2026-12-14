#!/usr/bin/env node
/**
 * npm run setup — get a fresh clone ready for `npm run local`. Safe to run again: every step checks first and skips
 * what is already done.
 *
 *   npm run setup                          everything below
 *   npm run setup -- --pack <file>         also load a data pack (the compendium) into the local database
 *   npm run setup -- --dry-run             say what it would do; change nothing
 *   npm run setup -- --no-functions        leave the Cloud Functions emulator out (no functions/ install)
 *
 * Steps: check Node against .nvmrc, Java, and the ports; install the npm dependencies when node_modules is missing;
 * install the pinned Firebase CLI into .local/tools (scripts/local/config.mjs names the version); install
 * functions/' own dependencies; start the local database; load the data pack when one is given; apply the
 * migrations; build packages/shared; write the client's local settings (packages/client/.env.development.local)
 * and the Functions emulator's placeholder secrets (functions/.secret.local) when they do not exist; stop the
 * database again. Ports and the database folder follow the LOCAL_* variables in scripts/local/config.mjs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FIREBASE_TOOLS_VERSION, MIN_JAVA_MAJOR, PORTS, resolvePorts, nvmrcMajor, javaMajor, clientSettingsText, localDatabaseUrl,
  ownClientSettings,
} from './local/config.mjs';
import { isPortFree, npmCli, runVisible } from './local/procs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const NO_FUNCTIONS = args.includes('--no-functions');
const packIdx = args.findIndex(a => a === '--pack' || a.startsWith('--pack='));
const PACK = packIdx < 0 ? null : (args[packIdx].includes('=') ? args[packIdx].split('=').slice(1).join('=') : args[packIdx + 1]);
const known = new Set(['--dry-run', '--no-functions', '--pack', '--help', '-h']);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--help' || a === '-h') {
    console.log('npm run setup [-- --pack <file>] [--dry-run] [--no-functions]   (the header of scripts/setup.mjs says more)');
    process.exit(0);
  }
  if (a === '--pack') { i++; continue; }
  if (!known.has(a) && !a.startsWith('--pack=')) { console.error(`Unknown option: ${a} (try --help)`); process.exit(2); }
}
if (packIdx >= 0 && !PACK) { console.error('--pack needs a file name'); process.exit(2); }

const CLIENT_SETTINGS = join(ROOT, 'packages', 'client', '.env.development.local');
const SECRET_LOCAL = join(ROOT, 'functions', '.secret.local');
const DB_DIR = resolve(ROOT, process.env.LOCAL_DB_DIR || '.pg-data');

let step = 0;
const say = (text) => console.log(`\n${++step}. ${text}`);
const info = (text) => console.log(`   ${text}`);
const would = (text) => console.log(`   ${DRY ? 'would ' : ''}${text}`);
let db = null;
/** Say why setup cannot go on, stop the database if setup started it, and exit 1. */
async function stop(text) {
  console.error(`\nSetup stopped: ${text}`);
  if (db?.started) await db.stop();
  process.exit(1);
}

console.log(`Setup${DRY ? ' (dry run: nothing is changed)' : ''} in ${ROOT}`);

// ── 1. Node ─────────────────────────────────────────────────────────────────────────────────────────────────────────
say('Node');
const want = nvmrcMajor(existsSync(join(ROOT, '.nvmrc')) ? readFileSync(join(ROOT, '.nvmrc'), 'utf8') : '');
const have = Number(process.versions.node.split('.')[0]);
if (want && have < want) await stop(`this is Node ${process.versions.node}; the project needs Node ${want} (.nvmrc). Install Node ${want} (with nvm: \`nvm install ${want}\`), then run setup again.`);
info(`Node ${process.versions.node}${want ? ` (the project asks for ${want}${have > want ? '; newer should work, but CI uses ' + want : ''})` : ''}`);

// ── 2. Java ─────────────────────────────────────────────────────────────────────────────────────────────────────────
say('Java (the Firebase emulators run on it)');
const java = spawnSync('java', ['-version'], { encoding: 'utf8', windowsHide: true });
const jv = java.error ? null : javaMajor(`${java.stderr ?? ''}${java.stdout ?? ''}`);
if (jv === null) await stop(`Java was not found. The Firebase emulators need Java ${MIN_JAVA_MAJOR} or newer. Install a Java ${MIN_JAVA_MAJOR}+ runtime (for example Eclipse Temurin ${MIN_JAVA_MAJOR}), check that \`java -version\` works in a new terminal, then run setup again.`);
if (jv < MIN_JAVA_MAJOR) await stop(`this is Java ${jv}; the Firebase emulators need Java ${MIN_JAVA_MAJOR} or newer. Install Java ${MIN_JAVA_MAJOR}+, make it the one \`java -version\` reports, then run setup again.`);
info(`Java ${jv}`);

// ── 3. Ports ────────────────────────────────────────────────────────────────────────────────────────────────────────
say('Ports');
let ports;
try { ports = resolvePorts(); } catch (e) { await stop(e.message); }
const busy = [];
for (const [key, port] of Object.entries(ports)) {
  if (NO_FUNCTIONS && ['functions', 'eventarc', 'tasks'].includes(key)) continue;
  if (!(await isPortFree(port))) busy.push(key);
}
let dbAlreadyRunning = false;
if (busy.includes('db')) {
  const { databaseAnswers } = existsSync(join(ROOT, 'node_modules', 'pg')) ? await import('./local/db.mjs') : { databaseAnswers: async () => false };
  if (await databaseAnswers(ports.db)) { dbAlreadyRunning = true; busy.splice(busy.indexOf('db'), 1); info(`port ${ports.db}: a PostgreSQL already answers there; setup uses it as it is`); }
}
for (const key of busy) {
  info(`port ${ports[key]} (${PORTS[key].label}) is in use. npm run local needs it free: stop what uses it, or set ${PORTS[key].env} to another port.`);
}
if (busy.includes('db')) await stop(`port ${ports.db} is in use by something that is not the development database. Set LOCAL_DB_PORT to a free port and run setup again.`);
if (!busy.length) info('all free');

// ── 4. npm dependencies ─────────────────────────────────────────────────────────────────────────────────────────────
say('npm dependencies');
const npm = npmCli();
if (existsSync(join(ROOT, 'node_modules', '.package-lock.json'))) info('installed (node_modules exists)');
else {
  would('run npm ci (a few minutes the first time)');
  if (!DRY) {
    if (!npm) await stop('npm was not found beside this Node. Run setup through npm: npm run setup');
    if (await runVisible(npm.command, [...npm.prefix, 'ci', '--no-audit', '--no-fund'], { cwd: ROOT }) !== 0) await stop('npm ci failed (see above).');
  }
}

// ── 5. Firebase CLI ─────────────────────────────────────────────────────────────────────────────────────────────────
say(`Firebase CLI ${FIREBASE_TOOLS_VERSION} (pinned in scripts/local/config.mjs)`);
const { installedFirebaseCli, ensureFirebaseCli, firebaseToolsDir } = await import('./local/firebase-cli.mjs');
if (installedFirebaseCli(ROOT)) info(`installed in ${firebaseToolsDir(ROOT)}`);
else {
  would(`install firebase-tools@${FIREBASE_TOOLS_VERSION} into ${firebaseToolsDir(ROOT)}`);
  if (!DRY) {
    try {
      const r = await ensureFirebaseCli(ROOT);
      info(`installed in ${Math.round(r.ms / 1000)} s`);
    } catch (e) { await stop(e.message); }
  }
}

// ── 6. Cloud Functions dependencies ─────────────────────────────────────────────────────────────────────────────────
say('Cloud Functions (run by the Functions emulator)');
if (NO_FUNCTIONS) info('left out (--no-functions): npm run local -- --no-functions runs without them');
else if (existsSync(join(ROOT, 'functions', 'node_modules', 'firebase-functions'))) info('dependencies installed (functions/node_modules exists)');
else {
  would('run npm ci in functions/');
  if (!DRY) {
    if (!npm) await stop('npm was not found beside this Node. Run setup through npm: npm run setup');
    if (await runVisible(npm.command, [...npm.prefix, 'ci', '--no-audit', '--no-fund'], { cwd: join(ROOT, 'functions') }) !== 0) await stop('npm ci in functions/ failed (see above).');
  }
}
if (!NO_FUNCTIONS) {
  if (existsSync(SECRET_LOCAL)) info(`${rel(SECRET_LOCAL)} exists: left as it is`);
  else {
    would(`write ${rel(SECRET_LOCAL)}: placeholder values for the functions' secrets (webhooks and a bot token), so the emulator loads every function; nothing is ever sent with them`);
    if (!DRY) writeFileSync(SECRET_LOCAL, [
      '# Written by npm run setup for the Functions emulator. Placeholders only: they point at a closed local port, so',
      '# a function that would post to Discord fails quietly instead of reaching anything. Never put a real secret here.',
      'BUG_WEBHOOK_URL=http://127.0.0.1:9/local-placeholder',
      'CRASH_ALERT_WEBHOOK_URL=http://127.0.0.1:9/local-placeholder',
      'DISCORD_BOT_TOKEN=local-placeholder',
      '',
    ].join('\n'));
  }
}

// ── 7. Database ─────────────────────────────────────────────────────────────────────────────────────────────────────
say(`Database (PostgreSQL on port ${ports.db}, data in ${rel(DB_DIR)})`);
if (DRY) {
  would(dbAlreadyRunning ? 'use the database that already runs on that port' : `start it${existsSync(join(DB_DIR, 'PG_VERSION')) ? '' : ` (first time: create the cluster in ${rel(DB_DIR)})`}`);
} else {
  const { startLocalDb } = await import('./local/db.mjs');
  try { db = await startLocalDb({ port: ports.db, dir: DB_DIR, log: info }); } catch (e) { await stop(e.message); }
  info(db.started ? 'started' : 'already running');
}

try {
  // ── 8. Data pack ──────────────────────────────────────────────────────────────────────────────────────────────────
  say('The compendium (data pack)');
  // A dry run only reads: the counts of a database that is already running. Migrations alone add a few entries
  // of their own, so "loaded" means there are classes and races to build with.
  const { compendiumStatus } = await import('./local/db.mjs');
  const comp = db ? await compendiumStatus(db.url) : dbAlreadyRunning ? await compendiumStatus(localDatabaseUrl(ports.db)) : null;
  // "Could not read it" is not "empty": with a pack to load, an empty database is made again from nothing below.
  if (comp && !comp.ok) await stop(`the database on port ${ports.db} could not be read (${comp.error}). Nothing was changed in it. Check that it is running, then run setup again.`);
  const rows = comp?.loaded ? comp.entries : 0;
  if (PACK) {
    const file = resolve(process.cwd(), PACK);
    if (!existsSync(file) || !statSync(file).isFile()) await stop(`no file at ${file}`);
    if (rows) info(`the database already holds the compendium (${rows} entries): not loading ${file} again. To replace it: npm run db:pack:restore -- --file <file> --database-url <url> --force`);
    else {
      would(`load ${file} (npm run db:pack:restore; it checks every table against the pack)`);
      if (!DRY && await hasTables(db.url)) {
        // Migrations already ran here (an earlier setup without a pack): their few rows, or migrations newer than
        // the pack, would make the restore refuse. The compendium is empty, so start the database again from empty.
        info('the database has its tables but no compendium: making it again, empty, so the pack loads cleanly');
        const { recreateDatabase } = await import('./local/db.mjs');
        try { await recreateDatabase(ports.db, info); } catch (e) { await stop(e.message); }
      }
      if (!DRY) {
        const code = await runVisible(process.execPath, [join(ROOT, 'scripts', 'data-pack', 'restore.mjs'), '--file', file, '--database-url', db.url], { cwd: ROOT });
        if (code !== 0) await stop(`the data pack did not load (restore exit code ${code}; see above). The database was left as it was.`);
      }
    }
  } else if (rows) {
    info(`the database holds the compendium (${rows} entries, ${comp.classes} classes)`);
  } else {
    console.log([
      '',
      '   No data pack was given, so the compendium stays empty. The application still runs: you can sign in, open the',
      '   sample campaign, its table and the map editor. The character builder, the compendium pages and the practice',
      '   delves need the compendium, which is not in this repository. Download the data pack (a .jsonl.gz file) from',
      '   the Releases page of the data repository, https://github.com/HeroicFiend/heroic-4e-data, keep it outside the',
      '   repository folder, and run `npm run setup -- --pack <file>` (docs/DATA.md explains the pack).',
    ].join('\n'));
  }

  // ── 9. Migrations ─────────────────────────────────────────────────────────────────────────────────────────────────
  say('Migrations');
  would('apply the migrations in packages/db/migrations that the database has not applied yet');
  if (!DRY) {
    const code = await runVisible(process.execPath, [join(ROOT, 'packages', 'db', 'migrate.js')], { cwd: ROOT, env: { ...process.env, DATABASE_URL: db.url } });
    if (code !== 0) await stop('a migration failed (see above).');
  }

  // ── 10. Build ─────────────────────────────────────────────────────────────────────────────────────────────────────
  say('Build packages/shared (the rules engine the client and the API import)');
  would('run tsc -b packages/shared (it rebuilds only what changed)');
  if (!DRY) {
    let tsc;
    try { tsc = createRequire(join(ROOT, 'package.json')).resolve('typescript/bin/tsc'); } catch { await stop('TypeScript is not installed (npm ci did not finish?).'); }
    if (await runVisible(process.execPath, [tsc, '-b', join('packages', 'shared')], { cwd: ROOT }) !== 0) await stop('the build of packages/shared failed (see above).');
  }

  // ── 11. Client settings ───────────────────────────────────────────────────────────────────────────────────────────
  say('Client settings for local development');
  const own = ownClientSettings(readdirSync(join(ROOT, 'packages', 'client')));
  if (existsSync(CLIENT_SETTINGS)) info(`${rel(CLIENT_SETTINGS)} exists: left as it is`);
  else if (own.length) {
    // A checkout that already has client settings of its own (a site's .env.production, a developer's .env.local) is
    // never switched to the emulators behind its owner's back: say what was not done instead.
    info(`not written: this checkout has client settings of its own (${own.map(f => `packages/client/${f}`).join(', ')}),`);
    info(`and ${rel(CLIENT_SETTINGS)} would change what \`npm run dev:client\` connects to.`);
    info('npm run local passes the emulator settings itself; to start the client alone in emulator mode, copy them from');
    info('scripts/local/config.mjs (clientSettingsText) into a file of your choice.');
  } else {
    would(`write ${rel(CLIENT_SETTINGS)} (emulator mode, the local API; git ignores it)`);
    if (!DRY) writeFileSync(CLIENT_SETTINGS, clientSettingsText(ports));
  }
} finally {
  if (db?.started) { await db.stop(); info('(the database was stopped again)'); }
}

console.log(`\n${DRY ? 'Dry run finished: nothing was changed.' : 'Setup finished.'} Next:\n\n   npm run local\n\n`
  + 'It starts the database, the Firebase emulators, the API and the web client, makes two sample accounts and a sample\n'
  + 'campaign on the first run, and prints the address to open and the sign-in to use. Ctrl+C stops everything.\n\n'
  + 'Optional: `npm run textures` downloads the map editor\'s floor and wall textures (public domain, from ambientCG;\n'
  + 'about 1,100 files and 1.4 GB). Without them the editor works with plain colours.');

function rel(p) {
  const r = p.startsWith(ROOT) ? p.slice(ROOT.length + 1) : p;
  return r.replace(/\\/g, '/');
}

async function hasTables(url) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    const { rows } = await client.query(`SELECT to_regclass('public._migrations') IS NOT NULL AS t`);
    return rows[0].t;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

