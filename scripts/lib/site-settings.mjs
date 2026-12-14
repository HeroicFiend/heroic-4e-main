/**
 * Which deployed site the scripts work on, read from OUTSIDE the repository.
 *
 * No script names a site of its own: not its address, not its Firebase project, not its Cloud Run service or its
 * database instance. A script that reads or changes a deployed site, or that wants a compendium API to read from,
 * asks this module instead:
 *
 *   import { requireSiteOrigin, requireProjectId, compendiumApiBase } from './lib/site-settings.mjs';
 *   const BASE = requireSiteOrigin('the smoke test');          // stops with a plain message when it is not set
 *   const PROJECT = requireProjectId('the tracker tools');
 *   const API = compendiumApiBase({ label: 'audit' });          // the site, else the local API (and says so)
 *
 * Where a setting comes from, first match wins (each setting on its own):
 *   1. the environment variable of that name (SITE_ORIGIN=... node scripts/...)
 *   2. $HEROIC4E_ENV_DIR/site.env
 *   3. <your home folder>/.heroic4e/site.env     (the usual place: one file serves every checkout on the machine)
 *   4. <repo>/.env.site.local                     (ignored by git)
 * A script's own flag or older environment names (API_URL, H4E_API, DEV_API_TARGET, RECORD_BASE, ...) still come
 * before all of these; each script says which it honours.
 *
 * The file is plain KEY=value lines (blank lines and lines starting with # are skipped; quotes are optional):
 *   SITE_ORIGIN=https://tabletop.example           the deployed site's address (its API answers under /api)
 *   FIREBASE_PROJECT_ID=tabletop-12345             the Firebase (and Google Cloud) project
 *   CLOUD_RUN_SERVICE=tabletop-api                 the API's Cloud Run service
 *   CLOUD_RUN_REGION=us-central1                   the region that service runs in
 *   CLOUD_SQL_INSTANCE=tabletop-12345:us-central1:tabletop-db   the database's instance connection name
 *   API_ORIGIN=https://tabletop-api-123.a.run.app  optional: the API service's own address, for the checks that
 *                                                  reach it directly instead of through the site
 *   DB_PASSWORD_SECRET=TABLETOP_DB_PASSWORD        optional: the name of the Secret Manager secret that holds the
 *                                                  database password, for the scripts that connect through the
 *                                                  Cloud SQL proxy (an example name: there is no default)
 *
 * What happens when nothing supplies a setting depends on the script, and never means "use some site anyway":
 *   - a script whose job is a deployed site (deploy, smoke test, export of the start-up data, release note, ...)
 *     stops and names the missing setting and the four places to put it;
 *   - a development or check script that only needs a compendium API uses the local API of `npm run local` /
 *     `npm run start` (http://localhost:3000, or LOCAL_API_PORT) and prints one line saying so;
 *   - a step of the release battery (scripts/verify-all.mjs) that needs a deployed site is skipped with one line.
 *
 * These values are public identifiers, not secrets; they are simply not the repository's to choose. Running your own
 * copy, put your own site's values here and every script follows. CLOUD_SQL_INSTANCE is what you give
 * `cloud-sql-proxy` before running the scripts that connect to the deployed database.
 *
 * Run directly, the module prints one setting (for a shell line or a config file that cannot import it):
 *   node scripts/lib/site-settings.mjs SITE_ORIGIN
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PORTS, parsePort } from '../local/config.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every setting this module knows, with the few words an error message uses to describe it. */
export const SITE_SETTINGS = Object.freeze({
  SITE_ORIGIN: "the deployed site's address, such as https://tabletop.example",
  FIREBASE_PROJECT_ID: 'the Firebase project id of the deployed site',
  CLOUD_RUN_SERVICE: "the name of the API's Cloud Run service",
  CLOUD_RUN_REGION: 'the region the Cloud Run service runs in, such as us-central1',
  CLOUD_SQL_INSTANCE: "the database's instance connection name (project:region:instance)",
  API_ORIGIN: "the API service's own address, when a check reaches it directly instead of through the site",
  DB_PASSWORD_SECRET: 'the name of the Secret Manager secret that holds the database password',
});

