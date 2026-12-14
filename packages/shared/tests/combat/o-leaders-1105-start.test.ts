/**
 * 0.8.351 — O-LEADERS item 3 (the D-RUNS watch item): "at the start of each encounter" / "when you roll initiative" fire
 * since 0.8.348 (turns.ts beginCombat, after initiative and before the first turn). The audit (every feat, feature, racial
 * trait, item and power the local corpus compiles to a `startOfEncounter` trigger — 75 triggers on 122 texts; the list
 * and the verdicts are in the lane report) found these woken wrong, and they are pinned here:
 *   - an answer that adds to the initiative check landed after the roll and changed nothing (Improvise Ambush, Dramatic
 *     Entrance, Rune of Meritorious Alacrity, Horn of Baldagyr, Avenger's Readiness …): it now lands on the result and the
 *     order is sorted again before the first turn;
 *   - "When you roll initiative, you can roll twice and use either result" (Preternatural Instinct, Centered Intuition)
 *     said "nothing to reroll here": the initiative roll itself is rolled twice now;
 *   - Lucky Start (the FIRST ATTACK ROLL, not the initiative) had the same compiled shape: noted instead;
 *   - Blindside's +4 was given whether or not the owner was hidden: held to `whileHidden`;
 *   - Sense Threat's +2 to allies would now land on every ally although the Perception swap it hangs on is not read: noted;
 *   - Phial of the Empty Vessel ("You roll initiative AND YOU HAVE NO HEALING SURGES"): the gate had been dropped — 5
 *     temporary hit points every fight; gated now;
 *   - Krylanthi Cloak (lose a healing surge and be removed from play): the surge was lost every fight and the rest never
 *     happened — a costly, partly-automated start-of-encounter card is no longer taken by itself.
 *
 * PRINTED TEXT (prod, read 2026-11-05): Improvise Ambush (5b737cb4-305a-472d-ab88-b39c88992e01), Preternatural Instinct
 * (13830fc6-1732-4956-b126-7433023bfb03), Blindside (class feature, d3b1ea98-45d7-4952-b4f0-b3bd82dc30b8); Lucky Start,
 * Sense Threat, Phial of the Empty Vessel, Krylanthi Cloak as quoted below (local corpus, same wording).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders-1105-start.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import type { AbilityKey } from '../../src/combat/types.js';
import { encounter, evs, monster, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 14, con: 14, dex: 14, int: 14, wis: 14, cha: 16 };
const feature = (name: string, text: string, kind = 'classFeature') => compileFeature({ id: name, name, kind, text, level: 10 } as never, { level: 10, abilities: AB, className: null } as never);

describe('O-LEADERS — an answer to the initiative roll that adds to it reaches the order', () => {
  const ambush = () => compilePcPower({
    id: 'improvise-ambush', name: 'Improvise Ambush', usage: 'Daily', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Martial'],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, type: 'Utility', level: 10,
    triggerLine: 'You roll initiative at the start of an encounter and are not surprised.',
    effectLine: 'You and each of your allies gain a +5 power bonus to initiative checks for this encounter.',
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
  } as unknown as PcPowerInput, { level: 10, abilities: AB } as never).def;
  it('the outlaw (bonus 2, behind the orc\'s 5) uses it as the fight begins: 12 + 5 = 17 — first in the order', () => {
    const r = runner(encounter({ combatants: [
      pc('outlaw', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 2, powers: [ambush()] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 5 }),
    ] }));
    const ev = r.start();
    assert.equal(r.state.initiative.outlaw, 17, JSON.stringify(r.state.initiative));
    assert.equal(r.state.order[0], 'outlaw');
    assert.ok(evs(ev, 'Note').some(n => /outlaw's initiative \+5/.test(n.text)));
  });
});

describe('O-LEADERS — "When you roll initiative, you can roll twice and use either result"', () => {
  it('Preternatural Instinct rolls the initiative twice and keeps the higher (3 and 18 → 18)', () => {
    const triggers = feature('Preternatural Instinct', 'When you roll initiative, you can roll twice and use either result.').triggers;
    const r = runner(encounter({ combatants: [
      pc('mon', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 4, triggers }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ], options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true } } }));
    r.d20(3, 18, 10);
    const ev = r.start();
    assert.equal(r.state.initiative.mon, 22);
    assert.ok(!evs(ev, 'Note').some(n => /nothing to reroll here/.test(n.text)), 'no "nothing to reroll" after the roll');
  });
  // 0.8.353 (O-LEADERS2, moved on purpose): Lucky Start is read now — the first ATTACK roll rolls twice (o-leaders2-1106).
  it('Lucky Start (the first ATTACK roll) is not that: no roll-twice of the initiative; a one-use rollTwice on the first attack', () => {
    const c = feature('Lucky Start', "If your initiative is the highest of any combatant's at the start of an encounter, when you make your first attack roll of the encounter you can roll twice and use either result.", 'feat');
    assert.equal(c.verdict, 'automated');
    assert.ok(!c.triggers.some(t => (t.then.effects ?? []).some(e => e.kind === 'rollTwice')), 'not a roll-twice of the initiative');
    assert.deepEqual(c.triggers[0].filter, { initiativeHighest: true });
  });
});

describe('O-LEADERS — Blindside, Sense Threat', () => {
  it('Blindside: +4 to the first attack only when hidden as the fight begins', () => {
    const c = feature('Blindside', 'If you are hidden from your enemies at the start of an encounter, you gain a +4 bonus to your first attack roll during the encounter.');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.triggers[0].filter, { whileHidden: true });
    const seen = runner(encounter({ combatants: [pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 4, triggers: c.triggers }), monster('orc', { pos: { x: 9, y: 9, elev: 0 } })] }));
    seen.start();
    assert.ok(!seen.at('rogue').conditions.some(x => /Blindside/.test(JSON.stringify(x))), JSON.stringify(seen.at('rogue').conditions));
    const hidden = runner(encounter({ combatants: [pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 4, triggers: c.triggers }), monster('orc', { pos: { x: 9, y: 9, elev: 0 } })] }));
    hidden.at('rogue').status.hidden = true;
    hidden.start();
    assert.ok(hidden.at('rogue').conditions.some(x => /Blindside/.test(JSON.stringify(x))), JSON.stringify(hidden.at('rogue').conditions));
  });
  // 0.8.353 (O-LEADERS2, moved on purpose): Sense Threat is read where initiative is rolled (`senseThreat`), no trigger.
  it('Sense Threat: read where initiative is rolled (the Perception swap and the allies\' +2), no start-of-encounter trigger', () => {
    const c = feature('Sense Threat', 'When you roll initiative, you can make a Perception check and use its result for your initiative check. When you do so, allies within 10 squares of you who have a lower initiative than yours gain a +2 racial bonus to their initiative. This benefit replaces elven accuracy.', 'racialTrait');
    assert.ok(!c.lines.some(l => l.verdict === 'noted'));
    assert.deepEqual(c.features, ['senseThreat']);
    assert.equal(c.triggers.length, 0);
  });
});

describe('O-LEADERS — Phial of the Empty Vessel and Krylanthi Cloak at the start of a fight', () => {
  const item = (name: string, fields: Record<string, string>) => compileItem({ id: name, name, category: 'item', level: 10, slot: null, enhancement: 1, hasBuilderRules: false, fields } as never, { level: 10, abilities: AB, weaponDieExpr: '1d8' } as never);
  const PHIAL = item('Phial of the Empty Vessel (Lvl 4)', { Property: 'While you have no healing surges, you gain a +1 item bonus to Fortitude, Reflex, and Will.', 'Utility Power (Encounter)': 'Free Action. Trigger: You roll initiative and you have no healing surges. Effect: You gain temporary hit points equal to five times this item\'s enhancement bonus.' });
  const KRYL = item('Krylanthi Cloak', { 'Power': 'Utility Power Power (Encounter): Free Action. Trigger: You roll initiative. Effect: You lose a healing surge and are removed from play. At the start of your first turn, you appear in an unoccupied square within 20 squares of your original location and adjacent to an enemy. You are considered to be bloodied until the end of your next turn.' });
  const start = (surges: number, powers: ReturnType<typeof item>) => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 5, controller: 'player:u1', surges, powers: powers.powers.map(p => p.def) }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ], options: { autoPlayerReactions: true } }));
    r.start();
    return r.at('hero');
  };
  it('the Phial answers only a hero with no healing surges left (it fired on everyone)', () => {
    assert.deepEqual(PHIAL.powers[0].def.trigger?.filter?.ownerIs, { kind: 'self.resource', what: 'healingSurges', max: 0 });
    assert.equal(start(5, PHIAL).tempHp, 0);
    assert.equal(start(0, PHIAL).tempHp, 5);
  });
  it('the Krylanthi Cloak is not taken by itself: no surge lost', () => {
    assert.equal(start(5, KRYL).surges, 5);
  });
});
