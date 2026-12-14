/**
 * 0.8.317 round 2, lane E1 — the delve riders earlier releases wrote down as "not automated" or deferred.
 *
 * Card text is quoted from prod (https://heroic4e.com/api/entries/<id>, fields verbatim) on 2026-09-23.
 *
 *   2. PRINTED ORDER. Luring Strike shifts before it slides (0.8.309 — pinned here in the seat's own window flow),
 *      and a window a gated rider opens ("If you target two creatures, you can shift …") now parks the list.
 *   3. Compelling Blade's granted slide moves the POWER's target (it slid the enemy that stepped adjacent), once
 *      ("the first time"), on that enemy's own turn; Censure of Retribution's "you must be adjacent to the target"
 *      is where the shift may land. Vault the Fallen's shift between the swings is the seat's to aim, and a second
 *      target one shift away may be named. Spirit of the Ram's "If the charge attack hits, the target pushes the
 *      enemy 3 squares" rides the granted charge.
 *   4. Battle Chant's +2 is against the chosen enemy only (0.8.309) — pinned, seat window included.
 *  10. RETALIATION. "Any enemy that hits you with a melee attack takes 5 fire damage" is a trigger on being hit.
 *      0.8.306's guard reported the sentence when it LED its sentence; hung off a first clause ("…, and any
 *      creature that hits you with a melee attack takes 1d6 fire damage") the clause grammar made the card burn
 *      its own user, silently (Glacial Armor, Dragonflame Mantle, Spined Devil's Boon, Wrathful Aspect, Bramble
 *      Hide, Warlock's Wrath, Black Flame Form).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-engine-riders-e1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, longsword, mba, monster, monsterAttack, pc, runner, type Effect } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText, unprintedSkillChecks } from '../../src/combat/effectText.js';
import { view as viewFor } from '../../src/combat/view.js';
import { exportAttackRiders, riderApplies } from '../../src/rules/attackRiders.js';
import { moderateDc } from '../../src/rules/skillDcs.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import type { AbilityKey, Decision, PowerDef } from '../../src/combat/types.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 16, dex: 14, int: 16, wis: 16, cha: 18 };

/** One prod card, fields verbatim, through the compiler the seat uses at Start. */
function compile(name: string, fields: Record<string, string>, level: number, className: string, abilities = AB): PowerDef & { notAutomated?: string[] } {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level,
    target: fields.Target ?? null,
    attackLine: fields.Attack ?? null, hitLine: fields.Hit ?? null, missLine: fields.Miss ?? null,
    effectLine: fields.Effect ?? null,
    triggerLine: fields.Trigger ?? null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    secondaryAttackLine: fields[' Secondary Attack'] ?? null, secondaryTargetLine: fields[' Secondary Target'] ?? null,
    secondaryHitLine: fields[' Hit'] ?? null, secondaryMissLine: fields[' Miss'] ?? null, secondaryEffectLine: fields[' Effect'] ?? null,
    computedAttackBonus: fields.Attack ? 6 : null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  const out = compilePcPower(input, { level, abilities, className } as never) as { def: PowerDef; notAutomated?: string[] };
  return { ...out.def, notAutomated: out.notAutomated ?? out.def.notAutomated ?? [] };
}

const grants = (def: PowerDef): Array<Extract<Effect, { kind: 'grantTrigger' }>> =>
  [...def.effect, ...def.hit].filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');
const selfDamage = (def: PowerDef): Effect[] =>
  [...def.effect, ...def.hit].filter(e => e.kind === 'damage' && e.who === 'self');

// ── 10. retaliation ─────────────────────────────────────────────────────────

/** Prod: Dragonflame Mantle (Sorcerer Utility 2). */
const DRAGONFLAME_MANTLE = {
  'Power Usage': 'Daily', 'Action Type': 'Minor Action', 'Attack Type': 'Personal', Keywords: 'Arcane, Fire', 'Power Type': 'Utility',
  Effect: 'Until the end of your next turn, you gain a +1 power bonus to all defenses, and any creature that hits you with a melee attack takes 1d6 fire damage.',
};
/** Prod: Frost Wolf Rage (Barbarian Attack 5). */
const FROST_WOLF_RAGE = {
  'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Cold, Primal, Rage, Weapon', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Strength vs. AC', Hit: '3[W] + Strength modifier cold damage.', Miss: 'Half damage.',
  Effect: 'You enter the rage of the frost wolf. Until the rage ends, any enemy that hits you with a melee attack takes cold damage equal to 3 + your Constitution modifier.',
};
/** Prod: Vezzuvu's Armor (Primordial Adept Utility 6) — the clock is a sentence of its own, after. */
const VEZZUVUS_ARMOR = {
  'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Personal', Keywords: 'Fire, Primal', 'Power Type': 'Utility',
  Effect: 'You gain resist 5 fire and a +2 power bonus to AC and Fortitude. Any enemy that hits you with a melee attack takes 5 fire damage. These effects last until the end of your next turn.',
};

describe('0.8.317 E1 (10) — a retaliation sentence is a trigger on being hit', () => {
  it('Dragonflame Mantle: the clause after the bonus is granted as a melee-hit trigger, never damage to the user', () => {
    const def = compile('Dragonflame Mantle', DRAGONFLAME_MANTLE, 2, 'Sorcerer');
    assert.deepEqual(def.notAutomated, []);
    assert.equal(selfDamage(def).length, 0, 'the card used to deal its 1d6 fire to its own user');
    const [g] = grants(def);
    assert.ok(g, JSON.stringify(def.effect));
    assert.equal(g.trigger.when, 'hit');
    assert.deepEqual(g.trigger.filter?.attackKind, ['melee'], 'melee attacks only, as printed');
    assert.equal(g.duration, 'eont', 'until the end of your next turn');
    assert.equal(g.trigger.auto, true, 'no action, no window: the damage simply happens');
    const dmg = g.trigger.then.effects?.find(e => e.kind === 'damage') as Extract<Effect, { kind: 'damage' }>;
    assert.equal(dmg.damage.dice, '1d6');
    assert.deepEqual(dmg.damage.type, ['fire'], 'the damage keeps its type');
    // The first clause keeps its own reading.
    assert.ok(def.effect.some(e => e.kind === 'defenseBonus'), 'the +1 to all defenses is still there');
  });

  it('Frost Wolf Rage: "until the rage ends" is the rage\'s clock', () => {
    const def = compile('Frost Wolf Rage', FROST_WOLF_RAGE, 5, 'Barbarian');
    assert.deepEqual(def.notAutomated, []);
    const [g] = grants(def);
    assert.equal(g.duration, 'stance');
    assert.ok(def.effect.some(e => e.kind === 'stance'), 'the rage is entered');
  });

  it('a clock printed as its OWN sentence after it (Vezzuvu\'s Armor) is the line\'s clock', () => {
    const def = compile('Vezzuvu\'s Armor', VEZZUVUS_ARMOR, 6, 'Primordial Adept');
    assert.deepEqual(def.notAutomated, []);
    const [g] = grants(def);
    assert.ok(g, 'was reported by 0.8.306\'s guard');
    assert.equal(g.duration, 'eont');
  });

  it('a window no trigger holds is reported whole, never applied to the user', () => {
    for (const text of [
      'During this movement, any enemy that hits you takes fire damage equal to 5 + your Wisdom modifier.',
      'Any enemy that attacks you with an opportunity attack triggered by your charge takes damage equal to your Constitution modifier.',
      'Until the stance ends, while you are wielding a dragon paw, any enemy that hits you with an opportunity attack takes 1[W] damage (off-hand end).',
      // 0.8.318 (round 3): Cloak of Freezing Wind's "push that creature 1d4 + 2 squares" is a rolled distance the grammar
      // reads now (fix-0.8.318-smaller-readings); it left this list.
    ]) {
      const r = parseEffectText(text, { sourceLabel: 'Probe', abilities: AB });
      assert.equal(r.effects.filter(e => e.kind === 'damage').length, 0, text);
      assert.equal(r.effects.filter(e => e.kind === 'grantTrigger').length, 0, text);
      assert.ok(r.notAutomated.length > 0, `reported: ${text}`);
    }
  });

  it('"the next enemy that hits you" is once; "each creature that attacks you" answers the attack, hit or miss', () => {
    const once = parseEffectText('Until the end of your next turn, the next enemy that hits you with a melee attack takes 5 fire damage.', { sourceLabel: 'Probe' });
    const g1 = once.effects.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.equal(g1.trigger.filter?.oncePerGrant, true, 'once — for this grant');
    const attacks = parseEffectText('Until the end of the encounter, each creature that attacks you takes 2d6 damage.', { sourceLabel: 'Probe' });
    const g2 = attacks.effects.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    // E1 fix round: answered once the attack is MADE (hit or miss) — `afterAttack` with the owner as the one attacked,
    // the event a readied "when an enemy attacks me" listens to — never in the interrupt pass before the roll.
    assert.equal(g2.trigger.when, 'afterAttack');
    assert.equal(g2.trigger.who, 'enemy');
  });

  it('in the delve: a melee hit on the user burns the attacker; a ranged hit does not; the user is untouched', () => {
    const mantle = compile('Dragonflame Mantle', DRAGONFLAME_MANTLE, 2, 'Sorcerer');
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('sorc', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 2, abilities: AB, maxHp: 200, powers: [mantle, mba(4)] }),
        monster('brute', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 100,
          powers: [monsterAttack('Slam', 30, 'ac', '1d4', { basic: 'melee' })] }),
        monster('archer', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 5, maxHp: 100,
          powers: [monsterAttack('Arrow', 30, 'ac', '1d4', { basic: 'ranged', area: { kind: 'ranged', range: 10, long: 20 } })] }),
      ],
    }));
    r.start();
    const hpBefore = r.at('sorc').hp;
    r.do({ type: 'UsePower', actorId: 'sorc', powerId: mantle.id });
    assert.equal(r.at('sorc').hp, hpBefore, 'using the power costs its user nothing');
    r.untilTurn('brute');
    const bruteBefore = r.at('brute').hp;
    r.d20(15);
    const melee = r.do({ type: 'Attack', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['sorc'] });
    const burn = evs(melee, 'DamageApplied').filter(d => d.targetId === 'brute');
    assert.equal(burn.length, 1, 'the brute that hit in melee takes the retaliation');
    assert.deepEqual(burn[0].damageType, ['fire']);
    assert.ok(r.at('brute').hp < bruteBefore);
    r.untilTurn('archer');
    const archerBefore = r.at('archer').hp;
    r.d20(15);
    const ranged = r.do({ type: 'Attack', actorId: 'archer', powerId: r.at('archer').powers[0].def.id, targetIds: ['sorc'] });
    assert.ok(evs(ranged, 'DamageApplied').some(d => d.targetId === 'sorc'), 'the arrow hit');
    assert.equal(r.at('archer').hp, archerBefore, 'a ranged hit is not a melee attack');
  });
});

