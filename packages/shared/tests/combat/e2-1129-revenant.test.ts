/**
 * 0.8.362 (lane E2) — a user's level 30 revenant (ticket 5HGIt2Ib54eB1eUeSTpj, deleted):
 * five things that did nothing in the delve. Card text from the local compendium mirror (2026-11-29):
 *   Death's Quickening (ID_FMP_FEAT_1643), Ghostly Vitality (ID_FMP_FEAT_1693), Fierce Vitality (ID_FMP_FEAT_1688),
 *   Unkillable (ID_FMP_CLASS_FEATURE_1872), Superior Will (ID_FMP_FEAT_3154), Belt of Sonnlinor Righteousness
 *   (ID_FMP_MAGIC_ITEM_8991/8993/8995), Level 10 Mercenary Feature (ID_FMP_CLASS_FEATURE_3908).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e2-1129-revenant.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { canPayAction } from '../../src/combat/engine/attack.js';
import { view } from '../../src/combat/view.js';
import { cell, encounter, evs, has, monster, pathTo, pc, power, runner, type Runner } from './harness.js';

const ABIL = { str: 0, con: 2, dex: 3, int: 0, wis: 4, cha: 1 };
const UNNATURAL_VITALITY = 'When you drop to 0 hit points or fewer and are subjected to the dying condition, you can choose to be dazed, instead of falling unconscious. You make death saving throws as normal, and if you fail one, you fall unconscious instead of being dazed.';
const DEATHS_QUICKENING = 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a minor action in addition to the standard action Unnatural Vitality allows.';
const GHOSTLY_VITALITY = 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a move action and a minor action in addition to the standard action Unnatural Vitality allows. While you have 0 or fewer hit points, you gain insubstantial.';
const FIERCE_VITALITY = 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can remain conscious until you fail two death saving throws.';
const UNKILLABLE = 'Your Unnatural Vitality racial feature allows you to stay conscious until you die.';

function compiled(name: string, text: string, kind = 'feat', level = 30) {
  return compileFeature({ id: name, name, kind, text } as never, { level, abilities: ABIL } as never);
}
function flags(...cards: Array<[string, string, string?]>): string[] {
  return [...new Set(cards.flatMap(([n, t, k]) => compiled(n, t, k).features))];
}

/** A minor-action melee attack and a solo revenant beside an orc (the orc acts first). */
const jab = () => power({
  id: 'pw-jab', name: 'Quick Jab', action: 'minor', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }],
});
function solo(features: string[], heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, features, ...heroOver }),
    ],
    options: { autoWipe: true },
  }));
  r.start();
  return r;
}
const drop = (r: Runner, amount = 33) => r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

