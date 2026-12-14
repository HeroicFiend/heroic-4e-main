/**
 * No script carries the maintainers' own site as a default.
 *
 * A script that names the hosted site's address, its Firebase project, its database instance or its API service as a
 * fallback would quietly read from (or deploy to) that site for anyone who runs it from their own copy. Every script
 * gets those values from its flags, its environment, or scripts/lib/site-settings.mjs instead. This test fails when
 * one of the four names turns up again in a tracked file under scripts/ (outside scripts/qa-tmp/),
 * tests/store-harness/, tests/parity/*.mjs, .github/workflows/, package.json or the two other files npm scripts run
 * against a site (playwright.config.ts, tests/run-golden.mjs).
 *
 * The forbidden names are built from parts below, so this file does not itself contain them as plain text (the
 * export check of the public copy searches every file for them, this one included).
 *
 * It also pins the settings module's search order and its refusal to guess, and the deploy script's command.
 *
 * Run: node --import tsx --test tests/unit/no-site-defaults-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compendiumApi, localApiBase, missingSettingMessage, requireSiteSetting, siteEnvFiles, siteOrigin, siteSetting,
  SiteSettingMissing,
} from '../../scripts/lib/site-settings.mjs';
import { deployCommand, hostingApiTarget } from '../../scripts/deploy-api.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ── The names (built from parts; see the header) ───────────────────────────────────────────────────────────────
const STEM = ['hero', 'ic', '4e'].join('');
const FORBIDDEN: Record<string, string> = {
  "the hosted site's address": `${STEM}.com`,
  'the Firebase project id': `${STEM}-${['2cd', '02'].join('')}`,
  'the database instance': `${STEM}-${'d'}b`,
  'the API service': `${STEM}-${'a'}pi`,
};

/**
 * Files that may keep a name, each with its reason. Only files that are deliberately the maintainers' own and are not
 * part of the public copy belong here.
 */
const ALLOWED: Record<string, string> = {
  'scripts/generate-asset-manifest.js': 'left out of the public copy: site-only art tooling (licensed art)',
};

const SINGLE_FILES = ['package.json', 'playwright.config.ts', 'tests/run-golden.mjs'];

function inScope(p: string): boolean {
  if (SINGLE_FILES.includes(p)) return true;
  if (p.startsWith('scripts/qa-tmp/')) return false;
  if (p.startsWith('scripts/') || p.startsWith('tests/store-harness/') || p.startsWith('.github/workflows/')) return true;
  return /^tests\/parity\/[^/]+\.mjs$/.test(p);
}

/**
 * Tracked files (git). Where git names none of them, every file under the scoped folders instead: a checkout of this
 * repository always tracks its scripts, so an empty list means git cannot say (a downloaded archive, a new repository
 * with nothing added yet, or a copy that sits inside another repository).
 */
function scopedFiles(): string[] {
  let tracked: string[] = [];
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--', 'scripts', 'tests/store-harness', 'tests/parity', '.github/workflows', ...SINGLE_FILES], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
    tracked = out.split('\0').filter(Boolean).filter(inScope);
  } catch { /* not a git checkout */ }
  if (tracked.length) return tracked;
  const files: string[] = [];
  const walk = (rel: string) => {
    const abs = join(ROOT, rel);
    if (!existsSync(abs)) return;
    if (statSync(abs).isFile()) { files.push(rel); return; }
    for (const name of readdirSync(abs)) walk(`${rel}/${name}`);
  };
  for (const top of ['scripts', 'tests/store-harness', 'tests/parity', '.github/workflows', ...SINGLE_FILES]) walk(top);
  return files.filter(inScope);
}

function findings(text: string): string[] {
  const lower = text.toLowerCase();
  return Object.entries(FORBIDDEN).filter(([, word]) => lower.includes(word)).map(([what]) => what);
}