// ── 2 / 3 / 4. printed order, the three riders, Battle Chant ───────────────

/** Prod: Luring Strike (Swordmage Attack 1). */
const LURING_STRIKE = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Arcane, Weapon', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Intelligence vs. AC',
  Hit: '1[W] damage. You shift 1 square and slide the target 1 square into the space you occupied.',
  Effect: 'Before or after the attack, you can shift 1 square.',
};
/** Prod: Compelling Blade (Avenger Attack 1); its " Censure of Retribution" field below. */
const COMPELLING_BLADE = {
  'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Divine, Weapon', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Wisdom vs. AC',
  Hit: '1[W] + Wisdom modifier damage. Until the end of your next turn, the first time an enemy enters a square adjacent to you on its turn, you can shift 1 square as a free action and then slide the target 1 square into the space you left.',
};
const CENSURE_OF_RETRIBUTION = 'The distance of the shift and the slide equals your Intelligence modifier, but after the slide, you must be adjacent to the target.';
/** Prod: Vault the Fallen (Barbarian Attack 1). */
const VAULT_THE_FALLEN = {
  'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Primal, Weapon', 'Power Type': 'Attack',
  Target: 'One or two creatures', Attack: 'Strength vs. AC', Hit: '1[W] + 1d6 + Strength modifier damage.',
  Effect: 'If you target two creatures, you can shift 1 square after the first attack.',
};
/** Prod: Spirit of the Ram (Shaman Attack 23); its " Protector Spirit" field below. */
const SPIRIT_OF_THE_RAM = {
  'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Close burst spirit 2', Keywords: 'Primal, Spirit', 'Power Type': 'Attack',
  Target: 'Each ally in burst',
  Effect: 'Each target can charge an enemy as a free action, with a +4 power bonus to the attack roll and a +5 bonus to the damage roll. If the charge attack hits, the target pushes the enemy 3 squares.',
};
const PROTECTOR_SPIRIT = 'The number of squares the target pushes the enemy equals 2 + your Constitution modifier.';
/** Prod: Battle Chant (War Chanter Utility 12). */
const BATTLE_CHANT = {
  'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 10', Keywords: 'Arcane', 'Power Type': 'Utility',
  Target: 'You and each ally in burst',
  Effect: 'Choose an enemy in the burst. Each target gains a +2 power bonus to attack rolls against that enemy until the end of your next turn.',
};

type Events = ReturnType<ReturnType<typeof runner>['do']>;
/** Answer every open window the default way (a reaction window is taken); returns the events. */
function drain(r: ReturnType<typeof runner>): Events {
  const out: Events = [];
  for (let guard = 0; r.state.pendingDecisions.length && guard < 8; guard++) {
    const d = r.state.pendingDecisions[0] as unknown as { id: string; kind: string; forId: string; options?: Array<{ powerId: string }> };
    const res = d.kind === 'reaction'
      ? r.tryDo({ type: 'React', actorId: d.forId, decisionId: d.id, powerId: d.options![0].powerId })
      : r.tryDo({ type: 'ResolveDecision', actorId: d.forId, decisionId: d.id, choice: 'default' });
    out.push(...res.events);
  }
  return out;
}

describe('0.8.317 E1 (2) — moves happen in the order the card prints them', () => {
  for (const auto of [true, false]) {
    it(`Luring Strike: the hero shifts, then the target is slid into the square it left (${auto ? 'auto reactions' : 'the seat is asked'})`, () => {
      const def = compile('Luring Strike', LURING_STRIKE, 1, 'Swordmage');
      def.attack!.bonus = 30;
      const r = runner(encounter({
        battlefield: arena(12, 12), options: { autoPlayerReactions: auto, reactionWindowMs: 0 },
        combatants: [
          pc('sword', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 1, abilities: AB, maxHp: 60, weapon: longsword, powers: [def] }),
          monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
        ],
      }));
      r.start();
      r.d20(20);
      const events = [...r.do({ type: 'UsePower', actorId: 'sword', powerId: def.id, targetIds: ['orc'] }), ...drain(r)];
      const kinds = events.map(e => e.body.type).filter(t => t === 'Shifted' || t === 'ForcedMoved');
      assert.ok(kinds.indexOf('Shifted') >= 0 && kinds.indexOf('Shifted') < kinds.indexOf('ForcedMoved'), `shift first: ${kinds.join(', ')}`);
      // The Hit line's shift is the one right before the slide (the Effect line's "before or after" shift may follow).
      const bodies = events.map(e => e.body);
      const at = bodies.findIndex(b => b.type === 'ForcedMoved');
      const slide = bodies[at] as Extract<typeof bodies[number], { type: 'ForcedMoved' }>;
      const shift = bodies.slice(0, at).reverse().find(b => b.type === 'Shifted') as Extract<typeof bodies[number], { type: 'Shifted' }>;
      assert.deepEqual({ x: slide.to.x, y: slide.to.y }, { x: shift.from.x, y: shift.from.y }, 'the target ends in the square the hero left');
    });
  }
});

