/**
 * Update 1, Session SC1 — coverage by the seated ranking.
 *
 * The rows behind the head of the seated-sheet audit's ranking (coverage/sc1-seated.md): Hunter's Quarry as a
 * first-hit designation in the OWNER's turn window (a user's ask; schema 16), Combat Challenge's mark on an attack's
 * first target, the dwarf's Stand Your Ground and the elf's Wild Step as traits, Battlerager Vigor's damage bonus
 * under the temp-hp predicate, the override notes that are decided shapes or delegations, the builder-side and
 * restated residual rules the ranking's head named (Bonus Feat, Encumbered Speed, Draconic Heritage, Battlewise,
 * Channel Divinity, Psionic Augmentation, the intro prose of a builder choice), and the two splitter defects the
 * probe found (an em-dash parenthetical dropped mid-sentence; "uares of you").
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, noEv, mba, monster, pc, power, rba, runner, greataxe, longsword, longbow,
} from './harness.js';
import { compileFeature, splitSentences } from '../../src/combat/compileFeature.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { compilePcPower, substituteAbilityCounts } from '../../src/combat/compilePcPower.js';
import { parseEffectText, parseStandingTrait } from '../../src/combat/effectText.js';
import { familyOf, isNoPlayEffect, residualFamilyOf } from '../../src/combat/families.js';
import { ENGINE_SCHEMA } from '../../src/combat/setup.js';
import type { AbilityKey, FeatureInput, PowerDef, TriggerDef } from '../../src/combat/types.js';

const FIGHTER = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const RANGER = { str: 16, con: 12, dex: 18, int: 10, wis: 14, cha: 8 } as Record<AbilityKey, number>;

function feature(over: Partial<FeatureInput> & { name: string; text: string | null }): FeatureInput {
  return { id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, kind: over.kind ?? 'classFeature', text: over.text, hasBuilderRules: over.hasBuilderRules ?? false, ...(over.builderRuleTags ? { builderRuleTags: over.builderRuleTags } : {}), level: over.level ?? null };
}
const compile = (input: FeatureInput, ctx: { level?: number; className?: string; abilities?: Record<AbilityKey, number> } = {}) =>
  compileFeature(input, { level: ctx.level ?? 3, abilities: ctx.abilities ?? FIGHTER, className: ctx.className ?? 'fighter' });
const verdicts = (lines: Array<{ verdict: string }>) => lines.map(l => l.verdict);

/** The ranger's quarry: the override's trigger + engine flag + the Quarry power, as heroSetup seats them. */
function quarryData(level = 1) {
  const d = classFeaturesFor('ranger', level, ["Hunter's Quarry"], { abilities: RANGER });
  assert.deepEqual(d.matched, ['huntersQuarry']);
  return d;
}

