/**
 * 0.8.309 — the residuals the 0.8.308 engine lanes listed, closed.
 *
 * Every row below compiles a PROD card (the text is the compendium's, fetched from the live API) and asserts the
 * grammar, not the card: each rule is stated once and the sibling spellings that print it are asserted beside the
 * reported one.
 *
 *   1. A distance rider naming TWO moves — Compelling Blade's " Censure of Retribution": "The distance of the
 *      shift AND THE SLIDE equals your Intelligence modifier."
 *   2. A shift gated on the TARGET COUNT, between the swings — Vault the Fallen.
 *   3. A move or a charge GRANTED to another creature, taken now — Inspiring Charge, Victorious Smite,
 *      Spirit of the Ram.
 *   4. A skill check that gates a move — Dirty Tricks.
 *   5. A chosen enemy scoping an attack bonus — Battle Chant.
 *   6. A dual-delivery card's ranged half reads the bound weapon's range — `dualWeaponArea`.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.309-engine-riders.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { dualWeaponArea } from '../../src/combat/setup.js';
import type { AbilityKey, Effect, PowerDef, WeaponInfo } from '../../src/combat/types.js';

const AB: Record<AbilityKey, number> = { str: 20, con: 16, dex: 16, int: 16, wis: 18, cha: 18 };

/** One prod card through the compiler the seat uses at Start. */
function compile(over: Partial<PcPowerInput> & { name: string }, level = 12): PowerDef & { notAutomated?: string[] } {
  const input: PcPowerInput = {
    id: over.id ?? over.name, name: over.name,
    usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter',
    actionType: over.actionType ?? 'Standard action',
    attackType: over.attackType ?? 'Melee', rangeLine: over.rangeLine ?? 'Melee weapon',
    keywords: over.keywords ?? ['Weapon'], className: over.className ?? 'Fighter',
    level: 'level' in over ? over.level ?? null : 1,
    target: 'target' in over ? over.target : 'One creature',
    attackLine: 'attackLine' in over ? over.attackLine : 'Strength vs. AC',
    hitLine: over.hitLine ?? null, missLine: null, effectLine: over.effectLine ?? null,
    computedAttackBonus: 'attackLine' in over && over.attackLine === null ? null : 0,
    computedDamageExpression: null,
    targetDefense: 'attackLine' in over && over.attackLine === null ? null : 'AC',
    type: over.type ?? 'Attack',
  } as PcPowerInput;
  return compilePcPower(input, { level, abilities: AB, className: (over.className ?? 'fighter').toLowerCase() } as never).def;
}

const one = (line: string): { effects: Effect[]; notes: string[] } => {
  const r = parseEffectText(line, { level: 12, abilities: AB } as never);
  return { effects: r.effects, notes: r.notAutomated ?? [] };
};

// ── 1. A distance rider that names two moves ──────────────────────────────

