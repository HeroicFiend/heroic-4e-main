/**
 * 0.8.318 — the review of 0.8.317 round 2 (lanes E1 and E2 as merged on main). A reviewer read the two fix rounds and
 * the merge, compiled the corpus before and after, and probed the engine; each block below is one of its findings,
 * numbered as the review numbered them, with the reviewer's probe as the scenario. Where a card cannot be read
 * correctly the answer is to leave it to the table (noted), never to fire a wrong effect.
 *
 * Card text is quoted from prod (https://heroic4e.com/api/entries/<id>, fields verbatim) on 2026-09-24.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.318-review-fixes.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, monsterAttack, pc, power, runner, type Effect, type PowerDef, type TriggerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { scriptedRng } from '../../src/combat/rng.js';
import { areaPlacementOptions, planTargets } from '../../src/combat/engine/attack.js';
import { monsterPlaybook, nextCommand } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { AbilityKey, Combatant, EncounterEvent } from '../../src/combat/types.js';
import type { Monster, MonsterPower } from '../../src/monsterTypes.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 16, int: 18, wis: 16, cha: 14 };

/** One prod card, fields verbatim, through the compiler the seat uses at Start. */
function compile(name: string, fields: Record<string, string>, level: number, className: string): PowerDef & { notAutomated?: string[] } {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level,
    target: fields.Target ?? fields.Targets ?? fields['Primary Target'] ?? null,
    attackLine: fields.Attack ?? fields['Primary Attack'] ?? null, hitLine: fields.Hit ?? null, missLine: fields.Miss ?? null,
    effectLine: fields.Effect ?? null, triggerLine: fields.Trigger ?? null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: (fields.Attack ?? fields['Primary Attack']) ? 6 : null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  const out = compilePcPower(input, { level, abilities: AB, className } as never) as { def: PowerDef; notAutomated?: string[] };
  return { ...out.def, notAutomated: out.notAutomated ?? out.def.notAutomated ?? [] };
}

const grants = (list: readonly Effect[]): Array<Extract<Effect, { kind: 'grantTrigger' }>> =>
  list.filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');
const firedCount = (events: EncounterEvent[], label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;

// ── 1. "on its (next) turn" riders are the target's own move on its own turn ─────────────────────────────────────

describe('review 1 — a rider printed "on its next turn" answers the target\'s own move on its turn, never an ally\'s push', () => {
  /** A hit rider carrying the sentence, and an ally who pushes. */
  const rider = (name: string, sentence: string): PowerDef => {
    const parsed = parseEffectText(sentence, { actorName: 'hero', abilities: AB, level: 13, sourceLabel: name } as never);
    return power({
      id: 'pw-rider', name, area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 30, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1', type: [] } }, ...parsed.effects],
    });
  };
  const shove = power({
    id: 'pw-shove', name: 'Shove', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'fort', bonus: 30, kind: 'melee' }, hit: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
  });
  const table = (r: PowerDef) => runner(encounter({ battlefield: arena(16, 16), combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [r] }),
    pc('ally', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 15, powers: [shove] }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
  ] }));

  const ON_ITS_TURN: Array<[string, string]> = [
    // Prod: Thunder Tether (Psion Attack 13), Hit.
    ['Thunder Tether', 'If the target moves on its next turn, it takes thunder damage equal to your Wisdom modifier.'],
    // Prod: Telekinetic Anchor (Psion Attack 1), Effect — the trailing word order.
    ['Telekinetic Anchor', 'Each target takes 5 force damage the first time it moves on its next turn.'],
    // Prod: Mischief Spirits, Hit.
    ['Mischief Spirits', 'If the target moves on its next turn, it falls prone at the end of that turn.'],
    // Prod: Crackling Burst, Hit.
    ['Crackling Burst', 'If the target moves during its next turn, it takes lightning damage equal to your Intelligence modifier.'],
  ];
  for (const [name, sentence] of ON_ITS_TURN) {
    it(`${name}: compiled with the target's own turn`, () => {
      const g = grants(rider(name, sentence).hit);
      assert.equal(g.length, 1, 'one granted trigger');
      assert.equal(g[0].trigger.when, 'moved');
      assert.equal(g[0].trigger.filter?.subjectTurn, true);
    });

    it(`${name}: an ally's push on the ally's turn does not set it off; the target's own shift on its turn does`, () => {
      const r = table(rider(name, sentence));
      r.start();
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rider', targetIds: ['orc'] });
      r.endTurn();
      assert.equal(r.turn(), 'ally');
      r.d20(15);
      const push = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-shove', targetIds: ['orc'] });
      assert.equal(evs(push, 'ForcedMoved').length, 1, 'the orc was pushed');
      assert.equal(firedCount(push, name), 0, 'the push on the ally\'s turn is not the target moving on ITS turn');
      r.untilTurn('orc');
      const at = r.at('orc').pos;
      const own = r.do({ type: 'Move', actorId: 'orc', path: [{ x: at.x + 1, y: at.y }], mode: 'shift' });
      assert.equal(firedCount(own, name), 1, 'its own move on its own turn');
    });
  }

  it('"before the end of its next turn" is a window only: the push inside it still counts (RC: forced movement is movement)', () => {
    // Prod: Glyph of Imprisonment (Invoker Attack 3), Hit.
    const r = table(rider('Glyph of Imprisonment', 'If the target moves before the end of its next turn, the target takes 5 radiant damage.'));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rider', targetIds: ['orc'] });
    r.endTurn();
    r.d20(15);
    const push = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-shove', targetIds: ['orc'] });
    assert.equal(firedCount(push, 'Glyph of Imprisonment'), 1);
  });
});