test('no script, harness, workflow or npm script names the hosted site, its project, instance or service', () => {
  const files = scopedFiles();
  assert.ok(files.length > 50, `expected the scripts folder, found ${files.length} files`);
  const offenders: string[] = [];
  for (const p of files) {
    if (ALLOWED[p]) continue;
    const abs = join(ROOT, p);
    if (!existsSync(abs)) continue; // deleted in the working tree
    const hit = findings(readFileSync(abs, 'utf8'));
    if (hit.length) offenders.push(`${p}: ${hit.join(', ')}`);
  }
  assert.deepEqual(offenders, [],
    'Take the value from a flag, the environment or scripts/lib/site-settings.mjs instead of writing it in. '
    + 'A file that is deliberately the maintainers\' own goes on the allow-list in this test, with its reason.');
});

test('every allow-list entry still exists and still needs to be there', () => {
  for (const [p, why] of Object.entries(ALLOWED)) {
    assert.ok(why.length > 10, `${p}: give a reason`);
    const abs = join(ROOT, p);
    if (!existsSync(abs)) continue; // left out of this copy: nothing to check
    assert.ok(findings(readFileSync(abs, 'utf8')).length > 0, `${p} no longer names the site: take it off the allow-list`);
  }
});

test('the guard really looks: each name is caught, in any case', () => {
  for (const [what, word] of Object.entries(FORBIDDEN)) {
    assert.deepEqual(findings(`const x = '${word.toUpperCase()}';`), [what]);
  }
  assert.deepEqual(findings("const BASE = process.env.API_URL ?? requireSiteOrigin('x');"), []);
});

// ── The settings module ───────────────────────────────────────────────────────────────────────────────────────────

const KEYS = ['SITE_ORIGIN', 'FIREBASE_PROJECT_ID', 'CLOUD_RUN_SERVICE', 'CLOUD_RUN_REGION', 'CLOUD_SQL_INSTANCE', 'API_ORIGIN',
  'DB_PASSWORD_SECRET', 'HEROIC4E_ENV_DIR', 'HOME', 'USERPROFILE', 'API_URL', 'LOCAL_API_PORT'];

/** Runs fn with a made-up home folder and settings folder, the named variables cleared, then puts everything back. */
function withSandbox(fn: (dirs: { home: string; envDir: string }) => void) {
  const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
  const home = mkdtempSync(join(tmpdir(), 'site-settings-home-'));
  const envDir = mkdtempSync(join(tmpdir(), 'site-settings-dir-'));
  try {
    for (const k of KEYS) delete process.env[k];
    process.env.HOME = home;          // os.homedir() reads HOME on POSIX
    process.env.USERPROFILE = home;   // and USERPROFILE on Windows
    fn({ home, envDir });
  } finally {
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    rmSync(home, { recursive: true, force: true });
    rmSync(envDir, { recursive: true, force: true });
  }
}
const repoFile = join(ROOT, '.env.site.local');
const noRepoFile = { skip: existsSync(repoFile) ? 'this checkout has a .env.site.local, which would answer first' : false };

test('site settings: the environment first, then $HEROIC4E_ENV_DIR/site.env, then the home folder', () => {
  withSandbox(({ home, envDir }) => {
    mkdirSync(join(home, '.heroic4e'), { recursive: true });
    writeFileSync(join(home, '.heroic4e', 'site.env'), '# comment\nSITE_ORIGIN=https://home.example/\nFIREBASE_PROJECT_ID="home-project"\n');
    assert.equal(siteOrigin(), 'https://home.example');
    assert.equal(siteSetting('FIREBASE_PROJECT_ID'), 'home-project');

    writeFileSync(join(envDir, 'site.env'), 'SITE_ORIGIN=https://dir.example\nFIREBASE_PROJECT_ID=\n');
    process.env.HEROIC4E_ENV_DIR = envDir;
    assert.equal(siteOrigin(), 'https://dir.example');
    // A blank value does not hide the next file's.
    assert.equal(siteSetting('FIREBASE_PROJECT_ID'), 'home-project');
    assert.deepEqual(siteEnvFiles().slice(0, 2), [join(envDir, 'site.env'), join(home, '.heroic4e', 'site.env')]);

    process.env.SITE_ORIGIN = 'https://env.example';
    assert.equal(siteOrigin(), 'https://env.example');
    process.env.SITE_ORIGIN = 'not an address';
    assert.throws(() => siteOrigin(), /SITE_ORIGIN must be an http\(s\) address/);
  });
});

