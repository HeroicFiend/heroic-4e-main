/**
 * 0.8.351 (F-SCHED, Discord Nov 5): the session scheduler, HEADLESS, end to end against the emulators.
 * Auth + Firestore emulators run the real firestore.rules; the dev client runs in its VITE_FIREBASE_EMULATORS mode.
 * Accounts are made in the auth emulator with a random password — no real login, no production data written.
 *
 * Run it (boots its own emulators on the client's emulator ports, starts the dev client, cleans up):
 *   node scripts/check-session-browser.mjs
 * Screenshots + results.json + errors.json go to SESSION_BROWSER_OUT (default .local/probe-out/session-browser).
 * The client's emulator ports are fixed (8080 / 9099), so this waits while another emulator run holds them.
 *
 * Cast: Dana (DM, owner) · Kael (player). The loop: the old single session (campaign.nextSession + Kael's RSVP) reads
 * as one session → Dana edits only its title (written forward as sessions/legacy, Kael's RSVP still counts) → Dana
 * deletes it → Dana creates two sessions with two times each → Kael votes on both → the line reads "Leading" → Dana
 * changes one time of the first (the confirm says the votes reset) → Kael's vote on it resets ("Times changed — vote
 * again") while the second keeps his → a title-only edit keeps votes → Kael votes again → Dana confirms a time → both
 * dashboards read it as the next session → a past session folds into "Past" → Kael's phone layout.
 *
 * 0.8.353 (F-SCHED2, plan decision 9): the loop now checks the PER-TIME reset (changing one Crypt time resets only Kael's
 * pick on that time — his pick on the other time and his Tower vote stay; the confirm and the "vote again" note name
 * the time), an added time resets nothing, the old field as the mirror of the confirmed session (written forward,
 * cleared on delete/unconfirm, back on confirm; never a phantom second session), zone names on the times and "(time
 * zone not recorded)" on the old value, and a past session locked (no vote buttons, its votes shown, a vote refused by
 * the rules). The client's emulator ports are fixed (firebase.ts), so this probe cannot take a private port set.
 */