// ── 2. Alter Spell Power helps the ally; it never hurts it ─────────────────────────────────────────────────────────

describe('review 2 — Alter Spell Power: the extra damage rides the ally\'s attack, and the ally is never damaged', () => {
  /** Prod: Alter Spell Power (Spell Commander Utility 12), e5b8651e-8cfa-4adb-a6b4-9dc03212808b. */
  const ALTER_SPELL_POWER = {
    Effect: 'Choose one of the following damage types: cold, fire, force, lightning, or thunder. The triggering attack\'s damage is changed to that type of damage, and the attack deals extra damage equal to your Intelligence modifier.',
    Target: 'The triggering ally\'s implement or weapon', Trigger: 'An ally adjacent to you makes an attack', Keywords: 'Arcane',
    'Power Type': 'Utility', 'Action Type': 'Free Action', 'Attack Type': 'Melee touch', 'Power Usage': 'Encounter',
  };

  it('compiles to the ally\'s attack with no damage packet: the extra damage is stated for the table', () => {
    const def = compile('Alter Spell Power', ALTER_SPELL_POWER, 12, 'Spell Commander');
    assert.equal(def.trigger?.when, 'attackMade');
    assert.equal(def.trigger?.who, 'ally');
    assert.ok(!(def.trigger?.then.effects ?? []).some(e => e.kind === 'damage'), 'no damage packet on the response');
    assert.ok(!def.effect.some(e => e.kind === 'damage'), 'none on the card either');
    assert.match(def.trigger?.then.text ?? '', /the attack deals extra damage equal to your Intelligence modifier — it rides the ally's own attack/);
    assert.ok((def.notAutomated ?? []).some(n => /the attack deals extra damage equal to your Intelligence modifier/.test(n)));
  });

  it('an adjacent ally\'s attack: the card answers in words and the ally loses nothing', () => {
    const def = compile('Alter Spell Power', ALTER_SPELL_POWER, 12, 'Spell Commander');
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [mba(30, '1d8+4', { id: 'pw-mba' })] }),
      pc('sc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 15, maxHp: 60, powers: [def, mba(5)] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(firedCount(events, 'Alter Spell Power'), 1, 'the seat still gets the card at the moment');
    assert.equal(evs(events, 'DamageApplied').filter(e => e.targetId === 'ally').length, 0, 'nothing lands on the ally');
    assert.equal(r.at('ally').hp, 60);
    assert.ok(evs(events, 'NotAutomated').some(e => /Alter Spell Power: the attack deals extra damage/.test(e.text)));
  });
});

