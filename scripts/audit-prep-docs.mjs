/**
 * Prep-doc lifecycle audit — save/list/load/delete for every prep kind
 * (encounters, skill challenges, traps) through the real client modules
 * against deployed rules. Born with the trap designer (0.8.014): a new
 * prep KIND is exactly the change that silently breaks if the rules
 * block or the collection routing regresses.
 *
 * Run with the dev client up:  node scripts/audit-prep-docs.mjs
 */
import { chromium } from 'playwright';

import { testerAccount } from './lib/tester-accounts.mjs';
const EMAIL = testerAccount().email;
const PASS = testerAccount().password;
const BASE = process.env.AUDIT_BASE ?? 'http://localhost:5173';

const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 140)));

let failed = false;
const ok = (label) => console.log(` ok  ${label}`);
const fail = (label, detail) => { failed = true; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); };

try {
  // Firebase initializes from main.ts — give the app a beat before using
  // its modules (the audit-vtt-sync lesson).
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForTimeout(3000);
  const uid = await page.evaluate(async ({ email, pass }) => {
    const { signInWithEmail, useFirebaseAuth } = await import('/src/firebase.ts');
    await signInWithEmail(email, pass);
    await new Promise(r => setTimeout(r, 1500));
    return useFirebaseAuth().currentUser.value?.uid;
  }, { email: EMAIL, pass: PASS });
  if (!uid) throw new Error('sign-in failed');
  ok(`signed in (${uid.slice(0, 6)}…)`);

  for (const kind of ['encounter', 'skillChallenge', 'trap']) {
    const res = await page.evaluate(async ({ kind, uid }) => {
      const fb = await import('/src/firebase.ts');
      const payload = { probe: true, kind };
      const id = await fb.savePrepDoc(uid, kind, null, { name: `[CLAUDE-AUDIT] ${kind}`, payload });
      const listed = (await fb.listPrepDocs(uid, kind)).find(d => d.id === id);
      await fb.deletePrepDoc(kind, id);
      const gone = !(await fb.listPrepDocs(uid, kind)).some(d => d.id === id);
      return { saved: !!id, roundTrip: listed?.payload?.probe === true, gone };
    }, { kind, uid });
    if (res.saved && res.roundTrip && res.gone) ok(`${kind}: save → list round-trip → delete`);
    else fail(kind, JSON.stringify(res));
  }
} catch (err) {
  fail('audit run', String(err).slice(0, 200));
} finally {
  await browser.close();
}

if (errors.length) { console.log('JS errors:', errors); failed = true; }
else console.log('no JS errors');
process.exit(failed ? 1 : 0);