/** The files looked at, in order. Exported so an error message and the docs can name them. */
export function siteEnvFiles() {
  const list = [];
  if (process.env.HEROIC4E_ENV_DIR) list.push(join(process.env.HEROIC4E_ENV_DIR, 'site.env'));
  list.push(join(homedir(), '.heroic4e', 'site.env'));
  list.push(join(REPO, '.env.site.local'));
  return list;
}

/** KEY=value lines of one file (comments, blank lines and malformed lines skipped; surrounding quotes dropped). */
function readSettingsFile(file) {
  const out = {};
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    const quoted = (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"));
    if (quoted && value.length >= 2) value = value.slice(1, -1).trim();
    if (!(key in out)) out[key] = value;
  }
  return out;
}

/**
 * The value of one setting and where it came from, or null when nothing supplies it. A blank value counts as unset,
 * so an empty line in one file does not hide a value in the next.
 * @returns {{ value: string, from: string } | null}
 */
export function siteSettingSource(name) {
  const fromEnv = String(process.env[name] ?? '').trim();
  if (fromEnv) return { value: fromEnv, from: `the environment variable ${name}` };
  for (const file of siteEnvFiles()) {
    if (!existsSync(file)) continue;
    const value = String(readSettingsFile(file)[name] ?? '').trim();
    if (value) return { value, from: file };
  }
  return null;
}

/** The value of one setting, or null when nothing supplies it. Never throws for a missing setup. */
export function siteSetting(name) {
  return siteSettingSource(name)?.value ?? null;
}

/** The words that say which setting is missing and the four ways to supply it. */
export function missingSettingMessage(name, purpose = 'This script') {
  const what = SITE_SETTINGS[name] ? ` (${SITE_SETTINGS[name]})` : '';
  const files = siteEnvFiles();
  const lines = [
    `${purpose} needs the setting ${name}${what}, and nothing on this machine supplies it.`,
    'Supply it in one of these ways (the first one found wins):',
    `  1. the environment variable ${name}`,
  ];
  let n = 2;
  if (!process.env.HEROIC4E_ENV_DIR) lines.push(`  ${n++}. a line ${name}=... in $HEROIC4E_ENV_DIR/site.env (HEROIC4E_ENV_DIR is not set now)`);
  for (const f of files) lines.push(`  ${n++}. a line ${name}=... in ${f}`);
  lines.push('The repository names no site of its own, so a script that works on a deployed site never picks one for you.');
  lines.push('The settings are described at the top of scripts/lib/site-settings.mjs.');
  return lines.join('\n');
}

/** An error whose message is missingSettingMessage(); `setting` names what is missing. */
export class SiteSettingMissing extends Error {
  constructor(name, purpose) {
    super(missingSettingMessage(name, purpose));
    this.name = 'SiteSettingMissing';
    this.setting = name;
  }
}

/**
 * The value of a setting the caller cannot work without. When nothing supplies it: prints the plain message and
 * ends the process with exit code 2 (or, with { exit: false }, throws a SiteSettingMissing).
 */
export function requireSiteSetting(name, purpose = 'This script', { exit = true } = {}) {
  const value = siteSetting(name);
  if (value) return value;
  if (!exit) throw new SiteSettingMissing(name, purpose);
  console.error(missingSettingMessage(name, purpose));
  process.exit(2);
}

/** An address without the trailing slash(es); anything that is not an http(s) address is refused. */
function normaliseOrigin(value, name) {
  let url;
  try { url = new URL(String(value).trim()); } catch { url = null; }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new Error(`${name} must be an http(s) address such as https://tabletop.example (it is "${value}").`);
  }
  return String(value).trim().replace(/\/+$/, '');
}

/** The deployed site's address (no trailing slash), or null when it is not configured. */
export function siteOrigin() {
  const v = siteSetting('SITE_ORIGIN');
  return v ? normaliseOrigin(v, 'SITE_ORIGIN') : null;
}

/** The deployed site's address; stops with the plain message when it is not configured. */
export function requireSiteOrigin(purpose = 'This script', opts) {
  return normaliseOrigin(requireSiteSetting('SITE_ORIGIN', purpose, opts), 'SITE_ORIGIN');
}

