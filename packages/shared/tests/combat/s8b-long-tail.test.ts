/**
 * S8b (Update 1, Phase 8) — the long tail: features, items, feats, homebrew, and the residual. The contract rows,
 * written with the grammar: the item power block's heads in every spelling the compendium prints, the item's own
 * level as an attack bonus, the item-power qualifiers and the encounter-span clock, the "at level N" tier spelling,
 * and the residual families Part 6 admits (each with its rule).
 *
 * Every row parses a spelling the compendium actually prints (the card it comes from is named beside it). The
 * blocks after the contract are the families' corpus spellings, added in the S8b volume stages
 * (compile-item-power.test.ts and compile-feature.test.ts carry the end-to-end cards).
 *
 * Run: npx tsx --test packages/shared/tests/combat/s8b-long-tail.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseItemPowerBlock, compileItem, substituteEnhancementCounts, type ItemInput } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { substituteAbilityCounts } from '../../src/combat/compilePcPower.js';
import { applyScalingSentences, parseEffectText, durationFrom, type EffectTextCtx } from '../../src/combat/effectText.js';
import { familyOf, isNoPlayEffect, RESIDUAL_RULE } from '../../src/combat/families.js';
import { encounter, evs, monster, pc, runner } from './harness.js';
import type { AbilityKey, Effect, TriggerDef } from '../../src/combat/types.js';

const FIGHTER = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const CTX = { level: 5, abilities: FIGHTER, weaponDieExpr: '1d8' };
const EFFECT: EffectTextCtx = { who: 'effect', sourceLabel: 'Power' };

function item(over: Partial<ItemInput> & { name: string; fields: Record<string, string> }): ItemInput {
  return { id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, fields: over.fields, enhancement: over.enhancement ?? 0, level: over.level ?? null, slot: over.slot ?? null, category: over.category ?? 'item', hasBuilderRules: over.hasBuilderRules ?? false };
}

// ── The contract: the item power block's head ──

describe('S8b — the item power block head, in every spelling the compendium prints', () => {
  it('"Minor Action.Effect: …" under a "Utility Power (Daily)" key (Justice\'s Edge) — no head, the key carries the usage', () => {
    const { input, usageRaw } = parseItemPowerBlock('Minor Action.Effect: You and each ally within 10 squares of you gain a +5 power bonus to Fortitude, Reflex, and Will until the end of your next turn.', "Justice's Edge", 'Daily');
    assert.equal(usageRaw, 'Daily');
    assert.equal(input.actionType, 'Minor Action');
    assert.equal(input.effectLine, 'You and each ally within 10 squares of you gain a +5 power bonus to Fortitude, Reflex, and Will until the end of your next turn.');
  });

  it('"Utility Power * Encounter: No Action. Trigger: … Effect: …" (Cloak of Arne) — the usage after an asterisk', () => {
    const { input, usageRaw } = parseItemPowerBlock('Utility Power * Encounter: No Action. Trigger: You fail a saving throw. Effect: You save.', 'Cloak of Arne', '');
    assert.equal(usageRaw, 'Encounter');
    assert.equal(input.actionType, 'No Action');
    assert.equal(input.triggerLine, 'You fail a saving throw.');
    assert.equal(input.effectLine, 'You save.');
  });

  it('"Free Action. Free Action. You can use this power when…" (Wand of Orcus) — the action word printed twice is one action', () => {
    const { input } = parseItemPowerBlock('Power (Encounter • Necrotic): Free Action. Free Action. You can use this power when you attack an enemy with the Wand.', 'Wand of Orcus');
    assert.equal(input.actionType, 'Free Action');
    assert.equal(input.effectLine, 'You can use this power when you attack an enemy with the Wand.');
  });

  it('the item compiles its "Move Action.Effect: …" block to a card with nothing noted for the head (Iron Hand Anvil Breaker)', () => {
    const c = compileItem(item({ name: 'Iron Hand Anvil Breaker', level: 2, fields: { 'Utility Power (Encounter)': 'Move Action.Effect: You move up to half your speed.' } }), CTX);
    const power = c.powers[0];
    assert.equal(power.def.action, 'move');
    assert.equal(power.def.usage.kind, 'encounter');
    assert.deepEqual(c.lines.filter(l => l.verdict === 'noted').map(l => l.note), []);
  });
});

describe('S8b — data.unresolvedAttack: the alchemical attack bonus written as the item\'s level', () => {
  it('"The item\'s level + 3 vs. Reflex" on a level-1 item (Alchemist\'s Essence) resolves to +4', () => {
    const { input } = parseItemPowerBlock("Power (Consumable * Varies): Standard Action.\nArea burst 1 within 10 (creatures in the burst)\nThe item's level + 3 vs. Reflex\nHit: The target takes 1d6 damage.\nMiss: Half damage.", "Alchemist's Essence", '', 1);
    assert.equal(input.computedAttackBonus, 4);
    assert.equal(input.targetDefense, 'Reflex');
    assert.equal(input.rangeLine, 'Area burst 1 within 10');
  });

  it('the same line with no level to read it against stays unresolved (fail loud)', () => {
    const { input } = parseItemPowerBlock("Power (Consumable): Standard Action. Make an attack: Area burst 1 within 10; The item's level + 3 vs. Reflex; on a hit, deal 1d6 damage.", 'Essence', '');
    assert.equal(input.computedAttackBonus, null);
  });
});

// ── The contract: item-power qualifiers and the encounter-span clock ──

describe('S8b — "with this weapon" is a qualifier; "during this encounter" is the encounter\'s clock', () => {
  it('"You gain a +2 power bonus to your next attack roll with this weapon during this encounter." (Weapon of Accuracy)', () => {
    const r = parseEffectText('You gain a +2 power bonus to your next attack roll with this weapon during this encounter.', EFFECT);
    assert.deepEqual(r.notAutomated, []);
    const e = r.effects[0] as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(e.kind, 'modifier');
    assert.equal(e.modifier.value, 2);
    assert.equal(e.oneUse, true);
    assert.equal(e.duration, 'encounter');
  });

  it('"You gain a +2 power bonus to attack rolls during this encounter." — a bonus under the encounter clock, nothing noted', () => {
    const r = parseEffectText('You gain a +2 power bonus to attack rolls during this encounter.', EFFECT);
    assert.deepEqual(r.notAutomated, []);
    assert.equal(r.effects.length, 1);
    assert.equal((r.effects[0] as { duration?: string }).duration, 'encounter');
  });

  it('durationFrom reads the span spellings', () => {
    assert.equal(durationFrom('during this encounter'), 'encounter');
    assert.equal(durationFrom('throughout the encounter'), 'encounter');
  });
  it('the span is not a clock when it is the tail of a second-wind or usage predicate (Seconded Smite)', () => {
    const r = parseEffectText('One ally within 10 squares of you who has already used second wind during this encounter can shift 2 squares and then make a melee basic attack as a free action.', EFFECT);
    assert.deepEqual(r.notAutomated, []);
  });
});

// ── The contract: the "at level N" tier spelling ──

describe('S8b — damage.levelScalingForm: "This increases to 2d6 extra damage at level 21."', () => {
  it('is the tier below level 21 (Bow, the samurai feature)', () => {
    assert.equal(applyScalingSentences('The attack deals 1d6 extra damage to the target. This increases to 2d6 extra damage at level 21.', 10), 'The attack deals 1d6 extra damage to the target.');
  });
  it('and the tier at 21', () => {
    assert.equal(applyScalingSentences('The attack deals 1d6 extra damage to the target. This increases to 2d6 extra damage at level 21.', 21), 'The attack deals 2d6 extra damage to the target.');
  });
  it('compiles the feature whole at level 10 with nothing noted', () => {
    const c = compileFeature({ id: 'bow', name: 'Bow (Level 10 Samurai Feature)', kind: 'classFeature', text: 'When you make a weapon attack with a Bow and score a critical hit, the attack deals 1d6 extra damage to the target. This increases to 2d6 extra damage at level 21.' }, { level: 10, abilities: FIGHTER, className: 'fighter' });
    assert.equal(c.verdict, 'automated');
    assert.equal(c.triggers.length, 1);
  });
});

// ── The contract: the residual families Part 6 admits ──

describe('S8b — the residual families, each with its rule', () => {
  const rule2 = [
    'You gain one of the following powers of your choice.',               // Level 2 Warpriest Utility Power (60 features)
    'You gain one of the following utility powers of your choice.',       // Level 16 Hunter Utility Power
    'You gain a new paladin utility power of your level or lower.',       // Level 16 Blackguard Utility Power
    'You gain one additional fighter stance.',                            // Level 17 Extra Slayer Stance
    'You gain three cantrips of your choice.',                            // Bladesinger Cantrips
    'Your Assassin\'s Strike improves.',                                  // Level 23 Assassin's Strike Upgrade 2
    'Select a new genasi elemental manifestation.',                       // Extra Manifestation
    'You can exchange any 6th-level or higher utility power you know for seeking power.', // Seeking Power
    'You can use Dexterity in place of strength for the attack roll with melee basic attack, and its ability modifier in place of the strength modifier for the damage roll.', // Melee Training
    'This class feature replaces the combat superiority class feature.',  // Combat Agility
  ];
  for (const s of rule2) it(`rule 2 (builder-side): ${JSON.stringify(s.slice(0, 60))}`, () => {
    assert.equal(familyOf(s), 'none.builderSide');
    assert.equal(RESIDUAL_RULE[familyOf(s)], 2);
  });

  const rule1 = [
    ['You can now speak, read, and write those languages fluently.', 'none.outOfCombat'],   // Linguist
    ['You emit bright light in a 5-square radius.', 'none.light'],                          // Champion of the Light's Blessing
    ['As a minor action, you can stop emitting light.', 'none.light'],
  ] as const;
  for (const [s, fam] of rule1) it(`rule 1 (out of play): ${JSON.stringify(s)}`, () => {
    assert.equal(familyOf(s), fam);
    assert.equal(RESIDUAL_RULE[fam], 1);
  });

  it('rule 3 (already enforced): "As an implement, it grants a +2 enhancement bonus to attack rolls and damage rolls." (Fochlucan Bandore)', () => {
    const s = 'As an implement, it grants a +2 enhancement bonus to attack rolls and damage rolls.';
    assert.equal(familyOf(s), 'none.stampRestated');
    assert.equal(RESIDUAL_RULE['none.stampRestated'], 3);
  });

  it('a scope that USES light ("while you are in dim light") is not the emission family', () => {
    assert.notEqual(familyOf('You gain a +2 bonus to Stealth checks while you are in dim light.'), 'none.light');
    assert.equal(isNoPlayEffect(familyOf('You gain a +2 bonus to Stealth checks while you are in dim light.')), false);
  });

  it('the feature compiler speaks the rule on the line (Linguist: both sentences rule 1)', () => {
    const c = compileFeature({ id: 'linguist', name: 'Linguist', kind: 'feat', text: 'Choose three languages. You can now speak, read, and write those languages fluently.' }, { level: 1, abilities: FIGHTER });
    assert.equal(c.verdict, 'noPlayEffect');
    assert.deepEqual(c.lines.map(l => l.rule), [1, 1]);
  });
});

// ── The contract: the enhancement bonus as a count the item knows ──

describe('S8b — misc.equalTo on items: the enhancement bonus is a count the card knows', () => {
  it('the spellings resolve against the +N', () => {
    assert.equal(substituteEnhancementCounts("You push that enemy a number of squares equal to the symbol's enhancement bonus.", 2), 'You push that enemy 2 squares.');            // Symbol of Divine Force
    assert.equal(substituteEnhancementCounts("You gain temporary hit points equal to five times this item's enhancement bonus.", 1), 'You gain 5 temporary hit points.');         // Phial of the Empty Vessel
    assert.equal(substituteEnhancementCounts("and regain additional hit points equal to the armor's enhancement bonus", 3), 'and regain 3 hit points');                          // Life Vine Armor
    assert.equal(substituteEnhancementCounts("You gain a bonus to damage rolls equal to twice the weapon's enhancement bonus.", 2), 'You gain a +4 bonus to damage rolls.');
    assert.equal(substituteEnhancementCounts("Deal extra damage to the target equal to 5 + the weapon's enhancement bonus.", 2), 'Deal 7 extra damage to the target.');
    assert.equal(substituteEnhancementCounts('You gain a bonus to Athletics checks. The bonus equals twice the implement\'s enhancement bonus.', 3), 'You gain a bonus to Athletics checks. The bonus equals 6.');
    // The thing named AFTER the words is consumed with them (Frightful Weapon, Orb of Nimble Thoughts — five items
    // were left with "of this weapon" as a control by the first cut of this fold).
    assert.equal(substituteEnhancementCounts('You gain an item bonus to Intimidate checks equal to the enhancement bonus of this weapon.', 1), 'You gain a +1 item bonus to Intimidate checks.');
    assert.equal(substituteEnhancementCounts('You gain an item bonus to initiative checks equal to the enhancement bonus of this orb.', 2), 'You gain a +2 item bonus to initiative checks.');
    // "cold resistance equal to 3 + twice the armor's enhancement bonus" (Wintersnap Armor) → resist 5 cold.
    assert.equal(substituteEnhancementCounts("You gain cold resistance equal to 3 + twice the armor's enhancement bonus.", 1), 'You gain resist 5 cold.');
    // "half" rounds down (the review's note: the multiplier had no row).
    assert.equal(substituteEnhancementCounts("You push the target a number of squares equal to half the weapon's enhancement bonus.", 3), 'You push the target 1 squares.');
  });
  it('the item with the fold compiles its property to the stamp\'s bonus, no control (Frightful Weapon +1)', () => {
    const c = compileItem(item({ name: 'Frightful Weapon', enhancement: 1, level: 2, hasBuilderRules: true, fields: { Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d10 damage', Property: 'You gain an item bonus to Intimidate checks equal to the enhancement bonus of this weapon.' } }), CTX);
    assert.equal(c.verdict, 'automated');
    assert.deepEqual(c.lines.filter(l => l.verdict !== 'automated'), []);
  });
  it('an ability and the enhancement together ("equal to your Strength modifier + the weapon\'s enhancement bonus" — Gutting Weapon)', () => {
    const folded = substituteEnhancementCounts("Deal extra damage to the target equal to your Strength modifier + the weapon's enhancement bonus.", 1);
    assert.equal(folded, 'Deal extra damage to the target equal to your Strength modifier + 1.');
    assert.equal(substituteAbilityCounts(folded, FIGHTER, 5), 'Deal 5 extra damage to the target.');
  });
  it('no enhancement, no fold (the text stays as printed and fails loud downstream)', () => {
    assert.equal(substituteEnhancementCounts("You push that enemy a number of squares equal to the symbol's enhancement bonus.", 0), "You push that enemy a number of squares equal to the symbol's enhancement bonus.");
  });
  it('the stamp\'s restatement is left for the residual policy, not folded', () => {
    const s = 'As an implement, it grants a +2 enhancement bonus to attack rolls and damage rolls.';
    assert.equal(substituteEnhancementCounts(s, 2), s);
  });
  it('end to end: the holy symbol\'s push (Symbol of Divine Force +2) is a push of 2 on the bar', () => {
    const c = compileItem(item({ name: 'Symbol of Divine Force', enhancement: 2, level: 8, fields: { Enhancement: '+2 attack rolls and damage rolls', 'Power (Daily)': "Free Action. Trigger: You hit an enemy with an attack using this holy symbol. Effect: You push that enemy a number of squares equal to the symbol's enhancement bonus." } }), CTX);
    assert.deepEqual(c.lines.filter(l => l.verdict === 'noted').map(l => l.note), []);
    const def = c.powers[0].def;
    const all = JSON.stringify(def);
    assert.match(all, /"move":"push","squares":2/);
  });
  it('end to end: the phial\'s temporary hit points (Phial of the Empty Vessel +1) are 5', () => {
    const c = compileItem(item({ name: 'Phial of the Empty Vessel', enhancement: 1, level: 4, fields: { Enhancement: '+1 Fortitude, Reflex, and Will', 'Power (Daily)': "Free Action. Trigger: You roll initiative and you have no healing surges. Effect: You gain temporary hit points equal to five times this item's enhancement bonus." } }), CTX);
    assert.deepEqual(c.lines.filter(l => l.verdict === 'noted').map(l => l.note), []);
    assert.match(JSON.stringify(c.powers[0].def), /"tempHp":5|"amount":5/);
  });
});

// ── The contract: a Property about the critical hit is the Critical line's ──

describe('S8b — damage.weaponDieOrCrit on items: "On a critical hit …" in the Property', () => {
  it('"you deal +1d12 damage instead of +1d6 against reptiles" (Scalebane Weapon +1) is a crit alternate under the creature type', () => {
    const c = compileItem(item({ name: 'Scalebane Weapon', enhancement: 1, level: 3, fields: { Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 damage per plus', Property: 'On a critical hit you deal +1d12 damage instead of +1d6 against reptiles.' } }), CTX);
    assert.equal(c.verdict, 'automated');
    assert.equal(c.critDieExpr, '1d6');
    assert.deepEqual(c.critAlternates, [{ expr: '1d12', when: { kind: 'target.creatureType', any: ['reptile'] } }]);
    assert.equal(c.property, null);
  });
  it('a typed alternate under a designation ("+6d8 damage instead of +6d6 against targets affected by your Warlock\'s Curse" — Rod of Brutality)', () => {
    const c = compileItem(item({ name: 'Rod of Brutality', enhancement: 6, level: 28, fields: { Enhancement: '+6 attack rolls and damage rolls', Critical: '+1d6 damage per plus', Property: "On a critical hit you deal +6d8 damage instead of +6d6 against targets affected by your Warlock's Curse." } }), CTX);
    assert.deepEqual(c.critAlternates?.[0], { expr: '6d8', when: { kind: 'target.designated', which: 'curse' } });
  });
  it('"+2d10 radiant damage instead of +2d6 against undead creatures" carries the type', () => {
    const c = compileItem(item({ name: 'Sunblade', enhancement: 2, level: 8, fields: { Enhancement: '+2 attack rolls and damage rolls', Critical: '+1d6 radiant damage per plus', Property: 'On a critical hit you deal +2d10 radiant damage instead of +2d6 against undead creatures.' } }), CTX);
    assert.deepEqual(c.critAlternates?.[0], { expr: '2d10', type: ['radiant'], when: { kind: 'target.creatureType', any: ['undead'] } });
  });
  it('a rider ("On a critical hit the target is knocked prone." — Staggering Weapon) is applied on the critical hit', () => {
    const c = compileItem(item({ name: 'Staggering Weapon', enhancement: 1, level: 2, fields: { Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 damage per plus', Property: 'On a critical hit the target is knocked prone.' } }), CTX);
    assert.equal(c.verdict, 'automated');
    assert.equal(c.critRiders?.[0]?.kind, 'knockProne');
  });
  it('the other sentences of the Property still go to the feature compiler', () => {
    const c = compileItem(item({ name: 'Scalebane Weapon', enhancement: 1, level: 3, fields: { Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 damage per plus', Property: 'On a critical hit you deal +1d12 damage instead of +1d6 against reptiles. You gain resist 5 poison.' } }), CTX);
    assert.equal(c.property?.resist[0]?.type, 'poison');
    assert.equal(c.lines.filter(l => l.verdict === 'automated').length, 4);
  });
  it('a scope the predicate grammar does not know stays noted ("against evil creatures")', () => {
    const c = compileItem(item({ name: 'Holy Weapon', enhancement: 1, level: 3, fields: { Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 damage per plus', Property: 'On a critical hit you deal +1d10 damage instead of +1d6 against evil creatures.' } }), CTX);
    assert.equal(c.verdict, 'noted');
    assert.match(c.lines.find(l => l.verdict === 'noted')?.note ?? '', /scope not understood \(against evil creatures\)/);
    assert.equal(c.critAlternates, undefined);
  });
});

// ── The contract: the condition said with the actor as the subject ──

describe('S8b — "you slow the target (save ends)" is the condition on the target', () => {
  it('a Miss line\'s "Half damage and you slow the target (save ends)" (Vestige of the Onyx Queen)', () => {
    const r = parseEffectText('Half damage and you slow the target (save ends).', { who: 'miss', sourceLabel: 'Power' });
    assert.deepEqual(r.notAutomated, []);
    const cond = r.effects.find(e => e.kind === 'condition') as Extract<Effect, { kind: 'condition' }>;
    assert.equal(cond.condition, 'slowed');
    assert.equal(cond.duration, 'saveEnds');
    assert.equal(cond.who, 'target');
  });
  it('"you can immobilize the target until the end of your next turn" (the seat\'s choice, taken)', () => {
    const r = parseEffectText('You can immobilize the target until the end of your next turn.', { who: 'hit', sourceLabel: 'Power' });
    assert.deepEqual(r.notAutomated, []);
    const cond = r.effects.find(e => e.kind === 'condition') as Extract<Effect, { kind: 'condition' }>;
    assert.equal(cond.condition, 'immobilized');
    assert.equal(cond.duration, 'eont');
  });
  it('a verb that is not a condition ("you push the target 2 squares") is untouched', () => {
    const r = parseEffectText('You push the target 2 squares.', EFFECT);
    assert.equal(r.effects[0].kind, 'forcedMove');
  });
});

// ── The contract: spending a healing surge is an event (ENGINE_SCHEMA 11) ──

describe('S8b — heal.special: "When you spend a healing surge, …" (spentHealingSurge)', () => {
  it('compiles Shepherd\'s Guard to a trigger on the owner\'s surge with the allies\' heal', () => {
    const c = compileFeature({ id: 'sg', name: "Shepherd's Guard", kind: 'classFeature', text: 'When you spend a healing surge, each ally adjacent to you regains hit points equal to your Intelligence modifier.' }, { level: 5, abilities: { ...FIGHTER, int: 16 }, className: 'warlord' });
    assert.equal(c.verdict, 'automated');
    assert.equal(c.triggers.length, 1);
    assert.equal(c.triggers[0].when, 'spentHealingSurge');
    assert.equal(c.triggers[0].who, 'self');
    assert.equal(c.triggers[0].then.effects?.[0]?.kind, 'heal');
  });
  it('an ally\'s surge ("Whenever an ally within 5 squares of you spends a healing surge, …") is scoped to the ally', () => {
    const c = compileFeature({ id: 'ui', name: 'Unyielding Inspiration', kind: 'feat', text: 'Whenever an ally within 5 squares of you spends a healing surge, that ally regains 2 additional hit points.' }, { level: 5, abilities: FIGHTER });
    assert.equal(c.triggers.length, 1);
    assert.equal(c.triggers[0].when, 'spentHealingSurge');
    assert.equal(c.triggers[0].who, 'ally');
  });
  it('the engine fires it from second wind: the surge heals 10, the feature heals 5 more', () => {
    const t: TriggerDef = {
      when: 'spentHealingSurge', who: 'self', actionCost: 'none', auto: true, label: 'Undying Wind', feature: 'undyingWind',
      then: { effects: [{ kind: 'heal', amount: 5, who: 'self' }] },
    };
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: FIGHTER, powers: [], maxHp: 40, hp: 20, surges: 6, surgeValue: 10, triggers: [t] }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    const events = r.do({ type: 'SecondWind', actorId: 'hero' });
    const healed = evs(events, 'Healed');
    assert.equal(healed.length, 2);
    assert.equal(healed[0].surgeSpent, true);
    assert.equal(healed[0].amount, 10);
    assert.equal(healed[1].amount, 5);
    assert.equal(healed[1].hpAfter, 35);
  });
});