// ── 3. a monster's triggered power reads its own name in another creature's subject phrase ───────────────────────

/** A synthetic monster with the given triggered powers (the compile tests' shape). */
function monsterWith(name: string, powers: Array<Partial<MonsterPower> & { name: string }>): Monster {
  return {
    id: 'test', name, level: 5, role: 'soldier', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 60, bloodiedValue: 30, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({ id: `p${i + 1}`, actionType: 'triggered', usage: 'at-will', keywords: [], sortOrder: i, ...p })) as MonsterPower[],
    traits: [],
  } as Monster;
}
const triggerOf = (m: Monster, power: string): TriggerDef | undefined => compileMonster(m).powers.find(p => p.name === power)?.trigger;

describe('review 3 — a monster\'s trigger head reads its own name; what it cannot read is not automated', () => {
  it('Goblin Beast Marshal and Bramblewood Treant read their "moves" heads with the printed range', () => {
    // Prod (MM3 statblocks): "Trigger: An enemy within 5 squares of the goblin moves." / "… of the treant moves."
    assert.deepEqual(parseTriggerText('An enemy within 5 squares of the goblin moves.', undefined, 'Goblin Beast Marshal'), { when: 'moved', who: 'enemy', filter: { range: 5 } });
    assert.deepEqual(parseTriggerText('An enemy within 2 squares of the treant moves.', undefined, 'Bramblewood Treant'), { when: 'moved', who: 'enemy', filter: { range: 2 } });
    // 0.8.318 (round 4): both powers are immediate INTERRUPTS, and the engine asks an interrupt only before a shift — a
    // walk's `moved` is answered after it, where no interrupt can pay. Not automated (with the reason), not a trigger
    // that never fires.
    const goblin = compileMonster(monsterWith('Goblin Beast Marshal', [{ name: 'Block the Escape', triggerResponse: 'interrupt', usage: 'recharge',
      triggerCondition: 'An enemy within 5 squares of the goblin moves.', effect: 'The goblin shifts 1 square.' }])).powers.find(p => p.name === 'Block the Escape');
    // 0.8.348 (D-SIGHT): a walk now has its interrupt pass before the first step (`walkInterrupts`), so it answers.
    assert.deepEqual([goblin?.trigger?.when, goblin?.trigger?.filter], ['moved', { range: 5 }]);
  });

  it('"attacks an ally of the zealot" keeps its range; the fell skeleton keeps its adjacency and exclusion', () => {
    const zealot = triggerOf(monsterWith('Daggerburg Zealot', [{ name: 'Daggerburg Zealotry', triggerResponse: 'reaction', usage: 'encounter',
      triggerCondition: 'An enemy within 5 squares of the zealot attacks an ally of the zealot.', effect: 'The zealot shifts 1 square.' }]), 'Daggerburg Zealotry');
    assert.equal(zealot?.when, 'allyAttacked');
    assert.deepEqual(zealot?.filter, { range: 5, byEnemy: true });
    const skeleton = triggerOf(monsterWith('Karkothi Fell Skeleton', [{ name: 'Fell Vengeance', triggerResponse: 'reaction',
      triggerCondition: 'An enemy adjacent to the fell skeleton attacks an ally of the skeleton and does not include the skeleton as a target.',
      effect: 'The fell skeleton shifts 1 square.' }]), 'Fell Vengeance');
    assert.deepEqual(skeleton?.filter, { adjacent: true, byEnemy: true, onlyIfNotIncludingMe: true });
  });

  it('a head the reader cannot take whole compiles with no trigger (it fired on every attack on every ally before)', () => {
    const ghoul = compileMonster(monsterWith('Abyssal Ghoul Pack Leader', [{ name: 'Offensive Shift', triggerResponse: 'reaction', usage: 'recharge',
      triggerCondition: 'when an enemy moves within 2 squares of the abyssal ghoul and attacks an ally of the abyssal ghoul', effect: 'The abyssal ghoul shifts 1 square.' }]));
    assert.equal(ghoul.powers.find(p => p.name === 'Offensive Shift')?.trigger, undefined);
    assert.match((ghoul.powers.find(p => p.name === 'Offensive Shift')?.notAutomated ?? []).join(' '), /trigger not understood/);
    // Coverage batch 3b (sub-step 2): the ally's adjacency reads now — the ally's own position rides `rangeTo: 'ally'`.
    assert.deepEqual(parseTriggerText('When an enemy marked by you attacks an ally adjacent to you'),
      { when: 'allyAttacked', who: 'ally', filter: { onlyIfMarkedByMe: true, range: 1, rangeTo: 'ally', byEnemy: true } }, 'Devoted Protector: the ally\'s adjacency is read');
    // The bare head keeps its plain reading.
    assert.deepEqual(parseTriggerText('A creature attacks an ally'), { when: 'allyAttacked', who: 'ally' });
  });

  it('a passive "is hit" head is still the monster being hit (the name is not read as the attacker)', () => {
    const t = triggerOf(monsterWith('Mud Lasher', [{ name: 'Amorphous Body', triggerResponse: 'reaction', usage: 'encounter',
      triggerCondition: 'The mud lasher is hit by a melee attack.', effect: 'The mud lasher shifts up to 3 squares.' }]), 'Amorphous Body');
    assert.equal(t?.when, 'hit');
    assert.equal(t?.who, 'enemy');
  });

  it('the zealot answers an attack on its ally within 5 squares, and not one across the room', () => {
    const zealotSetup = (pos: { x: number; y: number }) => monsterSetupFrom(monsterWith('Daggerburg Zealot', [{ name: 'Daggerburg Zealotry', triggerResponse: 'reaction', usage: 'encounter',
      triggerCondition: 'An enemy within 5 squares of the zealot attacks an ally of the zealot.', effect: 'The zealot shifts 1 square.' }]),
    { id: 'zealot', pos: { ...pos, elev: 0 }, alerted: true });
    for (const [pos, expected] of [[{ x: 2, y: 2 }, 0], [{ x: 14, y: 8 }, 1]] as const) {
      const r = runner(encounter({ battlefield: arena(24, 16), combatants: [
        pc('hero', { pos: { x: 17, y: 10, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [mba(30, '1d8+4', { id: 'pw-mba' })] }),
        { ...zealotSetup(pos), initiativeBonus: 5 } as never,
        monster('orc', { pos: { x: 18, y: 10, elev: 0 }, initiativeBonus: 4, maxHp: 200 }),
      ] }));
      r.start();
      r.d20(15, 15, 15);
      const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
      assert.equal(firedCount(events, 'Daggerburg Zealotry'), expected, `zealot at ${JSON.stringify(pos)}`);
    }
  });
});

// ── 4. the whole-attack interrupt pass re-measures the swings it may have moved ──────────────────────────────────

describe('review 4 — an interrupt before the first roll that slides the attacker away loses the swing it no longer reaches', () => {
  const rebuke = (then: TriggerDef['then']): TriggerDef => ({
    when: 'enemyAttacksOther', who: 'enemy', filter: { onlyIfNotIncludingMe: true }, actionCost: 'immediateInterrupt', label: 'Rebuke (probe)', then,
  } as TriggerDef);
  const table = (t: TriggerDef) => {
    const r = runner(encounter({ battlefield: arena(20, 12), combatants: [
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [monsterAttack('Axe', 30, 'ac', '1d8+3', { basic: 'melee' })] }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
      pc('warden', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 4, maxHp: 60 }),
    ] }));
    r.state.combatants.warden.passives.triggers.push(t);
    r.start();
    return r;
  };

  it('pushed 3 squares away, the reach-1 axe is lost (it hit from 3 squares before)', () => {
    const r = table(rebuke({ effects: [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'triggering' } as Effect] }));
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    assert.equal(firedCount(events, 'Rebuke (probe)'), 1);
    assert.equal(evs(events, 'ForcedMoved').length, 1, 'the orc was pushed');
    assert.equal(evs(events, 'AttackLost').length, 1, 'the swing is lost');
    assert.equal(evs(events, 'DamageApplied').filter(e => e.targetId === 'ally').length, 0);
  });

  it('a responder that moves nobody leaves the swing as it was', () => {
    const r = table(rebuke({ effects: [{ kind: 'heal', tempHp: 3, who: 'self' } as Effect] }));
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    assert.equal(firedCount(events, 'Rebuke (probe)'), 1);
    assert.equal(evs(events, 'AttackLost').length, 0);
    assert.equal(evs(events, 'DamageApplied').filter(e => e.targetId === 'ally').length, 1);
  });
});