/** The deployed site's host name (and port, if any): what a reader would type, such as tabletop.example. */
export function requireSiteHost(purpose = 'This script', opts) {
  return new URL(requireSiteOrigin(purpose, opts)).host;
}

/** The base the deployed site's API answers under: the site itself (Hosting sends /api/** to the API service). */
export function siteApiBase() {
  return siteOrigin();
}

/** The Firebase project id, or null when it is not configured. */
export function projectId() {
  return siteSetting('FIREBASE_PROJECT_ID');
}

/** The Firebase project id; stops with the plain message when it is not configured. */
export function requireProjectId(purpose = 'This script', opts) {
  return requireSiteSetting('FIREBASE_PROJECT_ID', purpose, opts);
}

/** The local API of `npm run local` (LOCAL_API_PORT) and `npm run start` (port 3000 unless changed). */
export function localApiBase() {
  const spec = PORTS.api;
  return `http://localhost:${parsePort(process.env[spec.env], spec.fallback, spec.env)}`;
}

/**
 * A compendium API for a development or check script that only reads public compendium data.
 *
 *   flagValue   the script's own flag (--api / --base), when given
 *   envNames    environment variables the script already honoured, in order (API_URL, H4E_API, ...)
 *
 * Then the configured site (SITE_ORIGIN), then the local API. Returns { base, source } where source is one of
 * 'flag', 'env:<NAME>', 'site' or 'local'; nothing is printed (see compendiumApiBase for the one-line note).
 */
export function compendiumApi({ flagValue = null, envNames = [] } = {}) {
  if (flagValue) return { base: String(flagValue).trim().replace(/\/+$/, ''), source: 'flag' };
  for (const name of envNames) {
    const v = String(process.env[name] ?? '').trim();
    if (v) return { base: v.replace(/\/+$/, ''), source: `env:${name}` };
  }
  const site = siteOrigin();
  if (site) return { base: site, source: 'site' };
  return { base: localApiBase(), source: 'local' };
}

/** The one line a script prints when it falls back to the local API. */
export function localApiNote(label, base) {
  return `[${label}] no site configured (SITE_ORIGIN): using the local API at ${base} (start it with npm run local or npm run start)`;
}

/** compendiumApi(...).base; prints the one-line note (to stderr) when it falls back to the local API. */
export function compendiumApiBase({ label = 'script', ...opts } = {}) {
  const { base, source } = compendiumApi(opts);
  if (source === 'local') console.error(localApiNote(label, base));
  return base;
}

/** Characters a value may hold when it is placed in a shell command (Cloud names never need more). */
const SHELL_SAFE = /^[A-Za-z0-9._:-]+$/;

/** A setting that will be put into a shell command: refused unless it is made of plain name characters. */
export function requireShellSafeSetting(name, purpose = 'This script', opts) {
  const value = requireSiteSetting(name, purpose, opts);
  if (!SHELL_SAFE.test(value)) {
    throw new Error(`${name} may hold only letters, digits and . _ : - (it is "${value}").`);
  }
  return value;
}

/**
 * The `gcloud` command that prints the database password kept in Secret Manager, for the scripts that connect to the
 * deployed database through the Cloud SQL proxy. Needs DB_PASSWORD_SECRET and FIREBASE_PROJECT_ID.
 */
export function dbPasswordCommand(purpose = 'This script') {
  const secret = requireShellSafeSetting('DB_PASSWORD_SECRET', purpose);
  const project = requireShellSafeSetting('FIREBASE_PROJECT_ID', purpose);
  return `gcloud secrets versions access latest --secret=${secret} --project ${project}`;
}

// Run directly, it prints one setting, for tools that cannot import this module (a shell line, a config file that
// is compiled to CommonJS):  node scripts/lib/site-settings.mjs SITE_ORIGIN [purpose words]
// The value goes to stdout; a missing setting prints the plain message to stderr and exits 2.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [name, ...purpose] = process.argv.slice(2);
  if (!name) {
    console.error('Usage: node scripts/lib/site-settings.mjs <SETTING> [purpose words]');
    process.exit(2);
  }
  const words = purpose.join(' ') || 'This command';
  console.log(name === 'SITE_ORIGIN' ? requireSiteOrigin(words) : requireSiteSetting(name, words));
}