describe('SC1 — the schema and the quarry window (schema 16)', () => {
  it('ENGINE_SCHEMA is at least 16 (SC2 moved it to 17)', () => {
    assert.ok(ENGINE_SCHEMA >= 16);
  });

  it("Hunter's Quarry's trigger budget is the owner's turn window (oncePerTurn), and the note is an automated line", () => {
    const d = quarryData();
    const t = (d.triggers ?? []).find(x => x.feature === 'quarry') as TriggerDef;
    assert.ok(t);
    assert.deepEqual(t.filter, { oncePerTurn: true });
    assert.ok(d.automated?.length === 1 && /first hit against the quarry each turn/.test(d.automated[0]), JSON.stringify(d.automated));
    assert.equal(d.notAutomated?.length ?? 0, 0);
    const c = compile(feature({ name: "Hunter's Quarry", text: null }), { className: 'ranger', abilities: RANGER });
    assert.equal(c.verdict, 'automated');
    assert.ok(c.lines.some(l => l.verdict === 'automated' && l.via === 'override' && /move it/.test(l.note ?? '')), JSON.stringify(c.lines));
  });

  it('the dice land on the first hit against the quarry on the ranger\'s turn, NOT on a reaction before the ranger\'s next turn, and again on that turn', () => {
    // GIVEN — the orc acts first; the ranger answers its attack with a no-action riposte (a free swing outside its turn)
    const d = quarryData();
    const react: TriggerDef = { when: 'attacked', who: 'enemy', then: { usePower: '$mba' }, actionCost: 'none', auto: true, label: 'riposte', feature: 'riposte' };
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, className: 'ranger', role: 'striker', level: 1, powers: [mba(9)], features: d.features, triggers: [...(d.triggers ?? []), react] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'designate', which: 'quarry' }, sourceId: 'ranger' });
    // round 1: the orc's turn passes (no attack), then the ranger hits — dice
    assert.equal(r.turn(), 'orc');
    r.endTurn();
    assert.equal(r.turn(), 'ranger');
    r.d20(15);
    const first = r.do({ type: 'Attack', actorId: 'ranger', powerId: r.at('ranger').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(evs(first, 'DesignationDice').filter(e => e.which === 'quarry').length, 1, 'the first hit of the turn carries the dice');
    r.endTurn();
    // round 2, the orc's turn: it attacks the ranger, the ranger's reaction MBA hits — NO dice (same window)
    assert.equal(r.turn(), 'orc');
    r.d20(15, 15);
    const reaction = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ranger'] });
    const swings = evs(reaction, 'AttackResolved').filter(e => e.attackerId === 'ranger');
    assert.equal(swings.length, 1, 'the ranger swung back');
    assert.equal(evs(reaction, 'DesignationDice').filter(e => e.which === 'quarry').length, 0, 'schema 16: no second set of dice before the ranger\'s next turn');
    r.endTurn();
    // the ranger's turn in round 2: dice again
    assert.equal(r.turn(), 'ranger');
    r.d20(15);
    const second = r.do({ type: 'Attack', actorId: 'ranger', powerId: r.at('ranger').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(evs(second, 'DesignationDice').filter(e => e.which === 'quarry').length, 1);
  });

  it("a bow ranger's Twin Strike swings twice at the quarry and the dice ride the first hit only", () => {
    const d = quarryData();
    const twin = rba(9, '1d10+4', { name: 'Twin Strike', targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 }, area: { kind: 'ranged', range: 20, long: 40, weapon: true } });
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'ranger', role: 'striker', powers: [twin], weapon: longbow, features: d.features, triggers: d.triggers }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'designate', which: 'quarry' }, sourceId: 'ranger' });
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: twin.id, targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved').length, 2, 'two swings');
    assert.equal(evs(events, 'DesignationDice').filter(e => e.which === 'quarry').length, 1, 'one set of quarry dice');
  });
});

describe('SC1 — Combat Challenge marks the first target of a multi-target attack', () => {
  it('the mark trigger carries primaryTargetOnly and its note is an automated line', () => {
    const d = classFeaturesFor('fighter', 1, ['Combat Challenge'], { abilities: FIGHTER });
    const t = (d.triggers ?? []).find(x => x.when === 'afterAttack') as TriggerDef;
    assert.deepEqual(t.filter, { primaryTargetOnly: true });
    assert.equal(d.notAutomated?.length ?? 0, 0);
    assert.ok(d.automated?.some(n => /first target/.test(n)));
  });

  it('a two-target attack marks the first target picked and leaves the second unmarked', () => {
    const d = classFeaturesFor('fighter', 1, ['Combat Challenge'], { abilities: FIGHTER });
    const sweep = mba(9, '1d8+4', { name: 'Two-Blade Sweep', targets: { count: 'two', filter: 'enemy' } });
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [sweep], features: d.features, triggers: d.triggers }),
      monster('orc1', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orc2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: sweep.id, targetIds: ['orc2', 'orc1'] });
    assert.equal(evs(events, 'AttackResolved').length, 2, 'both targets were attacked');
    assert.equal(r.at('orc2').marks.markedBy, 'fighter', 'the first target picked is marked');
    assert.equal(r.at('orc1').marks.markedBy, null, 'the second is not');
  });

  it('a single-target attack still marks its target', () => {
    const d = classFeaturesFor('fighter', 1, ['Combat Challenge'], { abilities: FIGHTER });
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, features: d.features, triggers: d.triggers }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(r.at('orc').marks.markedBy, 'fighter');
  });
});