describe('0.8.317 E1 (3) — Compelling Blade, Vault the Fallen, Spirit of the Ram', () => {
  function bladeRunner(def: PowerDef, auto: boolean): ReturnType<typeof runner> {
    def.attack!.bonus = 30;
    const r = runner(encounter({
      battlefield: arena(14, 14), options: { autoPlayerReactions: auto, reactionWindowMs: 0 },
      combatants: [
        pc('av', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 5, abilities: AB, maxHp: 60, weapon: longsword, powers: [def, mba(10)] }),
        monster('marked', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 90 }),
        monster('runner', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 5, maxHp: 90 }),
        monster('second', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 4, maxHp: 90 }),
      ],
    }));
    r.start();
    r.d20(20);
    r.do({ type: 'UsePower', actorId: 'av', powerId: def.id, targetIds: ['marked'] });
    r.endTurn();
    r.endTurn();
    return r;
  }

  it('compiles the granted trigger once, on the enemy\'s own turn, with the power\'s target in its body', () => {
    const def = compile('Compelling Blade', COMPELLING_BLADE, 1, 'Avenger');
    assert.deepEqual(def.notAutomated, []);
    const g = grants(def)[0];
    assert.equal(g.trigger.when, 'enemyMovesAdjacent');
    assert.equal(g.trigger.filter?.subjectTurn, true, '"on its turn"');
    assert.equal(g.trigger.filter?.oncePerGrant, true, '"the first time"');
    assert.equal(g.trigger.bodyTarget, 'powerTarget', '"the target" is the power\'s');
    assert.deepEqual(g.trigger.then.effects?.map(e => e.kind), ['shift', 'forcedMove'], 'shift, then slide');
  });

  for (const auto of [true, false]) {
    it(`an enemy stepping adjacent sets it off: the avenger shifts and the POWER's target is slid (${auto ? 'auto' : 'seat'})`, () => {
      const def = compile('Compelling Blade', COMPELLING_BLADE, 1, 'Avenger');
      const r = bladeRunner(def, auto);
      assert.equal(r.turn(), 'runner');
      const events = [...r.do({ type: 'Move', actorId: 'runner', path: [{ x: 7, y: 5 }, { x: 6, y: 5 }, { x: 5, y: 5 }], mode: 'walk' }), ...drain(r)];
      const slid = evs(events, 'ForcedMoved');
      assert.equal(slid.length, 1);
      assert.equal(slid[0].targetId, 'marked', 'the creature Compelling Blade hit — not the one that stepped in');
      assert.deepEqual({ x: r.at('marked').pos.x, y: r.at('marked').pos.y }, { x: 4, y: 4 }, 'into the square the avenger left');
      assert.deepEqual({ x: r.at('runner').pos.x, y: r.at('runner').pos.y }, { x: 5, y: 5 }, 'the runner stays where it stepped');
    });
  }

  it('"the first time": a second enemy stepping adjacent later in the window sets off nothing', () => {
    const def = compile('Compelling Blade', COMPELLING_BLADE, 1, 'Avenger');
    const r = bladeRunner(def, true);
    r.do({ type: 'Move', actorId: 'runner', path: [{ x: 7, y: 5 }, { x: 6, y: 5 }, { x: 5, y: 5 }], mode: 'walk' });
    r.untilTurn('second');
    const events = r.do({ type: 'Move', actorId: 'second', path: [{ x: 7, y: 2 }, { x: 6, y: 2 }, { x: 5, y: 2 }], mode: 'walk' });
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Compelling Blade').length, 0, 'once for this use');
  });

  it('Censure of Retribution: both distances become the Intelligence modifier, and the shift must end beside the square it left', () => {
    const def = compile('Compelling Blade', { ...COMPELLING_BLADE, Effect: CENSURE_OF_RETRIBUTION }, 1, 'Avenger');
    assert.deepEqual(def.notAutomated, [], 'the constraint is read, not reported');
    const shift = grants(def)[0].trigger.then.effects?.find(e => e.kind === 'shift') as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.destination, 'adjacentToStart');
    assert.equal(shift.ability, 'int');
    const r = bladeRunner(def, false);
    r.do({ type: 'Move', actorId: 'runner', path: [{ x: 7, y: 5 }, { x: 6, y: 5 }, { x: 5, y: 5 }], mode: 'walk' });
    const reaction = r.state.pendingDecisions[0] as unknown as { id: string; forId: string; options: Array<{ powerId: string }> };
    r.do({ type: 'React', actorId: reaction.forId, decisionId: reaction.id, powerId: reaction.options[0].powerId });
    const move = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as unknown as { candidates: Array<{ x: number; y: number }> };
    assert.ok(move, 'the seat aims the shift');
    for (const c of move.candidates) {
      assert.ok(Math.max(Math.abs(c.x - 4), Math.abs(c.y - 4)) <= 1, `every square offered keeps the avenger beside the square it leaves: ${c.x},${c.y}`);
    }
  });

  function vaultRunner(): { r: ReturnType<typeof runner>; def: PowerDef } {
    const def = compile('Vault the Fallen', VAULT_THE_FALLEN, 1, 'Barbarian');
    def.attack!.bonus = 30;
    const r = runner(encounter({
      battlefield: arena(14, 14), options: { autoPlayerReactions: false, reactionWindowMs: 0 },
      combatants: [
        pc('bar', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 5, abilities: AB, maxHp: 60, weapon: longsword, powers: [def] }),
        monster('fallen', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 90 }),
        monster('beyond', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 90 }),
      ],
    }));
    r.start();
    return { r, def };
  }

  it('Vault the Fallen: the shift between the swings is the seat\'s to aim, and the second target may stand one shift away', () => {
    const { r, def } = vaultRunner();
    r.d20(20, 20);
    const first = r.do({ type: 'UsePower', actorId: 'bar', powerId: def.id, targetIds: ['fallen', 'beyond'] });
    assert.equal(evs(first, 'AttackResolved').length, 1, 'the first swing, then the use waits');
    const window = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as unknown as { id: string; forId: string };
    assert.ok(window, 'the seat is asked where the shift goes');
    const rest = r.do({ type: 'ChooseMoveDestination', actorId: window.forId, decisionId: window.id, cell: { x: 5, y: 5 } });
    const second = evs(rest, 'AttackResolved');
    assert.equal(second.length, 1);
    assert.equal(second[0].targetId, 'beyond', 'the second swing lands after the shift brought it into reach');
  });

  it('Vault the Fallen: a seat that shifts the wrong way loses the second swing, in words', () => {
    const { r, def } = vaultRunner();
    r.d20(20, 20);
    r.do({ type: 'UsePower', actorId: 'bar', powerId: def.id, targetIds: ['fallen', 'beyond'] });
    const window = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as unknown as { id: string; forId: string };
    const rest = r.do({ type: 'ChooseMoveDestination', actorId: window.forId, decisionId: window.id, cell: { x: 3, y: 3 } });
    assert.equal(evs(rest, 'AttackLost').length, 1);
    assert.equal(r.at('beyond').hp, 90);
  });

  it('Vault the Fallen: a second target two shifts away is still refused', () => {
    const { r, def } = vaultRunner();
    r.state.combatants.beyond.pos = { x: 7, y: 7, elev: 0 };
    const res = r.tryDo({ type: 'UsePower', actorId: 'bar', powerId: def.id, targetIds: ['fallen', 'beyond'] });
    assert.equal(res.legality.legal, false);
  });

  it('Spirit of the Ram: the trailing sentence rides the granted charge, and Protector Spirit revises its push', () => {
    const plain = compile('Spirit of the Ram', SPIRIT_OF_THE_RAM, 23, 'Shaman');
    assert.deepEqual(plain.notAutomated, [], 'the sentence was reported since 0.8.309');
    const grant = plain.effect.find(e => e.kind === 'grantedAction') as Extract<Effect, { kind: 'grantedAction' }>;
    const charge = grant.effects.find(e => e.kind === 'charge') as Extract<Effect, { kind: 'charge' }>;
    assert.deepEqual(charge.onHit, [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'target' }]);
    const ps = compile('Spirit of the Ram', { ...SPIRIT_OF_THE_RAM, Effect: `${SPIRIT_OF_THE_RAM.Effect} ${PROTECTOR_SPIRIT}` }, 23, 'Shaman', { ...AB, con: 18 });
    assert.deepEqual(ps.notAutomated, []);
    const psCharge = (ps.effect.find(e => e.kind === 'grantedAction') as Extract<Effect, { kind: 'grantedAction' }>).effects.find(e => e.kind === 'charge') as Extract<Effect, { kind: 'charge' }>;
    const push = psCharge.onHit![0] as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(push.squares, 6, '2 + the SHAMAN\'s Constitution modifier (+4), never the charging ally\'s');
    assert.equal(push.ability, undefined);
  });

  it('Spirit of the Ram in the delve: the ally\'s charge that hits pushes the enemy it charged', () => {
    const def = compile('Spirit of the Ram', SPIRIT_OF_THE_RAM, 23, 'Shaman');
    // The burst is the spirit companion's; this board has none, so it is centred on the shaman instead.
    def.area = { kind: 'closeBurst', size: 2 };
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('shaman', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, level: 23, abilities: AB, maxHp: 120, powers: [def] }),
        pc('ally', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, level: 23, abilities: AB, maxHp: 120, powers: [mba(40)] }),
        monster('ogre', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
      ],
    }));
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'shaman', powerId: def.id });
    assert.ok(evs(events, 'Charged').some(c => c.combatantId === 'ally' && c.targetId === 'ogre'), 'the ally charged');
    const push = evs(events, 'ForcedMoved').find(f => f.targetId === 'ogre');
    assert.ok(push, 'and the hit pushed the ogre');
    assert.equal(push!.move, 'push');
    assert.equal(push!.sourceId, 'ally', 'the charger pushes it');
  });
});