describe('0.8.309 — a build rider may revise MORE THAN ONE kind of move', () => {
  // heroSetup folds the feature-keyed field onto the Effect line for a character who HAS the feature; the
  // compiler sees it inline, which is what this row supplies.
  const COMPELLING_BLADE = '1[W] + Wisdom modifier damage. Until the end of your next turn, the first time an enemy '
    + 'enters a square adjacent to you on its turn, you can shift 1 square as a free action and then slide the target '
    + '1 square into the space you left. The distance of the shift and the slide equals your Intelligence modifier, '
    + 'but after the slide, you must be adjacent to the target.';

  it('Compelling Blade (Avenger 1, Censure of Retribution) revises BOTH the shift and the slide', () => {
    const def = compile({ name: 'Compelling Blade', className: 'Avenger', keywords: ['Divine', 'Weapon'], attackLine: 'Wisdom vs. AC', hitLine: COMPELLING_BLADE });
    // The revision's hosts live inside a trigger the card GRANTS, on a line the sentence is not printed on.
    const granted = def.hit.find(e => e.kind === 'grantTrigger');
    assert.ok(granted && granted.kind === 'grantTrigger', 'the card grants a trigger');
    const body = granted.trigger.then?.effects ?? [];
    const slide = body.find(e => e.kind === 'forcedMove');
    const shift = body.find(e => e.kind === 'shift');
    assert.ok(slide && slide.kind === 'forcedMove' && slide.move === 'slide');
    assert.ok(shift && shift.kind === 'shift');
    // "equals your Intelligence modifier" is 0 + int; `resolveSquares` adds the modifier to the count.
    for (const move of [slide, shift]) {
      assert.equal((move as { squares: number }).squares, 0);
      assert.equal((move as { ability?: AbilityKey }).ability, 'int');
    }
    // The constraint the same sentence hangs on the revised move is never read as a second slide (that gave the
    // avenger a free reposition on every hit). 0.8.309 reported it; 0.8.317 (E1) compiles it: the target is slid
    // into the square the shift left, so "after the slide, you must be adjacent to the target" is where the SHIFT
    // may land — beside that square (`MoveDestination 'adjacentToStart'`).
    assert.equal((shift as { destination?: string }).destination, 'adjacentToStart');
    assert.deepEqual(def.notAutomated ?? [], []);
  });

  it('a sentence naming a kind the card does not print says which one it could not place', () => {
    const def = compile({
      name: 'Two-verb rider', hitLine: 'You shift 2 squares. The distance of the shift and the slide equals your Intelligence modifier.',
    });
    const shift = def.hit.find(e => e.kind === 'shift');
    assert.ok(shift && shift.kind === 'shift' && shift.squares === 0 && shift.ability === 'int', 'the shift it CAN place is revised');
    assert.ok((def.notAutomated ?? []).some(n => /no slide on this power to revise/.test(n)), JSON.stringify(def.notAutomated));
  });

  it('the single-verb spelling is untouched (26 of the 28 prod sentences)', () => {
    const def = compile({ name: 'Whirling Step', hitLine: 'You shift 2 squares. The number of squares you shift equals your Dexterity modifier.' });
    const shift = def.hit.find(e => e.kind === 'shift');
    assert.ok(shift && shift.kind === 'shift' && shift.squares === 0 && shift.ability === 'dex');
    assert.deepEqual(def.notAutomated ?? [], []);
  });
});

// ── 2. A shift gated on how many creatures the use targeted ───────────────

describe('0.8.309 — "If you target two creatures" is a predicate on the use\'s own target list', () => {
  it('Vault the Fallen (Barbarian 1) compiles the shift between the swings, under the gate', () => {
    const def = compile({
      name: 'Vault the Fallen', className: 'Barbarian', keywords: ['Primal', 'Weapon'], target: 'One or two creatures',
      hitLine: '1[W] + 1d6 + Strength modifier damage.',
      effectLine: 'If you target two creatures, you can shift 1 square after the first attack.',
    });
    assert.deepEqual(def.notAutomated ?? [], [], 'the whole Effect line reads');
    const gate = (def.betweenAttacks ?? [])[0];
    assert.ok(gate && gate.kind === 'when', `expected the gate in betweenAttacks, got ${gate?.kind ?? '(nothing)'}`);
    assert.deepEqual(gate.predicate, { kind: 'self.targetCount', min: 2 });
    const shift = gate.then[0];
    assert.ok(shift && shift.kind === 'shift' && shift.squares === 1 && shift.who === 'self');
    assert.equal(shift.timing, 'afterFirstAttack');
    assert.equal(shift.optional, true, '"you CAN shift" — the seat may decline');
  });

  it('the build rider then revises it — Thaneborn Triumph reaches the move inside the gate', () => {
    const def = compile({
      name: 'Vault the Fallen', className: 'Barbarian', keywords: ['Primal', 'Weapon'], target: 'One or two creatures',
      hitLine: '1[W] + 1d6 + Strength modifier damage.',
      effectLine: 'If you target two creatures, you can shift 1 square after the first attack. The number of squares you can shift equals your Charisma modifier.',
    });
    const gate = (def.betweenAttacks ?? [])[0];
    assert.ok(gate && gate.kind === 'when');
    const shift = gate.then[0] as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.squares, 0);
    assert.equal(shift.ability, 'cha');
  });

  it('"only one creature" is the bottom of the range, not the top', () => {
    const { effects, notes } = one('If you attack only one creature with this power, you shift 2 squares.');
    assert.deepEqual(notes, []);
    assert.ok(effects[0].kind === 'when', JSON.stringify(effects));
    assert.deepEqual(effects[0].predicate, { kind: 'self.targetCount', min: 1, max: 1 });
  });

  it('"If you HIT two targets" is NOT this predicate — that counts hits, which nothing here tallies', () => {
    const { notes } = one('If you hit two targets, each of them takes extra damage equal to your Strength modifier.');
    assert.ok(notes.length > 0, 'reported rather than granted on the strength of having aimed at two');
  });
});

