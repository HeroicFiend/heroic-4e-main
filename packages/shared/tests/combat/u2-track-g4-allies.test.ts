/**
 * Update 2 — Track G, G-g: an enemy's attack on an ALLY, in the spellings the readers did not take.
 *
 * The events were there (`allyAttacked`, `bloodied`, the drop of a creature); the heads of a handful of defender and
 * leader reactions were not read because of where a word stood — "an enemy WITHIN YOUR REACH makes a melee attack
 * against your ally" (Form of the Oak Sentinel Attack), "makes a melee attack ROLL against an ally" (Punish the
 * Assailant), "an ADJACENT enemy bloodies an ally WITH A MELEE ATTACK" (Blood Justice), "an enemy ATTACK reduces an
 * ally within 20 squares of you to 0 hit points or fewer" (Word of Life). The drop and the bloodying now say which
 * attack caused them, and "the attacking enemy" in an answer is the enemy the event came from, whoever the card's
 * own target is (`who: 'triggeringEnemy'`).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/u2-track-g4-allies.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { Command, Effect, PowerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const read = (head: string) => parseTriggerText(head, 'you');
const fired = (events: ReturnType<ReturnType<typeof runner>['do']>, label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;
const rider = (head: string, label: string) => {
  const t = read(head)!;
  assert.ok(t, `read: ${head}`);
  return { when: t.when, who: t.who, filter: t.filter, actionCost: 'none' as const, auto: true, label, then: { effects: [{ kind: 'heal', tempHp: 4, who: 'self' } as Effect] } };
};

describe('G-g — the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['an enemy within your reach makes a melee attack against your ally', { when: 'allyAttacked', who: 'ally', filter: { attackKind: ['melee'], withinOwnerReach: true, byEnemy: true } }],
    ['an enemy within your reach makes a melee attack roll against an ally', { when: 'allyAttacked', who: 'ally', filter: { attackKind: ['melee'], withinOwnerReach: true, byEnemy: true } }],
    ['an enemy within reach makes a close attack that includes at least one ally', { when: 'allyAttacked', who: 'ally', filter: { attackKind: ['close'], withinOwnerReach: true, byEnemy: true } }],
    ['an adjacent enemy bloodies an ally with a melee attack', { when: 'bloodied', who: 'ally', filter: { adjacent: true, rangeTo: 'cause', byEnemy: true, fromAttack: true, attackKind: ['melee'] } }],
    ['an attack bloodies an ally within range', { when: 'bloodied', who: 'ally', filter: { fromAttack: true } }],
    ['an enemy attack reduces an ally within 20 squares of you to 0 hit points or fewer', { when: 'allyDrops', who: 'self', filter: { range: 20, causeIsEnemy: true, fromAttack: true } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));

  it('the heads these were respelled onto are what they were', () => {
    assert.deepEqual(read('an enemy makes a melee attack against an ally'), { when: 'allyAttacked', who: 'ally', filter: { attackKind: ['melee'], byEnemy: true } });
    assert.deepEqual(read('an enemy bloodies an ally'), { when: 'bloodied', who: 'ally', filter: { byEnemy: true } });
    assert.deepEqual(read('an enemy\'s attack bloodies an ally adjacent to you'), { when: 'bloodied', who: 'ally', filter: { adjacent: true, byEnemy: true, fromAttack: true } });
    assert.deepEqual(read('an enemy reduces an ally within 5 squares of you to 0 hit points or fewer'), { when: 'allyDrops', who: 'self', filter: { range: 5, causeIsEnemy: true } });
  });
  it('"an enemy adjacent to YOU BLOODIES an ally" is the ally bloodied (it had read as the owner bloodying an enemy)', () => {
    assert.deepEqual(read('an enemy adjacent to you bloodies an ally'), { when: 'bloodied', who: 'ally', filter: { adjacent: true, rangeTo: 'cause', byEnemy: true } });
    assert.deepEqual(read('when you bloody an enemy'), { when: 'bloodiesEnemy', who: 'self' });
  });
});

describe('G-g — in play', () => {
  const arena = (triggers: unknown[], heroAt = { x: 1, y: 1, elev: 0 }) => runner(encounter({ combatants: [
    pc('hero', { level: 10, maxHp: 60, pos: heroAt, initiativeBonus: 0, triggers: triggers as never }),
    pc('pal', { level: 10, maxHp: 40, surgeValue: 10, pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 100, powers: [
      mba(40, '25', { id: 'maul', name: 'maul' } as Partial<PowerDef>),
      mba(40, '25', { id: 'bolt', name: 'bolt', basic: undefined, area: { kind: 'ranged', range: 10 }, attack: { vs: 'ac', bonus: 40, kind: 'ranged' } } as Partial<PowerDef>),
    ] as never }),
  ] }));
  const orc = (r: ReturnType<typeof runner>, powerId: string) => { r.d20(10); return r.do({ type: 'Attack', actorId: 'orc', powerId, targetIds: ['pal'] } as Command); };

  it('"an adjacent enemy bloodies an ally with a melee attack": the enemy beside the OWNER, in melee', () => {
    const head = 'an adjacent enemy bloodies an ally with a melee attack';
    const far = arena([rider(head, 'Blood Justice')]);
    far.start();
    assert.equal(fired(orc(far, 'maul'), 'Blood Justice'), 0, 'the orc is not beside the owner');
    assert.ok(far.at('pal').hp <= far.at('pal').bloodiedValue, 'the ally was bloodied all the same');
    const near = arena([rider(head, 'Blood Justice')], { x: 5, y: 1, elev: 0 });
    near.start();
    assert.equal(fired(orc(near, 'maul'), 'Blood Justice'), 1);
    const ranged = arena([rider(head, 'Blood Justice')], { x: 5, y: 1, elev: 0 });
    ranged.start();
    // The orc steps away from the ally so its ranged attack provokes nothing, staying beside the owner.
    ranged.state.combatants.pal.pos = { x: 8, y: 2, elev: 0 };
    assert.equal(fired(orc(ranged, 'bolt'), 'Blood Justice'), 0, 'a ranged attack');
  });

  it('"an enemy within your reach makes a melee attack against your ally": the attacker within the owner\'s reach', () => {
    const head = 'an enemy within your reach makes a melee attack against your ally';
    const far = arena([rider(head, 'Oak Sentinel')]);
    far.start();
    assert.equal(fired(orc(far, 'maul'), 'Oak Sentinel'), 0);
    const near = arena([rider(head, 'Oak Sentinel')], { x: 5, y: 1, elev: 0 });
    near.start();
    assert.equal(fired(orc(near, 'maul'), 'Oak Sentinel'), 1);
  });

  it('Word of Life: the ally an enemy\'s attack dropped spends a surge, and THE ATTACKING ENEMY takes the -5 (it had gone to the ally)', () => {
    const card = compilePcPower({
      id: 'word-of-life', name: 'Word of Life', level: 10, usage: 'Daily', usageRaw: 'Daily', actionType: 'Immediate Reaction', attackType: 'Close burst 20', rangeLine: 'Close burst 20', type: 'Utility',
      keywords: ['Arcane', 'Healing'], className: 'Bard', target: 'The triggering ally in burst', attackLine: null, hitLine: null, missLine: null,
      effectLine: 'The target can spend a healing surge. In addition, the attacking enemy takes a -5 penalty to all defenses until the end of your next turn.',
      triggerLine: 'An enemy attack reduces an ally within 20 squares of you to 0 hit points or fewer', specialLine: null,
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    } as never, { level: 10, abilities: { str: 10, con: 12, dex: 12, int: 14, wis: 10, cha: 18 }, weaponDieExpr: '1d8' } as never);
    assert.deepEqual(card.def.trigger?.filter, { range: 20, causeIsEnemy: true, fromAttack: true });
    const r = runner(encounter({ combatants: [
      pc('hero', { level: 10, maxHp: 60, pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 0, powers: [mba(10, '4'), card.def] as never }),
      pc('pal', { level: 10, maxHp: 40, surgeValue: 10, pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 100, powers: [mba(40, '12', { id: 'maul', name: 'maul' } as Partial<PowerDef>)] as never }),
    ] }));
    r.start();
    r.state.combatants.pal.hp = 8;
    r.d20(10);
    const e = r.do({ type: 'Attack', actorId: 'orc', powerId: 'maul', targetIds: ['pal'] } as Command);
    assert.equal(fired(e, 'Word of Life'), 1);
    assert.equal(r.at('pal').hp, 10, 'from 0, one surge');
    assert.equal(r.at('pal').status.dying, false);
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'defenseBonus' && c.data?.value === -5), true, 'the attacker');
    assert.equal(r.at('pal').conditions.some(c => c.kind === 'defenseBonus'), false, 'not the ally');
  });

  it('a drop no attack caused does not answer "an enemy attack reduces an ally …"', () => {
    const r = arena([rider('an enemy attack reduces an ally within 20 squares of you to 0 hit points or fewer', 'Word')]);
    r.start();
    r.state.combatants.pal.hp = 5;
    const e = r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'pal', effect: { kind: 'damage', damage: { dice: '9', type: [] }, who: 'target' } } as never);
    assert.ok(r.at('pal').hp <= 0);
    assert.equal(fired(e, 'Word'), 0);
  });
});

// ── G-h: the owner lays a condition, with the creature and the attack read ─────────────────────────────────────

describe('G-h — "you knock an enemy prone with a melee attack": the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['when you knock an enemy prone', { when: 'conditionApplied', who: 'enemy', filter: { condition: ['prone'], causedByMe: true } }],
    ['once per round, when you knock an enemy prone with a melee attack', { when: 'conditionApplied', who: 'enemy', filter: { attackKind: ['melee'], condition: ['prone'], causedByMe: true, fromAttack: true } }],
    ['if you knock prone an enemy that is larger than you with a weapon attack using a staff', { when: 'conditionApplied', who: 'enemy', filter: { otherIs: { kind: 'target.sizeRelative', is: 'larger' }, weaponOnly: true, weaponGroups: ['staff'], condition: ['prone'], causedByMe: true, fromAttack: true } }],
    ['when you immobilize or slow an enemy with a weapon attack using a hammer or a mace', { when: 'conditionApplied', who: 'enemy', filter: { weaponOnly: true, weaponGroups: ['hammer', 'mace'], condition: ['immobilized', 'slowed'], causedByMe: true, fromAttack: true } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));
  it('the plain heads are what they were', () => {
    assert.deepEqual(read('when you immobilize an enemy'), { when: 'conditionApplied', who: 'enemy', filter: { condition: ['immobilized'], causedByMe: true } });
    assert.deepEqual(read('when you daze an enemy'), { when: 'conditionApplied', who: 'enemy', filter: { condition: ['dazed'], causedByMe: true } });
  });
});

describe('G-h — in play', () => {
  const PRONE: Effect = { kind: 'condition', condition: 'prone', duration: 'permanent', who: 'target' } as Effect;
  const SLOW: Effect = { kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' } as Effect;
  const HAMMER = { name: 'Warhammer', dieExpr: '1d10', groups: ['hammer'], properties: ['versatile'], proficiency: 2 };
  const arena = (triggers: unknown[], weapon?: unknown) => runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, triggers: triggers as never, ...(weapon ? { weapon: weapon as never } : {}), powers: [
      mba(40, '4', { id: 'trip', name: 'trip', basic: undefined, hit: [{ kind: 'damage', damage: { dice: '4', type: [] } }, PRONE] } as Partial<PowerDef>),
      mba(40, '4', { id: 'far-trip', name: 'far-trip', basic: undefined, keywords: ['implement'], area: { kind: 'ranged', range: 10 }, attack: { vs: 'ac', bonus: 40, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '4', type: [] } }, PRONE] } as Partial<PowerDef>),
      mba(40, '4', { id: 'hobble', name: 'hobble', basic: undefined, hit: [{ kind: 'damage', damage: { dice: '4', type: [] } }, SLOW] } as Partial<PowerDef>),
    ] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));
  const swing = (r: ReturnType<typeof runner>, powerId: string) => { r.d20(10); return r.do({ type: 'Attack', actorId: 'hero', powerId, targetIds: ['orc'] } as Command); };

  it('"when you knock an enemy prone with a melee attack": the melee trip pays; the same condition from range, or by hand, does not', () => {
    const head = 'once per round, when you knock an enemy prone with a melee attack';
    const melee = arena([rider(head, 'Smite the Fallen')]);
    melee.start();
    assert.equal(fired(swing(melee, 'trip'), 'Smite the Fallen'), 1);
    const ranged = arena([rider(head, 'Smite the Fallen')]);
    ranged.start();
    ranged.state.combatants.hero.pos = { x: 0, y: 2, elev: 0 };
    const far = swing(ranged, 'far-trip');
    assert.equal(ranged.at('orc').conditions.some(c => c.kind === 'prone'), true, 'prone all the same');
    assert.equal(fired(far, 'Smite the Fallen'), 0, 'a ranged attack');
    const byHand = arena([rider(head, 'Smite the Fallen')]);
    byHand.start();
    const laid = byHand.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'orc', effect: PRONE } as never);
    assert.equal(fired(laid, 'Smite the Fallen'), 0, 'no attack behind it');
  });

  it('Crippling Crush\'s head: the hammer\'s slow pays; a longsword\'s does not (it had fired on a condition laid by anything)', () => {
    const head = 'when you immobilize or slow an enemy with a weapon attack using a hammer or a mace';
    const sword = arena([rider(head, 'Crippling Crush')]);
    sword.start();
    assert.equal(fired(swing(sword, 'hobble'), 'Crippling Crush'), 0, 'a heavy blade');
    const hammer = arena([rider(head, 'Crippling Crush')], HAMMER);
    hammer.start();
    assert.equal(fired(swing(hammer, 'hobble'), 'Crippling Crush'), 1);
  });
});