// ── 6 / 7. the throw's own numbers; the off-hand swing's own weapon ───────

/** Prod: Careful Attack (Ranger Attack 1) — a "Melee or Ranged weapon" card with a number for each half. */
const CAREFUL_ATTACK = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard action', 'Attack Type': 'Melee', Keywords: 'Martial, Weapon', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Strength + 2 vs. AC (melee) or Dexterity + 2 vs. AC (ranged)',
  Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged).',
};
const RANGER: Record<AbilityKey, number> = { str: 16, con: 12, dex: 20, int: 10, wis: 14, cha: 8 };

describe('0.8.317 E1 (6) — a thrown "Melee or Ranged" card rolls its RANGED half\'s numbers', () => {
  it('compiled to its melee half, the card keeps the ranged half\'s total and damage ability', () => {
    const def = compile('Careful Attack', CAREFUL_ATTACK, 1, 'Ranger', RANGER);
    assert.equal(def.attack!.bonus, 6, 'the melee total the sheet resolved');
    // Dexterity +5 where Strength is +3: the ranged half is two higher.
    assert.deepEqual(def.attack!.rangedHalf, { bonus: 8, damageAbility: 'dex' });
  });

  it('a dagger thrown at a far target rolls the Dexterity total and adds Dexterity to the damage', () => {
    const def = compile('Careful Attack', CAREFUL_ATTACK, 1, 'Ranger', RANGER);
    def.dualWeapon = true;
    const dagger = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], lightThrown: true, ranged: { normal: 5, long: 10 }, enhancement: 0 };
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 1, abilities: RANGER, maxHp: 40, weapon: dagger, powers: [def] }),
        monster('far', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(15);
    r.die(4, 2);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['far'] });
    const resolved = evs(events, 'AttackResolved')[0];
    assert.equal(resolved.terms[0].value, 8, 'Dexterity + 2, not Strength + 2');
    const dmg = evs(events, 'DamageApplied').find(d => d.targetId === 'far')!;
    assert.equal(dmg.amount, 2 + 5, '1d4 (2) + Dexterity modifier (5)');
  });

  it('stabbed in melee the same card keeps the melee numbers', () => {
    const def = compile('Careful Attack', CAREFUL_ATTACK, 1, 'Ranger', RANGER);
    def.dualWeapon = true;
    const dagger = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], lightThrown: true, ranged: { normal: 5, long: 10 }, enhancement: 0 };
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 1, abilities: RANGER, maxHp: 40, weapon: dagger, powers: [def] }),
        monster('near', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(15);
    r.die(4, 2);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['near'] });
    assert.equal(evs(events, 'AttackResolved')[0].terms[0].value, 6);
    assert.equal(evs(events, 'DamageApplied').find(d => d.targetId === 'near')!.amount, 2 + 3, '1d4 (2) + Strength modifier (3)');
  });
});

