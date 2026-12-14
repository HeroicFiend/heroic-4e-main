/**
 * Emulator check for the crash alert (functions/crashAlert.js onErrorReportCreated) — 0.8.351, O-OPS-A (OWED item 39).
 *
 * Run it (boots its own Firestore + Functions emulators on private ports, runs the checks inside, cleans up):
 *   node scripts/check-crash-alert-functions.mjs
 * Inside an already-running `firebase emulators:exec` (FIRESTORE_EMULATOR_HOST set) it just runs the checks.
 *
 * The REAL trigger runs on the functions emulator. Its CRASH_ALERT_WEBHOOK_URL secret is a throwaway
 * functions/.secret.local pointing at a mock webhook this script serves on 127.0.0.1 (deleted after the run), so
 * every post the trigger makes is captured here and nothing reaches Discord. Reports are written with the
 * emulator's owner bypass, exactly as a client's addDoc lands (the trigger fires on any create).
 *
 * Checks: a new cluster posts once, with the scrubbed message, the route pattern and no uid / full URL / stack; the
 * same signature again does not post; dev reports, non-auto reports and strict-policy trial rows never post; five reports in an hour post a
 * burst; two simultaneous reports of a new cluster post once (the transaction claim); a cluster whose state is
 * missing but whose signature is in error_reports from two days ago is NOT announced as new (the lookback).
 * Prints PASS / FAIL per check; exit code 0 only when all pass.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';

const PROJECT = 'demo-crash-alert';
const FS_PORT = 8389;
const FN_PORT = 5389;
const HOOK_PORT = 9781;
const PORTS = [FS_PORT, FN_PORT, 4449, 4549, 9339, 9439];
// The site's address for this run (functions/site.js reads SITE_ORIGIN): an example address, so the check shows the
// alert links to whatever the settings name. The Firebase CLI loads functions/.env.<project> into the emulated functions.
const CHECK_ORIGIN = 'https://crash-check.example';

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    functions: { host: '127.0.0.1', port: FN_PORT },
    hub: { host: '127.0.0.1', port: 4449 },
    logging: { host: '127.0.0.1', port: 4549 },
    eventarc: { host: '127.0.0.1', port: 9339 },
    tasks: { host: '127.0.0.1', port: 9439 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.crashalert.json';
  const secret = 'functions/.secret.local';
  const hadSecret = existsSync(secret) ? readFileSync(secret, 'utf8') : null;
  const siteEnv = `functions/.env.${PROJECT}`;
  const hadSiteEnv = existsSync(siteEnv) ? readFileSync(siteEnv, 'utf8') : null;
  const hadDebug = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  // Only THIS checkout's emulator JVMs (the command line names the checkout's rules path).
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  // One emulator suite at a time on this machine: wait for another run (any worktree) to finish.
  const busy = () => process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in ${PORTS.join(',')} }).Count + @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('another emulator run is up — waiting');
    if (i > 360) { console.error('emulators stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  writeFileSync(secret, [
    `CRASH_ALERT_WEBHOOK_URL=http://127.0.0.1:${HOOK_PORT}/crash-hook`,
    'BUG_WEBHOOK_URL=http://127.0.0.1:9/crash-check-dummy',
    '',
  ].join('\n'));
  writeFileSync(siteEnv, `SITE_ORIGIN=${CHECK_ORIGIN}\n`);
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only firestore,functions --project ${PROJECT} --config ${tmp} "node scripts/check-crash-alert-functions.mjs"`,
      { stdio: 'inherit', shell: true },
    );
    status = r.status ?? 1;
  } finally {
    stopOwnJvms();
    rmSync(tmp, { force: true });
    if (hadSecret == null) rmSync(secret, { force: true }); else writeFileSync(secret, hadSecret);
    if (hadSiteEnv == null) rmSync(siteEnv, { force: true }); else writeFileSync(siteEnv, hadSiteEnv);
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadDebug.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

// ── Inside the emulators ───────────────────────────────────────────────────────────────
const { clusterKey, signature } = await import('../functions/crashAlertCore.js');
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const BASE = `http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const OWNER = { Authorization: 'Bearer owner' };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// The mock webhook: every POST the trigger makes lands here.
const posts = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let json = null;
    try { json = JSON.parse(body); } catch { /* recorded raw */ }
    posts.push({ method: req.method, path: req.url, contentType: req.headers['content-type'], json, raw: body });
    res.writeHead(204).end();
  });
});
await new Promise((r) => server.listen(HOOK_PORT, '127.0.0.1', r));