describe('SC1 — the dwarf\'s Stand Your Ground and the elf\'s Wild Step as traits', () => {
  const SYG = 'When an effect forces you to move—through a pull, a push, or a slide—you can move 1 square less than the effect specifies. This means an effect that normally pulls, pushes, or slides a target 1 square does not force you to move unless you want to. In addition, when an attack would knock you prone, you can make a saving throw to avoid falling prone.';

  it('an em-dash parenthetical becomes commas, nothing is dropped', () => {
    const s = splitSentences(SYG);
    assert.equal(s.length, 3);
    assert.ok(/move, through a pull, a push, or a slide, you can move 1 square less/.test(s[0]), s[0]);
  });

  it('the two rules are standing traits and the explanation is a restated rule', () => {
    const c = compile(feature({ name: 'Stand Your Ground', kind: 'racialTrait', text: SYG }));
    assert.deepEqual(verdicts(c.lines), ['automated', 'noPlayEffect', 'automated'], JSON.stringify(c.lines.map(l => l.note ?? l.text)));
    assert.deepEqual(c.traits, ['forcedMoveMinus1', 'saveVsProne']);
    assert.equal(c.lines[1].family, 'none.restatedRule');
    assert.equal(parseStandingTrait('In addition, when an attack would knock you prone, you can make a saving throw to avoid falling prone.'), 'saveVsProne');
  });

  it("an enemy's push moves the dwarf one square less; an ally's pull moves it the full distance", () => {
    const r = runner(encounter({ combatants: [
      pc('dwarf', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, traits: ['forcedMoveMinus1'] }),
      pc('cleric', { pos: { x: 5, y: 9, elev: 0 }, initiativeBonus: 8, role: 'leader' }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ], battlefield: arena(14, 14) }));
    r.start();
    const push = ev(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'dwarf', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' }), 'ForcedMoved');
    assert.equal(push.squares, 2, 'a push of 3 moves the dwarf 2');
    const pull = ev(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'dwarf', effect: { kind: 'forcedMove', move: 'pull', squares: 2 }, sourceId: 'cleric' }), 'ForcedMoved');
    assert.equal(pull.squares, 2, "an ally's pull is not shortened");
  });

  it('a push of 1 by an enemy does not move the dwarf at all', () => {
    const r = runner(encounter({ combatants: [
      pc('dwarf', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, traits: ['forcedMoveMinus1'] }),
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ], battlefield: arena(14, 14) }));
    r.start();
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'dwarf', effect: { kind: 'forcedMove', move: 'push', squares: 1 }, sourceId: 'orc' });
    noEv(events, 'ForcedMoved');
    assert.deepEqual(r.at('dwarf').pos, { x: 5, y: 5, elev: 0 });
  });

  it("an attack's prone offers the dwarf a saving throw: a 15 keeps its feet, a 3 does not", () => {
    const trip = (id: string) => power({ id, name: 'Trip', keywords: ['weapon'], attack: { vs: 'ac', bonus: 12, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }, { kind: 'condition', condition: 'prone', duration: 'permanent' }] });
    const build = (id: string) => {
      const r = runner(encounter({ combatants: [
        pc('dwarf', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, traits: ['saveVsProne'], defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, powers: [trip(id)] }),
      ] }));
      r.start();
      return r;
    };
    const a = build('pw-trip-a');
    a.d20(15, 15);
    const kept = a.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-trip-a', targetIds: ['dwarf'] });
    const save = ev(kept, 'SaveRolled');
    assert.equal(save.kind, 'prone');
    assert.equal(save.success, true);
    assert.ok(!a.at('dwarf').conditions.some(c => c.kind === 'prone'), 'the dwarf keeps its feet');
    const b = build('pw-trip-b');
    b.d20(15, 3);
    const fell = b.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-trip-b', targetIds: ['dwarf'] });
    assert.equal(ev(fell, 'SaveRolled').success, false);
    assert.ok(b.at('dwarf').conditions.some(c => c.kind === 'prone'), 'the dwarf falls prone');
  });

  it('Wild Step compiles to the shift-only trait', () => {
    const c = compile(feature({ name: 'Wild Step', kind: 'racialTrait', text: 'You ignore difficult terrain when you shift.' }));
    assert.deepEqual(verdicts(c.lines), ['automated']);
    assert.deepEqual(c.traits, ['ignoreDifficultTerrainWhenShifting']);
  });

  it('with Wild Step a shift into difficult terrain is legal; a walk still pays double; without it the shift is refused', () => {
    const build = (traits: Array<'ignoreDifficultTerrainWhenShifting'>) => {
      const r = runner(encounter({ combatants: [
        pc('elf', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, traits }),
        monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
      ], battlefield: arena(12, 12, { difficult: ['3,2'] }) }));
      r.start();
      return r;
    };
    const elf = build(['ignoreDifficultTerrainWhenShifting']);
    assert.equal(elf.check({ type: 'Move', actorId: 'elf', path: [cell(3, 2)], mode: 'shift' }).legal, true);
    assert.equal(elf.check({ type: 'Move', actorId: 'elf', path: [cell(3, 2)], mode: 'walk' }).cost?.squares, 2, 'a walk still pays the difficult square');
    const human = build([]);
    assert.equal(human.check({ type: 'Move', actorId: 'elf', path: [cell(3, 2)], mode: 'shift' }).legal, false);
  });
});