describe('0.8.317 E1 (7) — a swing made with the off-hand weapon pays that weapon\'s enhancement', () => {
  it('a +1 longsword and a +3 short sword: the second swing rolls +2 more and deals the short sword\'s +3', () => {
    const main = { name: 'Longsword +1', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 1, proficiency: 3 };
    const off = { name: 'Short Sword +3', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 3, proficiency: 3, offHand: true };
    const twin = {
      id: 'twin', name: 'Two-Blade Swing', action: 'standard' as const, usage: { kind: 'atWill' as const }, keywords: ['martial', 'weapon'], kind: 'attack' as const,
      area: { kind: 'melee' as const, reach: 1, weapon: true }, targets: { count: 'two' as const, filter: 'creature' as const },
      attack: { vs: 'ac' as const, bonus: 7, kind: 'melee' as const, weapon: true },
      hit: [{ kind: 'damage' as const, damage: { weaponDice: 1, type: [] } }], miss: [], effect: [],
    };
    const r = runner(encounter({
      battlefield: arena(12, 10),
      combatants: [
        pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 1, abilities: RANGER, maxHp: 40, weapon: main, offHand: off, powers: [twin] } as never),
        monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
        monster('b', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(15, 15);
    r.die(8, 4);
    r.die(6, 4);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'twin', targetIds: ['a', 'b'] });
    const [first, second] = evs(events, 'AttackResolved');
    assert.equal(first.terms.some(t => /off-hand/.test(t.label)), false, 'the main-hand swing is the card\'s own total');
    const delta = second.terms.find(t => /off-hand/.test(t.label));
    assert.equal(delta?.value, 2, `+3 short sword against the +1 the total was built on: ${JSON.stringify(second.terms)}`);
    assert.equal(second.total - first.total, 2);
    const dmgB = evs(events, 'DamageApplied').find(d => d.targetId === 'b')!;
    assert.equal(dmgB.amount, 4 + 3, 'the short sword\'s die (4) and its own +3');
  });
});

// ── 5. the held weapon's own range ─────────────────────────────────────────

describe('0.8.317 E1 (5) — a weapon ranged card reaches the seat at the held weapon\'s distances', () => {
  it('a longbow: the view carries 20/40, not the generic 10/20 "Ranged weapon" compiles to; a swap follows', () => {
    const longbow = { name: 'Longbow', dieExpr: '1d10', groups: ['bow'], properties: ['load free'], ranged: { normal: 20, long: 40 }, twoHanded: true, enhancement: 0 };
    const shot = {
      id: 'shot', name: 'Nimble Strike', action: 'standard' as const, usage: { kind: 'atWill' as const }, keywords: ['martial', 'weapon'], kind: 'attack' as const,
      area: { kind: 'ranged' as const, range: 10, long: 20, weapon: true }, targets: { count: 'one' as const, filter: 'creature' as const },
      attack: { vs: 'ac' as const, bonus: 6, kind: 'ranged' as const, weapon: true }, hit: [{ kind: 'damage' as const, damage: { weaponDice: 1, type: [] } }], miss: [], effect: [],
    };
    const r = runner(encounter({
      battlefield: arena(30, 10),
      combatants: [
        pc('archer', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 30, level: 1, abilities: RANGER, maxHp: 40, weapon: longbow, powers: [shot] }),
        monster('far', { pos: { x: 20, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    const card = viewFor(r.state, 'party').combatants.find(c => c.id === 'archer')!.powers!.find(p => p.id === 'shot')!;
    assert.deepEqual(card.area, { kind: 'ranged', range: 20, long: 40, weapon: true });
    assert.equal(r.check({ type: 'Attack', actorId: 'archer', powerId: 'shot', targetIds: ['far'] }).legal, true, 'and the attack measures the same');
    const shortbow = { ...longbow, name: 'Shortbow', ranged: { normal: 15, long: 30 } };
    r.do({ type: 'SwapWeapon', actorId: 'archer', weapon: shortbow, offHand: null });
    const after = viewFor(r.state, 'party').combatants.find(c => c.id === 'archer')!.powers!.find(p => p.id === 'shot')!;
    assert.deepEqual(after.area, { kind: 'ranged', range: 15, long: 30, weapon: true }, 'the swap is followed, not the Start value');
  });
});

// ── 8. the beast's own secondary attack ────────────────────────────────────

/** Prod: Blade and Fang (Ranger Attack 17). */
const BLADE_AND_FANG = {
  'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon (beast 1)', Keywords: 'Beast, Martial, Weapon', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.',
  Effect: 'Your beast companion makes a secondary attack against the target.',
  ' Secondary Attack': 'Beast\'s attack bonus vs. AC', ' Hit': '1[B] + beast\'s Strength modifier damage.',
};

describe('0.8.317 E1 (8) — "Secondary Attack: Beast\'s attack bonus vs. AC" is the beast\'s own swing', () => {
  it('compiles the stage with the beast as its maker; the ranger\'s own attack is from the ranger\'s square', () => {
    const def = compile('Blade and Fang', BLADE_AND_FANG, 17, 'Ranger');
    assert.deepEqual(def.notAutomated, [], 'the stage used to be "secondary attack not understood"');
    assert.equal((def.area as { origin?: string }).origin, undefined, '"Melee weapon" is the ranger\'s; "(beast 1)" is the beast\'s');
    assert.equal(def.secondaryAlways, true, 'the Effect line makes it hit or miss');
    const s = def.secondary!;
    assert.deepEqual(s.attack, { vs: 'ac', bonus: 0, kind: 'melee', companion: 'beast' });
    assert.deepEqual(s.area, { kind: 'melee', reach: 1 });
    const dmg = s.hit[0] as Extract<Effect, { kind: 'damage' }>;
    assert.equal(dmg.damage.beastDice, 1);
    assert.equal(dmg.damage.ability, 'str', 'the beast\'s own Strength');
  });

  function beastTable(beastAt: { x: number; y: number }): { r: ReturnType<typeof runner>; def: PowerDef } {
    const def = compile('Blade and Fang', BLADE_AND_FANG, 17, 'Ranger');
    def.attack!.bonus = 30;
    const beast = monster('wolf', {
      name: 'Wolf', side: 'party', controller: 'host', pos: { ...beastAt, elev: 0 }, maxHp: 80, abilities: { str: 16, con: 14, dex: 14, int: 2, wis: 12, cha: 6 },
      companion: { kind: 'beast', acts: 'ownersTurn', label: 'Wolf' } as never,
      powers: [mba(25, '1d8+3', { id: 'pw-wolf-bite', name: 'Bite' })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 17, abilities: RANGER, maxHp: 120, weapon: longsword, powers: [def], companions: [beast] } as never),
        monster('boar', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
      ],
    }));
    r.start();
    return { r, def };
  }

  it('the wolf beside the target swings with ITS bonus and ITS die, and its Strength', () => {
    const { r, def } = beastTable({ x: 6, y: 4 });
    r.d20(15, 12);
    r.die(8, 5);   // the ranger's 2[W] longsword dice come first; the wolf's 1d8 is scripted after
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    const swings = evs(events, 'AttackResolved');
    assert.equal(swings.length, 2, 'the ranger and then the wolf');
    const wolf = swings.find(s => s.attackerId === 'wolf');
    assert.ok(wolf, 'the second swing is the wolf\'s own');
    assert.equal(wolf!.terms[0].value, 25, 'the wolf\'s own attack bonus (its seated basic attack)');
    const bite = evs(events, 'RollMade').filter(m => m.kind === 'damage' && m.combatantId === 'wolf');
    assert.ok(bite.some(m => /^1d8\+3$/.test(m.expr)), `the wolf's 1d8 and its +3 Strength: ${bite.map(m => m.expr).join(', ')}`);
  });

  it('no beast on the board: no secondary attack, and the log says why', () => {
    const def = compile('Blade and Fang', BLADE_AND_FANG, 17, 'Ranger');
    def.attack!.bonus = 30;
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 17, abilities: RANGER, maxHp: 120, weapon: longsword, powers: [def] }),
        monster('boar', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
      ],
    }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    assert.equal(evs(events, 'AttackResolved').length, 1);
    assert.match(evs(events, 'Note').map(n => n.text).join(' | '), /beast companion is not on the board/);
  });

  it('a wolf that is not beside the target cannot make the swing', () => {
    const { r, def } = beastTable({ x: 9, y: 8 });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    assert.equal(evs(events, 'AttackResolved').filter(s => s.attackerId === 'wolf').length, 0);
  });

  /** Prod: Aligned Strike (Ranger Attack 15); "Primary Attack"/"Primary Target" as the seat's pipeline reads them. */
  const ALIGNED_STRIKE = {
    'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Beast, Martial, Weapon', 'Power Type': 'Attack',
    Target: 'One creature', Attack: 'Strength vs. AC', Hit: '3[W] + Strength modifier damage.', Miss: 'Half damage.',
    Effect: 'Make a secondary attack.',
    ' Secondary Attack': 'Beast\'s attack bonus vs. AC', ' Secondary Target': 'One creature other than the primary target',
    ' Hit': '3[B] + beast\'s Strength modifier damage.', ' Miss': 'Half damage.',
  };

  it('Aligned Strike: the seat names the wolf\'s own target, and the wolf swings at it with its own number', () => {
    const def = compile('Aligned Strike', ALIGNED_STRIKE, 15, 'Ranger');
    assert.deepEqual(def.notAutomated, []);
    assert.equal(def.secondary?.attack?.companion, 'beast');
    def.attack!.bonus = 30;
    const beast = monster('wolf', {
      name: 'Wolf', side: 'party', controller: 'host', pos: { x: 8, y: 4, elev: 0 }, maxHp: 80, abilities: { str: 16, con: 14, dex: 14, int: 2, wis: 12, cha: 6 },
      companion: { kind: 'beast', acts: 'ownersTurn', label: 'Wolf' } as never,
      powers: [mba(25, '1d8+3', { id: 'pw-wolf-bite', name: 'Bite' })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 },
      combatants: [
        pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 15, abilities: RANGER, maxHp: 120, weapon: longsword, powers: [def], companions: [beast] } as never),
        monster('boar', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
        // Two enemies beside the wolf, neither beside the ranger: the stage is the wolf's, at the wolf's reach.
        monster('goblin', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
        monster('kobold', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
      ],
    }));
    r.start();
    assert.equal(r.turn(), 'ranger');
    r.d20(15, 12);
    r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    const choice = r.state.pendingDecisions.find(d => d.kind === 'chooseTarget') as Extract<Decision, { kind: 'chooseTarget' }> | undefined;
    assert.ok(choice, 'the seat is asked which creature the wolf attacks');
    assert.equal(choice!.forId, 'wolf', 'the wolf\'s choice, answered by its seat');
    assert.deepEqual([...choice!.candidates].sort(), ['goblin', 'kobold']);
    const events = r.do({ type: 'ChooseTarget', actorId: 'wolf', decisionId: choice!.id, targetId: 'kobold' });
    const wolf = evs(events, 'AttackResolved').find(s => s.attackerId === 'wolf');
    assert.ok(wolf, 'the wolf swings once the seat names its target');
    assert.equal(wolf!.targetId, 'kobold');
    assert.equal(wolf!.terms[0].value, 25, 'the wolf\'s own attack bonus, through the choice as through the plain swing');
  });
});

// ── 9. Shocking Flame: typed, and the seat's toggle for two manifestations ──

describe('0.8.317 E1 (9) — Shocking Flame deals fire (or lightning), and a genasi with two manifestations switches it on', () => {
  /** The bucket prod's interpreter bundle carries for Shocking Flame (ID_FMP_FEAT_643), verbatim. */
  const SHOCKING = new Map([['melee:damage', [{ value: 2, type: 'feat' as const, source: 'Shocking Flame (Feat)', conditional: 'when manifesting firesoul or stormsoul' }]]]);
  /** Prod: Shocking Flame's own benefit text (ID_FMP_FEAT_643 `description`), which the seat reads the types from. */
  const SHOCKING_TEXT = 'When manifesting firesoul or stormsoul, your melee attacks deal an extra 2 fire damage or an extra 2 lightning damage, respectively.\r\tAt 21st level, the extra damage increases to 4.';
  const featText = { sourceText: (src: string) => (/^shocking flame\b/i.test(src) ? SHOCKING_TEXT : null) };
  const KI: Parameters<typeof exportAttackRiders>[2] = { groups: [], name: 'ki focus', handsRequired: null, properties: [], implementTypes: ['ki focus'], isImplement: true, weaponCategory: null };
  const slam = (): PowerDef => ({
    id: 'strike', name: 'Burning Brand', action: 'standard', usage: { kind: 'atWill' }, keywords: ['implement', 'psionic'], kind: 'attack',
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 30, kind: 'melee', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }], miss: [], effect: [],
  });
  /** The toggle a modifier's predicate carries (a manual leaf, possibly inside the melee scope). */
  const manualLabel = (p: PowerDef['modifiers'] extends Array<infer M> | undefined ? M extends { predicate: infer P } ? P : never : never): string | null => {
    const q = p as { kind: string; label?: string; all?: unknown[]; any?: unknown[] };
    if (q.kind === 'manual') return q.label ?? null;
    for (const c of [...(q.all ?? []), ...(q.any ?? [])]) { const l = manualLabel(c as never); if (l) return l; }
    return null;
  };
  function table(manifestations: string[]): ReturnType<typeof runner> {
    const modifiers = ridersToModifiers(exportAttackRiders(SHOCKING, null, KI, undefined, { manifestations }), featText);
    return runner(encounter({
      battlefield: arena(10, 8),
      combatants: [
        pc('genasi', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, level: 11, abilities: AB, maxHp: 80, powers: [slam()], modifiers } as never),
        monster('salamander', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 90, passives: { resist: [{ type: 'fire', value: 5 }] } } as never),
        monster('ogre', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 90 }),
      ],
    }));
  }

  it('one manifestation (firesoul): the +2 is FIRE — the fire-resistant salamander shrugs it off, the ogre takes it', () => {
    const modifiers = ridersToModifiers(exportAttackRiders(SHOCKING, null, KI, undefined, { manifestations: ['firesoul'] }), featText);
    assert.deepEqual(modifiers.map(m => ({ applies: m.applies, value: m.value, damageType: m.damageType })), [{ applies: 'damage', value: 2, damageType: ['fire'] }]);
    // E1 fix round: the type is the feat's own words; with no text to read it, the +2 stays untyped rather than guessed.
    assert.equal(ridersToModifiers(exportAttackRiders(SHOCKING, null, KI, undefined, { manifestations: ['firesoul'] }))[0].damageType, undefined);
    const r = table(['firesoul']);
    r.start();
    r.d20(15); r.die(6, 3);
    const hitOgre = r.do({ type: 'Attack', actorId: 'genasi', powerId: 'strike', targetIds: ['ogre'] });
    const ogre = evs(hitOgre, 'DamageApplied').find(d => d.targetId === 'ogre')!;
    assert.equal(ogre.amount, 5, '1d6 (3) + 2 fire');
    assert.ok(ogre.damageType.includes('fire'), `the packet names fire: ${ogre.damageType}`);
    r.state.combatants.genasi.actions.standard = 1;
    r.d20(15); r.die(6, 3);
    const hitSal = r.do({ type: 'Attack', actorId: 'genasi', powerId: 'strike', targetIds: ['salamander'] });
    const sal = evs(hitSal, 'DamageApplied').find(d => d.targetId === 'salamander')!;
    assert.equal(sal.amount, 3, 'resist 5 fire takes the 2 fire and leaves the untyped 3');
  });

  it('two manifestations: nothing counts until the seat says which is up; switched on, it is that one\'s type', () => {
    const r = table(['firesoul', 'stormsoul']);
    r.start();
    const toggles = r.at('genasi').modifiers.filter(m => manualLabel(m.predicate));
    assert.deepEqual(toggles.map(m => manualLabel(m.predicate)).sort(), ['Manifesting firesoul', 'Manifesting stormsoul']);
    r.d20(15); r.die(6, 3);
    const off = evs(r.do({ type: 'Attack', actorId: 'genasi', powerId: 'strike', targetIds: ['ogre'] }), 'DamageApplied').find(d => d.targetId === 'ogre')!;
    assert.equal(off.amount, 3, 'left alone, neither manifestation is assumed');
    r.state.combatants.genasi.actions.standard = 1;
    const storm = toggles.find(m => /stormsoul/.test(manualLabel(m.predicate) ?? ''))!;
    r.d20(15); r.die(6, 3);
    const on = evs(r.do({ type: 'Attack', actorId: 'genasi', powerId: 'strike', targetIds: ['ogre'], options: { manualOverrides: { [storm.id ?? storm.source]: 'on' } } }), 'DamageApplied').find(d => d.targetId === 'ogre')!;
    assert.equal(on.amount, 5);
    assert.ok(on.damageType.includes('lightning'), `stormsoul's +2 is lightning: ${on.damageType}`);
  });
});

