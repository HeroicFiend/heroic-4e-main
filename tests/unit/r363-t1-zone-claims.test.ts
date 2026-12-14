/**
 * 0.8.363 (lane T1, the gap lane D left): a creature walking into a zone was prompted on every DM tab (the DM's desktop,
 * the DM's phone, a co-DM), and each tab's Apply landed the damage. The once-per-turn receipt lived in each tab's memory,
 * so an entry hit applied on one tab did not stop the end-of-turn hit worked on another. Every zone hit is now settled
 * through one DM-only claim document in a transaction (utils/zoneClaims, firebaseCampaigns.claimZoneHit): one tab's
 * claim lands, the other's is refused, and the other tabs drop the prompt. The browser probe runs it with two DM contexts.
 *
 * Run: node --import tsx --test tests/unit/r363-t1-zone-claims.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { claimZonePatch, zoneClaimKey, ZONE_CLAIMS_KEPT, type ZoneClaims } from '../../packages/client/src/utils/zoneClaims.ts';
import { fightStartTurn } from '../../packages/client/src/utils/encounterLifecycle.ts';

test('a hit is keyed by the fight and its once-per-turn receipt, or by zone, creature, turn and moment', () => {
  assert.equal(zoneClaimKey(7, 'z1|t1|2:r1', { zoneId: 'z1', tokenId: 't1', turnKey: '2:r1', moment: 'enter' }), 'f7|z1|t1|2:r1');
  assert.equal(zoneClaimKey(7, undefined, { zoneId: 'z1', tokenId: 't1', turnKey: '2:r1', moment: 'leave' }), 'f7|z1|t1|2:r1|leave');
  assert.equal(zoneClaimKey(null, 'a/b', { zoneId: '', tokenId: '', turnKey: '', moment: '' }), 'f0|a_b', 'no slash in a key');
  assert.notEqual(zoneClaimKey(7, 'z|t|1:r', { zoneId: 'z', tokenId: 't', turnKey: '1:r', moment: 'enter' }),
    zoneClaimKey(9, 'z|t|1:r', { zoneId: 'z', tokenId: 't', turnKey: '1:r', moment: 'enter' }), 'round 1 of the next fight is a new hit');
  const start = fightStartTurn({ turnSeq: 41 } as any, { combatants: [{ id: 'a' } as any], turnIndex: 0, round: 1 }, 'dm', 1);
  assert.equal(start.fightSeq, 42, 'the fight is named by its first turn');
});

test('the first claim lands; a second claim on the same hit is refused; the newest are kept', () => {
  const one = claimZonePatch(null, 'k1', { a: 'apply', by: 'dm', at: 1 })!;
  assert.deepEqual(Object.keys(one), ['k1']);
  assert.equal(claimZonePatch(one, 'k1', { a: 'skip', by: 'codm', at: 2 }), null);
  let cur: ZoneClaims = {};
  for (let i = 0; i < ZONE_CLAIMS_KEPT + 10; i++) cur = claimZonePatch(cur, `k${i}`, { a: 'apply', by: 'dm', at: i })!;
  assert.equal(Object.keys(cur).length, ZONE_CLAIMS_KEPT);
  assert.ok(cur[`k${ZONE_CLAIMS_KEPT + 9}`] && !cur.k0, 'the oldest go first');
});

/** claimZoneHit, cut out of firebaseCampaigns.ts and run against one shared, serialised document (the transaction). */
function loadClaim() {
  const src = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const start = src.indexOf('export async function claimZoneHit');
  const m = /\r?\n\}\r?\n/.exec(src.slice(start));
  const fn = ts.transpileModule(src.slice(start, start + m!.index + m![0].length).replace('export ', ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let stored: { claims: ZoneClaims } | null = null;
  let queue = Promise.resolve();
  const runTransaction = (_db: unknown, body: (tx: unknown) => Promise<unknown>) => {
    const run = queue.then(async () => {
      const tx = {
        get: async () => ({ exists: () => !!stored, data: () => stored }),
        set: (_ref: unknown, data: { claims: ZoneClaims }) => { stored = data; },
      };
      return body(tx);
    });
    queue = run.then(() => undefined, () => undefined);
    return run;
  };
  const claim = new Function('getDb', 'doc', 'runTransaction', 'serverTimestamp', 'currentUid', 'claimZonePatch', `${fn}; return claimZoneHit;`)(
    () => ({}), (..._s: unknown[]) => 'ref', runTransaction, () => 'ts', (u: string) => u, claimZonePatch);
  return { claim, stored: () => stored };
}

test('two DM tabs press Apply on the same entry at once: one applies, the other is refused', async () => {
  const h = loadClaim();
  const [a, b] = await Promise.all([h.claim('c1', 'f1|z|t|1:r|enter', 'apply', 'dm'), h.claim('c1', 'f1|z|t|1:r|enter', 'apply', 'codm')]);
  assert.deepEqual([a, b].sort(), ['claimed', 'taken']);
  assert.equal(Object.keys(h.stored()!.claims).length, 1);
  assert.equal(await h.claim('c1', 'f1|z|t|1:r|enter', 'skip', 'dm'), 'taken', 'a Skip after the Apply is settled too');
  assert.equal(await h.claim('c1', 'f1|z|t2|1:r|enter', 'apply', 'codm'), 'claimed', 'another creature is its own hit');
});

test('wiring: prompts carry the key, Apply and Skip claim first, a refused Apply does not land, other tabs drop it', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /tokenId: curTok\.id, receiptKey, claimKey,/);
  assert.match(page, /if \(tick\.dmgExpr && zoneClaimsSeen\.value\[claimKey\]\) continue;/);
  const resolve = page.slice(page.indexOf('async function resolveTurnPrompt('));
  const claimAt = resolve.indexOf('await claimZoneHit(campaignId, p.claimKey');
  assert.ok(claimAt > 0 && claimAt < resolve.indexOf('await dice.rollAndSave(p.dmgExpr'), 'the claim comes before the dice');
  assert.match(resolve, /if \(got === 'taken'\) \{\s*turnPrompts\.value = turnPrompts\.value\.filter\(x => x\.id !== p\.id\);[\s\S]*?return;\s*\}/);
  assert.match(resolve, /if \(got === 'failed' && action === 'apply'\) \{[\s\S]*?return;\s*\}/);
  assert.match(page, /unsubZoneClaims = watchZoneClaims\(campaignId, \(claims\) => \{/);
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /match \/dmClaims\/\{docId\} \{\s*allow read, delete: if isDMorCoDM\(\);/);
});
