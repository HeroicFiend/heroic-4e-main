#!/usr/bin/env node
/**
 * Predeploy check: the site's identity settings are in place for each part that is about to ship. The code names no
 * site of its own (packages/server/src/site.ts, functions/site.js, packages/client/src/site.ts), so a deploy without
 * them would send out pages and messages without the right address.
 *
 *   node scripts/check-site-config.mjs --client       after `npm run build:client`: packages/client/.env.production
 *                                                       sets VITE_SITE_ORIGIN, the built index.html has no %VITE_
 *                                                       placeholder left and its og:url (and canonical link, if any)
 *                                                       is that origin, robots.txt's sitemap line too; with the
 *                                                       Discord panels on, VITE_DISCORD_APP_ID is set. Also: the
 *                                                       client's Firebase project is the one .firebaserc deploys
 *                                                       to, and firebase.json's Content-Security-Policy lets the
 *                                                       sign-in domain open in a frame (a copy of the site with
 *                                                       its own project and another project's frame rule would
 *                                                       deploy cleanly and then block its own sign-in).
 *   node scripts/check-site-config.mjs --functions    functions/.env.<default project in .firebaserc> exists and sets
 *                                                       SITE_ORIGIN to an http(s) address.
 *   node scripts/check-site-config.mjs --api          runs the read-only `gcloud run services describe` for the API
 *                                                       service (named in firebase.json's rewrites) and fails when
 *                                                       the service lacks SITE_ORIGIN or FIREBASE_PROJECT_ID (the
 *                                                       server refuses to start without SITE_ORIGIN on Cloud Run).
 *                                                       It needs gcloud signed in; a check that could not be made
 *                                                       is a failure, never a pass. (--run is accepted and ignored.)
 *
 * Flags combine. When more than one part is checked, their site addresses must agree: a client that names one
 * address while the functions or the API name another sends people to the wrong place.
 * Only setting names are printed, never their values. Exit 1 on any failure.
 *
 * The Discord bot (bot/) is not checked here: its settings live in /etc/heroic-bot/site.env on its own machine.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { allowsFrame, cspHeaders, frameSources } from './lib/hosting-csp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const failures = [];
const fail = (msg) => { failures.push(msg); console.error(`FAIL  ${msg}`); };
const ok = (msg) => console.log(`ok    ${msg}`);

/** KEY=value lines of a dotenv file (quotes stripped, comments and blank lines ignored). */
function readDotenv(path) {
  const env = {};
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m || raw.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    env[m[1]] = v;
  }
  return env;
}

const isOrigin = (v) => {
  try {
    const u = new URL(String(v ?? '').trim().replace(/\/+$/, ''));
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.search && !u.hash && !u.username && !u.password
      && (u.pathname === '/' || u.pathname === '');
  } catch {
    return false;
  }
};
const normOrigin = (v) => { try { return new URL(String(v).trim()).origin; } catch { return String(v).trim().replace(/\/+$/, ''); } };
/** The site address each checked part names, for the agreement check at the end (never printed). */
const origins = {};

function defaultProject() {
  const rc = join(ROOT, '.firebaserc');
  if (!existsSync(rc)) return null;
  try { return JSON.parse(readFileSync(rc, 'utf8'))?.projects?.default ?? null; } catch { return null; }
}