describe("E2 item 1a — Death's Quickening / Ghostly Vitality: the extra actions while conscious and dying", () => {
  it('the feats compile to the extra-action flags, every sentence automated', () => {
    const dq = compiled("Death's Quickening", DEATHS_QUICKENING);
    assert.equal(dq.verdict, 'automated', JSON.stringify(dq.lines));
    // 0.8.363 (E, IAPhojSU): the flag names its feat, so two feats' minor actions stay two (e-1205-revenant.test.ts).
    assert.deepEqual(dq.features, ["consciousDyingExtra:minor:Death's Quickening"]);
    const gv = compiled('Ghostly Vitality', GHOSTLY_VITALITY);
    assert.ok(gv.features.includes('consciousDyingExtra:move:Ghostly Vitality') && gv.features.includes('consciousDyingExtra:minor:Ghostly Vitality'), JSON.stringify(gv.features));
    assert.equal(gv.lines[0].verdict, 'automated');
  });

  it('Unnatural Vitality alone: one action (dazed) — unchanged', () => {
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait']), { powers: [jab()] });
    drop(r);
    r.untilTurn('hero');
    const hero = r.at('hero');
    assert.deepEqual([hero.actions.standard, hero.actions.move, hero.actions.minor], [1, 0, 0]);
    r.d20(2);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    const second = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    assert.equal(second.legality.legal, false);
    assert.match(second.legality.reasons.join(' | '), /dazed/);
  });

  it("Death's Quickening: a standard and a minor action on the dying revenant's turn", () => {
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'], ["Death's Quickening", DEATHS_QUICKENING]), { powers: [jab()] });
    drop(r);
    r.untilTurn('hero');
    const hero = r.at('hero');
    assert.equal(hero.status.dyingConscious, true);
    assert.deepEqual([hero.actions.standard, hero.actions.move, hero.actions.minor], [1, 0, 1]);
    r.d20(2, 2);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] }); // the minor
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] }); // the standard, traded down
    const third = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    assert.equal(third.legality.legal, false);
  });

  it('Ghostly Vitality: a standard, a move and a minor action', () => {
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'], ['Ghostly Vitality', GHOSTLY_VITALITY]), { powers: [jab()] });
    drop(r);
    r.untilTurn('hero');
    const hero = r.at('hero');
    assert.deepEqual([hero.actions.standard, hero.actions.move, hero.actions.minor], [1, 1, 1]);
    r.d20(2, 2);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    const mv = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'walk' });
    assert.equal(mv.legality.legal, true, mv.legality.reasons.join('; '));
    assert.equal(canPayAction(r.at('hero'), 'minor').ok, false);
  });

  it('another daze on top (an enemy power) limits the turn to one action again', () => {
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'], ['Ghostly Vitality', GHOSTLY_VITALITY]));
    drop(r);
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.untilTurn('hero');
    const hero = r.at('hero');
    assert.deepEqual([hero.actions.standard, hero.actions.move, hero.actions.minor], [1, 0, 0]);
  });

  it('Fierce Vitality: the first failed death save keeps it conscious, the second drops it', () => {
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'], ['Fierce Vitality', FIERCE_VITALITY]));
    assert.ok(r.at('hero').passives.features.includes('consciousDyingFallsAt:2'));
    drop(r);
    r.untilTurn('hero');
    r.d20(3);
    r.endTurn();
    assert.equal(r.at('hero').status.deathFailures, 1);
    assert.equal(r.at('hero').status.dyingConscious, true);
    assert.equal(has(r.at('hero'), 'unconscious'), false);
    r.untilTurn('hero');
    r.d20(3);
    r.endTurn();
    assert.equal(r.at('hero').status.dyingConscious, false);
    assert.equal(has(r.at('hero'), 'unconscious'), true);
  });

  it('Unkillable: failed death saves never drop it unconscious', () => {
    const uk = compiled('Unkillable', UNKILLABLE, 'classFeature');
    assert.deepEqual(uk.features, ['consciousDyingFallsAt:never']);
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'], ['Unkillable', UNKILLABLE, 'classFeature']));
    drop(r);
    r.untilTurn('hero');
    r.d20(3);
    r.endTurn();
    assert.equal(r.at('hero').status.dyingConscious, true);
  });
});

const SUPERIOR_WILL = "You gain a +2 feat bonus to Will. This bonus increases to +3 at 11th level and +4 at 21st level. In addition, if you are dazed or stunned, you can make a saving throw at the start of your turn to end that effect, even if the effect doesn't normally end on a save.";

