/**
 * XP award lifecycle audit (roadmap A1, first shipped 0.8.5).
 *
 * One signed-in browser context against the dev client (REAL prod
 * Firestore — tester account; ONE clearly labeled campaign, deleted
 * afterward). Exercises the full award path through the real client
 * modules AND the deployed security rules: create campaign → awardXp
 * batch (award doc + characterState increments) → watch converges →
 * history lists it → revoke walks totals back → cleanup.
 *
 * Run with the dev client up:  node scripts/audit-xp-awards.mjs
 * Exit 0 only if every step converges and cleanup succeeds.
 */
import { chromium } from 'playwright';

import { testerAccount } from './lib/tester-accounts.mjs';
const EMAIL = testerAccount().email;
const PASS = testerAccount().password;
const BASE = process.env.AUDIT_BASE ?? 'http://localhost:5173';

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 140)));

let failed = false;
const ok = (label) => console.log(` ok  ${label}`);
const fail = (label, detail) => { failed = true; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); };

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const uid = await page.evaluate(async ({ email, pass }) => {
    const { signInWithEmail, useFirebaseAuth } = await import('/src/firebase.ts');
    await signInWithEmail(email, pass);
    return useFirebaseAuth().currentUser.value?.uid;
  }, { email: EMAIL, pass: PASS });
  if (!uid) throw new Error('sign-in failed');
  ok(`signed in (${uid.slice(0, 6)}…)`);

  const result = await page.evaluate(async () => {
    const fc = await import('/src/firebaseCampaigns.ts');
    const out = { steps: [] };
    const campaignId = await fc.createCampaign(
      (await import('/src/firebase.ts')).useFirebaseAuth().currentUser.value.uid,
      'tester',
      { name: '[CLAUDE-AUDIT] xp awards', description: 'automated audit — safe to delete' },
    );
    out.campaignId = campaignId;
    try {
      // Award to two pretend characters (characterState docs don't require
      // the character to exist — they're campaign-scoped by charId).
      const split = { 'audit-char-1': 334, 'audit-char-2': 333 };
      await fc.awardXp(campaignId, { label: 'audit encounter', totalXp: 667, perCharacter: split }, 'audit', 'audit');
      out.steps.push('award committed');

      // Watch converges with the right totals.
      const states = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('watch timeout')), 10000);
        const unsub = fc.watchCampaignCharacterStates(campaignId, (m) => {
          if (m.get('audit-char-1')?.xp === 334 && m.get('audit-char-2')?.xp === 333) {
            clearTimeout(t); unsub(); resolve({ c1: m.get('audit-char-1').xp, c2: m.get('audit-char-2').xp });
          }
        });
      });
      out.states = states;
      out.steps.push('watch converged');

      const awards = await fc.listXpAwards(campaignId);
      out.awardCount = awards.length;
      out.awardLabel = awards[0]?.label;

      await fc.revokeXpAward(campaignId, awards[0]);
      out.steps.push('revoked');

      const after = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('revoke watch timeout')), 10000);
        const unsub = fc.watchCampaignCharacterStates(campaignId, (m) => {
          if ((m.get('audit-char-1')?.xp ?? -1) === 0) {
            clearTimeout(t); unsub(); resolve(m.get('audit-char-1').xp);
          }
        });
      });
      out.afterRevoke = after;
      out.historyAfter = (await fc.listXpAwards(campaignId)).length;

      // Scene plan (B1): DM-only subcollection — save/list/status/delete.
      const sceneId = await fc.saveScene(campaignId, null, {
        order: 10, title: 'audit scene', notes: '', readAloud: 'test',
        mapId: null, mapName: null, encounterId: null, encounterName: null,
        challengeId: null, challengeName: null, trapId: null, trapName: null,
        status: 'pending',
      });
      await fc.setSceneStatus(campaignId, sceneId, 'done');
      const plan = await fc.listScenePlan(campaignId);
      out.scene = { count: plan.length, status: plan[0]?.status, title: plan[0]?.title };
      await fc.deleteScene(campaignId, sceneId);
      out.sceneGone = (await fc.listScenePlan(campaignId)).length === 0;

      // Treasury (A5): gold/consumables ride the same doc + rules.
      await fc.updateCharacterTreasury(campaignId, 'audit-char-1', { gold: 250, consumables: '2x potion' });
      out.treasury = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('treasury watch timeout')), 10000);
        const unsub = fc.watchCampaignCharacterStates(campaignId, (m) => {
          const st = m.get('audit-char-1');
          if (st?.gold === 250 && st?.consumables === '2x potion') {
            clearTimeout(t); unsub(); resolve({ gold: st.gold, consumables: st.consumables });
          }
        });
      });
    } finally {
      await fc.deleteCampaign(campaignId);
      out.steps.push('cleanup');
    }
    return out;
  });

  if (result.steps.includes('award committed')) ok('awardXp batch commits (rules allow DM writes)');
  if (result.states?.c1 === 334 && result.states?.c2 === 333) ok('characterState watch converges with the split (334/333)');
  else fail('characterState totals', JSON.stringify(result.states));
  if (result.awardCount === 1 && result.awardLabel === 'audit encounter') ok('award history lists the entry');
  else fail('award history', `count=${result.awardCount}`);
  if (result.afterRevoke === 0) ok('revoke walks totals back to 0');
  else fail('revoke', `xp=${result.afterRevoke}`);
  if (result.historyAfter === 0) ok('revoked award leaves history');
  else fail('history after revoke', `count=${result.historyAfter}`);
  if (result.treasury?.gold === 250) ok('treasury write converges (gold + consumables, same doc/rules)');
  else fail('treasury', JSON.stringify(result.treasury));
  if (result.scene?.count === 1 && result.scene?.status === 'done' && result.sceneGone) {
    ok('scene plan: save → status → list → delete (DM rules)');
  } else fail('scene plan', JSON.stringify(result.scene));
  if (result.steps.includes('cleanup')) ok('cleanup: audit campaign deleted');
} catch (err) {
  fail('audit run', String(err).slice(0, 200));
} finally {
  await browser.close();
}

if (errors.length) { console.log('JS errors:', errors); failed = true; }
else console.log('no JS errors');
process.exit(failed ? 1 : 0);