describe('SC1 — Battlerager Vigor\'s damage bonus under the temp-hp predicate', () => {
  it('compiles two damage modifiers scoped by temp hp, armor, attack kind and (for the +2) the weapon group', () => {
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: FIGHTER });
    assert.equal(d.modifiers?.length, 2);
    for (const m of d.modifiers!) {
      assert.equal(m.applies, 'damage');
      assert.equal(m.predicate.kind, 'and');
      assert.ok(m.predicate.kind === 'and' && m.predicate.all.some(p => p.kind === 'self.hasTempHp'));
    }
    assert.equal(d.notAutomated?.length ?? 0, 0, 'SC2: the miss-every-target grant is the missedAll trigger');
  });

  it('+1 with an axe in chainmail only while holding temporary hit points, +2 with an axe', () => {
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: FIGHTER });
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, weapon: greataxe, armorCategory: 'chainmail', armorType: 'heavy', modifiers: d.modifiers, triggers: [], powers: [mba(9, '1d12+4')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ] }));
    r.start();
    const swing = () => { r.d20(15); r.die(12, 6); return ev(r.do({ type: 'Attack', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, targetIds: ['orc'] }), 'DamageApplied').amount; };
    assert.equal(swing(), 10, '1d12(6)+4 with no temp hp');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'fighter', effect: { kind: 'heal', tempHp: 5 }, sourceId: 'fighter' });
    assert.equal(r.at('fighter').tempHp, 5);
    r.endTurn(); r.untilTurn('fighter');
    assert.equal(swing(), 12, '+2 with an axe while holding temp hp');
  });

  it('+1 with a longsword (not an axe, hammer, mace or pick)', () => {
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: FIGHTER });
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, weapon: longsword, armorCategory: 'leather', armorType: 'light', modifiers: d.modifiers, triggers: [], tempHp: 4, powers: [mba(9, '1d8+4')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ] }));
    r.start();
    r.d20(15); r.die(8, 5);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, targetIds: ['orc'] }), 'DamageApplied').amount, 10, '1d8(5)+4+1');
  });
});

describe('SC1 — the override notes that are decided shapes or delegations', () => {
  for (const [cls, name] of [['warlock', "Warlock's Curse"], ['barbarian', 'Rampage'], ['cleric', 'Healing Word'], ['cleric', 'Channel Divinity'], ['ardent', 'Psionic Augmentation']] as const) {
    it(`${name} compiles automated with its shape printed as the note`, () => {
      const c = compile(feature({ name, text: null }), { className: cls });
      assert.equal(c.via, 'override', name);
      assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
      assert.ok(c.lines.some(l => l.via === 'override' && l.verdict === 'automated' && (l.note ?? '').length > 40), JSON.stringify(c.lines));
      assert.deepEqual(c.notAutomated, []);
    });
  }

  it('Psionic Augmentation on a hybrid sheet and with the class text still delegates (one automated line, no prose left)', () => {
    const text = 'Through discipline and careful study, you have mastered a form of psionic magic that offers greater versatility than other characters command. Power Points: You start with 2 power points. You gain 2 additional power points at 3rd and 7th level.';
    const c = compile(feature({ name: 'Psionic Augmentation (Hybrid)', text, hasBuilderRules: true }), { className: 'hybrid ardent / battlemind' });
    assert.equal(c.via, 'override');
    assert.equal(c.overrideKey, 'psionicAugmentation');
    assert.deepEqual(verdicts(c.lines), ['automated', 'automated']);
  });
});