// ── 3. A move or a charge granted to another creature ─────────────────────

describe('0.8.309 — a move or a charge GRANTED to another creature is that creature\'s to take', () => {
  it('Inspiring Charge (Warlord 19): the shift that used to vanish, and the surge, are one granted action', () => {
    const def = compile({
      name: 'Inspiring Charge', className: 'Warlord', keywords: ['Healing', 'Martial', 'Weapon'], level: 19, usage: 'Daily',
      hitLine: '4[W] + Strength modifier damage.',
      effectLine: 'As a free action, each ally within 10 squares of you can shift a number of squares equal to your Charisma modifier and then spend a healing surge.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    const grant = def.effect[0];
    assert.ok(grant && grant.kind === 'grantedAction', `expected a granted action, got ${grant?.kind ?? '(nothing)'}`);
    assert.equal(grant.now, true, 'offered here, not parked on a bar for a duration');
    assert.equal(grant.action, 'free');
    assert.equal(grant.who, 'eachAllyWithin10');
    // The BODY is the granted creature's own — every effect in it names `self`, and the engine runs the list
    // with that creature as the actor.
    const [shift, heal] = grant.effects;
    // The compiler resolves "a number of squares equal to your Charisma modifier" against the sheet it was handed
    // (cha 18 = +4), as every other printed count is resolved.
    assert.ok(shift.kind === 'shift' && shift.who === 'self' && shift.squares === 4, JSON.stringify(shift));
    assert.ok(heal.kind === 'heal' && heal.surge === true && heal.who === 'self', JSON.stringify(heal));
  });

  it('Victorious Smite (War Chanter 11): the shift, the bonuses and the basic attack all belong to the ally', () => {
    const def = compile({
      name: 'Victorious Smite', className: 'War Chanter', keywords: ['Arcane', 'Weapon'], level: 11, attackLine: 'Charisma vs. AC',
      hitLine: '1[W] + Charisma modifier damage.',
      effectLine: 'As a free action, an ally within 5 squares of you can shift 3 squares and make a basic attack against the target with a bonus to the attack roll and the damage roll equal to your Constitution modifier.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    const grant = def.effect[0];
    assert.ok(grant && grant.kind === 'grantedAction' && grant.now === true);
    assert.equal(grant.who, 'oneAllyWithin5');
    const kinds = grant.effects.map(e => e.kind);
    assert.deepEqual(kinds, ['shift', 'modifier', 'modifier', 'usePower'], JSON.stringify(grant.effects));
    // The bonus rides the ACT and belongs to whoever performs it — reading back to the nearest noun had handed
    // the ally's +3 to the creature it was swinging at.
    for (const m of grant.effects.filter(e => e.kind === 'modifier')) {
      assert.equal(m.who, 'self', 'the swinger\'s bonus, not the target\'s');
      assert.equal(m.modifier.value, 3);
    }
    const swing = grant.effects.find(e => e.kind === 'usePower');
    assert.ok(swing && swing.kind === 'usePower' && swing.power === '$mba' && swing.who === 'target',
      'the basic attack is against the SMITE\'s target, which the grant keeps bound');
  });

  it('Spirit of the Ram (Shaman 23): "Each target can charge an enemy" is a charge with no printed quarry', () => {
    const def = compile({
      name: 'Spirit of the Ram', className: 'Shaman', keywords: ['Primal', 'Spirit'], attackType: 'Close',
      rangeLine: 'Close burst spirit 2', target: 'Each ally in burst', attackLine: null, level: 23,
      effectLine: 'Each target can charge an enemy as a free action, with a +4 power bonus to the attack roll and a +5 bonus to the damage roll.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    const grant = def.effect[0];
    assert.ok(grant && grant.kind === 'grantedAction' && grant.now === true && grant.who === 'target');
    const charge = grant.effects.find(e => e.kind === 'charge');
    assert.ok(charge && charge.kind === 'charge');
    assert.equal(charge.who, 'newTarget', 'an INDEFINITE quarry is the engine\'s own pick, not the card\'s target');
  });

  it('a ONE-verb grant keeps the reading it already had — the verb\'s own subject carries it', () => {
    // "The target can shift 1 square as a free action" is a shift whose mover is the target; nothing about it
    // needed a granted action, and its compiled shape is pinned elsewhere. Only a SEQUENCE needs one, because
    // every effect in it must share one actor.
    const { effects, notes } = one('The target can shift 1 square as a free action.');
    assert.deepEqual(notes, []);
    assert.equal(effects.length, 1);
    assert.ok(effects[0].kind === 'shift' && effects[0].who === 'target');
  });

  it('a body the grammar cannot take whole is reported, never a granted action that does nothing', () => {
    const { effects, notes } = one('As a free action, each ally within 10 squares of you can shift 2 squares and ponder the infinite.');
    assert.ok(!effects.some(e => e.kind === 'grantedAction'), JSON.stringify(effects));
    assert.ok(notes.length > 0);
  });
});

// ── 4. A skill check gating a move ────────────────────────────────────────

describe('0.8.309 — a skill check may be opposed by a creature the power never targeted', () => {
  it('Dirty Tricks (Bluff Utility 6) reads the opponent, the gate and the scoped no-provoke', () => {
    const def = compile({
      name: 'Dirty Tricks', className: 'Bluff', keywords: [], attackType: 'Personal', rangeLine: 'Personal',
      target: null, attackLine: null, type: 'Utility', actionType: 'Minor Action', level: 6,
      effectLine: "You make a Bluff check opposed by an adjacent enemy's passive Insight check. If the check succeeds, you move 1 square and don't provoke an opportunity attack from that enemy.",
    });
    assert.deepEqual(def.notAutomated ?? [], [], 'the whole Effect line reads');
    const check = def.effect[0];
    assert.ok(check && check.kind === 'skillCheck', `expected a skill check, got ${check?.kind ?? '(nothing)'}`);
    assert.equal(check.skill, 'Bluff');
    assert.equal(check.who, 'self');
    // The opponent is NOT the power's target — this card is Personal and has none. Before, the check had no DC
    // it could read and failed loud on every use.
    assert.deepEqual(check.opposedBy, { skill: 'Insight', passive: true, who: 'oneAdjacentEnemy' });
    const move = (check.success ?? [])[0];
    assert.ok(move && move.kind === 'move' && move.squares === 1 && move.who === 'self');
    // "from THAT enemy" — the exemption is that one creature's, not everybody's.
    assert.equal(move.noProvoke, 'target');
  });

  it('the contraction is the same word: "don\'t provoke" had been invisible to the grammar', () => {
    const { effects } = one("You move 1 square and don't provoke an opportunity attack.");
    const move = effects.find(e => e.kind === 'move');
    assert.ok(move && move.kind === 'move' && move.noProvoke === true, JSON.stringify(effects));
  });

  it('an opponent the sentence names as the TARGET still reads as it did (Battle Feint\'s spelling)', () => {
    const { effects, notes } = one("You make a Bluff check opposed by the target's passive Insight check.");
    assert.deepEqual(notes, []);
    assert.ok(effects[0].kind === 'skillCheck');
    assert.deepEqual(effects[0].opposedBy, { skill: 'Insight', passive: true });
  });
});

// ── 5. A chosen enemy scoping an attack bonus ─────────────────────────────

describe('0.8.309 — "against that enemy" after a sentence that CHOSE one', () => {
  it('Battle Chant (War Chanter Utility 12) compiles the pick and the scoped bonus', () => {
    const def = compile({
      name: 'Battle Chant', className: 'War Chanter', keywords: ['Arcane'], attackType: 'Close', rangeLine: 'Close burst 10',
      target: 'You and each ally in burst', attackLine: null, type: 'Utility', actionType: 'Minor Action', level: 12,
      effectLine: 'Choose an enemy in the burst. Each target gains a +2 power bonus to attack rolls against that enemy until the end of your next turn.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    const pick = def.effect[0];
    assert.ok(pick && pick.kind === 'choose', `expected the pick, got ${pick?.kind ?? '(nothing)'}`);
    assert.equal(pick.who, 'oneEnemyInArea', 'the pick comes from the power\'s own area');
    const bonus = pick.then[0];
    assert.ok(bonus && bonus.kind === 'modifier');
    assert.equal(bonus.modifier.applies, 'attack');
    assert.equal(bonus.modifier.value, 2);
    assert.equal(bonus.modifier.type, 'power');
    assert.deepEqual(bonus.modifier.against, { vsCreature: 'target' });
    assert.equal(bonus.duration, 'eont');
    // "Each target" inside a chooser still means the CARD's targets — the chooser has taken "the target" over
    // for its pick, so the ordinary reading would have handed every ally's bonus to the enemy.
    assert.equal(bonus.who, 'eachTarget');
  });

  it('Gap in the Armor — the same two sentences with a distance instead of an area', () => {
    const { effects, notes } = one('Choose an enemy within 5 squares of you. You gain a +2 power bonus to attack rolls against that enemy until the end of the encounter.');
    assert.deepEqual(notes, []);
    assert.ok(effects[0].kind === 'choose' && effects[0].who === 'oneEnemyWithin5');
    const bonus = effects[0].then[0];
    assert.ok(bonus.kind === 'modifier');
    assert.deepEqual(bonus.modifier.against, { vsCreature: 'target' });
  });

  it('WITHOUT a chooser the same words are a sentence-local antecedent and are read as before', () => {
    // 38 prod cards print "against that enemy" for the triggering enemy, the one just slid beside you, and so
    // on. Binding those to a pick that does not exist would scope the bonus to the wrong creature.
    const { effects } = one('You shift 1 square to a square adjacent to the enemy. You gain a +2 power bonus to attack rolls against that enemy until the end of your next turn.');
    const bonus = effects.find(e => e.kind === 'modifier' || e.kind === 'attackBonus');
    if (bonus?.kind === 'modifier') assert.notDeepEqual(bonus.modifier.against, { vsCreature: 'target' });
  });
});

// ── 6. A dual-delivery card's bound range ─────────────────────────────────

describe('0.8.309 — a "Melee or Ranged weapon" card takes the bound weapon\'s distances', () => {
  const weapon = (over: Partial<WeaponInfo>): WeaponInfo => ({
    name: 'w', groups: [], damage: '1d8', enhancement: 0, proficiency: 0, reach: 1, ...over,
  } as WeaponInfo);

  it('a longbow gives 20/40 and a shortbow 15/30 — not the generic 10/20 placeholder', () => {
    assert.deepEqual(dualWeaponArea(weapon({ name: 'longbow', groups: ['bow'], ranged: { normal: 20, long: 40 } })),
      { kind: 'ranged', range: 20, long: 40, weapon: true });
    assert.deepEqual(dualWeaponArea(weapon({ name: 'shortbow', groups: ['bow'], ranged: { normal: 15, long: 30 } })),
      { kind: 'ranged', range: 15, long: 30, weapon: true });
  });

  it('a thrown weapon keeps the card MELEE at the weapon\'s reach (schema 64)', () => {
    assert.deepEqual(dualWeaponArea(weapon({ name: 'dagger', groups: ['light blade'], lightThrown: true, ranged: { normal: 5, long: 10 } })),
      { kind: 'melee', reach: 1, weapon: true });
    assert.deepEqual(dualWeaponArea(weapon({ name: 'longspear', groups: ['spear'], reach: 2 })),
      { kind: 'melee', reach: 2, weapon: true });
  });

  it('empty hands are melee reach 1', () => {
    assert.deepEqual(dualWeaponArea(null), { kind: 'melee', reach: 1, weapon: true });
  });
});