function checkClient() {
  const envPath = join(ROOT, 'packages/client/.env.production');
  const dist = join(ROOT, 'packages/client/dist');
  if (!existsSync(envPath)) { fail('packages/client/.env.production is missing'); return; }
  const env = readDotenv(envPath);
  if (!isOrigin(env.VITE_SITE_ORIGIN)) { fail('VITE_SITE_ORIGIN is missing or not an http(s) address in packages/client/.env.production'); return; }
  ok('VITE_SITE_ORIGIN is set in packages/client/.env.production');
  origins.client = normOrigin(env.VITE_SITE_ORIGIN);
  if (env.VITE_DISCORD_TABLE === 'on' && !/^\d{5,25}$/.test(env.VITE_DISCORD_APP_ID ?? '')) {
    fail('VITE_DISCORD_TABLE is on but VITE_DISCORD_APP_ID is missing: the campaign Discord panels would stay off');
  }
  const origin = normOrigin(env.VITE_SITE_ORIGIN);
  checkFirebaseProject(env);
  checkSignInFrame(env, origin);
  const indexPath = join(dist, 'index.html');
  if (!existsSync(indexPath)) { fail('packages/client/dist/index.html is missing: run npm run build:client first'); return; }
  const html = readFileSync(indexPath, 'utf8');
  if (html.includes('%VITE_')) fail('the built index.html still has a %VITE_ placeholder');
  else ok('no %VITE_ placeholder left in the built index.html');
  const ogUrl = /<meta property="og:url" content="([^"]*)"/.exec(html)?.[1];
  if (ogUrl !== `${origin}/`) fail('the built index.html\'s og:url is not VITE_SITE_ORIGIN');
  else ok('the built og:url is VITE_SITE_ORIGIN');
  const canonical = /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1];
  if (canonical !== undefined && !canonical.startsWith(`${origin}/`)) fail('the built canonical link is not on VITE_SITE_ORIGIN');
  for (const file of ['robots.txt', 'manifest.webmanifest']) {
    const p = join(dist, file);
    if (!existsSync(p)) { fail(`packages/client/dist/${file} is missing`); continue; }
    const text = readFileSync(p, 'utf8');
    if (text.includes('%VITE_')) fail(`the built ${file} still has a %VITE_ placeholder`);
    if (file === 'robots.txt' && !text.includes(`Sitemap: ${origin}/sitemap.xml`)) fail('the built robots.txt\'s sitemap line is not on VITE_SITE_ORIGIN');
  }
}

/** The client is built for one Firebase project and Hosting deploys to the project in .firebaserc: the same one. */
function checkFirebaseProject(env) {
  const project = defaultProject();
  const built = String(env.VITE_FIREBASE_PROJECT_ID ?? '').trim();
  if (!project) { fail('.firebaserc has no default project'); return; }
  if (!built) { fail('VITE_FIREBASE_PROJECT_ID is missing in packages/client/.env.production'); return; }
  if (built !== project) fail('the client is built for one Firebase project (VITE_FIREBASE_PROJECT_ID) and .firebaserc deploys to another');
  else ok('the client\'s Firebase project is the project in .firebaserc');
}

/**
 * Signing in opens a frame on the Firebase auth domain, and firebase.json's Content-Security-Policy lists the hosts
 * a frame may come from (scripts/lib/hosting-csp.mjs). A header that does not allow the auth domain blocks sign-in
 * with no error at build or deploy time.
 */
