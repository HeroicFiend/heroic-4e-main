/**
 * Designation dice (Warlock's Curse, Hunter's Quarry) in the ordinary VTT.
 *
 * Two things were wrong and are pinned here.
 *
 * 1. **Per turn, not per round.** The 2010 errata and the Rules Compendium make
 *    the Curse and the Quarry once per TURN; the delve engine already reads
 *    them that way. This tracker budgeted them per ROUND, so a warlock with a
 *    second attack inside one round — an action point, a readied action, an
 *    opportunity attack — silently lost dice the rules grant.
 * 2. **Outside initiative the limit was not tracked at all.** Both guards were
 *    `round != null`, so with no encounter running the rider fired on every
 *    single hit. There are no turns outside initiative, so the honest rule is
 *    once per attack RESOLUTION, and never twice on one multi-target volley.
 *
 * The real `computePostRollRiders` designation block is lifted out of
 * `VttPage.vue` and driven directly, so this tests the shipped code rather
 * than a restatement of it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The designation-dice block, from its comment to the closing brace. */
const block = (() => {
  const start = script.indexOf('  if (!isMonsterPower && attackerTok) {');
  assert.ok(start > 0, 'the designation block was not found');
  const end = script.indexOf('\n  // Both-hit escalations.', start);
  assert.ok(end > start, 'the end of the designation block was not found');
  return script.slice(start, end);
})();

interface Target { tokenId: string; hit: boolean; applyDamage?: number; damageRoll?: { total: number } | null; riderNotes?: string[] }

/** One encounter shape, or null for "not in initiative". */
type Enc = { active: boolean; round: number; turnIndex: number; combatants: Array<{ id: string }> } | null;

function makeRunner(used: Map<string, string>) {
  const DESIGNATION_BY_CONDITION = new Map([['warlocks-curse', { label: "Warlock's Curse", dice: true }]]);
  return (enc: Enc, targets: Target[]) => {
    const attackerTok = { id: 'tok-warlock', name: 'Nyx' };
    const store = { tokens: targets.map(t => ({ id: t.tokenId, activeConditions: [{ conditionId: 'warlocks-curse', source: 'Nyx' }] })) };
    const riderLines: string[] = [];
    const bump = (entry: Target, amount: number, label: string) => {
      entry.applyDamage = (entry.applyDamage ?? (entry.hit ? entry.damageRoll?.total ?? 0 : 0)) + amount;
      (entry.riderNotes ??= []).push(label);
      riderLines.push(label);
    };
    const deps = {
      isMonsterPower: false, attackerTok, store, bump, riderLines,
      res: { targets },
      initiative: { encounter: { value: enc } },
      DESIGNATION_BY_CONDITION,
      designationUsedTurn: used,
      designationDiceFor: () => '1d6',
      parseDiceExpression: () => ({ total: 6 }),
      playerBuild: { value: { level: 1 } },
    };
    new Function(...Object.keys(deps), block)(...Object.values(deps));
    return riderLines;
  };
}

const encounterAt = (round: number, turnIndex: number): Enc => ({
  active: true, round, turnIndex,
  combatants: [{ id: 'tok-warlock' }, { id: 'tok-ally' }],
});

test('the dice fire once on a turn and not again on the same turn', () => {
  const used = new Map<string, string>();
  const run = makeRunner(used);
  const first = run(encounterAt(3, 0), [{ tokenId: 'm-1', hit: true, damageRoll: { total: 7 } }]);
  assert.equal(first.length, 1, 'the first hit of the turn takes the dice');
  assert.match(first[0], /Warlock's Curse \+6 \(1d6\)/);

  const again = run(encounterAt(3, 0), [{ tokenId: 'm-1', hit: true, damageRoll: { total: 7 } }]);
  assert.deepEqual(again, [], 'a second attack on the SAME turn does not take them again');
});

test('a second attack later in the same round — an action point, an opportunity attack — takes them again', () => {
  const used = new Map<string, string>();
  const run = makeRunner(used);
  run(encounterAt(3, 0), [{ tokenId: 'm-1', hit: true, damageRoll: { total: 7 } }]);
  // Same round 3, but now it is the ally's turn: the warlock's opportunity
  // attack happens on a DIFFERENT turn, and the rules give it the dice.
  const onAllysTurn = run(encounterAt(3, 1), [{ tokenId: 'm-1', hit: true, damageRoll: { total: 7 } }]);
  assert.equal(onAllysTurn.length, 1,
    'per-round budgeting used to swallow this — the Curse is once per TURN');
});

test('a new round is a new turn, so the dice come back', () => {
  const used = new Map<string, string>();
  const run = makeRunner(used);
  run(encounterAt(3, 0), [{ tokenId: 'm-1', hit: true, damageRoll: { total: 7 } }]);
  assert.equal(run(encounterAt(4, 0), [{ tokenId: 'm-1', hit: true, damageRoll: { total: 7 } }]).length, 1);
});

test('outside initiative: once per resolution, and never twice on one volley', () => {
  const used = new Map<string, string>();
  const run = makeRunner(used);
  // Two cursed targets hit by one attack — one bump, not two.
  const volley = run(null, [
    { tokenId: 'm-1', hit: true, damageRoll: { total: 7 } },
    { tokenId: 'm-2', hit: true, damageRoll: { total: 7 } },
  ]);
  assert.equal(volley.length, 1, 'a multi-target resolution takes the dice once');

  // A separate resolution is a separate attack: outside initiative there is no
  // turn to budget across, so it takes them again — deliberately.
  const next = run(null, [{ tokenId: 'm-1', hit: true, damageRoll: { total: 7 } }]);
  assert.equal(next.length, 1, 'with no turns to count, each resolution stands on its own');
  assert.equal(used.size, 0, 'and nothing is written to a budget that has no meaning here');
});

test('a miss takes nothing, and the bump lands on the hit target only', () => {
  const used = new Map<string, string>();
  const run = makeRunner(used);
  const targets: Target[] = [
    { tokenId: 'm-1', hit: false, damageRoll: null },
    { tokenId: 'm-2', hit: true, damageRoll: { total: 7 } },
  ];
  const lines = run(encounterAt(1, 0), targets);
  assert.equal(lines.length, 1);
  assert.equal(targets[0].applyDamage, undefined, 'a missed target is untouched');
  assert.equal(targets[1].applyDamage, 13, '7 rolled + 6 from the Curse');
  assert.deepEqual(targets[1].riderNotes, ["Warlock's Curse +6 (1d6)"],
    'the bump is named on the target, which is what the overlay reads');
});

test('the resolution overlay renders those names under the damage', () => {
  const overlay = readFileSync(
    new URL('../../packages/client/src/components/vtt/AttackResolutionOverlay.vue', import.meta.url), 'utf8');
  assert.match(overlay, /v-for="\(note, n\) in \(t\.riderNotes \?\? \[\]\)"/,
    'every rider note is rendered, not just the total it produced');
  assert.match(overlay, /class="indicator-rider"/);
});