describe('E2 item 1c — Superior Will: the start-of-turn save against dazed or stunned', () => {
  const SW = () => flags(['Superior Will', SUPERIOR_WILL]);
  const daze = (r: Runner, duration: string, condition = 'dazed') =>
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'condition', condition, duration } as never });
  const saves = (events: ReturnType<Runner['untilTurn']>) => evs(events, 'SaveRolled');

  it('the feat compiles whole: the Will bonus and the two start-of-turn saves', () => {
    const sw = compiled('Superior Will', SUPERIOR_WILL);
    assert.equal(sw.verdict, 'automated', JSON.stringify(sw.lines));
    assert.deepEqual(sw.features, ['startTurnSave:dazed', 'startTurnSave:stunned']);
  });

  it('a daze that does not end on a save ("until the end of its next turn"): a save at the start of the turn ends it, and the turn has its move and minor', () => {
    const r = solo(SW());
    daze(r, 'eont');
    r.d20(12);
    const events = r.untilTurn('hero');
    assert.equal(saves(events).length, 1);
    const hero = r.at('hero');
    assert.equal(has(hero, 'dazed'), false);
    assert.deepEqual([hero.actions.standard, hero.actions.move, hero.actions.minor], [1, 1, 1]);
  });

  it('a failed save leaves it dazed with one action', () => {
    const r = solo(SW());
    daze(r, 'eont');
    r.d20(4);
    r.untilTurn('hero');
    const hero = r.at('hero');
    assert.equal(has(hero, 'dazed'), true);
    assert.deepEqual([hero.actions.standard, hero.actions.move, hero.actions.minor], [1, 0, 0]);
  });

  it('stunned (save ends): the ordinary save, made at the start of the turn — a success and the hero acts', () => {
    const r = solo(SW());
    daze(r, 'saveEnds', 'stunned');
    r.d20(15);
    r.untilTurn('hero');
    assert.equal(has(r.at('hero'), 'stunned'), false);
  });

  it('without the feat nothing is rolled at the start of the turn', () => {
    const r = solo([]);
    daze(r, 'eont');
    const events = r.untilTurn('hero');
    assert.equal(saves(events).length, 0);
    assert.equal(has(r.at('hero'), 'dazed'), true);
  });

  it("a revenant's Unnatural Vitality daze is a daze too (RAW): a success leaves it conscious, dying, undazed", () => {
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'], ['Superior Will', SUPERIOR_WILL]));
    drop(r);
    r.d20(14);
    r.untilTurn('hero');
    const hero = r.at('hero');
    assert.equal(hero.status.dyingConscious, true);
    assert.equal(has(hero, 'dazed'), false);
    assert.deepEqual([hero.actions.standard, hero.actions.move, hero.actions.minor], [1, 1, 1]);
  });
});

describe('E2 item 1b — Ghostly Vitality: insubstantial while at 0 hit points or fewer', () => {
  const GV = () => flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'], ['Ghostly Vitality', GHOSTLY_VITALITY]);
  it('the sentence compiles to the flag (and Psionic Discorporation, the same shape)', () => {
    assert.ok(GV().includes('whileDyingCondition:insubstantial'));
    const pd = compiled('Psionic Discorporation', 'While you are at 0 hit points or fewer, you are insubstantial.');
    assert.deepEqual(pd.features, ['whileDyingCondition:insubstantial']);
    assert.equal(pd.verdict, 'automated');
  });

  it('the drop lays insubstantial; the next hit is halved; healing above 0 lifts it', () => {
    const r = solo(GV());
    drop(r);
    assert.equal(has(r.at('hero'), 'insubstantial'), true);
    const hp = r.at('hero').hp;
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 10, type: [] } } });
    assert.equal(r.at('hero').hp, hp - 5, 'insubstantial halves the damage');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true } });
    assert.ok(r.at('hero').hp > 0);
    assert.equal(has(r.at('hero'), 'insubstantial'), false);
  });

  it('…held while unconscious too ("while you have 0 or fewer hit points"), and not before the drop', () => {
    const r = solo(flags(['Ghostly Vitality', GHOSTLY_VITALITY]));
    assert.equal(has(r.at('hero'), 'insubstantial'), false);
    drop(r);
    assert.equal(has(r.at('hero'), 'unconscious'), true);
    assert.equal(has(r.at('hero'), 'insubstantial'), true);
  });
});