function checkSignInFrame(env, origin) {
  const domain = String(env.VITE_FIREBASE_AUTH_DOMAIN ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(domain)) { fail('VITE_FIREBASE_AUTH_DOMAIN is missing or not a host name in packages/client/.env.production'); return; }
  let config;
  try { config = JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8')); } catch { fail('firebase.json is missing or is not JSON'); return; }
  let siteHost = '';
  try { siteHost = new URL(origin).host; } catch { /* the address was checked above */ }
  let checked = 0;
  let blocked = 0;
  for (const { key, directives } of cspHeaders(config)) {
    const sources = frameSources(directives);
    if (!sources) continue;
    checked++;
    if (allowsFrame(sources, domain, siteHost)) continue;
    blocked++;
    fail(`firebase.json: the ${key} header does not let the sign-in domain (VITE_FIREBASE_AUTH_DOMAIN) open in a frame, so signing in would be blocked: put that host in its frame-src`);
  }
  if (checked && !blocked) ok('firebase.json lets the sign-in domain open in a frame');
  else if (!checked) console.log('note  firebase.json sets no rule for frames');
}

function checkFunctions() {
  const project = defaultProject();
  if (!project) { fail('.firebaserc has no default project'); return; }
  const rel = `functions/.env.${project}`;
  const path = join(ROOT, rel);
  if (!existsSync(path)) { fail(`${rel} is missing (it supplies SITE_ORIGIN and SITE_NAME to the functions)`); return; }
  const env = readDotenv(path);
  if (!isOrigin(env.SITE_ORIGIN)) fail(`SITE_ORIGIN is missing or not an http(s) address in ${rel}`);
  else { ok(`SITE_ORIGIN is set in ${rel}`); origins.functions = normOrigin(env.SITE_ORIGIN); }
  if (!env.SITE_NAME) console.log(`note  SITE_NAME is not set in ${rel}: the functions use the default name`);
}

/** The API's Cloud Run service and region, as Hosting's rewrites name them. */
function apiService() {
  try {
    const cfg = JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8'));
    const hosting = Array.isArray(cfg.hosting) ? cfg.hosting[0] : cfg.hosting;
    const run = (hosting?.rewrites ?? []).find((r) => r.source === '/api/**')?.run;
    return run?.serviceId ? { service: run.serviceId, region: run.region ?? 'us-central1' } : null;
  } catch {
    return null;
  }
}

function checkApi() {
  const project = defaultProject();
  const svc = apiService();
  if (!project || !svc) { fail('cannot tell the API service: .firebaserc default project or firebase.json /api/** rewrite missing'); return; }
  // These three names go into a shell command (gcloud is a .cmd file on Windows): letters, digits and hyphens only.
  const plain = /^[a-z0-9][a-z0-9-]*$/;
  if (![svc.service, svc.region, project].every((v) => plain.test(String(v)))) { fail('the API service, region or project name in firebase.json / .firebaserc is not a plain name'); return; }
  const cmd = `gcloud run services describe ${svc.service} --region ${svc.region} --project ${project} --format=json`;
  console.log(`api   ${cmd}`);
  const r = spawnSync(cmd, { shell: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) { fail(`the API service could not be read, so nothing was checked (gcloud exited with ${r.status}: ${String(r.stderr ?? '').split('\n')[0]})`); return; }
  let names = [];
  try {
    const desc = JSON.parse(r.stdout);
    const env = desc?.spec?.template?.spec?.containers?.[0]?.env ?? [];
    names = env.map((e) => e.name);
    const origin = env.find((e) => e.name === 'SITE_ORIGIN')?.value;
    if (isOrigin(origin)) origins.api = normOrigin(origin);
    else if (names.includes('SITE_ORIGIN')) fail('the API service\'s SITE_ORIGIN is not an http(s) address');
  } catch {
    fail('could not read the service description'); return;
  }
  for (const required of ['SITE_ORIGIN', 'FIREBASE_PROJECT_ID']) {
    if (names.includes(required)) ok(`the API service sets ${required}`);
    else fail(`the API service does not set ${required}`);
  }
  if (!names.includes('SITE_NAME')) console.log('note  the API service does not set SITE_NAME: the server uses the default name');
}

if (!['--client', '--functions', '--api'].some((f) => args.has(f))) {
  console.error('usage: node scripts/check-site-config.mjs [--client] [--functions] [--api [--run]]');
  process.exit(2);
}
if (args.has('--client')) checkClient();
if (args.has('--functions')) checkFunctions();
if (args.has('--api')) checkApi();
{
  const parts = Object.keys(origins);
  if (parts.length > 1) {
    if (new Set(Object.values(origins)).size === 1) ok(`the site address is the same for: ${parts.join(', ')}`);
    else fail(`the site address is not the same for: ${parts.join(', ')}`);
  }
}
if (failures.length) {
  console.error(`\n${failures.length} site setting check(s) failed.`);
  process.exit(1);
}
console.log('\nsite settings: OK');