import { compendiumApiBase } from './lib/site-settings.mjs';
import { spawn, spawnSync, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PROJECT = 'demo-heroic4e-release-test';   // the only project firebase.ts's emulator mode accepts
const OUT = process.env.SESSION_BROWSER_OUT || '.local/probe-out/session-browser';
const VITE_PORT = 5197;

// ── Launcher ───────────────────────────────────────────────────────────────────────────
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9099 },
    firestore: { host: '127.0.0.1', port: 8080 },
    hub: { host: '127.0.0.1', port: 4479 },
    logging: { host: '127.0.0.1', port: 4579 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.sessionbrowser.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  // Only THIS checkout's emulator JVMs (their --rules path names it): another worktree's probe shares the project id
  // and the ports, and killing its JVMs kills its run.
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  // One emulator suite at a time on this machine: wait for another worktree's run to finish rather than fight it.
  const busy = () => process.platform === 'win32' && spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 8080,9099,4479,4579,${VITE_PORT} }).Count + @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*emulators:exec*' }).Count`], { encoding: 'utf8' }).stdout.trim() !== '0';
  for (let i = 0; busy(); i++) {
    if (i === 0) console.log('emulator ports are in use by another run — waiting');
    if (i > 360) { console.error('emulator ports stayed busy for 30 minutes'); process.exit(1); }
    spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdio: 'ignore' });
  }
  stopOwnJvms();
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore --project ${PROJECT} --config ${tmp} "node scripts/check-session-browser.mjs"`,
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
const BASE = `http://127.0.0.1:${VITE_PORT}`;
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
async function until(fn, ms = 20_000, every = 300) {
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
  const child = spawn('npx', ['vite', '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: 'packages/client', shell: true,
    // VITE_API_URL '' sends /api through the dev proxy (read-only prod compendium) instead of a localhost:3000 API that is
    // not running here (the check-messaging-browser.mjs setting).
    env: { ...process.env, VITE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_PROJECT_ID: PROJECT, DEV_API_TARGET: compendiumApiBase({ envNames: ['DEV_API_TARGET'], label: 'check-session-browser' }), VITE_API_URL: '' },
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
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// Times, in this machine's zone (the headless browser runs in the same one): datetime-local values and what the card
// prints for them (the same toLocaleString options as SessionScheduleCard.prettyDate).
const DAY = 24 * 3600 * 1000;
const base = new Date(); base.setHours(19, 0, 0, 0);
const at = (days, hour = 19) => { const d = new Date(base.getTime() + days * DAY); d.setHours(hour, 0, 0, 0); return d; };
const p2 = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
const pretty = (d) => d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const LEGACY_AT = at(10);
const A1 = at(2); const A2 = at(3); const A2b = at(3, 20);
const B1 = at(5); const B2 = at(6);

const password = randomBytes(12).toString('hex');
const cid = 'schedCamp';
let vite;
let browser;
const errors = [];
try {
  const dana = await signUp('dana.sched@example.test', password);
  const kael = await signUp('kael.sched@example.test', password);
  const DM = dana.uid;
  const KAEL = kael.uid;
  log('uids', { DM, KAEL });
  for (const [uid, name, email] of [[DM, 'Dana', 'dana.sched@example.test'], [KAEL, 'Kael', 'kael.sched@example.test']]) {
    await put(`users/${uid}`, { username: name, displayName: name, email, createdAt: new Date(), preferences: { theme: 'dark' }, acceptedPolicyVersion: '9999' });
    await put(`usernames/${name.toLowerCase()}`, { uid });
  }
  // The old shape: one nextSession on the campaign (a datetime-local value, as the old card saved it) + Kael's RSVP.
  await put(`campaigns/${cid}`, {
    name: 'The Long Table', description: 'F-SCHED loop', dmUid: DM, dmUsername: 'Dana', inviteCode: 'H4E-SCHD',
    memberUids: [DM, KAEL], sharedMonsterPackIds: [], sharedMapIds: [], createdAt: new Date(), updatedAt: new Date(),
    nextSession: { date: local(LEGACY_AT), note: 'the old card' },
    settings: {
      showOtherCharacters: true, showOtherCharacterHP: true, showMonsterHP: false, showMonsterNames: true,
      allowPlayerHpEdit: false, allowPlayerConditions: false, allowPlayerDiceRolls: true, restrictedChat: false,
      playerMessaging: false, turnTimerSeconds: null, autoRollInitiative: true, xpTracking: true, diagonalsCost15: false,
      lockToTurn: false, homebrewAllowed: true, allowedPackIds: [], allowSpectators: true,
    },
  });
  await put(`campaigns/${cid}/members/${DM}`, { role: 'dm', username: 'Dana', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/members/${KAEL}`, { role: 'player', username: 'Kael', characterIds: [], joinedAt: new Date() });
  await put(`campaigns/${cid}/rsvp/${KAEL}`, { status: 'yes', updatedAt: new Date() });

  vite = startVite();
  await waitHttp(`${BASE}/`);
  log('vite up');
  browser = await chromium.launch({ channel: 'chromium', headless: true });
  const TUTORIALS = ['builder-intro', 'homebrew-create', 'campaign-setup', 'vtt-basics', 'map-editor', 'vtt-dm', 'vtt-player'];
  async function seat(label, email, ctxOpts = { viewport: { width: 1280, height: 900 } }) {
    const context = await browser.newContext(ctxOpts);
    await context.addInitScript((done) => { try { localStorage.setItem('heroic4e_tutorials_done', JSON.stringify(done)); } catch { /* ignore */ } }, TUTORIALS);
    await context.addInitScript(() => {
      const hide = () => { const s = document.createElement('style'); s.textContent = '.firebase-emulator-warning{display:none!important}'; document.head.appendChild(s); };
      if (document.head) hide(); else document.addEventListener('DOMContentLoaded', hide);
    });
    const page = await context.newPage();
    page.on('dialog', d => d.accept());
    page.on('pageerror', e => errors.push({ label, kind: 'pageerror', url: page.url(), text: String(e?.message ?? e).slice(0, 400) }));
    page.on('console', m => { if (m.type() === 'error') errors.push({ label, kind: 'console', url: page.url(), text: m.text().slice(0, 400) }); });
    page.on('requestfailed', r => log(`  ${label} request failed:`, r.url().slice(0, 200), r.failure()?.errorText ?? ''));
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!document.querySelector('.app-header'), null, { timeout: 120_000 });
    await page.evaluate(async ({ email, pw }) => { const fb = await import('/src/firebase.ts'); await fb.signInWithEmail(email, pw); }, { email, pw: password });
    await page.waitForFunction(async () => { const fb = await import('/src/firebase.ts'); return !!fb.useFirebaseAuth().currentUser.value; }, null, { timeout: 60_000 });
    // Let the home page's first Firestore listen channel connect before leaving it: a goto that aborts it mid-handshake
    // makes the SDK log "Could not reach Cloud Firestore backend" (a harness artefact, not the card).
    await pause(4000);
    await page.goto(`${BASE}/campaign/${cid}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid=session-card]', { timeout: 60_000 });
    return page;
  }
  const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }).catch(() => {});
  const card = (page) => page.locator('[data-testid=session-card]');
  const sessionEl = (page, title) => card(page).locator(`li.ss-session[data-session-title="${title}"]`);
  const nextText = (page) => card(page).locator('[data-testid=ss-next]').innerText();
  const waitText = async (loc, re, ms = 20_000) => {
    const got = await until(async () => { const t = await loc.innerText().catch(() => ''); return re.test(t) ? t : null; }, ms);
    if (!got) throw new Error(`expected ${re} in: ${(await loc.innerText().catch(() => '<missing>')).slice(0, 400)}`);
    return got;
  };
  const pickState = (page, title, idx) => sessionEl(page, title).locator('li.ss-opt').nth(idx)
    .locator('button.ss-pick').evaluateAll(bs => bs.filter(b => b.classList.contains('active')).map(b => b.dataset.pick).join(','));

  const dm = await seat('dm', 'dana.sched@example.test');
  const pl = await seat('kael', 'kael.sched@example.test');

  await step('the old single session reads as one confirmed session with Kael\'s RSVP', async () => {
    const s = sessionEl(dm, 'Next session');
    await waitText(s, /Kael/);
    await waitText(s, new RegExp(`✓ ${pretty(LEGACY_AT).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    await waitText(card(dm).locator('[data-testid=ss-next]'), /Next session:.*Next session/);
    // 0.8.353 (item 4): an old wall-clock value is shown as local time and says its zone was not recorded
    await waitText(card(dm).locator('[data-testid=ss-next]'), /\(time zone not recorded\)/);
    assert(await until(async () => (await pickState(pl, 'Next session', 0)) === 'yes'), 'Kael\'s RSVP not shown as his pick');
    await shot(dm, '01-legacy-dm');
  });

  await step('a title-only edit writes it forward as sessions/legacy; the old field becomes its mirror; Kael\'s vote kept', async () => {
    await sessionEl(dm, 'Next session').locator('[data-testid=ss-edit]').click();
    const ed = card(dm).locator('[data-testid=ss-editor]');
    await ed.locator('input[aria-label="Session title"]').fill('Old session');
    await ed.locator('[data-testid=ss-save]').click();
    assert(!(await dm.locator('.confirm-actions').isVisible().catch(() => false)), 'a title-only edit asked to reset votes');
    const doc = await until(() => get(`campaigns/${cid}/sessions/legacy`));
    assert(doc && doc.title === 'Old session' && doc.optionsVersion === 1 && doc.chosenOptionId === 'legacy', `legacy doc ${JSON.stringify(doc)}`);
    assert(doc.options.legacy.at === local(LEGACY_AT), `the untouched time was re-encoded: ${doc.options.legacy.at}`);
    assert(doc.rev === 1 && doc.keepVotesFrom === 1 && !!doc.lockAt, `0.8.353 fields on the written-forward doc: ${JSON.stringify(doc)}`);
    // 0.8.353 (item 3): the old field is now the mirror of the confirmed session (a 0.8.350 tab keeps the right date)
    const camp = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.nextSession?.sessionId === 'legacy' ? c : null; });
    assert(camp && camp.nextSession.date === local(LEGACY_AT) && /^Old session/.test(camp.nextSession.note ?? ''), `the old field is not the mirror: ${JSON.stringify(camp?.nextSession)}`);
    await waitText(sessionEl(dm, 'Old session'), /Kael/);
    await waitText(sessionEl(pl, 'Old session'), /Kael/);
    assert(await card(pl).locator('li.ss-session').count() === 1, 'the mirror showed up as a second, phantom session');
  });

  await step('the DM deletes the old session; the mirror is cleared', async () => {
    await sessionEl(dm, 'Old session').locator('button.ss-link--danger').click();
    await dm.locator('.confirm-actions .btn--primary').click();
    assert(await until(async () => !(await get(`campaigns/${cid}/sessions/legacy`))), 'sessions/legacy still there');
    assert(await until(async () => (await get(`campaigns/${cid}`))?.nextSession === null), 'the mirror was not cleared');
    await until(async () => (await sessionEl(pl, 'Old session').count()) === 0);
    assert(await sessionEl(pl, 'Old session').count() === 0, 'the old session came back (old field?)');
  });

  async function createSession(title, times) {
    await card(dm).locator('[data-testid=ss-new]').click();
    const ed = card(dm).locator('[data-testid=ss-editor]');
    await ed.locator('input[aria-label="Session title"]').fill(title);
    for (let i = 1; i < times.length; i++) await ed.locator('[data-testid=ss-add-time]').click();
    const inputs = ed.locator('input[type=datetime-local]');
    for (let i = 0; i < times.length; i++) await inputs.nth(i).fill(local(times[i]));
    await ed.locator('[data-testid=ss-save]').click();
    await sessionEl(dm, title).waitFor({ timeout: 20_000 });
  }
  const sessionDoc = async (title) => (await list(`campaigns/${cid}/sessions`)).find(s => s.title === title);

  await step('the DM creates two sessions with two proposed times each', async () => {
    await createSession('Crypt', [A1, A2]);
    await createSession('Tower', [B1, B2]);
    const a = await sessionDoc('Crypt'); const b = await sessionDoc('Tower');
    assert(a && Object.keys(a.options).length === 2 && a.optionsVersion === 1 && a.chosenOptionId === null, `Crypt ${JSON.stringify(a)}`);
    assert(b && Object.keys(b.options).length === 2, `Tower ${JSON.stringify(b)}`);
    await sessionEl(pl, 'Crypt').waitFor({ timeout: 20_000 });
    await sessionEl(pl, 'Tower').waitFor({ timeout: 20_000 });
    const order = await card(pl).locator('li.ss-session').evaluateAll(els => els.map(e => e.dataset.sessionTitle));
    assert(order.join() === 'Crypt,Tower', `upcoming order ${order}`);
    await shot(dm, '02-two-sessions-dm');
  });

  await step('Kael votes on both sessions', async () => {
    await sessionEl(pl, 'Crypt').locator('li.ss-opt').nth(0).locator('button[data-pick=yes]').click();
    await until(async () => (await pickState(pl, 'Crypt', 0)) === 'yes');
    await sessionEl(pl, 'Crypt').locator('li.ss-opt').nth(1).locator('button[data-pick=maybe]').click();
    await sessionEl(pl, 'Tower').locator('li.ss-opt').nth(0).locator('button[data-pick=yes]').click();
    const a = await sessionDoc('Crypt'); const b = await sessionDoc('Tower');
    const va = await until(async () => { const v = await get(`campaigns/${cid}/sessions/${a.id}/votes/${KAEL}`); return v && Object.keys(v.picks).length === 2 ? v : null; });
    const vb = await until(() => get(`campaigns/${cid}/sessions/${b.id}/votes/${KAEL}`));
    assert(va && va.optionsVersion === 1 && Object.values(va.picks).sort().join() === 'maybe,yes', `Crypt vote ${JSON.stringify(va)}`);
    assert(vb && Object.values(vb.picks).join() === 'yes', `Tower vote ${JSON.stringify(vb)}`);
    await waitText(sessionEl(dm, 'Crypt').locator('li.ss-opt').nth(0), /✓ Kael/);
    await waitText(sessionEl(dm, 'Tower').locator('li.ss-opt').nth(0), /✓ Kael/);
    await waitText(card(pl).locator('[data-testid=ss-next]'), new RegExp(`Leading:.*Crypt.*1 yes`));
  });

  // 0.8.353 (F-SCHED2, plan decision 9): changing ONE time resets the votes on that time only.
  await step('the DM changes ONE of Crypt\'s times: the confirm names it; only the votes on that time reset; Tower keeps his', async () => {
    const before = await sessionDoc('Crypt');
    const firstId = Object.entries(before.options).find(([, o]) => Date.parse(o.at) === A1.getTime())?.[0];
    await sessionEl(dm, 'Crypt').locator('[data-testid=ss-edit]').click();
    const ed = card(dm).locator('[data-testid=ss-editor]');
    await ed.locator('input[type=datetime-local]').nth(1).fill(local(A2b));
    await ed.locator('[data-testid=ss-save]').click();
    const msg = await dm.locator('.confirm-msg').innerText({ timeout: 10_000 });
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert(new RegExp(`Changing ${esc(pretty(A2))}.* to ${esc(pretty(A2b))}.* resets the 1 vote on that time`).test(msg)
      && /Votes on the other times are kept/.test(msg) && /Times changed — vote again/.test(msg), `confirm text: ${msg}`);
    await shot(dm, '03-reset-confirm');
    await dm.locator('.confirm-actions .btn--primary').click();
    const a = await until(async () => { const s = await sessionDoc('Crypt'); return s?.optionsVersion === 2 ? s : null; });
    assert(a && a.timesChangedAt && a.rev === 2, `Crypt after edit ${JSON.stringify(a)}`);
    assert(firstId && JSON.stringify(a.options[firstId]) === JSON.stringify(before.options[firstId]), 'the untouched time was rewritten');
    const newId = Object.keys(a.options).find(id => !(id in before.options));
    assert(newId && Date.parse(a.options[newId].at) === A2b.getTime() && a.options[newId].since === 2, `the edited time is not a new id: ${JSON.stringify(a.options)}`);
    assert(/[+-]\d\d:\d\d$/.test(a.options[newId].at), `stored without an offset: ${a.options[newId].at}`);
    await waitText(sessionEl(pl, 'Crypt').locator('[data-testid=ss-vote-again]'), new RegExp(`Times changed — vote again on ${esc(pretty(A2b))}`));
    assert(await pickState(pl, 'Crypt', 0) === 'yes', 'Kael\'s pick on the UNCHANGED Crypt time was reset');
    assert(await pickState(pl, 'Crypt', 1) === '', 'Kael\'s pick on the changed time still shown');
    await waitText(sessionEl(dm, 'Crypt').locator('li.ss-opt').nth(0), /✓ Kael/);
    await waitText(sessionEl(dm, 'Crypt').locator('li.ss-opt').nth(1), /no votes yet/);
    assert(await pickState(pl, 'Tower', 0) === 'yes', 'Kael\'s Tower vote was lost');
    assert(!(await sessionEl(pl, 'Tower').innerText()).includes('vote again'), 'Tower shows vote again');
    await shot(pl, '04-vote-again-player');
  });

  await step('the DM adds a time to Crypt: no reset prompt, nothing lost', async () => {
    await sessionEl(dm, 'Crypt').locator('[data-testid=ss-edit]').click();
    const ed = card(dm).locator('[data-testid=ss-editor]');
    await ed.locator('[data-testid=ss-add-time]').click();
    await ed.locator('input[type=datetime-local]').nth(2).fill(local(at(4)));
    await ed.locator('[data-testid=ss-save]').click();
    const a = await until(async () => { const s = await sessionDoc('Crypt'); return s?.optionsVersion === 3 ? s : null; }, 10_000);
    assert(!(await dm.locator('.confirm-msg').isVisible().catch(() => false)), 'adding a time asked to reset votes');
    assert(a && Object.keys(a.options).length === 3, `Crypt after add ${JSON.stringify(a)}`);
    await waitText(sessionEl(dm, 'Crypt').locator('li.ss-opt').nth(0), /✓ Kael/);
  });

  await step('a title-only edit on Tower keeps its votes (no reset confirm)', async () => {
    await sessionEl(dm, 'Tower').locator('[data-testid=ss-edit]').click();
    const ed = card(dm).locator('[data-testid=ss-editor]');
    await ed.locator('input[aria-label="Session title"]').fill('Tower of Ash');
    await ed.locator('input[aria-label="Session note"]').fill('bring rope');
    await ed.locator('[data-testid=ss-save]').click();
    await sessionEl(pl, 'Tower of Ash').waitFor({ timeout: 20_000 });
    assert(!(await dm.locator('.confirm-msg').isVisible().catch(() => false)), 'a title-only edit asked to reset votes');
    const b = await sessionDoc('Tower of Ash');
    assert(b.optionsVersion === 1 && b.note === 'bring rope', `Tower after title edit ${JSON.stringify(b)}`);
    assert(await pickState(pl, 'Tower of Ash', 0) === 'yes', 'Kael\'s Tower vote was lost on a title edit');
  });

  await step('Kael votes again on Crypt\'s changed time; his other pick is carried; the note goes away', async () => {
    await sessionEl(pl, 'Crypt').locator('li.ss-opt').nth(1).locator('button[data-pick=yes]').click();
    const a = await sessionDoc('Crypt');
    const v = await until(async () => { const x = await get(`campaigns/${cid}/sessions/${a.id}/votes/${KAEL}`); return x?.optionsVersion === 3 ? x : null; });
    assert(v && Object.values(v.picks).join() === 'yes,yes' && Object.keys(v.picks).length === 2, `re-vote ${JSON.stringify(v)}`);
    assert(typeof v.tz === 'string' && v.tz.length > 0, `the vote carries no time zone: ${JSON.stringify(v)}`);
    await until(async () => !(await sessionEl(pl, 'Crypt').innerText()).includes('vote again'));
    assert(!(await sessionEl(pl, 'Crypt').innerText()).includes('vote again'), 'vote-again note stayed');
  });

  await step('the DM confirms a Crypt time; both dashboards show it as the next session', async () => {
    await sessionEl(dm, 'Crypt').locator('li.ss-opt').nth(0).locator('[data-testid=ss-confirm]').click();
    const want = new RegExp(`Next session:.*${pretty(A1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*Crypt`);
    await waitText(card(dm).locator('[data-testid=ss-next]'), want);
    await waitText(card(pl).locator('[data-testid=ss-next]'), want);
    // 0.8.353 (item 4): the time is shown with the zone's name
    await waitText(card(pl).locator('[data-testid=ss-next]'), /\d:\d\d\s?[AP]M [A-Z][A-Za-z0-9+:-]+ — Crypt/);
    const a = await sessionDoc('Crypt');
    assert(a.chosenOptionId && Date.parse(a.options[a.chosenOptionId].at) === A1.getTime(), `confirmed ${JSON.stringify(a)}`);
    assert(a.optionsVersion === 3, 'confirming changed the version');
    assert(await pickState(pl, 'Crypt', 0) === 'yes', 'confirming dropped Kael\'s vote');
    // 0.8.353 (item 3): the old field follows the confirmed session
    const camp = await until(async () => { const c = await get(`campaigns/${cid}`); return c?.nextSession?.sessionId === a.id ? c : null; });
    assert(camp && Date.parse(camp.nextSession.date) === A1.getTime() && /^Crypt/.test(camp.nextSession.note ?? ''), `mirror ${JSON.stringify(camp?.nextSession)}`);
    await shot(pl, '05-confirmed-player');
  });

  await step('the DM unconfirms: the mirror is cleared (a 0.8.350 tab reads "no session scheduled")', async () => {
    await sessionEl(dm, 'Crypt').locator('li.ss-opt').nth(0).locator('button.ss-link', { hasText: 'Unconfirm' }).click();
    assert(await until(async () => (await get(`campaigns/${cid}`))?.nextSession === null), 'the mirror was not cleared on unconfirm');
    await sessionEl(dm, 'Crypt').locator('li.ss-opt').nth(0).locator('[data-testid=ss-confirm]').click();
    assert(await until(async () => !!(await get(`campaigns/${cid}`))?.nextSession?.sessionId), 'the mirror did not come back on confirm');
  });

  // 0.8.353 (item 2): past sessions are read-only and show their votes.
  await step('a past session folds into "Past", locked, with its votes shown; a vote on it is refused by the rules', async () => {
    const past = at(-7);
    await put(`campaigns/${cid}/sessions/pastOne`, {
      title: 'Goblin warren', note: '', options: { o1: { at: past.toISOString(), since: 1 }, o2: { at: at(-8).toISOString(), since: 1 } },
      optionsVersion: 1, chosenOptionId: 'o1', keepVotesFrom: 1, rev: 1, lockAt: new Date(past.getTime() + 6 * 3600e3),
      createdBy: DM, createdAt: new Date(Date.now() - 10 * DAY), updatedAt: new Date(Date.now() - 10 * DAY),
    });
    await put(`campaigns/${cid}/sessions/pastOne/votes/${KAEL}`, { picks: { o1: 'yes', o2: 'no' }, optionsVersion: 1, updatedAt: new Date(Date.now() - 9 * DAY) });
    const det = card(pl).locator('[data-testid=ss-past]');
    await det.waitFor({ timeout: 20_000 });
    assert(await det.evaluate(d => !d.open), 'Past list starts open');
    await waitText(det.locator('summary'), /Past \(1\)/);
    assert(await sessionEl(pl, 'Goblin warren').count() === 0, 'past session listed as upcoming');
    await det.locator('summary').click();
    await waitText(det, new RegExp(`Goblin warren[\\s\\S]*${pretty(past).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    await waitText(det.locator('[data-testid=ss-locked]'), /Voting closed/);
    await waitText(det, /✓ Kael[\s\S]*✗ Kael|✗ Kael[\s\S]*✓ Kael/);
    assert(await det.locator('button.ss-pick').count() === 0, 'vote buttons on a past session');
    await shot(pl, '07-past-locked-player');
    // the rules refuse a vote on it even from a client that tries
    const before = errors.length;
    const res = await pl.evaluate(async ({ cid, uid }) => {
      const m = await import('/src/firebaseSessions.ts');
      try {
        await m.setSessionVote(cid, { id: 'pastOne', title: 'Goblin warren', options: { o1: { at: '' } }, optionsVersion: 1 }, uid, { o1: 'no' });
        return 'ALLOW';
      } catch (e) { return String(e?.code ?? e?.message ?? e); }
    }, { cid, uid: KAEL });
    errors.splice(before, errors.length - before, ...errors.slice(before).filter(e => !/permission|insufficient/i.test(e.text)));
    assert(/permission-denied/.test(res), `a vote on a past session was not refused: ${res}`);
    const v = await get(`campaigns/${cid}/sessions/pastOne/votes/${KAEL}`);
    assert(v.picks.o1 === 'yes', 'the past vote changed');
    // the DM's dashboard shows the same past votes
    const dmDet = card(dm).locator('[data-testid=ss-past]');
    await dmDet.locator('summary').click();
    await waitText(dmDet, /✓ Kael/);
    await waitText(card(pl).locator('[data-testid=ss-next]'), /Crypt/);
  });

  await step('phone layout (390×844, touch): no sideways scroll, tappable vote buttons', async () => {
    const phone = await seat('kael-phone', 'kael.sched@example.test', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await sessionEl(phone, 'Crypt').waitFor({ timeout: 20_000 });
    const m = await phone.evaluate(() => {
      const cardEl = document.querySelector('[data-testid=session-card]');
      const r = cardEl.getBoundingClientRect();
      const btn = cardEl.querySelector('button.ss-pick').getBoundingClientRect();
      return { sw: document.documentElement.scrollWidth, iw: window.innerWidth, left: r.left, right: r.right, bw: btn.width, bh: btn.height };
    });
    assert(m.sw <= m.iw + 1, `page scrolls sideways: ${JSON.stringify(m)}`);
    assert(m.left >= 0 && m.right <= m.iw + 1, `card overflows: ${JSON.stringify(m)}`);
    assert(m.bh >= 40 && m.bw >= 40, `vote buttons too small: ${JSON.stringify(m)}`);
    await card(phone).scrollIntoViewIfNeeded();
    await card(phone).screenshot({ path: `${OUT}/06-phone-card.png` }).catch(() => {});
    await sessionEl(phone, 'Tower of Ash').locator('li.ss-opt').nth(1).locator('button[data-pick=no]').tap();
    const b = await sessionDoc('Tower of Ash');
    const v = await until(async () => { const x = await get(`campaigns/${cid}/sessions/${b.id}/votes/${KAEL}`); return x && Object.keys(x.picks).length === 2 ? x : null; });
    assert(v, 'a tap on the phone did not vote');
    log('  phone', JSON.stringify(m));
  });

  writeFileSync(`${OUT}/errors.json`, JSON.stringify({ errors }, null, 2));
  log(`console/page errors: ${errors.length}`);
  for (const e of errors.slice(0, 60)) log('  ERR', e.label, e.kind, e.url.replace(BASE, ''), '|', e.text);
  if (errors.length) results.push({ name: 'zero console/page errors', ok: false, error: `${errors.length} errors` });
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