// ── 11. a check the card prints no DC for ─────────────────────────────────

/** Prod card text for item 11, fields verbatim (2026-09-23). */
const SUDDEN_LEAP = {
  'Power Usage': 'Encounter', 'Action Type': 'Move Action', 'Attack Type': 'Melee 1', 'Power Type': 'Utility', Target: 'One creature',
  Effect: 'You make an Athletics check against a DC determined by the target\'s size: 15 (Medium or smaller), 20 (Large), 25 (Huge), or 30 (Gargantuan). If the check succeeds, you jump to another square adjacent to the target, without provoking an opportunity attack from it.',
};
const CONFUSING_BLATHER = 'You make a Bluff check opposed by each target\'s passive Insight check. If the check succeeds against a target, that target cannot make opportunity attacks against you until the end of your next turn.';
const ANTICIPATE_MANEUVER = 'You make an Insight check opposed by a Bluff check that the target makes as a free action. If your check succeeds, the target grants combat advantage to you until the end of your next turn.';
const BASTION_OF_WORDS = 'Make a Diplomacy check against each target\'s passive Insight. If the check succeeds against a target, the target cannot take actions during your turn until the end of your next turn.';
const SAVAGE_EFFORT = 'Until the end of the encounter, whenever you make an Athletics check or an Endurance check, you can roll twice and use either result.';
const GREAT_LEAP = 'You make an Athletics check to jump. You are considered to have a running start, and the distance of the jump isn\'t limited by your speed.';
const FURY_OF_GIBBETH = {
  'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', Keywords: 'Arcane, Fear, Force, Implement', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Intelligence +2 vs. Reflex',
  Hit: '3d10 + Intelligence modifier damage, and the target must succeed on an Acrobatics check that has a DC equal to 10 + your Charisma modifier + one-half your level or fall prone. At the start of its turn, the target must succeed on another Acrobatics check (DC as above) or fall prone again (save ends).',
  Miss: 'Half damage, and the target must make an Acrobatics check or fall prone.',
};