// ── 5. the hero bot does not pay a belt potion's second minor out of the standard it means to attack with ──────────

describe('review 5 — a belt potion is not drawn and drunk with the standard while an attack is still to come', () => {
  const playbookFor = (c: Combatant) => ({ playbook: c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role) });
  const table = (hp: number) => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, role: 'striker', maxHp: 40, hp, surges: 6, powers: [mba(12, '1d8+4', { id: 'pw-mba' })],
        consumables: [{ id: 'pot', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1 }] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    r.at('hero').actions.move = 0; // it has already moved this turn
    return r;
  };

  it('bloodied (not dire), move gone: it attacks rather than spend the standard on the draw and drink', () => {
    const r = table(16);
    const next = nextCommand(r.state, 'hero', mulberry32(3), playbookFor(r.at('hero')));
    assert.ok(next);
    assert.notEqual(next!.command.type, 'DrinkPotion', `the standard went on the potion: ${next!.rationale}`);
  });

  it('dire (a quarter of its hit points), the potion is worth the standard', () => {
    const r = table(8);
    const next = nextCommand(r.state, 'hero', mulberry32(3), playbookFor(r.at('hero')));
    assert.equal(next?.command.type, 'DrinkPotion');
  });

  it('with the move still there, the draw and the drink fit beside the attack, and it drinks first', () => {
    const r = table(16);
    r.at('hero').actions.move = 1;
    const next = nextCommand(r.state, 'hero', mulberry32(3), playbookFor(r.at('hero')));
    assert.equal(next?.command.type, 'DrinkPotion');
    assert.equal((next?.command as { draw?: boolean }).draw, true);
  });
});