function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  switch (typeof v) {
    case 'boolean': return { booleanValue: v };
    case 'number': return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    case 'string': return { stringValue: v };
    default: return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
  }
}
function dec(v) {
  if (!v || 'nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, dec(x)]));
  return undefined;
}
async function put(path, data) {
  const r = await fetch(`${BASE}/${path}`, {
    method: 'PATCH', headers: { ...OWNER, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)])) }),
  });
  if (!r.ok) throw new Error(`write ${path}: ${r.status} ${await r.text()}`);
}
async function get(path) {
  const r = await fetch(`${BASE}/${path}`, { headers: OWNER });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`get ${path}: ${r.status}`);
  const j = await r.json();
  return Object.fromEntries(Object.entries(j.fields ?? {}).map(([k, v]) => [k, dec(v)]));
}
async function del(path) {
  const r = await fetch(`${BASE}/${path}`, { method: 'DELETE', headers: OWNER });
  if (!r.ok && r.status !== 404) throw new Error(`delete ${path}: ${r.status}`);
}

let total = 0;
let bad = 0;
function check(what, ok, detail = '') {
  total++;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && detail ? `  (${detail})` : ''}`);
  return ok;
}
async function waitFor(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* keep polling */ }
    await sleep(250);
  }
  return null;
}
const section = (name) => console.log(`\n── ${name}`);

let seq = 0;
const report = (over = {}) => ({
  type: 'auto', message: 'synthetic crash-alert test 0.8.351 (emulator)', source: 'unhandledrejection',
  stack: 'Error: synthetic\n    at secretFrame (https://site.example/assets/index-SECRETFRAME.js:1:1)',
  url: 'https://site.example/sheet/Xk9Qw2Lm7Rt5Vb3Nz8Pc', userAgent: 'check', appVersion: '0.8.351',
  component: null, uid: 'uidThatMustNotLeak0001', errorName: 'Error', route: '/sheet/:id', trail: ['/', '/sheet/:id'],
  sessionId: 'abcd1234', timestamp: new Date(), ...over,
});
async function file(over = {}) {
  const id = `r${++seq}`;
  await put(`error_reports/${id}`, report(over));
  return id;
}
const clusterOf = (message, source = 'unhandledrejection') => `ops_error_clusters/${clusterKey(signature(message, source))}`;
/** Wait until the trigger has folded `n` reports into the cluster. */
const countReaches = (path, n, timeout = 30000) => waitFor(async () => ((await get(path))?.count ?? 0) >= n, timeout);

console.log(`Crash alert check · project ${PROJECT} · firestore ${FS_HOST} · mock webhook 127.0.0.1:${HOOK_PORT}`);

// Warm-up: the functions emulator loads the code on the first event; give it one report and wait for the cluster.
section('a new cluster posts once (onErrorReportCreated, the real trigger)');
const M1 = report().message;
await file();
const c1 = await countReaches(clusterOf(M1), 1, 60000);
check('the trigger ran: the cluster state exists', !!c1);
await waitFor(() => posts.length >= 1, 15000);
check('exactly one post to the webhook', posts.length === 1, `posts=${posts.length}`);
const p1 = posts[0]?.json ?? {};
check('posted as JSON to the secret URL', posts[0]?.method === 'POST' && posts[0]?.path === '/crash-hook' && /application\/json/.test(posts[0]?.contentType ?? ''), JSON.stringify(posts[0]?.path));
check('username "Heroic 4e Crashes", no pings', p1.username === 'Heroic 4e Crashes' && Array.isArray(p1.allowed_mentions?.parse) && p1.allowed_mentions.parse.length === 0);
check('says "new error cluster" and carries the message', /new error cluster/.test(p1.content ?? '') && (p1.content ?? '').includes('synthetic crash-alert test'), p1.content);
check('names the route PATTERN and the version', (p1.content ?? '').includes('/sheet/:id') && (p1.content ?? '').includes('0.8.351'));
check('no uid, no full URL, no stack frame in the post', !/uidThatMustNotLeak|Xk9Qw2Lm7Rt5Vb3Nz8Pc|SECRETFRAME|secretFrame/.test(p1.raw ?? JSON.stringify(p1)));
check('links the admin Crashes tab at the configured address', (p1.content ?? '').includes(`${CHECK_ORIGIN}/admin?tab=crashes`));
const st1 = await get(clusterOf(M1));
check('cluster state: count 1, reason "new", alert claimed', st1?.count === 1 && st1?.lastAlertReason === 'new' && Number.isFinite(st1?.lastAlertAt), JSON.stringify(st1));
console.log(`      (post text)\n${String(p1.content ?? '').split('\n').map(l => `      | ${l}`).join('\n')}`);

section('the same cluster again does not post');
await file();
await countReaches(clusterOf(M1), 2);
await sleep(1500);
check('cluster count 2, still one post', (await get(clusterOf(M1)))?.count === 2 && posts.length === 1, `posts=${posts.length}`);

section('dev sessions and non-auto reports never post');
const MDEV = 'synthetic dev-only failure 0.8.351';
await file({ message: MDEV, url: 'http://localhost:5173/sheet/x' });
const MMAN = 'synthetic manual report 0.8.351';
await file({ message: MMAN, type: 'manual' });
// 0.8.368: a strict-policy trial row (a report-only Content-Security-Policy breach) is triage data, never an alert.
const MCSP = 'CSP report-only script-src-elem blocked inline';
await file({ message: MCSP, source: 'csp:unknown', errorName: 'SecurityPolicyViolation', stack: null });
await sleep(4000);
check('a localhost report: no post, no cluster state', posts.length === 1 && (await get(clusterOf(MDEV))) === null, `posts=${posts.length}`);
check('a non-auto report: no post, no cluster state', (await get(clusterOf(MMAN))) === null);
check('a strict-policy trial row: no post, no cluster state', posts.length === 1 && (await get(clusterOf(MCSP, 'csp:unknown'))) === null, `posts=${posts.length}`);

section('a burst: 5 reports of a known cluster inside an hour post once');
const MB = 'synthetic burst failure 0.8.351';
const now = Date.now();
await put(clusterOf(MB), {
  signature: signature(MB, 'unhandledrejection'), firstSeen: now - 3 * 86400e3, lastSeen: now - 3600e3 * 2, count: 7,
  recent: [], versions: ['0.8.350'], routes: ['/sheet/:id'], sample: { message: MB, source: 'unhandledrejection', component: null },
  lastAlertAt: now - 7 * 3600e3, lastAlertReason: 'new',
});
const before = posts.length;
for (let i = 1; i <= 5; i++) {
  await file({ message: MB });
  await countReaches(clusterOf(MB), 7 + i);
}
await waitFor(() => posts.length > before, 10000);
await sleep(1000);
const burst = posts.slice(before);
check('exactly one burst post after the fifth report', burst.length === 1 && /error burst/.test(burst[0]?.json?.content ?? '') && /5 reports in the last hour/.test(burst[0]?.json?.content ?? ''), JSON.stringify(burst.map(p => p.json?.content?.split('\n')[0])));
check('cluster state: count 12, reason "burst"', (await get(clusterOf(MB)))?.count === 12 && (await get(clusterOf(MB)))?.lastAlertReason === 'burst');

section('two reports of a new cluster at once post once (the transaction claim)');
const MC = 'synthetic concurrent failure 0.8.351';
const beforeC = posts.length;
await Promise.all([file({ message: MC }), file({ message: MC })]);
await countReaches(clusterOf(MC), 2);
await sleep(2000);
check('one post for two simultaneous reports', posts.length - beforeC === 1, `posts=${posts.length - beforeC}`);

section('a cluster that predates the state doc is not announced as new (the 7-day lookback)');
const ML = 'synthetic lookback failure 0.8.351';
const beforeL = posts.length;
await file({ message: ML, timestamp: new Date(Date.now() - 2 * 86400e3) });
await countReaches(clusterOf(ML), 1);
await waitFor(() => posts.length > beforeL, 10000);
check('(setup) the old report posted when it was new', posts.length - beforeL === 1);
await del(clusterOf(ML));   // as on the first deploy: no state, but error_reports has the signature from 2 days ago
const beforeL2 = posts.length;
await file({ message: ML });
await countReaches(clusterOf(ML), 1);
await sleep(2000);
check('the lookback finds it: state rebuilt, no post', posts.length === beforeL2 && (await get(clusterOf(ML)))?.lastAlertReason == null, `posts=${posts.length - beforeL2}`);

server.close();
console.log(`\n${bad === 0 ? 'ALL CRASH ALERT CHECKS PASS' : `${bad} CRASH ALERT CHECK(S) FAILED`} (${total})`);
process.exit(bad === 0 ? 0 : 1);
