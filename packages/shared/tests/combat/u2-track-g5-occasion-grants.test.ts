/**
 * Update 2 — Track G, G-j (0.8.358): what OCCASIONED an attack.
 *
 * Two families the census held as "granted and feature attacks":
 *
 *  1. The owner's attack made BECAUSE OF A FEATURE — "…because of the Combat Challenge class feature [or an opportunity
 *     attack]", "…granted by Combat Challenge". The attack a feature's own trigger answers with carries that feature
 *     (`viaFeature`), so a head can ask for it (`filter.attackVia`) and a standing bonus can be scoped to it
 *     (`Predicate 'attackVia'`): Burning Opportunism, Move the Battle, Allied Opportunity, Devoted Challenge.
 *  2. The owner GRANTS an ally an attack — "whenever you grant an ally a basic attack …". The event `grantsAttack` is
 *     fired to the granter just before the ally swings, and what it gives the ally is spent by that swing: Lend Strength,
 *     Guide the Shot, the Chieftain's Weapon. "… if the attack hits" waits for the ally's own hit with the granted
 *     attack (`allyHits` + `grantedByOwner`): Call to Glory.
 *
 * Every body below is the entry's printed text, compiled by the feature compiler — not a hand-made trigger.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/u2-track-g5-occasion-grants.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { FEATURE_OVERRIDES } from '../../src/combat/featureOverrides.js';
import { attackOccasionScope } from '../../src/combat/readers/attackOccasion-1111.js';
import type { Command, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const read = (head: string) => parseTriggerText(head, 'you');
const AB = { str: 18, con: 16, dex: 12, int: 18, wis: 16, cha: 12 };
const feat = (name: string, text: string, kind = 'feat', level = 11) =>
  compileFeature({ id: name, name, kind, text, hasBuilderRules: false, level: null } as never, { level, abilities: AB, className: 'fighter' } as never);

describe('G-j — the heads, as read', () => {
  const CASES: Array<[string, unknown]> = [
    ['Whenever you make an attack because of the Combat Challenge class feature or an opportunity attack', { when: 'attackMade', who: 'self', filter: { attackVia: ['combatChallenge', 'opportunity'] } }],
    ['Whenever you make an attack because of the Combat Challenge class feature and hit', { when: 'hit', who: 'self', filter: { attackVia: ['combatChallenge'] } }],
    ['Whenever you attack a creature because of Combat Challenge', { when: 'usedPower', who: 'self', filter: { fromAttack: true, attackVia: ['combatChallenge'] } }],
    ['When you hit an enemy with a melee basic attack granted by Combat Challenge while you are using a shield', { when: 'hit', who: 'self', filter: { basic: 'melee', ownerIs: { kind: 'self.wielding', what: 'shield' }, attackVia: ['combatChallenge'] } }],
    ['Whenever you grant an ally a basic attack against an enemy that is adjacent to you', { when: 'grantsAttack', who: 'self', filter: { basic: 'any', grantTargetAdjacent: true } }],
    ['Whenever you grant an ally a ranged basic attack', { when: 'grantsAttack', who: 'self', filter: { basic: 'ranged' } }],
    ['Whenever you grant an ally the ability to make a melee or ranged basic attack', { when: 'grantsAttack', who: 'self', filter: { basic: 'any' } }],
    ['Whenever you grant an ally an attack by using a warlord power', { when: 'grantsAttack', who: 'self', filter: { powerClass: ['warlord'] } }],
  ];
  for (const [head, want] of CASES) it(head, () => assert.deepEqual(read(head), want));

  it('a choice of what to do with the occasion is not the attack made: left unread', () => {
    assert.equal(read('When you can make a melee basic attack against a target because of Combat Challenge'), null);
    assert.equal(read('Whenever you would make an attack as the result of your Combat Challenge feature'), null);
    assert.equal(read('When you can make an attack because of the Combat Challenge class feature or an opportunity attack'), null);
  });
  it('the plain heads these ride on are what they were', () => {
    assert.deepEqual(read('Whenever you make an attack'), { when: 'attackMade', who: 'self' });
    assert.deepEqual(read('Whenever you hit with an opportunity attack'), { when: 'hit', who: 'self', filter: { opportunity: true } });
  });
  it('the occasion as a standing scope (Devoted Challenge)', () => {
    assert.deepEqual(attackOccasionScope('When you make a melee basic attack granted by Combat Challenge'),
      { kind: 'and', all: [{ kind: 'basic', which: 'melee' }, { kind: 'attackVia', any: ['combatChallenge'] }] });
    assert.equal(attackOccasionScope('When you make a melee basic attack'), null);
  });
});

describe('G-j — the printed entries, as compiled', () => {
  it('Burning Opportunism: fire damage ON A HIT made because of Combat Challenge or as an opportunity attack', () => {
    const f = feat('Burning Opportunism', 'Whenever you make an attack because of the Combat Challenge class feature or an opportunity attack, you deal fire damage equal to 3 + your Constitution modifier if you hit.', 'classFeature', 16);
    assert.equal(f.triggers.length, 1);
    assert.equal(f.triggers[0].when, 'hit', '"if you hit": the hit is the event, not the attack being made');
    assert.deepEqual(f.triggers[0].filter?.attackVia, ['combatChallenge', 'opportunity']);
    assert.deepEqual(f.triggers[0].then.effects, [{ kind: 'damage', damage: { flat: 3, ability: 'con', type: ['fire'], auto: true }, who: 'target' }]);
  });
  it('Staggering Challenge ("knock the target prone INSTEAD OF dealing damage") stays by hand, said as printed', () => {
    const f = feat('Staggering Challenge', 'When you hit an enemy with a melee basic attack granted by Combat Challenge while you are using a shield, you can knock the target prone instead of dealing damage with the attack.');
    assert.equal(f.triggers.length, 0, 'read in part it would knock prone and deal the damage too');
    assert.ok(f.notAutomated.some(n => /knock the target prone instead of dealing damage/.test(n)), f.notAutomated.join(' | '));
  });
  it('Devoted Challenge: +Wisdom to the attack and the damage of a Combat Challenge melee basic attack', () => {
    const f = feat('Devoted Challenge', 'When you make a melee basic attack granted by Combat Challenge, you gain a bonus to the attack and damage rolls equal to your Wisdom modifier.');
    const scope = { kind: 'and', all: [{ kind: 'basic', which: 'melee' }, { kind: 'attackVia', any: ['combatChallenge'] }] };
    assert.deepEqual(f.modifiers.map(m => ({ applies: m.applies, value: m.value, predicate: m.predicate })), [{ applies: 'attack', value: 3, predicate: scope }, { applies: 'damage', value: 3, predicate: scope }]);
    assert.deepEqual(f.notAutomated, []);
  });
  it('Call to Glory waits for the ALLY\'s hit with the granted attack', () => {
    const f = feat('Call to Glory', 'Whenever you grant an ally an attack by using a warlord power, that ally gains temporary hit points equal to one-half your level if the attack hits.');
    assert.equal(f.triggers.length, 1);
    assert.equal(f.triggers[0].when, 'allyHits');
    assert.deepEqual(f.triggers[0].filter, { grantedByOwner: true, grantClass: ['warlord'] });
    assert.deepEqual(f.triggers[0].then.effects, [{ kind: 'heal', asTempHp: true, amount: 5, who: 'triggeringAlly' }]);
  });
});

// ─────────────────── in play ───────────────────

const COMBAT_CHALLENGE = (FEATURE_OVERRIDES.find(f => f.key === 'combatChallenge')!.build({ level: 16, abilities: AB } as never).triggers ?? []) as TriggerDef[];
const triggersOf = (...fs: Array<ReturnType<typeof feat>>) => fs.flatMap(f => f.triggers);
const modifiersOf = (...fs: Array<ReturnType<typeof feat>>) => fs.flatMap(f => f.modifiers);

describe('G-j — an attack made because of Combat Challenge', () => {
  /** A fighter beside an orc, an ally on the orc's other side. The orc is marked; it attacks the ally. */
  const board = (fs: Array<ReturnType<typeof feat>>, fighterBonus = 40) => {
    const r = runner(encounter({ combatants: [
      pc('tank', { level: 16, maxHp: 120, pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB as never,
        powers: [mba(fighterBonus, '10')] as never, triggers: [...COMBAT_CHALLENGE, ...triggersOf(...fs)] as never, modifiers: modifiersOf(...fs) as never }),
      pc('pal', { level: 16, maxHp: 90, pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, powers: [mba(40, '7')] as never }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 400, defenses: { ac: 20, fort: 20, ref: 20, will: 20 }, powers: [mba(0, '3', { id: 'maul', name: 'maul' } as Partial<PowerDef>)] as never }),
    ] }));
    r.start();
    return r;
  };
  const orcHp = (r: ReturnType<typeof runner>) => r.at('orc').hp;

  it('Move the Battle: on the Combat Challenge hit the ORC is slid 1 square and the FIGHTER shifts 1 — and not on the fighter\'s own hit', () => {
    const move = feat('Move the Battle', 'Whenever you make an attack because of the Combat Challenge class feature and hit, you can slide the target 1 square and then shift 1 square.', 'classFeature', 16);
    assert.deepEqual(move.triggers[0]?.then.effects, [{ kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' }, { kind: 'shift', squares: 1, optional: true, who: 'self' }]);
    const r = board([move]);
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'tank', powerId: r.at('tank').powers[0].def.id, targetIds: ['orc'] } as Command);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y, r.at('tank').pos.x, r.at('tank').pos.y], [5, 2, 4, 2], 'the fighter\'s own hit moves nobody');
    r.endTurn(); r.untilTurn('orc');
    r.d20(10, 2);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'maul', targetIds: ['pal'] } as Command);
    assert.ok(evs(events, 'AttackResolved').some(a => a.attackerId === 'tank' && a.outcome !== 'miss'), 'Combat Challenge hit');
    assert.equal(evs(events, 'TriggerFired').filter(e => e.label === 'Move the Battle').length, 1);
    const orc = r.at('orc').pos, tank = r.at('tank').pos;
    assert.equal(Math.max(Math.abs(orc.x - 5), Math.abs(orc.y - 2)), 1, `the orc was slid one square (it is at ${orc.x},${orc.y})`);
    assert.ok(Math.max(Math.abs(tank.x - 4), Math.abs(tank.y - 2)) <= 1, 'the fighter moved at most its one square');
  });

  it('Burning Opportunism: the fire damage rides the Combat Challenge hit — not the fighter\'s own attack, not a miss', () => {
    const burning = feat('Burning Opportunism', 'Whenever you make an attack because of the Combat Challenge class feature or an opportunity attack, you deal fire damage equal to 3 + your Constitution modifier if you hit.', 'classFeature', 16);
    const r = board([burning]);
    const before = orcHp(r);
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'tank', powerId: r.at('tank').powers[0].def.id, targetIds: ['orc'] } as Command);
    assert.equal(before - orcHp(r), 10, 'the fighter\'s own attack on its turn: no fire');
    r.endTurn(); r.untilTurn('orc');
    const mid = orcHp(r);
    r.d20(10, 2);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'maul', targetIds: ['pal'] } as Command);
    assert.equal(mid - orcHp(r), 10 + 3 + 3, 'the basic attack\'s 10, and 3 + Constitution modifier (3) fire');

    const miss = board([burning], -40);
    miss.state.combatants.orc.marks = { markedBy: 'tank', feature: 'combatChallenge', until: { kind: 'endOfEncounter' } } as never;
    miss.untilTurn('orc');
    const hp = orcHp(miss);
    miss.d20(2, 2);
    miss.do({ type: 'Attack', actorId: 'orc', powerId: 'maul', targetIds: ['pal'] } as Command);
    assert.equal(hp - orcHp(miss), 0, 'the Combat Challenge attack missed: nothing');
  });

  it('Devoted Challenge: +Wisdom to that attack\'s roll and damage, and to no other attack', () => {
    const devoted = feat('Devoted Challenge', 'When you make a melee basic attack granted by Combat Challenge, you gain a bonus to the attack and damage rolls equal to your Wisdom modifier.');
    // The same two attacks on two boards, one with the feat: the fighter's own basic attack on its turn, then the basic
    // attack Combat Challenge makes when the marked orc attacks the ally. (The fighter flanks the orc with the ally on
    // both boards, so the totals are compared, not spelled out.)
    const play = (fs: Array<ReturnType<typeof feat>>) => {
      const r = board(fs, 5);
      const hp0 = orcHp(r);
      r.d20(15);
      const own = evs(r.do({ type: 'Attack', actorId: 'tank', powerId: r.at('tank').powers[0].def.id, targetIds: ['orc'] } as Command), 'AttackResolved')[0];
      const ownDealt = hp0 - orcHp(r);
      r.endTurn(); r.untilTurn('orc');
      const hp1 = orcHp(r);
      r.d20(15, 2);
      const e = r.do({ type: 'Attack', actorId: 'orc', powerId: 'maul', targetIds: ['pal'] } as Command);
      const cc = evs(e, 'AttackResolved').find(x => x.attackerId === 'tank')!;
      assert.ok(cc, 'Combat Challenge made its attack');
      return { ownTotal: own.total, ownDealt, ccTotal: cc.total, ccDealt: hp1 - orcHp(r) };
    };
    const without = play([]);
    const withFeat = play([devoted]);
    assert.equal(withFeat.ownTotal, without.ownTotal, 'the fighter\'s own basic attack: no bonus to the roll');
    assert.equal(withFeat.ownDealt, without.ownDealt, '…or to its damage');
    assert.equal(withFeat.ccTotal, without.ccTotal + 3, 'Combat Challenge\'s basic attack: + Wisdom modifier to the roll');
    assert.equal(withFeat.ccDealt, without.ccDealt + 3, '…and to the damage');
    assert.equal(without.ccDealt, 10);
  });
});

