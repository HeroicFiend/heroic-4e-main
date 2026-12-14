/**
 * Emulator check for the campaign table's encounter-doc write queue (0.8.349, lane C-TABLE; telemetry from one campaign:
 * five "stored version … does not match the required base version" from one DM in 7 s).
 *
 * Run it (boots its own Firestore emulator on a private port, open rules, runs inside, cleans up):
 *   node scripts/check-encounter-queue.mjs
 *
 * Two clients (two Firebase apps, the web SDK the browser uses) share campaigns/c1/encounter/current:
 *   - "dm"    fires a BURST of read-modify-write mutations at once (the tracker's clicks + the HP mirror's
 *             one-per-combatant writes), each appending its tag to `log`;
 *   - "other" keeps merge-writing an unrelated field every few ms (a second writer moving the version).
 * Phase A runs the burst as raw parallel runTransaction calls (the pre-0.8.349 shape) and reports failures and
 * lost writes; phase B runs the same burst through utils/docWriteQueue (what mutateEncounter does now) and must lose
 * nothing and reject nothing. Exit code = failures of phase B (phase A is reported, not graded: the emulator's
 * transaction locking is not production's optimistic concurrency, so it may or may not reproduce the storm).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';

const PROJECT = 'demo-encounter-queue';
const FS_PORT = 8191;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const cfg = JSON.parse(readFileSync('firebase.json', 'utf8'));
  // Open rules: this checks the write path, not the rules (check-firestore-rules.mjs does those).
  cfg.firestore = { ...(cfg.firestore ?? {}) };
  delete cfg.firestore.rules;
  cfg.emulators = {
    firestore: { host: '127.0.0.1', port: FS_PORT },
    hub: { host: '127.0.0.1', port: 4421 },
    logging: { host: '127.0.0.1', port: 4521 },
    ui: { enabled: false },
  };
  const tmp = 'firebase.encqueue.json';
  writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  const stopOwnJvms = () => {
    if (process.platform !== 'win32') return;
    const ps = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*--project_id ${PROJECT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  };
  stopOwnJvms();
  const r = spawnSync(
    `firebase emulators:exec --only firestore --project ${PROJECT} --config ${tmp} "node --import tsx scripts/check-encounter-queue.mjs"`,
    { stdio: 'inherit', shell: true },
  );
  stopOwnJvms();
  rmSync(tmp, { force: true });
  rmSync('firestore-debug.log', { force: true });
  process.exit(r.status ?? 1);
}

const { initializeApp } = await import('firebase/app');
const {
  getFirestore, connectFirestoreEmulator, doc, setDoc, getDoc, runTransaction, terminate,
} = await import('firebase/firestore');
const { createDocWriteQueue, isFirestoreContention } = await import('../packages/client/src/utils/docWriteQueue.ts');

const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
function client(name) {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'demo' }, name);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, host, Number(port));
  return db;
}
const dm = client('dm');
const other = client('other');
const BURST = 15;
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failures++; };

async function withOtherWriter(ref, fn) {
  let stop = false;
  let n = 0;
  const loop = (async () => {
    while (!stop) {
      await setDoc(ref, { otherTick: ++n }, { merge: true }).catch(() => {});
      await new Promise(r => setTimeout(r, 5));
    }
  })();
  try { return await fn(); } finally { stop = true; await loop; }
}

const append = (tag) => (cur) => ({ log: [...(cur?.log ?? []), tag] });

// ── Phase A: raw parallel transactions (the old mutateEncounter) ──
{
  const ref = doc(dm, 'campaigns', 'cA', 'encounter', 'current');
  await setDoc(ref, { log: [] });
  const t0 = Date.now();
  const results = await withOtherWriter(doc(other, 'campaigns', 'cA', 'encounter', 'current'), () =>
    Promise.allSettled(Array.from({ length: BURST }, (_, i) => runTransaction(dm, async (tx) => {
      const snap = await tx.get(ref);
      tx.set(ref, append(`a${i}`)(snap.data()), { merge: true });
    }))));
  const rejected = results.filter(r => r.status === 'rejected');
  const log = (await getDoc(ref)).data()?.log ?? [];
  console.log(`phase A (raw): ${BURST} parallel transactions in ${Date.now() - t0} ms — ${rejected.length} rejected`
    + `${rejected[0] ? ` (first: ${String(rejected[0].reason?.code ?? '')} ${String(rejected[0].reason?.message ?? '').slice(0, 120)})` : ''}`
    + `; ${log.length}/${BURST} tags landed`);
}

// ── Phase B: the same burst through the queue ──
{
  const ref = doc(dm, 'campaigns', 'cB', 'encounter', 'current');
  await setDoc(ref, { log: [] });
  let transactions = 0;
  let fallbacks = 0;
  const q = createDocWriteQueue({
    async transact(apply) {
      transactions++;
      await runTransaction(dm, async (tx) => {
        const snap = await tx.get(ref);
        const patch = apply(snap.exists() ? snap.data() : null);
        if (patch) tx.set(ref, patch, { merge: true });
      });
    },
    async fallback(apply) {
      const snap = await getDoc(ref);
      const patch = apply(snap.exists() ? snap.data() : null);
      if (patch) await setDoc(ref, patch, { merge: true });
    },
    isContention: isFirestoreContention,
    onFallback: () => { fallbacks++; },
  });
  const t0 = Date.now();
  const results = await withOtherWriter(doc(other, 'campaigns', 'cB', 'encounter', 'current'), () =>
    Promise.allSettled(Array.from({ length: BURST }, (_, i) => q.enqueue(append(`b${i}`)))));
  const log = (await getDoc(ref)).data()?.log ?? [];
  console.log(`phase B (queue): ${BURST} mutations in ${Date.now() - t0} ms — ${transactions} transaction(s), ${fallbacks} fallback(s)`);
  check(results.every(r => r.status === 'fulfilled'), 'no mutation rejected');
  check(results.every(r => r.status === 'fulfilled' && r.value === true), 'every mutation reported landed');
  check(log.length === BURST, `every tag landed (${log.length}/${BURST})`);
  check(log.every((t, i) => t === `b${i}`), 'tags in the order they were queued');
  check(transactions < BURST, `the burst coalesced (${transactions} transactions for ${BURST} mutations)`);
}

await terminate(dm);
await terminate(other);
console.log(failures === 0 ? 'ALL ENCOUNTER QUEUE CHECKS PASS' : `${failures} FAILURE(S)`);
process.exit(failures);
