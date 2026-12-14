/**
 * VTT session/encounter sync audit (quality-sweep W6c).
 *
 * Two signed-in browser contexts against the dev client (REAL prod
 * Firestore — uses the dedicated tester account; creates ONE clearly
 * labeled campaign and deletes it afterward). Context A performs the DM
 * op; context B must observe it via the realtime listeners within
 * TIMEOUT_MS. Ops covered: session start → combatant add → condition
 * apply → HP damage → round advance → pause → end.
 *
 * Run with the dev client up:  node scripts/audit-vtt-sync.mjs
 * Exit code 0 only if every op converges and cleanup succeeds.
 */
import { chromium } from 'playwright';

import { testerAccount } from './lib/tester-accounts.mjs';
const EMAIL = testerAccount().email;
const PASS = testerAccount().password;
const TIMEOUT_MS = 10000;
const BASE = 'http://localhost:5173';

const browser = await chromium.launch();
const ctxA = await browser.newContext();
const ctxB = await browser.newContext();
const A = await ctxA.newPage();
const B = await ctxB.newPage();
const errors = [];
for (const p of [A, B]) p.on('pageerror', e => errors.push(String(e).slice(0, 140)));

async function signIn(page, label) {
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForTimeout(3000);
  const uid = await page.evaluate(async ({ email, pass }) => {
    const { signInWithEmail, useFirebaseAuth } = await import('/src/firebase.ts');
    await signInWithEmail(email, pass);
    await new Promise(r => setTimeout(r, 1500));
    return useFirebaseAuth().currentUser.value?.uid ?? null;
  }, { email: EMAIL, pass: PASS });
  if (!uid) throw new Error(`${label}: sign-in failed`);
  return uid;
}

let campaignId = null;
let failed = 0;
const check = (label, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? ' ok ' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
};

try {
  const uid = await signIn(A, 'A');
  await signIn(B, 'B');
  console.log('signed in as', uid);

  // A creates a labeled test campaign + session.
  campaignId = await A.evaluate(async (uid) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    const id = await fc.createCampaign(uid, 'tester', {
      name: '[CLAUDE-AUDIT] vtt sync — safe to delete',
      description: 'Automated sync audit artifact. Deleted at the end of the run.',
    });
    await fc.getOrCreateSession(id, uid);
    return id;
  }, uid);
  console.log('campaign', campaignId);

  // B attaches realtime listeners.
  await B.evaluate(async (campaignId) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    window.__audit = { session: null, encounter: null };
    fc.watchSession(campaignId, s => { window.__audit.session = s; });
    fc.watchEncounter(campaignId, e => { window.__audit.encounter = e; });
  }, campaignId);

  const converge = async (label, predicateSrc) => {
    const ok = await B.waitForFunction(predicateSrc, undefined, { timeout: TIMEOUT_MS })
      .then(() => true).catch(() => false);
    check(label, ok);
  };

  // 1. Session start (preparing → active per state machine).
  await A.evaluate(async (campaignId) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    try { await fc.updateSessionState(campaignId, 'preparing'); } catch { /* may already be */ }
    await fc.updateSessionState(campaignId, 'active');
  }, campaignId);
  await converge('session start syncs', "() => window.__audit?.session?.state === 'active'");

  // 2. Combatant added.
  const goblin = {
    id: 'audit-goblin-1', name: 'Audit Goblin', type: 'monster',
    initiative: 12, initiativeModifier: 2, charId: null, tokenId: null,
    hp: 20, maxHp: 20, conditions: [], isDelayed: false, isReadied: false,
    isHidden: false, isDefeated: false, immediateUsedThisRound: false, ownerId: 'dm',
  };
  await A.evaluate(async ({ campaignId, uid, goblin }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.updateEncounter(campaignId, uid, {
      active: true, round: 1, turnIndex: 0, groupInitiative: false,
      interruptingCombatantId: null, combatants: [goblin],
    });
  }, { campaignId, uid, goblin });
  await converge('combatant add syncs', "() => window.__audit?.encounter?.combatants?.length === 1");

  // 3. Condition applied.
  await A.evaluate(async ({ campaignId, uid, goblin }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.updateEncounter(campaignId, uid, { combatants: [{ ...goblin, conditions: ['dazed'] }] });
  }, { campaignId, uid, goblin });
  await converge('condition apply syncs', "() => window.__audit?.encounter?.combatants?.[0]?.conditions?.includes('dazed')");

  // 4. HP damage.
  await A.evaluate(async ({ campaignId, uid, goblin }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.updateEncounter(campaignId, uid, { combatants: [{ ...goblin, conditions: ['dazed'], hp: 12 }] });
  }, { campaignId, uid, goblin });
  await converge('hp damage syncs', "() => window.__audit?.encounter?.combatants?.[0]?.hp === 12");

  // 5. Round advance.
  await A.evaluate(async ({ campaignId, uid }) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.updateEncounter(campaignId, uid, { round: 2, turnIndex: 0 });
  }, { campaignId, uid });
  await converge('round advance syncs', "() => window.__audit?.encounter?.round === 2");

  // 6. Pause → end.
  await A.evaluate(async (campaignId) => {
    const fc = await import('/src/firebaseCampaigns.ts');
    await fc.updateSessionState(campaignId, 'paused');
    await fc.updateSessionState(campaignId, 'ended');
  }, campaignId);
  await converge('pause+end syncs', "() => window.__audit?.session?.state === 'ended'");
} catch (e) {
  failed++;
  console.log('FAIL run:', String(e).slice(0, 200));
} finally {
  // Cleanup: delete the audit campaign. Verified via listMyCampaigns —
  // reading the deleted doc directly answers permission-denied under the
  // rules (memberUids can't be evaluated on a nonexistent resource), which
  // this audit's first run misread as a failed delete.
  if (campaignId) {
    const gone = await A.evaluate(async ({ campaignId, uid }) => {
      try {
        const fc = await import('/src/firebaseCampaigns.ts');
        await fc.deleteCampaign(campaignId);
        const mine = await fc.listMyCampaigns(uid);
        return !mine.some(c => c.id === campaignId);
      } catch (e) { return String(e).slice(0, 120); }
    }, { campaignId, uid: await A.evaluate(async () => (await import('/src/firebase.ts')).useFirebaseAuth().currentUser.value?.uid) });
    check('cleanup: audit campaign deleted', gone === true, gone === true ? '' : String(gone));
  }
  console.log(errors.length ? 'JS ERRORS: ' + errors.join(' | ') : 'no JS errors');
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
}