describe('G-j — the owner grants an ally an attack', () => {
  const STRIKE = compilePcPower({
    id: 'commanders-strike', name: "Commander's Strike", level: 1, usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', type: 'Attack',
    keywords: ['Martial', 'Weapon'], className: 'Warlord', target: 'One creature', attackLine: null, hitLine: null, missLine: null,
    effectLine: 'One of your allies can take a free action to make a melee basic attack against the target. The ally gains a bonus to the damage roll equal to your Intelligence modifier.',
    triggerLine: null, specialLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
  } as never, { level: 11, abilities: AB, weaponDieExpr: '1d8' } as never).def;
  /** A ranged grant of another class, so the creature swung at need not be beside the granter. */
  const POINT: PowerDef = { ...STRIKE, id: 'point', name: 'Point', className: 'bard', keywords: ['arcane'], area: { kind: 'ranged', range: 10 }, effect: [{ kind: 'usePower', power: '$mba', who: 'target', by: 'ally' }] } as PowerDef;
  const INT = 4;

  const board = (fs: Array<ReturnType<typeof feat>>, lordAt = { x: 5, y: 1, elev: 0 }, palBonus = 40) => {
    const r = runner(encounter({ combatants: [
      pc('lord', { level: 11, maxHp: 80, pos: lordAt, initiativeBonus: 30, className: 'warlord', abilities: AB as never,
        powers: [mba(40, '6'), STRIKE, POINT] as never, triggers: triggersOf(...fs) as never }),
      pc('pal', { level: 11, maxHp: 80, pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, powers: [mba(palBonus, '10')] as never }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 400, defenses: { ac: 20, fort: 20, ref: 20, will: 20 }, powers: [mba(0, '3')] as never }),
    ] }));
    r.start();
    return r;
  };
  const grant = (r: ReturnType<typeof runner>, powerId = 'commanders-strike', roll = 10) => {
    const before = r.at('orc').hp;
    r.d20(roll);
    const events = r.do({ type: 'UsePower', actorId: 'lord', powerId, targetIds: ['orc'] } as Command);
    const swing = evs(events, 'AttackResolved').find(a => a.attackerId === 'pal');
    assert.ok(swing, 'the ally swung');
    return { events, dealt: before - r.at('orc').hp, swing: swing! };
  };
  const lend = () => feat('Lend Strength', 'Whenever you grant an ally a basic attack against an enemy that is adjacent to you, the ally gains a +2 bonus to the attack\'s damage roll.');

  it('Lend Strength: +2 damage on the granted basic attack against an enemy beside the granter — spent by that attack', () => {
    const plain = grant(board([]));
    assert.equal(plain.dealt, 10 + INT, 'Commander\'s Strike alone: the basic attack and the Intelligence modifier');
    const r = board([lend()]);
    const g = grant(r);
    assert.equal(g.dealt, 10 + INT + 2);
    assert.equal(evs(g.events, 'TriggerFired').filter(e => e.label === 'Lend Strength').length, 1);
    assert.equal(r.at('pal').conditions.filter(c => c.kind === 'modifier').length, 0, 'nothing is left on the ally for a later attack');
  });

  it('Lend Strength: not when the enemy is not beside the granter', () => {
    const r = board([lend()], { x: 1, y: 6, elev: 0 });
    const g = grant(r, 'point');
    assert.equal(g.dealt, 10);
    assert.equal(evs(g.events, 'TriggerFired').filter(e => e.label === 'Lend Strength').length, 0);
  });

  it('the ally\'s own attack on its own turn, and the granter\'s own, are not grants', () => {
    const r = board([lend()]);
    const before = r.at('orc').hp;
    r.d20(10);
    const own = r.do({ type: 'Attack', actorId: 'lord', powerId: r.at('lord').powers[0].def.id, targetIds: ['orc'] } as Command);
    assert.equal(before - r.at('orc').hp, 6);
    assert.equal(evs(own, 'TriggerFired').filter(e => e.label === 'Lend Strength').length, 0);
    r.endTurn(); r.untilTurn('pal');
    const mid = r.at('orc').hp;
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'pal', powerId: r.at('pal').powers[0].def.id, targetIds: ['orc'] } as Command);
    assert.equal(mid - r.at('orc').hp, 10);
  });

  it('Chieftain\'s Weapon: the ally\'s granted basic attack rolls with the weapon\'s item bonus', () => {
    const chief = feat('Chieftain\'s Weapon +2', 'Whenever you grant an ally the ability to make a melee or ranged basic attack, that ally gains a +2 item bonus to the attack roll.', 'itemProperty');
    assert.deepEqual(chief.triggers[0]?.then.effects, [{ kind: 'modifier', modifier: { source: 'Chieftain\'s Weapon +2', applies: 'attack', type: 'item', value: 2 }, duration: 'thisTurn', who: 'triggeringAlly', oneUse: true }]);
    const plain = grant(board([], undefined, 5), 'commanders-strike', 12);
    assert.equal(plain.swing.total, 12 + 5);
    const g = grant(board([chief], undefined, 5), 'commanders-strike', 12);
    assert.equal(g.swing.total, 12 + 5 + 2);
  });

  it('Call to Glory: temporary hit points when the granted attack HITS, by a warlord power — not on a miss, not by another class\'s power', () => {
    const glory = () => feat('Call to Glory', 'Whenever you grant an ally an attack by using a warlord power, that ally gains temporary hit points equal to one-half your level if the attack hits.');
    const hit = board([glory()]);
    grant(hit);
    assert.equal(hit.at('pal').tempHp, 5, 'one-half the warlord\'s level');
    const miss = board([glory()], undefined, -40);
    grant(miss, 'commanders-strike', 2);
    assert.equal(miss.at('pal').tempHp ?? 0, 0);
    const other = board([glory()]);
    grant(other, 'point');
    assert.equal(other.at('pal').tempHp ?? 0, 0, 'a bard\'s power');
    // The ally's own hit on its own turn is not a granted attack.
    const own = board([glory()]);
    own.endTurn(); own.untilTurn('pal');
    own.d20(10);
    own.do({ type: 'Attack', actorId: 'pal', powerId: own.at('pal').powers[0].def.id, targetIds: ['orc'] } as Command);
    assert.equal(own.at('pal').tempHp ?? 0, 0);
  });

  it('Guide the Shot: the granted RANGED basic attack carries a one-use waiver of cover and concealment', () => {
    const guide = feat('Guide the Shot', 'Whenever you grant an ally a ranged basic attack, that ally\'s attack ignores cover and concealment (but not superior cover or total concealment).');
    assert.deepEqual(guide.triggers[0]?.filter, { basic: 'ranged' });
    assert.deepEqual(guide.triggers[0]?.then.effects?.map(e => e.kind === 'modifier' ? [e.modifier.applies, e.modifier.value, e.who, e.oneUse] : null),
      [['ignoreCover', 1, 'triggeringAlly', true], ['ignoreConcealment', 1, 'triggeringAlly', true]]);
    // A granted MELEE basic attack is not this feat's.
    const r = board([guide]);
    const g = grant(r);
    assert.equal(evs(g.events, 'TriggerFired').filter(e => e.label === 'Guide the Shot').length, 0);
  });
});