// ── 6. "the first time … during a turn" starts over on a resumed (delayed) turn ──────────────────────────────────

describe('review 6 — `oncePerAnyTurn` receipts clear when a delayed turn resumes, and when the turn it stepped in front of resumes', () => {
  it('fires once on the delayer\'s resumed turn and again on the next creature\'s resumed turn', () => {
    const watch: TriggerDef = { when: 'takesDamage', who: 'self', filter: { oncePerAnyTurn: true }, actionCost: 'none', auto: true,
      label: 'AnyTurn', then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' } as Effect] } } as TriggerDef;
    const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
      pc('O', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 200 }),
      monster('M', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [monsterAttack('Slam', 30, 'ac', '3', { basic: 'melee' })] }),
      monster('X', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, powers: [monsterAttack('Claw', 30, 'ac', '3', { basic: 'melee' })] }),
    ] }));
    r.state.combatants.O.passives.triggers.push(watch);
    r.start();
    r.do({ type: 'Delay', actorId: 'O' });
    r.d20(15);
    assert.equal(firedCount(r.do({ type: 'Attack', actorId: 'M', powerId: r.at('M').powers[0].def.id, targetIds: ['O'] }), 'AnyTurn'), 1, 'M\'s turn');
    r.endTurn();
    assert.equal(r.turn(), 'X');
    r.do({ type: 'ResumeDelayed', actorId: 'O' });
    assert.equal(r.turn(), 'O');
    assert.equal(firedCount(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'O', effect: { kind: 'damage', damage: { dice: '2', type: [] } } as Effect }), 'AnyTurn'), 1, 'O\'s resumed turn');
    r.endTurn();
    assert.equal(r.turn(), 'X');
    r.d20(15);
    assert.equal(firedCount(r.do({ type: 'Attack', actorId: 'X', powerId: r.at('X').powers[0].def.id, targetIds: ['O'] }), 'AnyTurn'), 1, 'X\'s resumed turn is a turn too');
  });
});