describe('0.8.317 E1 (11) — a pass/fail check with no printed DC is made against the moderate DC for the level', () => {
  const checkIn = (text: string): Extract<Effect, { kind: 'skillCheck' }> | undefined =>
    parseEffectText(text).effects.find(e => e.kind === 'skillCheck') as Extract<Effect, { kind: 'skillCheck' }> | undefined;

  it('the DC sources the cards print in words are read: a passive skill, an opposing check, a size table, an earlier line', () => {
    assert.deepEqual(checkIn(CONFUSING_BLATHER)?.opposedBy, { skill: 'Insight', passive: true });
    assert.deepEqual(checkIn(ANTICIPATE_MANEUVER)?.opposedBy, { skill: 'Bluff' });
    assert.deepEqual(checkIn(BASTION_OF_WORDS)?.opposedBy, { skill: 'Insight', passive: true });
    assert.deepEqual(checkIn(SUDDEN_LEAP.Effect)?.dcBySize, { tiny: 15, small: 15, medium: 15, large: 20, huge: 25, gargantuan: 30 });
    assert.equal(checkIn(SAVAGE_EFFORT), undefined, '"whenever you make an Athletics check" names what a standing benefit covers; no check is made');
    const fury = compile('Fury of Gibbeth', FURY_OF_GIBBETH, 5, 'Warlock');
    const hitCheck = fury.hit.find(e => e.kind === 'skillCheck') as Extract<Effect, { kind: 'skillCheck' }>;
    const missCheck = fury.miss.find(e => e.kind === 'skillCheck') as Extract<Effect, { kind: 'skillCheck' }>;
    assert.match(hitCheck.dcText ?? '', /^10 \+ your Charisma modifier \+ 2$/, 'one-half of level 5, resolved at compile');
    assert.equal(missCheck.dcText, hitCheck.dcText, 'the Miss line\'s check is the Hit line\'s, DC and all');
  });

  it('the card line is for a check the card acts on and names no DC for — none is invented for the others', () => {
    for (const text of [CONFUSING_BLATHER, ANTICIPATE_MANEUVER, BASTION_OF_WORDS, SUDDEN_LEAP.Effect, SAVAGE_EFFORT]) assert.deepEqual(unprintedSkillChecks([text]), [], text);
    assert.deepEqual(unprintedSkillChecks([FURY_OF_GIBBETH.Hit, FURY_OF_GIBBETH.Miss]), [], 'the Miss line takes the Hit line\'s DC');
    assert.deepEqual(unprintedSkillChecks([GREAT_LEAP]), [], 'a jump uses the check\'s result — there is no DC to print');
    assert.deepEqual(unprintedSkillChecks(['It can be climbed with an Athletics check (DC 20).']), []);
    assert.deepEqual(unprintedSkillChecks(['You can make an Intimidate check against an enemy\'s Will defense.']), []);
    // With the four spellings above read, no prod card is left in this shape; the fallback is for text that is.
    assert.deepEqual(unprintedSkillChecks(['You make an Athletics check. If the check succeeds, you gain 5 temporary hit points.']), ['Athletics']);
    assert.equal(moderateDc(5), 15);
    assert.equal(moderateDc(21), 26);
  });

  function checkTable(effect: Effect[], name: string, target?: Parameters<typeof monster>[1]): ReturnType<typeof runner> {
    const def: PowerDef = {
      id: 'check', name, action: 'move', usage: { kind: 'encounter' }, keywords: ['martial'], kind: 'utility',
      area: target ? { kind: 'melee', reach: 1 } : { kind: 'personal' }, targets: target ? { count: 'one', filter: 'enemy' } : { count: 'one', filter: 'self' },
      hit: [], miss: [], effect,
    };
    const r = runner(encounter({
      battlefield: arena(10, 8),
      combatants: [
        pc('rogue', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, level: 5, abilities: AB, maxHp: 40, powers: [def] }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 30, ...(target ?? {}) }),
      ],
    }));
    r.start();
    return r;
  }

  it('in the delve: a pass/fail check with no DC rolls against the moderate DC for the user\'s level, and the log says so', () => {
    const r = checkTable(parseEffectText('You make an Athletics check. If the check succeeds, you gain 5 temporary hit points.', { sourceLabel: 'Test Check' }).effects, 'Test Check');
    r.d20(12);
    const events = r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'check' });
    const check = evs(events, 'SkillChecked')[0];
    assert.ok(check, 'the check is made — it used to fail loud with no DC to read');
    assert.equal(check.dc, 15, 'the moderate DC at level 5');
    assert.equal(evs(events, 'NotAutomated').length, 0);
    assert.match(evs(events, 'Note').map(n => n.text).join(' | '), /moderate DC for level 5 is 15/);
  });

  it('in the delve: a jump is left to the table, in words that say why, and no DC is invented', () => {
    const r = checkTable(parseEffectText(GREAT_LEAP, { sourceLabel: 'Great Leap' }).effects, 'Great Leap');
    const events = r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'check' });
    assert.equal(evs(events, 'SkillChecked').length, 0);
    assert.match(evs(events, 'NotAutomated').map(n => n.text).join(' | '), /Athletics check — the card uses its result, which the delve does not model/);
  });

  it('in the delve: Sudden Leap reads its DC off the target\'s size', () => {
    const def = compile('Sudden Leap (Skill Power)', SUDDEN_LEAP, 6, 'Rogue');
    const r = checkTable(def.effect, 'Sudden Leap', { size: 'large' });
    r.d20(12);
    const check = evs(r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'check', targetIds: ['orc'] }), 'SkillChecked')[0];
    assert.ok(check);
    assert.equal(check.dc, 20, '20 (Large)');
  });

  it('a DC printed in words on the user\'s numbers is that number (Fury of Gibbeth)', () => {
    const r0 = parseEffectText('The target must succeed on an Acrobatics check that has a DC equal to 10 + your Charisma modifier + one-half your level or fall prone.', { sourceLabel: 'Fury of Gibbeth' });
    const sc = r0.effects.find(e => e.kind === 'skillCheck') as Extract<Effect, { kind: 'skillCheck' }>;
    assert.equal(sc.dcText, '10 + your Charisma modifier + one-half your level');
    const fury = {
      id: 'fury', name: 'Fury of Gibbeth', action: 'standard' as const, usage: { kind: 'encounter' as const }, keywords: ['arcane'], kind: 'utility' as const,
      area: { kind: 'ranged' as const, range: 10 }, targets: { count: 'one' as const, filter: 'enemy' as const }, hit: [], miss: [], effect: r0.effects,
    };
    const r = runner(encounter({
      battlefield: arena(12, 8),
      combatants: [
        pc('warlock', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 30, level: 6, abilities: { ...AB, cha: 18 }, maxHp: 40, powers: [fury] }),
        monster('orc', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 30 }),
      ],
    }));
    r.start();
    r.d20(10);
    const check = evs(r.do({ type: 'UsePower', actorId: 'warlock', powerId: 'fury', targetIds: ['orc'] }), 'SkillChecked')[0];
    assert.equal(check.dc, 10 + 4 + 3, '10 + Charisma modifier (4) + one-half level (3)');
  });
});

// ── 12. Versatile Expertise on prod ─────────────────────────────────────────

describe('0.8.317 E1 (12) — Versatile Expertise: every one of the 24 picks carries a bucket, and it stamps', () => {
  // Verbatim from prod /api/interpreter/entry-bundle/ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(<PICK>) on
  // 2026-09-23: each pick carries ONE statadd name, tiered +1 / +2 at 11 / +3 at 21. The FEAT rows themselves carry
  // only the two selects (by design), which is what the 0.8.305 note read as "no statadd buckets".
  const PICKS: Array<[string, string]> = [
    ['Axe', 'Axe group:attack'], ['Bow', 'Bow group:attack'], ['Orb', 'orb implement:attack'], ['Rod', 'rod implement:attack'],
    ['Mace', 'Mace group:attack'], ['Pick', 'Pick group:attack'], ['Tome', 'tome implement:attack'], ['Wand', 'wand implement:attack'],
    ['Flail', 'Flail group:attack'], ['Sling', 'sling group:attack'], ['Spear', 'Spear group:attack'], ['Staff', 'Staff group:attack'],
    ['Totem', 'totem implement:attack'], ['Hammer', 'Hammer group:attack'], ['Blowgun', 'Blowgun group:attack'], ['Garrote', 'Garrote group:attack'],
    ['Polearm', 'Polearm group:attack'], ['Unarmed', 'Unarmed group:attack'], ['Crossbow', 'crossbow group:attack'],
    ['Instrument', 'instrument implement:attack'], ['Ki Focuses', 'ki focuses implement:attack'], ['Heavy Blade', 'Heavy Blade group:attack'],
    ['Holy Symbol', 'holy symbol implement:attack'], ['Light Blade', 'Light Blade group:attack'],
  ];
  it('each bucket stamps one rider scoped to what the pick names, paying a matching wield and not another', () => {
    for (const [pick, bucket] of PICKS) {
      const implementPick = /implement:/.test(bucket);
      const scope = bucket.replace(/\s+(?:group|implement):attack$/i, '').toLowerCase().replace(/^ki focuses$/, 'ki focus');
      const wield = implementPick
        ? { groups: [], name: `${scope} of testing`, handsRequired: null, properties: [], implementTypes: [scope], isImplement: true, weaponCategory: null }
        : { groups: [scope], name: `${scope} of testing`, handsRequired: 'One-Handed', properties: [], implementTypes: [], isImplement: false, weaponCategory: null };
      const riders = exportAttackRiders(new Map([[bucket, [{ value: 1, type: 'feat' as const, source: `Versatile Expertise (${pick}) (Feat)`, conditional: null }]]]),
        implementPick ? null : wield, implementPick ? wield : null);
      assert.equal(riders.length, 1, `${pick}: one rider`);
      const ctx = { keywords: [implementPick ? 'implement' : 'weapon'], attackType: 'melee', usage: 'at-will', className: 'x', name: 'p', defense: 'ac', hitLine: '' };
      assert.equal(riderApplies(riders[0], { ...ctx, ...(implementPick ? { implementTypes: [scope] } : { weaponGroups: [scope] }) }), true, `${pick}: pays the matching wield`);
      assert.equal(riderApplies(riders[0], { ...ctx, ...(implementPick ? { implementTypes: ['something else'] } : { weaponGroups: ['something else'] }) }), false, `${pick}: not another`);
    }
  });
});

