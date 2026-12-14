/**
 * Update 2 — Track G, batch 1: the owner's own attack, qualified.
 *
 * 0.8.354 stopped 238 trigger heads from being read as "an enemy attacks you" (they said "trigger not understood"
 * from then on). This batch reads the ones whose event the engine already has, with the reader "you hit …" uses for
 * the victim and the instrument:
 *   the hit that DEALT DAMAGE   "when you damage an enemy with a melee attack", "whenever you deal damage to a bloodied
 *                               enemy with an attack", "your attack damages an enemy"  → `hit` + `dealtDamage`
 *   the DIE                     "if you roll a natural 20 on an attack roll", "you roll a natural 20 when making a
 *                               melee attack"                                          → `afterAttack` + `naturalAtLeast`
 *   the MISS behind "if/after"  "if you miss your quarry with an attack"               → `missed` + its filters
 *   the owner's FORCED MOVE     "when you pull, push, or slide an enemy with an attack" → `forcedMoved` by the owner
 * Sentences are from the trigger census of the live compendium (catchall census, 2026-11-11).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/u2-track-g1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { Command, Effect } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const read = (head: string) => parseTriggerText(head, 'you');

describe('Track G1 — the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['when you damage an enemy with a melee attack', { when: 'hit', who: 'self', filter: { attackKind: ['melee'], dealtDamage: true } }],
    ['when you damage an enemy with a ranged or area attack', { when: 'hit', who: 'self', filter: { attackKind: ['ranged', 'area'], dealtDamage: true } }],
    ['when you damage an enemy with an attack', { when: 'hit', who: 'self', filter: { dealtDamage: true } }],
    ['when you damage a creature with a weapon attack using this weapon', { when: 'hit', who: 'self', filter: { weaponOnly: true, weaponName: ['$this'], dealtDamage: true } }],
    ['when you deal damage with a weapon attack using this weapon', { when: 'hit', who: 'self', filter: { weaponOnly: true, weaponName: ['$this'], dealtDamage: true } }],
    ['when you deal damage with a melee attack against an adjacent enemy', { when: 'hit', who: 'self', filter: { attackKind: ['melee'], adjacent: true, dealtDamage: true } }],
    ['whenever you deal damage with an attack', { when: 'hit', who: 'self', filter: { dealtDamage: true } }],
    ['whenever you deal damage to a bloodied enemy with an attack', { when: 'hit', who: 'self', filter: { otherIs: { kind: 'target.isBloodied' }, dealtDamage: true } }],
    ['your attack damages an enemy', { when: 'hit', who: 'self', filter: { dealtDamage: true } }],
    ['if you roll a natural 20 on an attack roll', { when: 'afterAttack', who: 'self', filter: { naturalAtLeast: 20 } }],
    ['you roll a natural 20 when making a melee attack', { when: 'afterAttack', who: 'self', filter: { attackKind: ['melee'], naturalAtLeast: 20 } }],
    ['when you roll a natural 20 on an attack roll for an arcane power', { when: 'afterAttack', who: 'self', filter: { keyword: ['arcane'], naturalAtLeast: 20 } }],
    ['whenever you roll a natural 19 or 20 for an attack roll using a weapon', { when: 'afterAttack', who: 'self', filter: { weaponOnly: true, naturalAtLeast: 19 } }],
    ['if you miss your quarry with an attack', { when: 'missed', who: 'self', filter: { designated: 'quarry' } }],
    ['if you miss your oath of enmity target with an attack', { when: 'missed', who: 'self', filter: { designated: 'oath' } }],
    ['after you miss with a ranged attack using this weapon', { when: 'missed', who: 'self', filter: { attackKind: ['ranged'], weaponOnly: true, weaponName: ['$this'] } }],
    // (0.8.357: told from the mover's side — `movesCreature` — so the creature and the attack can be named; G-a.)
    ['when you pull, push, or slide an enemy with an attack', { when: 'movesCreature', who: 'self', filter: { forcedKind: ['pull', 'push', 'slide'], fromAttack: true } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));

  it('a word no filter checks still refuses the head (it is not read wider than the card)', () => {
    for (const head of [
      'when you deal damage to a shade with an attack',                                             // a creature kind no filter knows
      'when you damage a creature with a warlock attack power while that creature is taking ongoing damage',
      'when you roll a natural 20 on an attack roll, skill check, or saving throw',                  // not only an attack roll
    ]) assert.equal(read(head), null, head);
  });
  // 0.8.357 (Track G, G-d and G-e): two heads refused here at 0.8.356 are read now that their facts exist — which roll
  // of the use it was (`firstRoll`), and what a miss dealt (`noMissDamage`). Their tests are in u2-track-g3-….
  it('the first roll of a use and a miss that dealt nothing are read (0.8.357)', () => {
    assert.deepEqual(read('when your first attack roll with an attack power is a natural 20'), { when: 'afterAttack', who: 'self', filter: { naturalAtLeast: 20, firstRoll: true } });
    assert.deepEqual(read('if you miss a cursed enemy with an attack and deal no damage to it'), { when: 'missed', who: 'self', filter: { designated: 'curse', noMissDamage: true } });
  });
  it('"if the attack misses" is still not the owner\'s own miss (an ally\'s attack in a costed window)', () => {
    assert.equal(read('if the attack misses'), null);
  });
});

describe('Track G1 — in play', () => {
  const rider = (head: string, label: string) => {
    const t = read(head)!;
    return { when: t.when, who: t.who, filter: t.filter, actionCost: 'none' as const, auto: true, label, then: { effects: [{ kind: 'heal', tempHp: 4, who: 'self' } as Effect] } };
  };
  const fired = (events: ReturnType<ReturnType<typeof runner>['do']>, label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;

  it('"if you roll a natural 20 on an attack roll": a 20 sets it off, a 19 that hits does not', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(20, '4', { id: 'pw-a' })], triggers: [rider('if you roll a natural 20 on an attack roll', 'Lucky Twenty')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(19);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['orc'] } as Command), 'Lucky Twenty'), 0, 'a 19 hits AC 10 and is not a 20');
    r.endTurn(); r.endTurn();
    r.d20(20);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['orc'] } as Command), 'Lucky Twenty'), 1);
  });

  it('"whenever you roll a natural 19 or 20 …": a 19 that MISSES still sets it off (the attack whichever way it went)', () => {
    const t = read('if you roll a natural 20 on an attack roll')!;
    const band = { when: t.when, who: t.who, filter: { ...t.filter, naturalAtLeast: 19 }, actionCost: 'none' as const, auto: true, label: 'Nineteen', then: { effects: [{ kind: 'heal', tempHp: 4, who: 'self' } as Effect] } };
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(0, '4', { id: 'pw-a' })], triggers: [band] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 40, fort: 40, ref: 40, will: 40 } }),
    ] }));
    r.start();
    r.d20(19);
    const ev = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['orc'] } as Command);
    assert.equal(evs(ev, 'AttackResolved')[0].outcome, 'miss');
    assert.equal(fired(ev, 'Nineteen'), 1);
    r.endTurn(); r.endTurn();
    r.d20(18);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['orc'] } as Command), 'Nineteen'), 0);
  });

  it('"when you damage an enemy with a melee attack": the hit that deals damage sets it off; a hit soaked to nothing does not', () => {
    const mk = (resist: number) => runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(40, '4', { id: 'pw-a' })], triggers: [rider('when you damage an enemy with a melee attack', 'Bite Back')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, ...(resist ? { passives: { resist: [{ type: 'all', value: resist }] } } : {}) } as never),
    ] }));
    const hurt = mk(0);
    hurt.start(); hurt.d20(10);
    assert.equal(fired(hurt.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['orc'] } as Command), 'Bite Back'), 1);
    const soaked = mk(50);
    soaked.start(); soaked.d20(10);
    const ev = soaked.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['orc'] } as Command);
    assert.equal(soaked.at('orc').hp, 200, 'resist 50 soaks the 4');
    assert.equal(fired(ev, 'Bite Back'), 0);
  });

  it('"if you miss your quarry with an attack": only a miss against the quarry', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(0, '4', { id: 'pw-a' })], triggers: [rider('if you miss your quarry with an attack', 'Dogged')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 40, fort: 40, ref: 40, will: 40 } }),
      monster('elk', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 40, fort: 40, ref: 40, will: 40 } }),
    ] }));
    r.start();
    r.state.combatants.orc.designations.quarryOf = 'hero';
    r.d20(5);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['elk'] } as Command), 'Dogged'), 0, 'the elk is not the quarry');
    r.endTurn(); r.endTurn(); r.endTurn();
    r.d20(5);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a', targetIds: ['orc'] } as Command), 'Dogged'), 1);
  });
});

describe('Track G1 — two more heads in other words', () => {
  it('"when you are struck by a melee attack" is an enemy\'s melee attack hitting the owner', () => {
    assert.deepEqual(read('when you are struck by a melee attack'), read('when an enemy hits you with a melee attack'));
    assert.deepEqual(read('when struck by a melee attack'), read('when an enemy hits you with a melee attack'));
    assert.equal(read('when you are struck by a melee attack')?.when, 'hit');
  });
  it('"you are subjected to a push, a pull, or a slide from an attack": the owner moved, by those kinds, from an attack', () => {
    assert.deepEqual(read('you are subjected to a push, a pull, or a slide from an attack'), { when: 'forcedMoved', who: 'self', filter: { forcedKind: ['push', 'pull', 'slide'], fromAttack: true } });
  });
});