// ─────────────────── found on the way ───────────────────

describe('found on the way — a granted swing\'s bonus printed in the NEXT sentence rides that swing', () => {
  const card = (name: string, lines: { hit?: string; effect?: string }, className = 'Warlord') => compilePcPower({
    id: name.toLowerCase().replace(/[^a-z]+/g, '-'), name, level: 1, usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', type: 'Attack',
    keywords: ['Martial', 'Weapon'], className, target: 'One creature', attackLine: lines.hit ? 'Strength vs. AC' : null, hitLine: lines.hit ?? null, missLine: null,
    effectLine: lines.effect ?? null, triggerLine: null, specialLine: null, computedAttackBonus: lines.hit ? 8 : null, computedDamageExpression: null, targetDefense: lines.hit ? 'AC' : null,
  } as never, { level: 11, abilities: AB, weaponDieExpr: '1d8' } as never).def;
  /** A line's swings, each with what it carries: "swing by ally [damage:ally]". */
  const swings = (list: unknown[]) => (list as Array<{ kind: string; by?: string; carries?: Array<{ who?: string; swingBonus?: boolean; oneUse?: boolean; modifier: { applies: string } }> }>)
    .filter(e => e.kind === 'usePower').map(e => `swing by ${e.by} [${(e.carries ?? []).map(c => `${c.modifier.applies}:${c.who}`).join(', ')}]`);
  const loose = (list: unknown[]) => (list as Array<{ kind: string; oneUse?: boolean; modifier?: { applies: string } }>).filter(e => e.kind === 'modifier' && e.oneUse && (e.modifier!.applies === 'attack' || e.modifier!.applies === 'damage')).length;

  it('Commander\'s Strike: the Intelligence bonus is the swing\'s own (it was laid on the ally AFTER the swing)', () => {
    const cs = card("Commander's Strike", { effect: 'One of your allies can take a free action to make a melee basic attack against the target. The ally gains a bonus to the damage roll equal to your Intelligence modifier.' });
    assert.deepEqual(swings(cs.effect), ['swing by ally [damage:ally]']);
    assert.equal(loose(cs.effect), 0, 'no bonus is left beside the swing');
  });
  it('the same for a bonus to both rolls (Concentrated Attack), for one said in the SAME sentence (Hammer and Anvil), and for a creature made to attack (Drunken Monkey)', () => {
    const ca = card('Concentrated Attack', { hit: '2[W] + Strength modifier damage.', effect: 'One ally within 10 squares of you can make a basic attack against the target as a free action. The ally gains a bonus to the attack roll and the damage roll equal to your Intelligence modifier.' });
    assert.equal(swings(ca.effect).length, 1);
    assert.match(swings(ca.effect)[0], /\[attack:\S+, damage:\S+\]$/);
    assert.equal(loose(ca.effect), 0);
    const ha = card('Hammer and Anvil', { hit: '1[W] + Strength modifier damage. One ally adjacent to the target can make a melee basic attack against it as a free action, with a bonus to the damage roll equal to your Charisma modifier.' });
    assert.deepEqual(swings(ha.hit), ['swing by ally [damage:ally]']);
    assert.equal(loose(ha.hit), 0);
    const dm = card('Drunken Monkey', { hit: '1d8 + Dexterity modifier damage, and you slide the target 1 square. The target then makes a melee basic attack as a free action against one enemy of your choice. The target gains a bonus to the attack roll equal to your Wisdom modifier.' }, 'Monk');
    assert.deepEqual(swings(dm.hit), ['swing by target [attack:target]']);
    assert.equal(loose(dm.hit), 0);
  });
  it('a bonus that is NOT the swing\'s stays an effect of its own', () => {
    const c = card('Test', { effect: 'One of your allies can take a free action to make a melee basic attack against the target. You gain a +2 bonus to AC until the end of your next turn.' });
    assert.deepEqual(swings(c.effect), ['swing by ally []']);
    assert.equal(c.effect.filter(e => e.kind === 'defenseBonus' || e.kind === 'modifier').length, 1);
  });
});