test('site settings: with nothing configured nothing is guessed, and the message says the four ways', noRepoFile, () => {
  withSandbox(({ home }) => {
    assert.equal(siteOrigin(), null);
    assert.equal(siteSetting('CLOUD_RUN_SERVICE'), null);
    assert.throws(() => requireSiteSetting('CLOUD_RUN_SERVICE', 'the deploy', { exit: false }), SiteSettingMissing);
    const msg = missingSettingMessage('CLOUD_RUN_SERVICE', 'the deploy');
    assert.match(msg, /^the deploy needs the setting CLOUD_RUN_SERVICE/);
    assert.match(msg, /the environment variable CLOUD_RUN_SERVICE/);
    assert.match(msg, /\$HEROIC4E_ENV_DIR\/site\.env/);
    assert.ok(msg.includes(join(home, '.heroic4e', 'site.env')));
    assert.ok(msg.includes(repoFile));
  });
});

test('compendium API: flag, then the script\'s own variables, then the site, then the local API', noRepoFile, () => {
  withSandbox(({ envDir }) => {
    assert.deepEqual(compendiumApi({ envNames: ['API_URL'] }), { base: 'http://localhost:3000', source: 'local' });
    process.env.LOCAL_API_PORT = '3999';
    assert.equal(localApiBase(), 'http://localhost:3999');
    writeFileSync(join(envDir, 'site.env'), 'SITE_ORIGIN=https://dir.example\n');
    process.env.HEROIC4E_ENV_DIR = envDir;
    assert.deepEqual(compendiumApi({ envNames: ['API_URL'] }), { base: 'https://dir.example', source: 'site' });
    process.env.API_URL = 'http://127.0.0.1:4000/';
    assert.deepEqual(compendiumApi({ envNames: ['API_URL'] }), { base: 'http://127.0.0.1:4000', source: 'env:API_URL' });
    assert.deepEqual(compendiumApi({ flagValue: 'https://flag.example', envNames: ['API_URL'] }), { base: 'https://flag.example', source: 'flag' });
  });
});

// ── The deploy script ─────────────────────────────────────────────────────────────────────────────────────────────

test('deploy-api: the gcloud command, flag for flag', () => {
  assert.equal(
    deployCommand({ service: 'tabletop-api', region: 'europe-west1', project: 'tabletop-12345' }),
    'gcloud run deploy tabletop-api --source . --region europe-west1 --allow-unauthenticated --project tabletop-12345 '
    + '--min-instances 1 --max-instances 3 --concurrency 80',
  );
  assert.match(deployCommand({ service: 's', region: 'r', project: 'p', extra: ['--no-traffic'] }), / --concurrency 80 --no-traffic$/);
  assert.deepEqual(hostingApiTarget({ hosting: { rewrites: [{ source: '/api/**', run: { serviceId: 'svc', region: 'reg' } }] } }),
    { service: 'svc', region: 'reg' });
  assert.equal(hostingApiTarget({ hosting: { rewrites: [] } }), null);
});

test('deploy-api --print: stops without settings, and refuses a service firebase.json does not route to', noRepoFile, () => {
  withSandbox(({ envDir }) => {
    const run = () => spawnSync(process.execPath, [join(ROOT, 'scripts', 'deploy-api.mjs'), '--print'], { cwd: ROOT, encoding: 'utf8', env: process.env });
    let r = run();
    assert.equal(r.status, 2);
    assert.match(r.stderr, /needs the setting CLOUD_RUN_SERVICE/);
    assert.equal(r.stdout, '');

    writeFileSync(join(envDir, 'site.env'),
      'CLOUD_RUN_SERVICE=made-up-service-for-a-test\nCLOUD_RUN_REGION=nowhere-1\nFIREBASE_PROJECT_ID=made-up-project\n');
    process.env.HEROIC4E_ENV_DIR = envDir;
    r = run();
    const routed = hostingApiTarget(JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8')));
    if (routed) {
      assert.equal(r.status, 2);
      assert.match(r.stderr, /Make them agree/);
    } else {
      assert.equal(r.status, 0);
      assert.match(r.stdout, /^gcloud run deploy made-up-service-for-a-test --source \. --region nowhere-1 /);
    }
  });
});