describe('SC1 — the residual rules at the head of the seated ranking', () => {
  it("Bonus Feat: the grant and the prerequisites are the builder's (a select node on the element)", () => {
    const c = compile(feature({ name: 'Bonus Feat', kind: 'racialTrait', text: "You gain a bonus feat at 1st level. You must meet the feat's prerequisites.", hasBuilderRules: true }));
    assert.deepEqual(verdicts(c.lines), ['automated', 'automated']);
    assert.ok(c.lines.every(l => l.via === 'builder'));
    assert.equal(familyOf('You gain a bonus feat at 1st level'), 'none.builderGrant', 'read before the scaling family');
  });

  it("Encumbered Speed: the armor speed is the stamp's; the rest restates the movement rules", () => {
    const c = compile(feature({ name: 'Encumbered Speed', kind: 'racialTrait', text: 'You move at your normal speed even when it would be reduced by armor or a heavy load. Other effects that limit speed (such as difficult terrain or magic) affect you normally.', hasBuilderRules: true }));
    assert.deepEqual(verdicts(c.lines), ['automated', 'noPlayEffect']);
    assert.equal(c.lines[0].via, 'builder');
    assert.equal(c.lines[1].family, 'none.restatedRule');
  });

  it('Draconic Heritage, Battlewise and Agile Superiority are stat adds the stamp carries', () => {
    const rows: Array<[string, string]> = [
      ['Draconic Heritage', 'Your healing surge value is equal to one-quarter of your maximum hit points + your Constitution modifier.'],
      ['Battlewise', 'You can substitute your Wisdom modifier for your Dexterity modifier when making initiative checks.'],
      ['Agile Superiority', 'The bonus granted by your Combat Superiority class feature is equal to your Dexterity modifier instead of your Wisdom modifier.'],
    ];
    for (const [name, text] of rows) {
      const c = compile(feature({ name, kind: name === 'Draconic Heritage' ? 'racialTrait' : 'feat', text, hasBuilderRules: true }));
      assert.deepEqual(verdicts(c.lines), ['automated'], name);
      // SC2: Agile Superiority rewrites Combat Superiority's entry (FEAT_REWRITES) — the feat's line names that entry.
      assert.equal(c.lines[0].via, name === 'Agile Superiority' ? 'override' : 'builder', name);
    }
  });

  it('the intro prose of a grant-or-select carrier is rule 2 (Rogue Tactics, the Knight Hospitaler feature)', () => {
    const ROGUE = 'Rogues operate in a variety of ways. Some rogues use their natural charm and cunning trickery to deceive foes. Others rely on brute strength to overcome their enemies. Choose one of the following tactics below. The choice you make also provides bonuses to certain rogue powers. Individual powers detail the effects (if any) your Rogue Tactics selection has on them.';
    const rogue = compile(feature({ name: 'Rogue Tactics', text: ROGUE, hasBuilderRules: true, builderRuleTags: ['select'] }), { className: 'rogue' });
    assert.ok(rogue.lines.every(l => l.verdict === 'automated' || l.verdict === 'noPlayEffect'), JSON.stringify(rogue.lines.map(l => [l.verdict, l.family])));
    assert.equal(rogue.verdict, 'noPlayEffect');
    const knight = compile(feature({ name: 'Level 1 Knight Hospitaler Feature', kind: 'themeFeature', text: 'All Knight Hospitalers are skilled with at least one healing prayer and can quickly offset the injuries inflicted by enemies. In addition, Knight Hospitalers are warriors as well as healers; enemies that strike their companions risk their righteous anger. Shield of devotion allows you to immediately grant minor healing to an ally struck by a foe, and then strengthens your weapon arm against that enemy for a short time. Benefit: You gain the shield of devotion power.', hasBuilderRules: true, builderRuleTags: ['grant'] }), { className: 'cleric' });
    assert.equal(knight.verdict, 'noPlayEffect', JSON.stringify(knight.lines.map(l => [l.verdict, l.family, l.note])));
    // the same text with no rule nodes at all (the compendium says nothing about what it does) keeps its noted lines
    const bare = compile(feature({ name: 'Rogue Tactics', text: ROGUE, hasBuilderRules: false }), { className: 'rogue' });
    assert.equal(bare.verdict, 'noted');
  });

  it('a carrier whose text the grammar can read anywhere keeps every line as it is: no reclassification', () => {
    const c = compile(feature({ name: 'Made-up Feature', text: 'Choose one of the following options. When the moon is full, you deal 1d6 extra damage with weapon attacks. You gain resist 5 fire.', hasBuilderRules: true, builderRuleTags: ['select'] }));
    assert.ok(c.lines.some(l => l.verdict === 'noted' && /moon/.test(l.text)), JSON.stringify(c.lines));
    assert.deepEqual(c.resist, [{ type: 'fire', value: 5 }]);
    // the edge, stated: the same moon sentence on a select carrier with NOTHING the grammar reads is the carrier's prose
    const bare = compile(feature({ name: 'Made-up Carrier', text: 'Choose one of the following options. When the moon is full, you deal 1d6 extra damage with weapon attacks.', hasBuilderRules: true, builderRuleTags: ['select'] }));
    assert.equal(bare.verdict, 'noPlayEffect');
  });

  it('Child of the Night: the undead trait, and the rest by the residual rules', () => {
    const c = compile(feature({ name: 'Child of the Night', text: "You are an undead creature. You are unaffected by anything that affects only living creatures. You don't need to breathe, which means you are immune to suffocation. You also don't age. If you end your turn in direct sunlight and lack a protective covering such as a cloak or other heavy clothing, you take 5 radiant damage, plus additional damage from your radiant vulnerability from the sunlight. If you drop below 1 hit point while in direct sunlight, you are instantly destroyed." }), { className: 'vampire' });
    assert.deepEqual(c.traits, ['undead']);
    assert.equal(c.lines[0].verdict, 'automated');
    assert.ok(c.lines.slice(1).every(l => l.verdict === 'noPlayEffect'), JSON.stringify(c.lines.map(l => [l.verdict, l.family, (l.note ?? l.text).slice(0, 60)])));
  });

  it("Blood Is Life: a short-rest heal is out of combat by its rule, whatever family claims its words", () => {
    assert.equal(residualFamilyOf('Once during a short rest to allow you to regain hit points equal to your bloodied value'), 'none.outOfCombat');
    const c = compile(feature({ name: 'Blood Is Life', text: 'Once during a short rest, an ally adjacent to you can willingly lose one healing surge to allow you to regain hit points equal to your bloodied value. If you end a short rest with more healing surges than your usual number of healing surges for the day, you lose any healing surges beyond that number but regain all your hit points.' }), { className: 'vampire' });
    // 0.8.351 (O-TRAITS): Blood Is Life's gift is now offered at the end of a short rest (engine/bloodIsLife.ts) — the
    // residual family still says out-of-combat, but the feature's verdict is the engine's.
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines.map(l => [l.verdict, l.family, (l.note ?? l.text).slice(0, 70)])));
  });

  it("Prestidigitation's bullets are a cantrip's list, read before the invisibility and mark families", () => {
    for (const line of ['• Change the color of items in 1 cubic foot', '• Make a small, handheld item invisible until the end of your next turn', '• Make a small mark or symbol appear on a surface for up to 1 hour', 'Use this cantrip to accomplish one of the effects given below: • Change the color of items in 1 cubic foot', 'a strong odor', 'a small campfire']) {
      assert.equal(familyOf(line), 'none.cantrip', line);
      assert.ok(isNoPlayEffect(familyOf(line)));
    }
  });

  it('Wee Warrior, Swordbond, Shrink and the sunlight lines classify by their rules', () => {
    const rows: Array<[string, string]> = [
      ['You have a reach of 1, rather than the reach of 0 that is typical for a Tiny creature', 'none.restatedRule'],
      ['As a standard action, you can call your bonded weapon to your hand from up to 10 squares away', 'none.unmodeled'],
      ['While shrunk, the target keeps its game statistics, such as damage dice and weight', 'none.unmodeled'],
      ['plus additional damage from your radiant vulnerability from the sunlight', 'none.unmodeled'],
      ['You gain the dark beckoning, taste of life', 'none.builderGrant'],
      ['vampire slam powers', 'none.builderGrant'],
      ['Knack for Success: Gain the knack for success power', 'none.builderGrant'],
      ['You can select four cantrips to use as at-will powers', 'none.builderGrant'],
      ['A ritual takes up a number of pages equal to its level', 'none.outOfCombat'],
      ['Each spell takes up 1 page', 'none.builderSide'],
    ];
    for (const [text, family] of rows) assert.equal(residualFamilyOf(text), family, text);
  });
});

