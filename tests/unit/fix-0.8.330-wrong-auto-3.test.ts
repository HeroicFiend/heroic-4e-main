/**
 * 0.8.330 (lane pn-wrong-auto-3) — the seat's half of the wrong automations the other lanes found (heroSetup).
 * Cards as the local compendium mirror prints them.
 *
 * Run: node --import tsx --test tests/unit/fix-0.8.330-wrong-auto-3.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, featureRiderSlot, placeFeatureRiderLines, standingResistFromStamp, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { buildPropertyEffects } from '../../packages/shared/src/rules/itemProperties.ts';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';
import { createEncounter } from '../../packages/shared/src/combat/setup.ts';
import { replayEvents } from '../../packages/shared/src/combat/replay.ts';
import type { EncounterSetup, PowerDef } from '../../packages/shared/src/combat/types.ts';
import { arena, evs, monster, monsterAttack, pc, runner } from '../../packages/shared/tests/combat/harness.ts';

const stamp: HeroStamp = {
  maxHp: 80, surgesPerDay: 8, surgeValue: 20, speed: 6,
  abilities: { Str: 18, Con: 12, Dex: 16, Int: 10, Wis: 12, Cha: 10 },
  defenses: { ac: 24, fortitude: 22, reflex: 21, will: 19 },
  proficiencies: [],
};
const seat = { id: 'hero', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };

// ── 1. "With this weapon": two daggers, each with its own enchantment ─────────────────────────────────────────────────

const FLAMING = { name: 'Flaming Weapon +1', fields: { Power: 'Power (At-Will • Fire): Free Action. All untyped damage dealt by this weapon changes to fire damage. Another free action returns the damage to normal.\rPower (Daily • Fire): Free Action. Use this power when you hit with the weapon. Deal 1d6 fire damage, and the target takes ongoing 5 fire damage (save ends).' } };
const FROST = { name: 'Frost Weapon +1', fields: { Power: 'Power (At-Will • Cold): Free Action.  All damage dealt by this weapon is cold damage. Another free action returns the damage to normal.\rPower (Daily • Cold): Free Action. Use this power when you hit with the weapon. The target takes an extra 1d8 cold damage and is slowed until the end of your next turn.' } };
const DAGGER = { Damage: '1d4', Group: 'Light Blade', Properties: 'Off-Hand, Light Thrown', Range: '5/10', 'Weapon Category': 'Simple Melee', 'Proficiency Bonus': '3' };

describe('0.8.330 W1 (seat) — each weapon carries its own enchantment, and each enchantment\'s trigger names it', () => {
  // The off-hand row is listed FIRST: the main weapon was found by name, so it took the off hand's enchantment.
  const built = buildHeroSetup(
    { name: 'Two Daggers', level: 6, className: 'Rogue', payload: { version: 3, level: 6, selectedEquipment: [
      { id: 'eq-off', name: 'Dagger', equippedSlot: 'offHand', weaponGroup: 'Light Blade', enchantment: { id: 'en-frost', name: FROST.name, enhancement: 1 } },
      { id: 'eq-main', name: 'Dagger', equippedSlot: 'mainHand', weaponGroup: 'Light Blade', enchantment: { id: 'en-flame', name: FLAMING.name, enhancement: 1 } },
    ] } } as never,
    stamp, new Map(), seat,
    {
      features: [],
      items: [
        { id: 'eq-off', name: 'Dagger', slot: 'offHand', enhancement: 1, level: 1, category: 'weapon', fields: DAGGER, hasBuilderRules: false, enchantment: { id: 'en-frost', ...FROST, hasBuilderRules: false } },
        { id: 'eq-main', name: 'Dagger', slot: 'mainHand', enhancement: 1, level: 1, category: 'weapon', fields: DAGGER, hasBuilderRules: false, enchantment: { id: 'en-flame', ...FLAMING, hasBuilderRules: false } },
      ],
    },
  );

  it('the main-hand dagger is the flaming one, the off-hand dagger the frost one', () => {
    assert.equal(built.setup.weapon?.enchantmentName, 'Flaming Weapon +1');
    assert.equal(built.setup.offHand?.enchantmentName, 'Frost Weapon +1');
  });

  it('each daily\'s "when you hit with the weapon" names its own enchantment', () => {
    const daily = (re: RegExp) => built.setup.powers.find(p => re.test(p.name) && p.trigger)?.trigger?.filter;
    assert.deepEqual(daily(/Flaming Weapon/), { weaponOnly: true, weaponName: ['Flaming Weapon'] });
    assert.deepEqual(daily(/Frost Weapon/), { weaponOnly: true, weaponName: ['Frost Weapon'] });
  });
});

// ── 2. A feature-keyed line goes under the line it changes ────────────────────────────────────────────────────────────

/** A power card as the mirror's fields print it, read the way the seat reads it, with the character's features. */
function seated(name: string, level: number, className: string, fields: Record<string, string>, features: string[]) {
  const pick = (k: string): string | null => (typeof fields[k] === 'string' && fields[k].trim() ? fields[k] : null);
  const placed = placeFeatureRiderLines({ hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect') }, fields, features.map(n => ({ name: n })));
  const attackLine = pick('Attack');
  const compiled = compilePcPower({
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, level, usage: fields['Power Usage'], usageRaw: fields['Power Usage'], actionType: fields['Action Type'],
    attackType: fields['Attack Type'], rangeLine: fields['Attack Type'], keywords: String(fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean), className,
    target: pick('Target'), attackLine, ...placed.card, triggerLine: null, specialLine: null,
    computedAttackBonus: attackLine ? 20 : null, computedDamageExpression: null, targetDefense: attackLine ? /vs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(attackLine)?.[1] ?? null : null,
  } as never, { level, abilities: { str: 18, con: 18, dex: 16, int: 16, wis: 12, cha: 16 }, weaponDieExpr: '1d8' } as never);
  return { placed, def: compiled.def, notes: [...compiled.notAutomated, ...placed.notes] };
}
// The cards as the mirror prints them (entries.fields).
const SOUL_FLAYING = { Hit: '2d8 + Constitution modifier necrotic damage, and the target is weakened until the end of your next turn.', Attack: 'Constitution vs. Will', Target: 'One creature', Keywords: 'Arcane, Implement, Necrotic', 'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', 'Power Usage': 'Encounter', ' Infernal Pact': 'The attack deals extra damage equal to your Intelligence modifier.' };
const FRIGID_DARKNESS = { Hit: '2d8 + Constitution modifier cold damage, and the target grants combat advantage to you and your allies until the end of your next turn.', Attack: 'Constitution vs. Fortitude', Target: 'One creature', Keywords: 'Arcane, Cold, Fear, Implement', ' Star Pact': 'The target takes a penalty to AC equal to your Intelligence modifier until the end of your next turn.', 'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', 'Power Usage': 'Encounter' };
const THUNDEROUS_FURY = { Hit: '3[W] + Strength modifier damage, and the target is dazed until the end of your next turn.', Attack: 'Strength vs. AC', Target: 'One creature', Keywords: 'Martial, Weapon', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter', ' Tactical Presence': 'Until the end of your next turn, each of your allies gains a power bonus to attack rolls against the target equal to your Intelligence modifier.' };
const FADING_STRIKE = { Hit: '1[W] + Dexterity modifier damage, and you shift 2 squares to a square that is not adjacent to the target.\rLevel 21: 2[W] + Dexterity modifier damage.', Attack: 'Dexterity vs. AC', Target: 'One creature', Keywords: 'Martial, Weapon', 'Action Type': 'Standard action', 'Attack Type': 'Melee or Ranged weapon', 'Power Usage': 'At-Will', ' Hunter Fighting Style': 'When making an opportunity attack, you can use this power in place of a melee basic attack.' };

describe('0.8.330 W2 — a feature-keyed line on a card that prints a Hit and no Effect rides the hit', () => {
  it('warlock pact (Soul Flaying, Infernal Pact): the extra damage is the hit\'s; it had been on the Effect line', () => {
    const { placed, def, notes } = seated('Soul Flaying', 13, 'Warlock', SOUL_FLAYING, ['Infernal Pact']);
    assert.match(placed.card.hitLine ?? '', /The attack deals extra damage equal to your Intelligence modifier\.$/);
    assert.equal(placed.card.effectLine, null);
    assert.deepEqual(def.effect, [], 'nothing on the use itself');
    assert.ok(def.hit.some(e => e.kind === 'damage' && e.damage.extra && e.damage.ability === 'int'), JSON.stringify(def.hit));
    assert.deepEqual(notes, []);
  });

  it('warlock pact (Frigid Darkness, Star Pact): the AC penalty is the hit\'s', () => {
    const { def } = seated('Frigid Darkness', 3, 'Warlock', FRIGID_DARKNESS, ['Star Pact']);
    assert.ok(def.hit.some(e => e.kind === 'defenseBonus' && e.which?.includes('ac')), JSON.stringify(def.hit));
    assert.deepEqual(def.effect, []);
  });

  it('warlord presence (Thunderous Fury, Tactical Presence): the allies\' bonus against the target is the hit\'s', () => {
    const { def } = seated('Thunderous Fury', 17, 'Warlord', THUNDEROUS_FURY, ['Tactical Presence']);
    assert.ok(def.hit.some(e => e.kind === 'modifier' && e.who === 'eachAlly'), JSON.stringify(def.hit));
    assert.deepEqual(def.effect, []);
  });

  it('ranger style (Fading Strike, Hunter Fighting Style): the stand-in for a basic attack is the use\'s, not a hit rider', () => {
    assert.equal(featureRiderSlot(FADING_STRIKE[' Hunter Fighting Style'], { hitLine: FADING_STRIKE.Hit }), 'effect');
    const { def } = seated('Fading Strike', 1, 'Ranger', FADING_STRIKE, ['Hunter Fighting Style']);
    assert.ok(def.basicSubstitute, 'still a melee basic attack stand-in for opportunity attacks');
  });

  it('only a character with the feature gets the line', () => {
    const { placed } = seated('Soul Flaying', 13, 'Warlock', SOUL_FLAYING, ['Star Pact']);
    assert.equal(placed.card.hitLine, SOUL_FLAYING.Hit);
  });

  it('in play: Soul Flaying\'s miss deals nothing, its hit deals the Infernal Pact\'s +3; replay', () => {
    const { def } = seated('Soul Flaying', 13, 'Warlock', SOUL_FLAYING, ['Infernal Pact']);
    const card: PowerDef = { ...def, id: 'pw-soul', usage: { kind: 'atWill' } };
    const setup: EncounterSetup = {
      seed: 330, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('lock', { level: 13, initiativeBonus: 30, pos: { x: 2, y: 2, elev: 0 }, abilities: { str: 10, con: 18, dex: 12, int: 16, wis: 10, cha: 14 }, powers: [card] }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, maxHp: 300, defenses: { ac: 20, fort: 20, ref: 20, will: 25 }, powers: [] }),
      ],
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.d20(2);
    const miss = r.do({ type: 'UsePower', actorId: 'lock', powerId: 'pw-soul', targetIds: ['orc'] });
    assert.equal(evs(miss, 'AttackResolved')[0]?.outcome, 'miss');
    assert.equal(r.at('orc').hp, 300, 'a miss deals no damage — the pact\'s extra damage was dealt on a miss before');
    r.endTurn(); r.untilTurn('lock');
    r.d20(19).die(8, 4, 4);
    r.do({ type: 'UsePower', actorId: 'lock', powerId: 'pw-soul', targetIds: ['orc'] });
    assert.equal(r.at('orc').hp, 300 - (4 + 4 + 4) - 3, '2d8 + Con 4, and the Intelligence +3 the pact adds');
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });
});

describe('0.8.330 W2 — where else a keyed line goes', () => {
  it('"On a miss, …" is the miss\'s (Entangling Force, Wand of Accuracy), its words dropped', () => {
    const f = { Hit: '3d6 + Intelligence modifier force damage.', ' Wand of Accuracy': 'On a miss, you deal force damage to the target equal to your Intelligence modifier.' };
    const p = placeFeatureRiderLines({ hitLine: f.Hit, missLine: null, effectLine: null }, f, [{ name: 'Wand of Accuracy' }]);
    assert.equal(p.card.missLine, 'You deal force damage to the target equal to your Intelligence modifier.');
    assert.equal(p.card.hitLine, f.Hit);
  });

  it('a rider of what the miss does is said, not placed (Knave\'s Gambit, Artful Dodger)', () => {
    const f = { Hit: '4[W] + Dexterity modifier damage.', Miss: 'The target makes a melee basic attack as a free action against an adjacent target other than you. You choose the target of its attack.', ' Artful Dodger': 'Artful Dodger: The attack you cause with a miss gains a bonus to the attack roll and the damage roll equal to your Charisma modifier.' };
    const p = placeFeatureRiderLines({ hitLine: f.Hit, missLine: f.Miss, effectLine: null }, f, [{ name: 'Artful Dodger' }]);
    assert.deepEqual(p.notes, ['Artful Dodger: Artful Dodger: The attack you cause with a miss gains a bonus to the attack roll and the damage roll equal to your Charisma modifier']);
    assert.equal(p.card.hitLine, f.Hit);
    assert.equal(p.card.missLine, f.Miss);
    assert.equal(p.card.effectLine, null);
  });

  it('"even if you miss" and the channel divinity limit stay the use\'s', () => {
    assert.equal(featureRiderSlot('Adjacent allies gain the +2 power bonus to AC and Reflex even if you miss.', { hitLine: '2[W] + Strength modifier damage.' }), 'effect');
    assert.equal(featureRiderSlot('You can use only one channel divinity power per encounter.', { hitLine: '1d10 + Wisdom modifier radiant damage.', missLine: 'Half damage.' }), 'effect');
  });

  it('a card with a Hit and an Effect keeps the Effect, unless the line leans on what only the Hit holds', () => {
    // Brutal Setup: the hit dazes; "your allies gain a power bonus to attack rolls against dazed enemies".
    assert.equal(featureRiderSlot('Until the end of the encounter, your allies gain a power bonus to attack rolls against dazed enemies equal to your Intelligence modifier.',
      { hitLine: '2[W] + Strength modifier damage, and the target is dazed until the end of your next turn.', effectLine: 'Before the attack, you can shift 3 squares.' }), 'hit');
    // Shout of Triumph: the push is the hit's, the slide the Effect's — the revision of both stays with the Effect.
    assert.equal(featureRiderSlot('The number of squares you push the target and slide the allies equals your Constitution modifier.',
      { hitLine: '1d6 + Charisma modifier thunder damage, and you push the target 1 square.', effectLine: 'You slide each ally in the blast 1 square.' }), 'effect');
    // Blasphemous Utterance: the Effect already lays the target's penalty (save ends) — "the target also takes vulnerable 5".
    assert.equal(featureRiderSlot('The target also takes vulnerable 5 psychic damage (save ends).',
      { hitLine: '2d10 + Constitution modifier psychic damage.', effectLine: 'The target takes a -2 penalty to attack rolls and defenses (save ends).' }), 'effect');
    // Extra damage to the card's own attack is its damage roll's, Effect or no.
    assert.equal(featureRiderSlot('The attack deals extra damage equal to your Strength modifier.', { hitLine: '2[W] + Strength modifier damage.', effectLine: 'You shift 2 squares.' }), 'hit');
  });

  it('a card with no Hit keeps every line on the Effect, as before', () => {
    assert.equal(featureRiderSlot('The target is slowed until the end of your next turn.', { effectLine: 'You slide the target 2 squares.' }), 'effect');
  });
});

describe('0.8.330 W2 (seat) — buildHeroSetup places the keyed lines and says the unplaced ones', () => {
  const KNAVES = { Hit: '4[W] + Dexterity modifier damage.', Miss: 'The target makes a melee basic attack as a free action against an adjacent target other than you. You choose the target of its attack.', Attack: 'Dexterity vs. AC', Target: 'One creature', Keywords: 'Martial, Weapon', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter', 'Power Type': 'Attack', ' Artful Dodger': 'Artful Dodger: The attack you cause with a miss gains a bonus to the attack roll and the damage roll equal to your Charisma modifier.' };
  const DETAILS = new Map<string, { fields: Record<string, string> }>([
    ['p-soul', { fields: { ...SOUL_FLAYING, 'Power Type': 'Attack' } }],
    ['p-knave', { fields: KNAVES }],
  ]);
  const features = (names: string[]) => names.map(n => ({ id: `f-${n}`, name: n, kind: 'classFeature' as const, text: `${n}.`, hasBuilderRules: true }));
  const build = (className: string, names: string[], powers: Record<string, { id: string; name: string }>) => buildHeroSetup(
    { name: 'Hero', level: 23, className, payload: { version: 3, level: 23, selectedPowers: powers, selectedFeats: {}, selectedEquipment: [{ id: 'eq-1', name: 'Short Sword', equippedSlot: 'mainHand', weaponGroup: 'Light Blade' }], trainedSkills: [] } } as never,
    stamp, DETAILS as never, seat, { features: features(names), items: [] });

  it('a warlock with Infernal Pact: Soul Flaying\'s extra damage is on the hit, nothing on the use', () => {
    const b = build('Warlock', ['Infernal Pact'], { a: { id: 'p-soul', name: 'Soul Flaying' } });
    const soul = b.setup.powers.find(p => p.name === 'Soul Flaying');
    assert.ok(soul, b.setup.powers.map(p => p.name).join(' | '));
    assert.ok(soul!.hit.some(e => e.kind === 'damage' && e.damage.extra && e.damage.ability === 'int'), JSON.stringify(soul!.hit));
    assert.ok(!soul!.effect.some(e => e.kind === 'damage'), JSON.stringify(soul!.effect));
  });

  it('a rogue with Artful Dodger: Knave\'s Gambit says its miss rider, and applies none of it', () => {
    const b = build('Rogue', ['Artful Dodger'], { a: { id: 'p-knave', name: "Knave's Gambit" } });
    const knave = b.setup.powers.find(p => p.name === "Knave's Gambit");
    assert.ok(knave);
    assert.ok((knave!.notAutomated ?? []).some(n => /^Artful Dodger: .*attack you cause with a miss/.test(n)), JSON.stringify(knave!.notAutomated));
    assert.ok(!knave!.effect.some(e => e.kind === 'modifier'), 'the +Cha bonus is not given to the rogue\'s own next attack');
    assert.ok(b.lines.some(l => l.verdict === 'noted' && /attack you cause with a miss/.test(l.note ?? '')), 'the sheet line says it');
  });
});

// ── 6. Shield of Deflection: resistance to the damage of ranged and area attacks ──────────────────────────────────────

describe('0.8.330 W6 — "resist 5 to all damage from ranged attacks and area attacks" is a resistance to those attacks', () => {
  const PROPERTY = 'You gain resist 5 to all damage from ranged attacks and area attacks.';

  it('the sheet\'s parser reads it as resist:ranged and resist:area (the Character Builder\'s own stats), not resist 5 to ALL damage', () => {
    // Heroic tier: no builder rules — the parsed pair is on. Paragon tier: the builder already writes both — the twins are off.
    const plain = buildPropertyEffects(PROPERTY);
    assert.deepEqual(plain.map(e => [e.stat, e.value, e.enabled]), [['resist:ranged', 5, true], ['resist:area', 5, true]]);
    const coded = buildPropertyEffects(PROPERTY, { rawRules: [{ tag: 'statadd', attrs: { name: 'resist:ranged', type: 'resist', value: '+Shield of Deflection (paragon tier)' } }, { tag: 'statadd', attrs: { name: 'resist:area', type: 'resist', value: '+Shield of Deflection (paragon tier)' } }] });
    assert.ok(coded.every(e => !e.enabled), JSON.stringify(coded));
    // Any other scope is the chip's condition, off by default (Rom Kala's Tideshield Ring, Dragondaunt Shield); a thing that is not you
    // keeps its own (Invulnerable Case).
    for (const text of ['You gain resist 10 to all damage on attacks from aquatic creatures or water creatures.', 'Gain resist 10 to all attacks of dragons.']) {
      const [fx] = buildPropertyEffects(text);
      assert.equal(fx.stat, 'resist:all');
      assert.equal(fx.enabled, false, text);
      assert.ok(fx.condition, text);
    }
    assert.deepEqual(buildPropertyEffects('The case has resist 30 to all damage and 100 hit points.'), []);
  });

  it('the seat holds the stamped resist:ranged / resist:area as a resistance scoped to those attacks; a name it cannot apply is said', () => {
    const warnings: string[] = [];
    const out = standingResistFromStamp([
      { type: 'ranged', value: 5, kind: 'resist' }, { type: 'area', value: 5, kind: 'resist' }, { type: 'close attacks', value: 5, kind: 'resist' },
      { type: 'fire', value: 3, kind: 'resist' }, { type: 'dragons', value: 3, kind: 'resist' }, { type: 'radiant', value: 2, kind: 'vulnerable' },
    ], warnings);
    assert.deepEqual(out, [
      { type: 'all', value: 5, attackKind: ['ranged'] }, { type: 'all', value: 5, attackKind: ['area'] }, { type: 'all', value: 5, attackKind: ['close'] },
      { type: 'fire', value: 3 },
    ]);
    assert.deepEqual(warnings, ['resist 3 dragons on the sheet is not applied in the delve (not a damage type or a kind of attack) — apply it by hand']);
  });

  it('in play: the arrow is reduced by 5, the sword and the ongoing fire are not; replay', () => {
    const built = buildHeroSetup({ name: 'Deflector', level: 6, className: 'Fighter', payload: { version: 3, level: 6, selectedEquipment: [] } } as never,
      { ...stamp, resistances: [{ type: 'ranged', value: 5, kind: 'resist' }, { type: 'area', value: 5, kind: 'resist' }] }, new Map(), seat, { features: [], items: [] });
    assert.deepEqual(built.setup.resist, [{ type: 'all', value: 5, attackKind: ['ranged'] }, { type: 'all', value: 5, attackKind: ['area'] }]);
    const setup: EncounterSetup = {
      seed: 330, battlefield: arena(),
      combatants: [
        { ...built.setup, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0 },
        monster('archer', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: 40, powers: [{ ...monsterAttack('Shot', 30, 'ac', '10', { area: { kind: 'ranged', range: 10 } }), id: 'shot' }] }),
        monster('brute', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 30, powers: [{ ...monsterAttack('Slam', 30, 'ac', '10', { hit: [{ kind: 'ongoing', amount: 5, type: 'fire', who: 'target' } as never] }), id: 'slam' }] }),
      ],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    const taken = (events: Parameters<typeof evs>[0]) => evs(events, 'DamageApplied').filter(e => e.targetId === 'hero');
    assert.equal(r.turn(), 'archer');
    r.d20(15);
    const arrow = taken(r.do({ type: 'UsePower', actorId: 'archer', powerId: 'shot', targetIds: ['hero'] }));
    assert.equal(arrow.length, 1);
    assert.equal(arrow[0].intake.resisted, 5, 'the ranged attack is resisted');
    assert.equal(arrow[0].amount, 5);
    r.endTurn();
    assert.equal(r.turn(), 'brute');
    r.d20(15);
    const sword = taken(r.do({ type: 'UsePower', actorId: 'brute', powerId: 'slam', targetIds: ['hero'] }));
    assert.equal(sword[0].intake.resisted, 0, 'the melee attack is not');
    assert.equal(sword[0].amount, 10);
    r.endTurn();
    const tick = taken(r.log.slice(-40)).filter(e => (e.damageType ?? []).includes('fire'));
    if (tick.length) assert.equal(tick[0].intake.resisted, 0, 'the ongoing fire (no attack) is not');
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });
});