describe('E2 item 1d — Belt of Sonnlinor Righteousness: resist at 0 hit points or fewer (and the scoped-resistance family)', () => {
  const BELT = 'You gain resist 30 to all damage when you have 0 hit points or fewer.';
  it('the property compiles to a resistance held only at 0 hit points or fewer; Vessel\'s Resistance and Unfeeling Rage the same way', () => {
    const b = compiled('Belt of Sonnlinor Righteousness (epic tier)', BELT, 'itemProperty');
    assert.equal(b.verdict, 'automated', JSON.stringify(b.lines));
    assert.deepEqual(b.resist, [{ type: 'all', value: 30, predicate: { kind: 'self.has', condition: 'dying' } }]);
    assert.deepEqual(compiled("Vessel's Resistance", 'You gain resist 5 to all damage while you are bloodied.', 'classFeature').resist, [{ type: 'all', value: 5, predicate: { kind: 'self.bloodied' } }]);
    const ur = compiled('Unfeeling Rage', 'You gain resist 5 to all damage while you are bloodied and raging.', 'classFeature');
    assert.equal(ur.verdict, 'automated');
    assert.deepEqual(ur.resist[0].predicate, { kind: 'and', all: [{ kind: 'self.bloodied' }, { kind: 'self.stance', form: 'rage' }] });
  });

  it('above 0 the belt does nothing (the hit that drops the hero is not resisted); at 0 or fewer it takes 30 off each hit', () => {
    const resist = compiled('Belt', BELT, 'itemProperty').resist;
    const r = solo(flags(['Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait']), { resist } as never);
    drop(r, 33);
    assert.equal(r.at('hero').hp, -2, 'the drop is not resisted');
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 35, type: ['fire'] } } });
    assert.equal(r.at('hero').hp, -7, '35 fire less resist 30');
  });

  it('a resistance held while bloodied: not above bloodied, yes at bloodied', () => {
    const resist = compiled("Vessel's Resistance", 'You gain resist 5 to all damage while you are bloodied.', 'classFeature').resist;
    const r = solo([], { resist, maxHp: 40 } as never);
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 10, type: [] } } });
    assert.equal(r.at('hero').hp, 30);
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 12, type: [] } } });
    assert.equal(r.at('hero').hp, 18);
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 8, type: [] } } });
    assert.equal(r.at('hero').hp, 15, 'bloodied: 8 less resist 5');
  });

  it('Restless Dead ("while you are at 0 hit points or fewer and still conscious") is judged by the engine now, not a toggle', () => {
    const rd = compiled('Restless Dead', 'While you are at 0 hit points or fewer and still conscious, you gain a +2 bonus to attack rolls and all defenses.');
    assert.equal(rd.verdict, 'automated', JSON.stringify(rd.lines));
    assert.deepEqual(rd.modifiers[0].predicate, { kind: 'and', all: [{ kind: 'self.has', condition: 'dying' }, { kind: 'not', p: { kind: 'self.has', condition: 'unconscious' } }] });
  });
});

describe("E2 item 1e — Level 10 Mercenary Feature: the bloodied defense bonus shows on the hero's defences", () => {
  const MERC = 'While you are bloodied, you gain a +1 power bonus to all defenses.';
  it('compiled as a defense bonus scoped to bloodied (applied on attacks before this fix too)', () => {
    const m = compiled('Level 10 Mercenary Feature', MERC, 'classFeature');
    assert.equal(m.verdict, 'automated');
    assert.deepEqual(m.modifiers.map(x => [x.applies, x.value, x.predicate.kind]), [['defense', 1, 'self.bloodied']]);
  });

  it("the seat's own defence numbers (no attack in hand) count it while bloodied, with the feature named in the terms", () => {
    const modifiers = compiled('Level 10 Mercenary Feature', MERC, 'classFeature').modifiers;
    const r = solo([], { modifiers, maxHp: 40 } as never);
    const before = view(r.state, 'party').combatants.find(c => c.id === 'hero')!;
    assert.equal(before.effectiveDefenses!.ac, 18);
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 21, type: [] } } });
    const after = view(r.state, 'party').combatants.find(c => c.id === 'hero')!;
    assert.deepEqual([after.effectiveDefenses!.ac, after.effectiveDefenses!.fort, after.effectiveDefenses!.ref, after.effectiveDefenses!.will], [19, 17, 14, 13]);
    assert.ok(after.defenseTerms!.ac.some(t => t.label === 'Level 10 Mercenary Feature' && t.value === 1), JSON.stringify(after.defenseTerms!.ac));
  });

  it('a bonus scoped by the attack (not the defender alone) still waits for an attack', () => {
    const r = solo([], { modifiers: [{ source: 'Vs ranged', applies: 'defense', type: 'untyped', value: 2, predicate: { kind: 'attackType', any: ['ranged'] } }] } as never);
    assert.equal(view(r.state, 'party').combatants.find(c => c.id === 'hero')!.effectiveDefenses!.ac, 18);
  });
});