// ── 1. the seat places its own area response ───────────────────────────────

describe('0.8.317 E1 (1) — a seat that answers a reaction window with an area power places the area itself', () => {
  /** Thunder Riposte's shape (Swordmage 23): "Trigger: An adjacent creature hits you with an attack", close blast. */
  function riposteDef(area: PowerDef['area']): PowerDef {
    const base: PowerDef = {
      id: 'riposte', name: 'Thunder Riposte', action: 'immediateReaction', usage: { kind: 'encounter' }, keywords: ['arcane', 'thunder'], kind: 'attack',
      area, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: 30, kind: area.kind === 'areaBurst' ? 'area' : 'close' }, hit: [{ kind: 'damage', damage: { dice: '10', type: ['thunder'] } }], miss: [], effect: [],
    };
    return { ...base, trigger: { when: 'hit', who: 'enemy', actionCost: 'immediateReaction', auto: false, label: 'Thunder Riposte', feature: 'riposte', then: { power: base } } };
  }
  function riposteTable(area: PowerDef['area']): ReturnType<typeof runner> {
    const r = runner(encounter({
      battlefield: arena(14, 12), options: { autoPlayerReactions: false, reactionWindowMs: 0 },
      combatants: [
        pc('sword', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 1, level: 23, abilities: AB, maxHp: 200, powers: [riposteDef(area), mba(10)] }),
        // The brute hits; two more enemies stand where only SOME placements reach them.
        monster('brute', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 30, maxHp: 90, powers: [monsterAttack('Slam', 30, 'ac', '1d4', { basic: 'melee' })] }),
        monster('north', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 2, maxHp: 90 }),
        monster('east', { pos: { x: 8, y: 7, elev: 0 }, initiativeBonus: 2, maxHp: 90 }),
      ],
    }));
    r.start();
    return r;
  }

  it('a close blast: React opens a placement window, the brute\'s attack waits, and the seat\'s anchor is where it falls', () => {
    const r = riposteTable({ kind: 'closeBlast', size: 2 });
    assert.equal(r.turn(), 'brute');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['sword'] });
    const window = r.state.pendingDecisions.find(d => d.kind === 'reaction') as unknown as { id: string; forId: string; options: Array<{ powerId: string }> };
    assert.ok(window, 'the seat is offered its reaction');
    r.d20(15);
    r.do({ type: 'React', actorId: window.forId, decisionId: window.id, powerId: window.options[0].powerId });
    const anchor = r.state.pendingDecisions.find(d => d.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;
    assert.ok(anchor, 'the seat is asked where the blast falls');
    assert.ok(anchor.pendingUse, 'it holds the use');
    assert.ok(anchor.options.length >= 2);
    assert.ok(anchor.options[0].enemies >= anchor.options[anchor.options.length - 1].enemies, 'the engine\'s own pick first');
    // A placement that catches the brute alone.
    const lone = anchor.options.find(o => o.enemies === 1);
    assert.ok(lone, `a one-enemy placement exists: ${JSON.stringify(anchor.options)}`);
    const events = r.do({ type: 'ChooseAreaAnchor', actorId: anchor.forId, decisionId: anchor.id, cell: lone!.cell });
    const hurt = new Set(evs(events, 'DamageApplied').filter(d => d.sourceId === 'sword').map(d => d.targetId));
    assert.equal(hurt.size, 1, `only the enemy that placement covers: ${[...hurt].join(',')}`);
  });

  it('the default (a timeout, the host, an automatic seat) is the placement the engine took before', () => {
    const r = riposteTable({ kind: 'closeBlast', size: 2 });
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['sword'] });
    const window = r.state.pendingDecisions.find(d => d.kind === 'reaction') as unknown as { id: string; forId: string; options: Array<{ powerId: string }> };
    r.d20(15);
    r.do({ type: 'React', actorId: window.forId, decisionId: window.id, powerId: window.options[0].powerId });
    const anchor = r.state.pendingDecisions.find(d => d.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;
    const events = r.do({ type: 'ResolveDecision', actorId: anchor.forId, decisionId: anchor.id, choice: 'default' });
    const hurt = new Set(evs(events, 'DamageApplied').filter(d => d.sourceId === 'sword').map(d => d.targetId));
    assert.equal(hurt.size, anchor.options[0].enemies, 'the best placement');
  });

  it('an area burst is centred where the seat says, within its range', () => {
    const r = riposteTable({ kind: 'areaBurst', size: 1, within: 10 });
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['sword'] });
    const window = r.state.pendingDecisions.find(d => d.kind === 'reaction') as unknown as { id: string; forId: string; options: Array<{ powerId: string }> };
    r.d20(15);
    r.do({ type: 'React', actorId: window.forId, decisionId: window.id, powerId: window.options[0].powerId });
    const anchor = r.state.pendingDecisions.find(d => d.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;
    assert.ok(anchor, 'the seat is asked where the burst is centred');
    assert.deepEqual(anchor.options[0].cell, { x: 7, y: 6 }, 'the engine\'s own pick: the creature it was aimed at');
    const bad = r.tryDo({ type: 'ChooseAreaAnchor', actorId: anchor.forId, decisionId: anchor.id, cell: { x: 1, y: 1 } });
    assert.equal(bad.legality.legal, false);
    assert.match(bad.legality.reasons.join(' '), /burst cannot be centred there/);
    const east = anchor.options.find(o => o.cell.x === 9 && o.cell.y === 8);
    assert.ok(east, 'a centre past the east orc, catching it alone');
    const events = r.do({ type: 'ChooseAreaAnchor', actorId: anchor.forId, decisionId: anchor.id, cell: east!.cell });
    assert.deepEqual([...new Set(evs(events, 'DamageApplied').filter(d => d.sourceId === 'sword').map(d => d.targetId))], ['east']);
  });

  it('with automatic reactions nothing is asked — the engine places it as before', () => {
    const r = runner(encounter({
      battlefield: arena(14, 12), options: { autoPlayerReactions: true, reactionWindowMs: 0 },
      combatants: [
        pc('sword', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 1, level: 23, abilities: AB, maxHp: 200, powers: [riposteDef({ kind: 'closeBlast', size: 2 }), mba(10)] }),
        monster('brute', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 30, maxHp: 90, powers: [monsterAttack('Slam', 30, 'ac', '1d4', { basic: 'melee' })] }),
      ],
    }));
    r.start();
    r.d20(15, 15);
    r.do({ type: 'Attack', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['sword'] });
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'areaAnchor').length, 0);
  });
});

describe('0.8.317 E1 (4) — Battle Chant\'s +2 is against the chosen enemy only', () => {
  it('the seat chooses the enemy; the bonus counts against it and not against another', () => {
    const def = compile('Battle Chant', BATTLE_CHANT, 12, 'War Chanter');
    assert.deepEqual(def.notAutomated, []);
    const r = runner(encounter({
      battlefield: arena(14, 14), options: { autoPlayerReactions: false, reactionWindowMs: 0 },
      combatants: [
        pc('chanter', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 12, abilities: AB, maxHp: 60, powers: [def, mba(10)] }),
        pc('ally', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 20, level: 12, abilities: AB, maxHp: 60, powers: [mba(10)] }),
        monster('orcA', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
        monster('orcB', { pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'chanter', powerId: def.id });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget') as unknown as { id: string; forId: string; candidates: string[] };
    assert.ok(d, 'the seat is asked which enemy');
    assert.deepEqual([...d.candidates].sort(), ['orcA', 'orcB']);
    r.do({ type: 'ChooseTarget', actorId: d.forId, decisionId: d.id, targetId: 'orcB' });
    r.untilTurn('ally');
    const bonus = (events: Events): number => evs(events, 'AttackResolved')[0].terms.filter(t => t.label === 'Battle Chant').reduce((s, t) => s + t.value, 0);
    r.d20(10);
    assert.equal(bonus(r.do({ type: 'Attack', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orcB'] })), 2, 'against the chosen enemy');
    r.state.combatants.ally.actions.standard = 1;
    r.d20(10);
    assert.equal(bonus(r.do({ type: 'Attack', actorId: 'ally', powerId: r.at('ally').powers[0].def.id, targetIds: ['orcA'] })), 0, 'not against the other one');
  });
});