describe('SC1 — the two power-line defects the probe found', () => {
  it('Direct the Strike: the "against …" tail is covered to the word, no "uares of you" residue', () => {
    const r = parseEffectText('The target makes a basic attack as a free action against an enemy of your choice that you can see and is within 10 squares of you.', { who: 'power', keywords: ['martial'], sourceLabel: 'Direct the Strike' });
    assert.deepEqual(r.notAutomated, []);
    assert.equal(r.effects.length, 1);
    assert.equal(r.effects[0].kind, 'usePower');
  });

  it('Shield of Devotion: "your Wisdom or Charisma modifier" resolves to the higher modifier', () => {
    const s = substituteAbilityCounts('The target regains hit points equal to your Wisdom or Charisma modifier.', { str: 10, con: 10, dex: 10, int: 10, wis: 16, cha: 18 }, 1);
    assert.equal(s, 'The target regains 4 hit points.');
    assert.equal(substituteAbilityCounts('The target regains hit points equal to your Wisdom modifier or Charisma modifier.', { str: 10, con: 10, dex: 10, int: 10, wis: 16, cha: 12 }, 1), 'The target regains 3 hit points.');
  });
});

describe('SC1 — Channel Divinity: one use per encounter shared by every Channel Divinity power', () => {
  const cd = (id: string, name: string) => compilePcPower({
    id, name, usage: 'Encounter', actionType: 'Minor Action', attackType: 'Personal', keywords: ['Divine'], className: 'Cleric', level: 1,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: 'You gain a +2 bonus to your next attack roll before the end of your next turn.',
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
  }, { level: 1, abilities: FIGHTER, weaponDieExpr: '1d8' });

  it('a "Channel Divinity: …" power compiles onto the channel divinity pool with one use', () => {
    const { def } = cd('pw-cd-fortune', 'Channel Divinity: Divine Fortune');
    assert.deepEqual(def.usage, { kind: 'encounter', uses: 1, pool: 'channel divinity' });
    const other = cd('pw-other', 'Healing Word');
    assert.equal((other.def.usage as { pool?: string }).pool, undefined);
  });

  it('the second Channel Divinity power in an encounter is refused, and a rest refills the one use', () => {
    const fortune = cd('pw-cd-fortune', 'Channel Divinity: Divine Fortune').def;
    const turn = cd('pw-cd-turn', 'Channel Divinity: Turn Undead').def;
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'cleric', role: 'leader', powers: [mba(9), fortune, turn] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    assert.equal(r.at('cleric').usage.pools?.['channel divinity'], 1);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-cd-fortune' });
    assert.equal(r.at('cleric').usage.pools?.['channel divinity'], 0);
    const second = r.check({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-cd-turn' });
    assert.equal(second.legal, false);
    assert.ok(second.reasons.some(x => /channel divinity/.test(x)), second.reasons.join('; '));
  });
});