// ── 7. the minors ──────────────────────────────────────────────────────────────────────────────────────────────────

describe('review 7 — Relentless Hound keeps "willingly"; "each of ITS turns"; area-burst options; (the seat gate is in tests/unit)', () => {
  it('Relentless Hound Technique: "willingly leaves" keeps its adverb', () => {
    // Prod: Relentless Hound Technique (Monk Attack 9), 96312227-a173-4eec-a042-d0d85709ccd9.
    const def = compile('Relentless Hound Technique', {
      Hit: '2d10 + Dexterity modifier damage.', Miss: 'Half damage.',
      Effect: 'Until the end of your next turn, when the target willingly leaves a square adjacent to you, you can shift 1 square as a free action. You can use the Relentless Hound Attack power once before the end of the encounter.',
      Target: 'One creature', Keywords: 'Implement, Psionic', 'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Melee touch',
      'Power Usage': 'Daily', 'Primary Attack': 'Dexterity vs. Reflex',
    }, 9, 'Monk');
    const g = grants(def.effect).find(x => x.trigger.when === 'enemyLeavesAdjacent');
    assert.ok(g, 'the granted trigger');
    assert.equal(g!.trigger.filter?.willingOnly, true);
    assert.equal(g!.trigger.filter?.onlySubject, 'target');
  });

  it('Inverted Emotions: "the first time on each of its turns that IT hits" is the target\'s, so it is noted — not the ardent\'s own hits', () => {
    // Prod: Inverted Emotions (Ardent Attack 25), a043436c-84fd-4708-a4c0-3cbaf9294563.
    const def = compile('Inverted Emotions', {
      Hit: '4[W] + Charisma modifier damage.', Miss: 'Half damage.', Attack: 'Charisma vs. AC',
      Effect: 'The target is affected by inverted emotions (save ends). While the target is affected by inverted emotions, the first time on each of its turns that it hits with a melee or a ranged attack, one enemy you choose adjacent to it takes 10 psychic damage. When the target misses with an attack, it grants combat advantage until the end of your next turn.',
      Target: 'One creature', Keywords: 'Psionic, Psychic, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Daily',
    }, 25, 'Ardent');
    assert.ok(!grants(def.effect).some(g => g.trigger.when === 'hit'), 'no trigger on the ardent\'s own hits');
    assert.ok((def.notAutomated ?? []).some(n => /the first time on each of its turns that it hits/.test(n)));
  });

  it('a head about another creature "on each of its turns" is judged on that creature\'s turn', () => {
    const out = parseEffectText('Until the end of the encounter, the first time on each of its turns that an enemy hits you, you gain 5 temporary hit points.', { sourceLabel: 'Probe' } as never);
    const g = grants(out.effects)[0];
    assert.ok(g, JSON.stringify(out));
    assert.equal(g.trigger.when, 'hit');
    assert.equal(g.trigger.who, 'enemy');
    assert.equal(g.trigger.filter?.subjectTurn, true);
    assert.equal(g.trigger.filter?.oncePerAnyTurn, true);
  });

  it('an area burst\'s placement options leave out a square the use would refuse for its height', () => {
    const ball = power({ id: 'pw-ball', name: 'Ball', area: { kind: 'areaBurst', size: 1, within: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 5, kind: 'area' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('mage', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [ball] }),
      pc('flyer', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1 }),
      pc('walker', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.state.combatants.flyer.altitude = 5;
    const ctx = new Ctx(r.state, scriptedRng(3), 9101);
    const options = areaPlacementOptions(ctx, r.at('mage'), ball, 'flyer');
    assert.ok(options.length > 0, 'the walker can still be caught');
    assert.ok(!options.some(o => o.cell.x === 4 && o.cell.y === 4), 'the flyer\'s square, 5 up, is beyond the burst\'s 3');
    for (const o of options) {
      const plan = planTargets(ctx, r.at('mage'), ball, { free: true, origin: o.cell, cells: [o.cell], targetIds: ['flyer'] });
      assert.equal(plan.reasons.some(x => /height counts/.test(x)), false, `offered ${JSON.stringify(o.cell)} and refused it for its height`);
    }
  });
});
