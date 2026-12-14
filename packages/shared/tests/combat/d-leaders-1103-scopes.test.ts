/**
 * 0.8.348 — lane D-LEADERS: scopes glued onto the wrong bonus, and the count of allies adjacent.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-03)
 *   Swift Foot (Orien Swiftblade 16, ff506a93-c06b-477d-94c8-a6926b2ce7a1): "You gain a +1 bonus to speed and a +1 bonus to
 *     AC and to Reflex against opportunity attacks."
 *   Level 10 Elderboy Feature (658ee80d-2ed8-4cc4-8cb6-eb4ec2f695c5): "You gain a +1 power bonus to initiative checks and a
 *     +2 power bonus to all defenses against allies' attacks."
 *   Predator's Burst (feat, 3b567fae-12c6-4e45-aaa5-7d93519d475c): "When you charge while you are in beast form, you gain a
 *     +2 bonus to speed and a +1 bonus to the damage rolls of the charge attack."
 *   One Against Many / Endurance in Solitude (the comparison reader's corpus): "… while no allies are adjacent to you".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-leaders-1103-scopes.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { scopePredicate } from '../../src/combat/effectText.js';
import { createEncounter } from '../../src/combat/setup.js';
import { defenseWithTerms, evalPredicate, type EvalContext } from '../../src/combat/modifiers.js';
import { speedFor } from '../../src/combat/engine/movement.js';
import type { AbilityKey, Combatant, EncounterSetup, Modifier, MonsterSetup, PcSetup } from '../../src/combat/types.js';
import { arena, monster, pc } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 14, con: 12, dex: 18, int: 10, wis: 14, cha: 10 };
const feature = (name: string, text: string, kind = 'pathFeature') => compileFeature({ id: name, name, kind, text, level: 16 } as never, { level: 16, abilities: AB, className: 'fighter' } as never);

function stateOf(combatants: Array<PcSetup | MonsterSetup>) {
  return createEncounter({ seed: 1, battlefield: arena(12, 12), combatants, objects: [], options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true } } as EncounterSetup);
}
const evalAs = (s: ReturnType<typeof stateOf>, attacker: Combatant, target: Combatant | null, opportunity = false): EvalContext =>
  ({ state: s, terrain: undefined as never, attacker, target, power: null, attackKind: 'melee', weapon: null, charging: false, isOpportunityAttack: opportunity, ca: false, flanking: false });

describe('D-LEADERS — Swift Foot: +1 speed (always) and +1 AC and Reflex against opportunity attacks', () => {
  it('compiles to an unconditional speed bonus and an AC + Reflex bonus scoped to opportunity attacks — no hand switch', () => {
    const c = feature('Swift Foot', 'You gain a +1 bonus to speed and a +1 bonus to AC and to Reflex against opportunity attacks.');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    const speed = c.modifiers.find(m => m.applies === 'speed')!;
    assert.deepEqual(speed.predicate, { kind: 'always' });
    const def = c.modifiers.find(m => m.applies === 'defense')!;
    assert.deepEqual(def.defenses, ['ac', 'ref']);
    assert.deepEqual(def.against, { opportunity: true });
  });
  it('in play: speed 6 → 7; AC and Reflex +1 against an opportunity attack only, Fortitude never', () => {
    const mods = feature('Swift Foot', 'You gain a +1 bonus to speed and a +1 bonus to AC and to Reflex against opportunity attacks.').modifiers;
    const s = stateOf([pc('blade', { speed: 6, modifiers: mods as Modifier[] }), monster('orc', { pos: { x: 3, y: 2, elev: 0 } })]);
    const blade = s.combatants.blade, orc = s.combatants.orc;
    assert.equal(speedFor(blade, 'walk'), 7);
    const ac = (oa: boolean) => defenseWithTerms(blade, 'ac', [], { attackerId: orc.id, attack: evalAs(s, orc, blade, oa) }).value;
    const ref = (oa: boolean) => defenseWithTerms(blade, 'ref', [], { attackerId: orc.id, attack: evalAs(s, orc, blade, oa) }).value;
    const fort = (oa: boolean) => defenseWithTerms(blade, 'fort', [], { attackerId: orc.id, attack: evalAs(s, orc, blade, oa) }).value;
    assert.equal(ac(true) - ac(false), 1);
    assert.equal(ref(true) - ref(false), 1);
    assert.equal(fort(true) - fort(false), 0);
  });
});

describe("D-LEADERS — Level 10 Elderboy Feature: +1 initiative (always) and +2 defenses against allies' attacks", () => {
  const TEXT = "You gain a +1 power bonus to initiative checks and a +2 power bonus to all defenses against allies' attacks.";
  it('the initiative bonus is no longer held to "against allies\' attacks"; the defenses are scoped to an attacker on the holder\'s side', () => {
    const c = feature('Level 10 Elderboy Feature', TEXT, 'themeFeature');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.modifiers.find(m => m.applies === 'initiative')!.predicate, { kind: 'always' });
    assert.deepEqual(c.modifiers.find(m => m.applies === 'defense')!.against, { byAlly: true });
  });
  it("in play: an ally's attack meets AC +2; an enemy's does not", () => {
    const mods = feature('Level 10 Elderboy Feature', TEXT, 'themeFeature').modifiers;
    const s = stateOf([pc('drow', { modifiers: mods as Modifier[] }), pc('friend', { pos: { x: 4, y: 2, elev: 0 } }), monster('orc', { pos: { x: 3, y: 2, elev: 0 } })]);
    const drow = s.combatants.drow;
    const ac = (by: Combatant) => defenseWithTerms(drow, 'ac', [], { attackerId: by.id, attack: evalAs(s, by, drow) }).value;
    assert.equal(ac(s.combatants.friend) - ac(s.combatants.orc), 2);
  });
});

describe("D-LEADERS — Predator's Burst: +2 speed while charging in beast form, +1 damage on the charge attack", () => {
  it('the speed bonus is held to the charge in beast form (judged by the mover\'s own state), not to "of the charge attack"', () => {
    const c = feature("Predator's Burst", "When you charge while you are in beast form, you gain a +2 bonus to speed and a +1 bonus to the damage rolls of the charge attack.", 'feat');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    const speed = c.modifiers.find(m => m.applies === 'speed')!;
    assert.deepEqual(speed.predicate, { kind: 'and', all: [{ kind: 'charging' }, { kind: 'self.stance', form: 'form', label: 'beast' }] });
    const dmg = c.modifiers.find(m => m.applies === 'damage')!;
    assert.ok(!JSON.stringify(dmg.predicate).includes('manual'), JSON.stringify(dmg.predicate));
  });
});

describe('D-LEADERS — how many allies are adjacent (the comparison reader)', () => {
  it('reads "no allies are adjacent to you", "an ally is adjacent to you" and "two or more allies are adjacent to you"', () => {
    assert.deepEqual(scopePredicate('no allies are adjacent to you'), { kind: 'self.adjacentTo', who: 'ally', min: 0, max: 0 });
    assert.deepEqual(scopePredicate('an ally is adjacent to you'), { kind: 'self.adjacentTo', who: 'ally' });
    assert.deepEqual(scopePredicate('two or more allies are adjacent to you'), { kind: 'self.adjacentTo', who: 'ally', min: 2 });
  });
  it('judges the count: with one ally beside the fighter "no allies" fails and "an ally" holds', () => {
    const s = stateOf([pc('fighter'), pc('friend', { pos: { x: 3, y: 2, elev: 0 } }), monster('orc', { pos: { x: 9, y: 9, elev: 0 } })]);
    const ctx = evalAs(s, s.combatants.fighter, null);
    assert.equal(evalPredicate({ kind: 'self.adjacentTo', who: 'ally', min: 0, max: 0 }, ctx).applies, false);
    assert.equal(evalPredicate({ kind: 'self.adjacentTo', who: 'ally' }, ctx).applies, true);
    const alone = evalAs(s, s.combatants.orc, null);
    assert.equal(evalPredicate({ kind: 'self.adjacentTo', who: 'ally', min: 0, max: 0 }, alone).applies, true);
  });
  it('One Against Many\'s sentence compiles its weapon attack bonus under "no allies adjacent" (was a hand switch)', () => {
    const c = compileFeature({ id: 'x', name: 'Solitude Test', kind: 'feat', text: 'You gain a +1 bonus to weapon attack rolls while no allies are adjacent to you.', level: 5 } as never, { level: 5, abilities: AB, className: 'fighter' } as never);
    const m = c.modifiers.find(x => x.applies === 'attack');
    assert.ok(m && JSON.stringify(m.predicate).includes('"max":0'), JSON.stringify(c.modifiers));
  });
});
