/**
 * 0.8.353 (U-VERIFY-TABLE, V-PERM-C's "not reached: run against a live API server"): the campaign join route
 * (packages/server/src/routes/campaigns.ts, the REAL handler) served over HTTP by a local Fastify on 127.0.0.1:3395,
 * with firebase-admin pointed at the Auth + Firestore emulators. Only the Postgres half of the auth middleware is
 * replaced (it provisions a users row; the join route reads nothing from it): the bearer token is verified by the Auth
 * emulator through firebase-admin, as in production.
 *
 * Cases (players sign up in the Auth emulator with a random password and join by invite code over HTTP):
 *   A. a campaign that reveals the DM's hidden pack → the player gets the hiddenReaders grant; no failure notice;
 *   B. a campaign whose revealHomebrew.packIds is malformed (a string — grantJoinReaders throws a TypeError inside
 *      computeHiddenReaders) → the join still succeeds, the DM gets ONE "join-grant-failed-<campaignId>" notice
 *      (kind missing-function), and a second player's join adds no second one;
 *   C. a campaign with nothing to reveal → nothing written, no notice.
 * Own ports: auth 9395, firestore 8385 (+ websocket 9385), hub 4635, logging 4735; API 3395. Stops only its own JVM.
 *
 *   node scripts/check-join-grant-1106.mjs
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { privateEmulatorTmp } from './lib/emulator-private-tmp.mjs';

const PROJECT = 'demo-heroic4e-release-test';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  delete cfg.hosting;
  delete cfg.functions;
  cfg.emulators = {
    auth: { host: '127.0.0.1', port: 9395 },
    firestore: { host: '127.0.0.1', port: 8385, websocketPort: 9385 },
    hub: { host: '127.0.0.1', port: 4635 },
    logging: { host: '127.0.0.1', port: 4735 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.join-grant-1106.json';
  const hadLogs = ['firestore-debug.log', 'firebase-debug.log'].filter(f => existsSync(f));
  const here = process.cwd().replace(/'/g, "''");
  const stopOwnJvm = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' -and $_.CommandLine -like '*${here}*' -and $_.CommandLine -like '*--port 8385 *' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvm();
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  const priv = privateEmulatorTmp('joingrant');
  let status = 1;
  try {
    const r = spawnSync(
      `firebase emulators:exec --only auth,firestore --project ${PROJECT} --config ${tmp} "node --import tsx scripts/check-join-grant-1106.mjs"`,
      { stdio: 'inherit', shell: true, env: priv.env },
    );
    status = r.status ?? 1;
  } finally {
    stopOwnJvm();
    rmSync(tmp, { force: true });
    priv.cleanup();
    for (const f of ['firestore-debug.log', 'firebase-debug.log']) if (!hadLogs.includes(f)) rmSync(f, { force: true });
  }
  process.exit(status);
}

// ── Inside the emulators ───────────────────────────────────────────────────────────────
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.GCLOUD_PROJECT = PROJECT;
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9395';
const Fastify = (await import('fastify')).default;
const admin = (await import('firebase-admin')).default;
const { initFirebase, verifyToken } = await import('../packages/server/src/firebase.ts');
const { campaignRoutes } = await import('../packages/server/src/routes/campaigns.ts');

const results = [];
const facts = {};
const ok = (name, cond, detail) => { results.push({ name, ok: !!cond, detail }); console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` — ${JSON.stringify(detail)}`}`); };
const password = randomBytes(12).toString('hex');

if (!initFirebase()) throw new Error('firebase-admin did not initialise');
const db = admin.firestore();
const app = Fastify({ logger: { level: 'error' } });
app.decorateRequest('user', null);
app.addHook('onRequest', async (request) => {
  request.user = null;
  const h = request.headers.authorization;
  if (!h?.startsWith('Bearer ')) return;
  const decoded = await verifyToken(h.slice(7));
  if (decoded) request.user = { id: decoded.uid, firebaseUid: decoded.uid, email: decoded.email ?? null, displayName: decoded.name ?? null };
});
await app.register(campaignRoutes);
await app.listen({ port: 3395, host: '127.0.0.1' });

async function signUp(email) {
  const r = await fetch('http://127.0.0.1:9395/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-local-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.localId) throw new Error(`signUp ${email}: ${JSON.stringify(j)}`);
  return { uid: j.localId, token: j.idToken };
}
async function join(token, code) {
  const r = await fetch('http://127.0.0.1:3395/api/campaigns/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ inviteCode: code }),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

try {
  const dm = await signUp('dm.joingrant@example.test');
  const p1 = await signUp('p1.joingrant@example.test');
  const p2 = await signUp('p2.joingrant@example.test');
  const p3 = await signUp('p3.joingrant@example.test');
  const p4 = await signUp('p4.joingrant@example.test');
  await db.doc(`homebrewPacks/hiddenPack`).set({ ownerUid: dm.uid, name: 'Hidden pack', visibility: 'private', sharedWith: [], createdAt: new Date() });
  const camp = async (id, code, reveal) => {
    await db.doc(`campaigns/${id}`).set({ name: `Camp ${id}`, dmUid: dm.uid, memberUids: [dm.uid], inviteCode: code, sharedMapIds: [], settings: { allowedPackIds: [], ...(reveal ? { revealHomebrew: reveal } : {}) }, createdAt: new Date() });
    await db.doc(`campaigns/${id}/members/${dm.uid}`).set({ role: 'dm', username: 'Dana', characterIds: [] });
    await db.doc(`inviteCodes/${code}`).set({ campaignId: id });
  };
  await camp('campA', 'H4E-AAAA', { packIds: ['hiddenPack'] });
  await camp('campB', 'H4E-BBBB', { packIds: 'hiddenPack' });   // malformed: a string where a list belongs
  await camp('campC', 'H4E-CCCC', null);

  // A
  const a = await join(p1.token, 'H4E-AAAA');
  const grantA = (await db.doc(`homebrewPacks/hiddenPack/hiddenReaders/${p1.uid}`).get()).data() ?? null;
  const noticeA = (await db.doc(`users/${dm.uid}/notifications/join-grant-failed-campA`).get()).exists;
  facts.A = { status: a.status, grant: grantA ? { all: grantA.all, campaignIds: grantA.campaignIds } : null, notice: noticeA };
  ok('A. a revealing campaign: join 200, the player gets the hidden-pack reader grant, no failure notice', a.status === 200 && grantA?.all === true && !noticeA, facts.A);

  // B
  const b1 = await join(p2.token, 'H4E-BBBB');
  const memberB = (await db.doc(`campaigns/campB/members/${p2.uid}`).get()).exists;
  const nB = await db.doc(`users/${dm.uid}/notifications/join-grant-failed-campB`).get();
  const b2 = await join(p3.token, 'H4E-BBBB');
  const failedNotices = (await db.collection(`users/${dm.uid}/notifications`).get()).docs.filter(d => d.id.startsWith('join-grant-failed-'));
  const joinBells = (await db.collection(`users/${dm.uid}/notifications`).get()).docs.filter(d => d.data().type === 'campaign-join').length;
  facts.B = {
    statuses: [b1.status, b2.status], member: memberB,
    notice: nB.exists ? { kind: nB.data().kind, title: nB.data().title, body: nB.data().body, link: nB.data().link, read: nB.data().read } : null,
    failedNoticeDocs: failedNotices.map(d => d.id), joinBells,
  };
  ok('B. a malformed reveal: both joins still 200 and the member doc is written', b1.status === 200 && b2.status === 200 && memberB, facts.B);
  ok('B. the DM gets one "join-grant-failed" notice (kind missing-function) naming the campaign, linking to it', nB.exists && nB.data().kind === 'missing-function' && /Camp campB/.test(nB.data().title) && nB.data().link === '/campaign/campB', facts.B.notice);
  ok('B. a second player\'s join adds no second failure notice', failedNotices.length === 1, facts.B.failedNoticeDocs);

  // C
  const c = await join(p4.token, 'H4E-CCCC');
  const grantC = (await db.doc(`homebrewPacks/hiddenPack/hiddenReaders/${p4.uid}`).get()).exists;
  const noticeC = (await db.doc(`users/${dm.uid}/notifications/join-grant-failed-campC`).get()).exists;
  facts.C = { status: c.status, grant: grantC, notice: noticeC };
  ok('C. nothing to reveal: join 200, no grant, no notice', c.status === 200 && !grantC && !noticeC, facts.C);
} catch (e) {
  ok('harness', false, String(e?.stack ?? e).slice(0, 800));
} finally {
  await app.close().catch(() => {});
  console.log(JSON.stringify(facts, null, 2));
  const failed = results.filter(r => !r.ok).length;
  console.log(`${results.length - failed}/${results.length} checks ok`);
  process.exit(failed ? 1 : 0);
}