describe('found on the way — "one of your allies": the user\'s seat picks which ally swings', () => {
  const STRIKE = compilePcPower({
    id: 'commanders-strike', name: "Commander's Strike", level: 1, usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', type: 'Attack',
    keywords: ['Martial', 'Weapon'], className: 'Warlord', target: 'One creature', attackLine: null, hitLine: null, missLine: null,
    effectLine: 'One of your allies can take a free action to make a melee basic attack against the target. The ally gains a bonus to the damage roll equal to your Intelligence modifier.',
    triggerLine: null, specialLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
  } as never, { level: 11, abilities: AB, weaponDieExpr: '1d8' } as never).def;
  /** A warlord, an "archer" who sorts first by id and stands beside the orc, and a "rogue" beside it too. */
  const table = (auto: boolean, archerAt = { x: 4, y: 2, elev: 0 }) => {
    const r = runner(encounter({ options: { autoPlayerReactions: auto } as never, combatants: [
      pc('lord', { level: 11, maxHp: 80, pos: { x: 5, y: 1, elev: 0 }, initiativeBonus: 30, className: 'warlord', controller: 'player:a' as never, abilities: AB as never, powers: [mba(40, '6'), STRIKE] as never }),
      pc('archer', { level: 11, maxHp: 80, pos: archerAt, initiativeBonus: 0, controller: 'player:b' as never, powers: [mba(40, '2')] as never }),
      pc('rogue', { level: 11, maxHp: 80, pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:c' as never, powers: [mba(40, '10')] as never }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 400, defenses: { ac: 20, fort: 20, ref: 20, will: 20 }, powers: [mba(0, '3')] as never }),
    ] }));
    r.start();
    return r;
  };
  const strike = (r: ReturnType<typeof runner>) => { r.d20(10, 10); return r.do({ type: 'UsePower', actorId: 'lord', powerId: 'commanders-strike', targetIds: ['orc'] } as Command); };

  it('two allies can make the attack: the warlord\'s seat is asked, the swing waits, and the bonus goes with the ally picked', () => {
    const r = table(false);
    const first = strike(r);
    assert.equal(evs(first, 'AttackDeclared').length, 0, 'nobody swings before the answer');
    const ask = r.state.pendingDecisions.find(d => d.kind === 'chooseEffect' && d.forId === 'lord');
    assert.ok(ask, JSON.stringify(r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`)));
    assert.deepEqual((ask as { options: Array<{ label: string }> }).options.map(o => o.label), ['archer', 'rogue']);
    assert.match((ask as { reason: string }).reason, /which ally makes the attack/);
    const hp = r.at('orc').hp;
    r.d20(10);
    const e = r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: ask!.id, option: '1' } as Command);
    assert.deepEqual(evs(e, 'AttackDeclared').map(a => a.attackerId), ['rogue']);
    assert.equal(hp - r.at('orc').hp, 10 + 4, 'the rogue\'s basic attack and the warlord\'s Intelligence modifier');
    assert.equal(r.at('archer').conditions.filter(c => c.kind === 'modifier').length, 0, 'nothing was laid on the ally not picked');
    assert.equal(r.at('rogue').conditions.filter(c => c.kind === 'modifier').length, 0, 'and the bonus was spent by the swing');
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('with nobody to ask the first ally who can swings, as before — and one who cannot reach is passed over', () => {
    const auto = table(true);
    const e = strike(auto);
    assert.deepEqual(evs(e, 'AttackDeclared').map(a => a.attackerId), ['archer']);
    // The archer stands away from the orc: it cannot make a melee basic attack against it. The rogue can.
    const far = table(true, { x: 1, y: 6, elev: 0 });
    const hp = far.at('orc').hp;
    const e2 = strike(far);
    assert.deepEqual(evs(e2, 'AttackDeclared').map(a => a.attackerId), ['rogue'], 'the ally who can reach makes the attack (the nearest-by-id ally made none)');
    assert.equal(hp - far.at('orc').hp, 14);
    // And with a seat: one ally able means nothing to ask.
    const seat = table(false, { x: 1, y: 6, elev: 0 });
    const e3 = strike(seat);
    assert.deepEqual(evs(e3, 'AttackDeclared').map(a => a.attackerId), ['rogue']);
    assert.equal(seat.state.pendingDecisions.length, 0);
  });
});

describe('found on the way — "you slide the target … AND THEN SHIFT": the one who slid shifts', () => {
  const hit = (line: string) => compilePcPower({
    id: 'x', name: 'X', level: 1, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', type: 'Attack',
    keywords: ['Weapon'], className: 'Avenger', target: 'One creature', attackLine: 'Wisdom vs. AC', hitLine: line, missLine: null, effectLine: null, triggerLine: null, specialLine: null,
    computedAttackBonus: 40, computedDamageExpression: null, targetDefense: 'AC',
  } as never, { level: 11, abilities: AB, weaponDieExpr: '1d8' } as never).def;
  const moves = (def: PowerDef) => def.hit.filter(e => e.kind === 'forcedMove' || e.kind === 'shift' || e.kind === 'teleport').map(e => `${e.kind}:${(e as { who?: string }).who}${(e as { optional?: boolean }).optional ? ':optional' : ''}`);

  it('the printed spellings', () => {
    assert.deepEqual(moves(hit('2[W] + Wisdom modifier damage. You push the target 2 squares and then shift 3 squares to a square adjacent to it.')), ['forcedMove:target', 'shift:self']);
    assert.deepEqual(moves(hit('3[W] + Strength modifier damage, and you push the target 1 square and shift 1 square to a square the target vacated.')), ['forcedMove:target', 'shift:self']);
    assert.deepEqual(moves(hit('You can push the target 1 square and then shift 1 square into the space it left.')), ['forcedMove:target', 'shift:self:optional']);
    assert.deepEqual(moves(hit('You slide the target 5 squares and teleport to a square adjacent to it.')), ['forcedMove:target', 'teleport:self']);
  });
  it('a move with its own subject is that creature\'s, as before', () => {
    assert.deepEqual(moves(hit('You slide the target 2 squares, and the target shifts 1 square.')), ['forcedMove:target', 'shift:target']);
    assert.deepEqual(moves(hit('You slide the target 2 squares, and then you shift 2 squares.')), ['forcedMove:target', 'shift:self']);
  });
  it('Relentless Attack in play: the orc is pushed and the AVENGER ends beside it (the orc had made the shift)', () => {
    const def = hit('2[W] + Wisdom modifier damage. You push the target 2 squares and then shift 3 squares to a square adjacent to it.');
    const r = runner(encounter({ combatants: [
      pc('hero', { level: 11, maxHp: 80, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, powers: [def] as never }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 400, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [mba(0, '3')] as never }),
    ] }));
    r.start();
    r.d20(10); r.die(8, 4, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'x', targetIds: ['orc'] } as Command);
    const orc = r.at('orc').pos, hero = r.at('hero').pos;
    assert.equal(Math.max(Math.abs(orc.x - 4), Math.abs(orc.y - 3)), 2, `the orc was pushed 2 squares (it is at ${orc.x},${orc.y})`);
    assert.notDeepEqual({ x: hero.x, y: hero.y }, { x: 3, y: 3 }, 'the avenger moved');
    assert.equal(Math.max(Math.abs(orc.x - hero.x), Math.abs(orc.y - hero.y)), 1, `…to a square beside the orc (hero ${hero.x},${hero.y}, orc ${orc.x},${orc.y})`);
  });
});
