/**
 * 0.8.363 (tGwam74Z — "During combat on a player's turn, that player doesn't have the ability to end the turn
 * and pass to the next character (GM has to do it)"), and lane C's hand-over: with the DM's client and a player's
 * client both able to advance a turn, the turn-boundary work (condition expiry, save prompts) must run once, and a
 * player's End my turn must run the same boundary work as the DM's Next.
 *
 * The advance is one pure patch (utils/encounterLifecycle `advanceTurnPatch`) used by the DM's Next and the player's End
 * my turn; it writes a numbered boundary record and never the combatant list (firestore.rules `endsOwnTurnOnly`
 * requires the list unchanged — check-vtt-rules.mjs pins the rule). One DM tab claims each boundary
 * (`boundaryClaimPatch`, in a transaction) and works it; a boundary crossed with no DM tab open waits in the record.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  advanceTurnPatch, boundaryClaimPatch, currentRowIfOwned, fightStartTurn, TURN_ENDS_KEPT, type TableEncounterState,
} from '../../packages/client/src/utils/encounterLifecycle.ts';
import type { EncounterCombatant } from '@heroic4e/shared';

const row = (o: Partial<EncounterCombatant> & { id: string }): EncounterCombatant => ({
  name: o.id, type: 'monster', initiative: 10, initiativeModifier: 0, charId: null, tokenId: null, hp: 10, maxHp: 10,
  conditions: [], isDelayed: false, isReadied: false, isHidden: false, isDefeated: false, immediateUsedThisRound: false,
  ownerId: 'dm', ...o,
} as EncounterCombatant);

const fight = (o: Partial<TableEncounterState> = {}): TableEncounterState => ({
  active: true, round: 1, turnIndex: 0, groupInitiative: false, interruptingCombatantId: null, updatedAt: null, updatedBy: 'dm',
  combatants: [
    row({ id: 'kael', type: 'pc', ownerId: 'p1', tokenId: 'tKael' }),
    row({ id: 'gob', immediateUsedThisRound: true }),
    row({ id: 'dead', isDefeated: true }),
    row({ id: 'wolf', type: 'npc', tokenId: 'tWolf' }),
  ],
  ...o,
});

test('one advance: the next creature, the defeated skipped, a numbered boundary, the list untouched', () => {
  const cur = fight();
  const p = advanceTurnPatch(cur, 'p1')!;
  assert.equal(p.turnIndex, 1);
  assert.equal(p.round, 1);
  assert.equal(p.turnSeq, 1);
  assert.deepEqual(p.turnEnds, [{ seq: 1, endedId: 'kael', endedRound: 1, startedId: 'gob', round: 1, by: 'p1' }]);
  assert.equal('combatants' in p, false, 'a player may not write the list — the advance never does');
  const p2 = advanceTurnPatch({ ...cur, ...p } as TableEncounterState, 'dm')!;
  assert.equal(p2.turnIndex, 3, 'the defeated monster is skipped');
  const p3 = advanceTurnPatch({ ...cur, ...p, ...p2 } as TableEncounterState, 'dm')!;
  assert.equal(p3.turnIndex, 0);
  assert.equal(p3.round, 2, 'a wrap past the top is a new round');
  assert.equal(p3.turnSeq, 3);
  assert.equal(advanceTurnPatch({ ...cur, active: false }, 'p1'), null);
});

test('the surprise round: surprised creatures skipped, its end is not a round, and only the flag is written', () => {
  const cur = fight({ surpriseRound: true, combatants: [row({ id: 'a' }), row({ id: 'b', surprised: true }), row({ id: 'c' })] });
  const p = advanceTurnPatch(cur, 'dm')!;
  assert.equal(p.turnIndex, 2);
  const p2 = advanceTurnPatch({ ...cur, ...p } as TableEncounterState, 'dm')!;
  assert.equal(p2.turnIndex, 0);
  assert.equal(p2.round, 1);
  assert.equal(p2.surpriseRound, false);
  assert.equal('combatants' in p2, false);
});

test('the record keeps the last few boundaries for a DM tab that opens late', () => {
  let cur: TableEncounterState = fight({ combatants: [row({ id: 'a', type: 'pc', ownerId: 'p1' }), row({ id: 'b', type: 'pc', ownerId: 'p2' })] });
  for (let i = 0; i < TURN_ENDS_KEPT + 5; i++) cur = { ...cur, ...advanceTurnPatch(cur, 'p') } as TableEncounterState;
  assert.equal(cur.turnSeq, TURN_ENDS_KEPT + 5);
  assert.equal(cur.turnEnds!.length, TURN_ENDS_KEPT);
  assert.equal(cur.turnEnds![0].seq, 6);
});

test('one DM tab claims each boundary once; the claim resets the started creature\'s immediate action', () => {
  const cur = fight();
  const advanced = { ...cur, ...advanceTurnPatch(cur, 'p1') } as TableEncounterState;
  const claim = boundaryClaimPatch(advanced)!;
  assert.deepEqual(claim.entries.map(e => [e.endedId, e.startedId]), [['kael', 'gob']]);
  assert.equal(claim.patch.boundarySeq, 1);
  assert.equal(claim.patch.combatants!.find(c => c.id === 'gob')!.immediateUsedThisRound, false);
  const claimed = { ...advanced, ...claim.patch } as TableEncounterState;
  assert.equal(boundaryClaimPatch(claimed), null, 'a second DM tab finds nothing to work');
});

test('boundaries crossed while no DM tab was open are all worked, in order, by the first tab that opens', () => {
  let cur: TableEncounterState = fight({ combatants: [row({ id: 'a', type: 'pc', ownerId: 'p1' }), row({ id: 'b', type: 'pc', ownerId: 'p2' }), row({ id: 'm' })] });
  cur = { ...cur, ...advanceTurnPatch(cur, 'p1') } as TableEncounterState; // a → b
  cur = { ...cur, ...advanceTurnPatch(cur, 'p2') } as TableEncounterState; // b → m
  const claim = boundaryClaimPatch(cur)!;
  assert.deepEqual(claim.entries.map(e => `${e.endedId}>${e.startedId}`), ['a>b', 'b>m']);
});

test('the first turn of a fight is a boundary (start-of-turn work runs for it)', () => {
  const start = fightStartTurn(null, { combatants: fight().combatants, turnIndex: 0, round: 1 }, 'dm');
  assert.deepEqual(start.turnEnds, [{ seq: 1, endedId: null, endedRound: 0, startedId: 'kael', round: 1, by: 'dm' }]);
});

test('End my turn is offered only on a creature this seat runs', () => {
  const cur = fight();
  const mine = (c: { ownerId?: string | null }) => c.ownerId === 'p1';
  assert.equal(currentRowIfOwned(cur, mine)?.id, 'kael');
  assert.equal(currentRowIfOwned({ ...cur, turnIndex: 1 }, mine), null);
  assert.equal(currentRowIfOwned({ ...cur, active: false }, mine), null);
});

test('wiring: the tracker offers End my turn, Next carries the turn it was pressed on, the page claims boundaries', () => {
  const tracker = readFileSync(new URL('../../packages/client/src/components/campaign/InitiativeTracker.vue', import.meta.url), 'utf8');
  assert.match(tracker, /data-testid="end-my-turn"/);
  assert.match(tracker, /const out = await tracker\.endMyTurn\(c => ownsRow\(c\)\);/);
  assert.match(tracker, /tracker\.nextTurn\(\{ expectSeq: \(encounter\.value as TableEncounterState \| null\)\?\.turnSeq \?\? 0 \}\)/);
  const init = readFileSync(new URL('../../packages/client/src/composables/useInitiative.ts', import.meta.url), 'utf8');
  assert.match(init, /if \(opts\.expectSeq != null && \(c\?\.turnSeq \?\? 0\) !== opts\.expectSeq\) \{ stale = true; return null; \}/);
  assert.match(init, /if \(!currentRowIfOwned\(c, owns\)\) \{ notMine = true; return null; \}/);
  assert.doesNotMatch(init, /immediateUsedThisRound: false \} : \{\}\),\s*\.\.\.\(surpriseOver/, 'the old Next rewrote the list');
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /const entries = await initiative\.claimTurnBoundaries\(\);\s*for \(const entry of entries \?\? \[\]\) dmTurnBoundary\(entry\);/);
  assert.match(page, /if \(!isDm\.value\) for \(const entry of fresh\) seatTurnBoundary\(entry\);/);
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  // 0.8.363 (lane V1): Delay / Ready (holdsOwnTurnOnly) and stepping back in / acting (movesOwnHeldRow) sit beside it.
  assert.match(rules, /allow update: if isCampaignMember\(\) && \(endsOwnTurnOnly\(\) \|\| holdsOwnTurnOnly\(\) \|\| movesOwnHeldRow\(\)\);/);
});
