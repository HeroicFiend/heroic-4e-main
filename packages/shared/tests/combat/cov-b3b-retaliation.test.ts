/**
 * Coverage batch 3b ("retaliation heads") — another creature's attack on the user, read whole: "when an enemy hits you",
 * "whenever an adjacent enemy hits you with a melee attack", "the first time an enemy other than the target hits or misses
 * you", "when a creature of a size category larger than you misses you with a melee attack", "any enemy that hits you with a
 * ranged attack takes …". The attacker's phrase, the event, what the attack is made with and its tails each land on a filter
 * the attack events check, or the head is refused. Before, the generic reading kept the attack kind and "adjacent to you" /
 * "within N squares of you" and read past every other word ("an ADJACENT enemy", "OTHER THAN THE TARGET", "hits OR MISSES"
 * read as the miss alone). Card text: the production API, 2026-09-24.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/cov-b3b-retaliation.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { Command, Effect, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

interface Card { name: string; level: number; usage?: string; action?: string; attack?: string | null; target?: string; range?: string; hit?: string; miss?: string; effect?: string; trigger?: string; keywords?: string[]; className?: string | null }
function compile(c: Card): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `probe-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level: c.level, usage: c.usage ?? 'Daily', usageRaw: c.usage ?? 'Daily',
    actionType: c.action ?? 'Standard action', attackType: c.range ?? 'Ranged 10', rangeLine: c.range ?? 'Ranged 10', keywords: c.keywords ?? ['Arcane', 'Implement'],
    className: c.className ?? null, target: c.target ?? 'One creature', attackLine: c.attack === undefined ? 'Intelligence vs. Reflex' : c.attack, hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, triggerLine: c.trigger ?? null, computedAttackBonus: c.attack === null ? null : 8, computedDamageExpression: null, targetDefense: c.attack === null ? null : 'Reflex',
  } as never, { level: c.level, abilities: { str: 18, con: 16, dex: 14, int: 18, wis: 16, cha: 18 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
const grants = (list: Effect[]): Array<Extract<Effect, { kind: 'grantTrigger' }>> => list.filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');
const orcStats = { maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };
const fired = (events: ReturnType<ReturnType<typeof runner>['do']>, label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;

const PRESCIENT: Card = { name: 'Prescient Shield', level: 22, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Martial', 'Stance'],
  effect: 'Until the stance ends, whenever an enemy adjacent to you hits you, you can gain a bonus to AC and Reflex against the attack equal to your Wisdom modifier as an immediate interrupt.' };
const EBONY: Card = { name: 'Ebony Razors', level: 3, usage: 'Encounter', attack: 'Intelligence vs. Will', range: 'Close blast 5', target: 'Each creature in the blast',
  keywords: ['Arcane', 'Implement', 'Nethermancy', 'Psychic', 'Shadow'], hit: '2d8 + Intelligence modifier psychic damage.',
  effect: 'Until the end of your next turn, you have partial concealment, and when an adjacent enemy hits you with an attack, that enemy takes 5 psychic damage.' };
const BOND: Card = { name: 'Bond of Retribution', level: 1, usage: 'At-Will', attack: 'Wisdom vs. AC', range: 'Melee weapon', keywords: ['Divine', 'Radiant', 'Weapon'],
  hit: '1[W] + Wisdom modifier damage. The first time an enemy other than the target hits or misses you before the end of your next turn, the target takes radiant damage equal to your Intelligence modifier. Level 21: 2[W] + Wisdom modifier damage.' };
const BALANCE: Card = { name: 'Balance Restored', level: 1, usage: 'Encounter', action: 'Move Action', attack: null, range: 'Personal', target: '', keywords: ['Full Discipline', 'Psionic'],
  effect: 'You shift 1 square. The next time an adjacent enemy hits you before the start of your next turn, you can knock that enemy prone after the attack is resolved.' };

describe('coverage batch 3b — another creature\'s attack on the user, read whole (the trigger grammar)', () => {
  it('the attacker, the event, the instrument and the tails each land on a filter', () => {
    const read = (h: string, target = false): unknown => parseTriggerText(h, undefined, undefined, { powerTarget: target });
    assert.deepEqual(read('An adjacent enemy hits you with a melee attack'), { when: 'hit', who: 'enemy', filter: { adjacent: true, attackKind: ['melee'] } });
    assert.deepEqual(read('The first time an enemy other than the target hits or misses you', true), { when: 'afterAttack', who: 'enemy', filter: { exceptActor: 'target' } });
    assert.deepEqual(read('When a creature of a size category larger than you misses you with a melee attack'), { when: 'enemyMissesMe', who: 'enemy', filter: { otherIs: { kind: 'target.sizeRelative', is: 'larger' }, attackKind: ['melee'] } });
    assert.deepEqual(read('If any adjacent creature makes an attack against you and misses'), { when: 'enemyMissesMe', who: 'enemy', filter: { adjacent: true } });
    assert.deepEqual(read('An enemy with combat advantage against you hits you'), { when: 'hit', who: 'enemy', filter: { requiresCA: true } });
    assert.deepEqual(read("Whenever an enemy's attack misses you"), { when: 'enemyMissesMe', who: 'enemy' });
    assert.deepEqual(read('You are hit and damaged by an enemy\'s attack'), { when: 'hit', who: 'enemy', filter: { dealtDamage: true } });
    assert.deepEqual(read('whenever the target hits you', true), { when: 'hit', who: 'enemy', filter: { onlyActor: 'target' } });
    assert.deepEqual(read('An enemy attacks you with a charm, fear, illusion, or psychic attack'), { when: 'attacked', who: 'enemy', filter: { keyword: ['charm', 'fear', 'illusion', 'psychic'] } });
    // The half the engine can see, as before, now with its qualifiers ("an ADJACENT enemy" had been read past).
    assert.deepEqual(read('An adjacent enemy attacks you or moves away from you'), { when: 'attacked', who: 'enemy', filter: { adjacent: true } });
  });

  it('fail loud: a word no filter checks refuses the head (it had fired on every hit)', () => {
    for (const h of [
      'When an enemy hits you with a ranged attack while you are adjacent to an ally',
      'An enemy hits you with an opportunity attack',
      'you are hit by an attack from a creature that is higher level than you',
      'An enemy hits you with a melee attack while you have concealment',
      'whenever the target hits you',                  // no power line: "the target" names nobody
      'the first time an enemy other than the target hits you',
    ]) assert.equal(parseTriggerText(h, undefined, undefined, {}), null, h);
  });
});

describe('coverage batch 3b — the cards (compile)', () => {
  it('Prescient Shield: the adjacent enemy\'s hit, answered by an immediate interrupt that raises AC and Reflex against that attack', () => {
    const { def, notes } = compile(PRESCIENT);
    assert.deepEqual(notes, []);
    const [g] = grants(def.effect);
    assert.equal(g.trigger.when, 'hit');
    assert.equal(g.trigger.who, 'enemy');
    assert.deepEqual(g.trigger.filter, { adjacent: true });
    assert.equal(g.trigger.actionCost, 'immediateInterrupt');
    const bonus = g.trigger.then.effects?.[0] as Extract<Effect, { kind: 'defenseBonus' }>;
    assert.equal(bonus.kind, 'defenseBonus');
    assert.deepEqual(bonus.which, ['ac', 'ref']);
    assert.deepEqual(bonus.against, { from: 'triggering' });
  });

  it('Ebony Razors: the trigger hung off "you have partial concealment" is read under that sentence\'s clock', () => {
    const { def, notes } = compile(EBONY);
    assert.deepEqual(notes, []);
    assert.ok(def.effect.some(e => e.kind === 'condition' && e.condition === 'concealed'), 'the first clause keeps its reading');
    const [g] = grants(def.effect);
    assert.equal(g.duration, 'eont');
    assert.deepEqual({ when: g.trigger.when, who: g.trigger.who, filter: g.trigger.filter }, { when: 'hit', who: 'enemy', filter: { adjacent: true } });
  });

  it('Bond of Retribution: "an enemy other than the target hits or misses you" — the attack either way, not the target\'s, once; "the target" of the body is the power\'s', () => {
    const { def, notes } = compile(BOND);
    assert.deepEqual(notes, []);
    const [g] = grants(def.hit);
    assert.equal(g.trigger.when, 'afterAttack');
    assert.deepEqual(g.trigger.filter, { exceptActor: 'target', oncePerGrant: true });
    assert.equal(g.trigger.bodyTarget, 'powerTarget');
    assert.equal(g.duration, 'eont');
  });

  it('Balance Restored: the clock inside the head, the prone after the attack resolves', () => {
    const { def, notes } = compile(BALANCE);
    assert.deepEqual(notes, []);
    const [g] = grants(def.effect);
    assert.equal(g.duration, 'sont');
    assert.deepEqual(g.trigger.filter, { adjacent: true, oncePerGrant: true, phase: 'reaction' });
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'knockProne', who: 'target' }]);
  });

  it('Firebird / Giantdodger Armor: a standing retaliation said about its attacker, and a size the attacker must have', () => {
    const fb = compileFeature({ id: 'fb', name: 'Firebird', kind: 'itemProperty', text: 'You gain a +4 item bonus to damage rolls with fire implement attack powers. Any enemy that hits you with a ranged attack takes 1d12 fire damage.' } as never,
      { level: 27, abilities: { str: 10, con: 10, dex: 10, int: 20, wis: 10, cha: 10 } } as never);
    const t = fb.triggers.find(x => x.when === 'hit') as TriggerDef;
    assert.ok(t, JSON.stringify(fb.notAutomated));
    assert.deepEqual({ who: t.who, filter: t.filter }, { who: 'enemy', filter: { attackKind: ['ranged'] } });
    assert.ok(!fb.notAutomated.some(n => /any enemy that hits you/i.test(n)));
    const gd = parseTriggerText('When a creature of a size category larger than you misses you with a melee attack');
    assert.equal(gd?.when, 'enemyMissesMe');
  });
});

const SLIPPERY: Card = { name: 'Slippery Mind', level: 6, usage: 'Encounter', action: 'Immediate Interrupt', attack: null, range: 'Personal', target: '', keywords: ['Martial'],
  trigger: 'You are hit by an attack against your Will defense', effect: 'Gain a +2 power bonus to your Will defense against the triggering attack.' };
const RESOLVE: Card = { name: 'Avenger\'s Resolve', level: 2, usage: 'Encounter', action: 'Immediate Interrupt', attack: null, range: 'Personal', target: '', keywords: ['Divine'],
  trigger: 'An enemy other than your oath of enmity target hits you', effect: 'You gain resist 5 to all damage until the end of your next turn.' };

describe('coverage batch 3b (sub-step 1b) — the words the first cut refused that a filter does check', () => {
  it('the defense the attack targets, "within range", "that deals damage", the oath negation, the user\'s form and weapon, "bloodies you or hits you"', () => {
    const read = (h: string): unknown => parseTriggerText(h, undefined, undefined, {});
    assert.deepEqual(read(SLIPPERY.trigger!), { when: 'hit', who: 'enemy', filter: { vs: ['will'] } });
    assert.deepEqual(read('You are hit by an attack against your AC or Reflex.'), { when: 'hit', who: 'enemy', filter: { vs: ['ac', 'ref'] } });
    assert.deepEqual(read('An enemy hits or misses you with an attack against your Will'), { when: 'afterAttack', who: 'enemy', filter: { vs: ['will'] } });
    assert.deepEqual(read('A creature within range attacks you'), { when: 'attacked', who: 'enemy' });
    assert.deepEqual(read('when an enemy damages you with an attack against AC or Reflex'), { when: 'hit', who: 'enemy', filter: { vs: ['ac', 'ref'], dealtDamage: true } });
    assert.deepEqual(read('When a nonminion enemy scores a critical hit against you and deals damage'), { when: 'crit', who: 'enemy', filter: { otherIs: { kind: 'not', p: { kind: 'target.isMinion' } }, dealtDamage: true } });
    assert.deepEqual(read(RESOLVE.trigger!), { when: 'hit', who: 'enemy', filter: { otherIs: { kind: 'not', p: { kind: 'target.designated', which: 'oath' } } } });
    assert.deepEqual(read('An enemy hits you while you aren\'t in beast form'), { when: 'hit', who: 'enemy', filter: { ownerIs: { kind: 'not', p: { kind: 'self.stance', form: 'form', label: 'beast' } } } });
    assert.deepEqual(read('An enemy misses you with a melee attack while you are wielding a heavy blade.'), { when: 'enemyMissesMe', who: 'enemy', filter: { attackKind: ['melee'], ownerIs: { kind: 'self.wielding', what: 'heavyBlade' } } });
    assert.deepEqual(read('An enemy bloodies you with an attack or hits you while you are bloodied.'), { when: 'hit', who: 'enemy', filter: { whileBloodied: true } });
    assert.equal(read('An enemy bloodies you with an attack or hits you'), null, 'without the bloodied state the bloodying half has no event');
  });
});

const WARD: Card = { name: 'Ward of Scales', level: 19, usage: 'Daily', action: 'Immediate Interrupt', attack: 'Intelligence vs. Reflex', range: 'Close burst 5', target: 'The triggering enemy',
  keywords: ['Arcane', 'Implement', 'Lightning'], trigger: 'An enemy hits an ally within 5 squares of you', hit: '4d8 + Intelligence modifier lightning damage.', miss: 'Half damage.',
  effect: 'The ally who was hit gains resistance to all damage equal to your Constitution modifier until the end of your next turn.' };
const TRIUMPH: Card = { name: 'Resourceful Triumph', level: 27, usage: 'Encounter', action: 'Immediate Reaction', attack: 'Strength vs. AC', range: 'Melee weapon', target: 'The triggering enemy',
  keywords: ['Healing', 'Martial', 'Weapon'], trigger: 'An enemy hits your ally', hit: '1[W] + Strength modifier damage, and the target is stunned until the end of its next turn.',
  effect: 'The ally who was hit can spend a healing surge.' };

describe('coverage batch 3b (sub-step 2) — the ally as the victim', () => {
  it('"an enemy … hits / attacks / misses an ally …" is the ally\'s event, the attacker\'s qualifiers on the attacker and the ally\'s on the ally', () => {
    const read = (h: string, target = false): unknown => parseTriggerText(h, undefined, undefined, { powerTarget: target });
    assert.deepEqual(read(WARD.trigger!), { when: 'allyHit', who: 'ally', filter: { range: 5, rangeTo: 'ally', byEnemy: true } });
    assert.deepEqual(read(TRIUMPH.trigger!), { when: 'allyHit', who: 'ally', filter: { byEnemy: true } });
    assert.deepEqual(read('An enemy adjacent to you hits an ally with a melee attack'), { when: 'allyHit', who: 'ally', filter: { adjacent: true, attackKind: ['melee'], byEnemy: true } });
    assert.deepEqual(read('An enemy attacks an ally adjacent to you'), { when: 'allyAttacked', who: 'ally', filter: { range: 1, rangeTo: 'ally', byEnemy: true } });
    assert.deepEqual(read('An enemy misses an ally adjacent to you'), { when: 'allyMissed', who: 'ally', filter: { adjacent: true, byEnemy: true } });
    assert.deepEqual(read('An ally adjacent to you is hit by an attack'), { when: 'allyHit', who: 'ally', filter: { range: 1, rangeTo: 'ally' } });
    assert.deepEqual(read('An enemy cursed by you hits an ally'), { when: 'allyHit', who: 'ally', filter: { otherIs: { kind: 'target.designated', which: 'curse' }, byEnemy: true } });
    assert.deepEqual(read('An enemy hits and deals damage to one of your allies with an attack'), { when: 'allyHit', who: 'ally', filter: { dealtDamage: true, byEnemy: true } });
    assert.deepEqual(read('whenever a ranged attack hits an ally you can see'), { when: 'allyHit', who: 'ally', filter: { attackKind: ['ranged'], seesSubject: true } });
    assert.deepEqual(read('An ally within 2 squares of you is hit by an attack and you are not included in the attack.'), { when: 'allyHit', who: 'ally', filter: { onlyIfNotIncludingMe: true, range: 2, rangeTo: 'ally' } });
    // Refused: the attacker's position on a miss (the ally's miss event measures the ally), a creature the power picked.
    assert.equal(read('An enemy adjacent to you misses an ally'), null);
    assert.equal(read('if any enemy hits that ally'), null);
    assert.equal(read('whenever an enemy hits the target', true), null);
  });

  it('Resourceful Triumph (engine): the orc\'s hit on the ally is answered; its hit on the fighter himself is not (it had been)', () => {
    const triumph = { ...compile(TRIUMPH).def, id: 'pw-triumph' };
    const r = runner(encounter({ combatants: [
      pc('ftr', { level: 27, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [triumph] }),
      pc('ally', { level: 27, pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
      monster('orc', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, ...orcStats, powers: [mba(40, '1d6', { id: 'orc-slam' })] }),
    ] }));
    r.start();                                            // the orc acts first
    r.d20(15);
    const onMe = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ftr'] } as Command);
    assert.equal(fired(onMe, 'Resourceful Triumph'), 0, 'the fighter\'s own hit is not "an enemy hits your ally"');
    r.at('orc').actions.standard = 1;
    r.d20(15);
    const onAlly = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ally'] } as Command);
    assert.equal(fired(onAlly, 'Resourceful Triumph'), 1, 'the ally\'s hit is answered');
  });
});

describe('coverage batch 3b — the engine', () => {
  it('Slippery Mind (engine): a hit against Will is answered and, +2 Will against it, becomes a miss; a hit against AC is not answered', () => {
    const slip = { ...compile(SLIPPERY).def, id: 'pw-slip' };
    const r = runner(encounter({ combatants: [
      pc('rog', { level: 6, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80, defenses: { ac: 20, fort: 16, ref: 18, will: 16 }, powers: [slip, mba(5, '1d4', { id: 'rog-mba' })] }),
      monster('mind', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, ...orcStats, powers: [
        mba(10, '1d6', { id: 'mind-lash', attack: { vs: 'will', bonus: 10, kind: 'melee' } }), mba(10, '1d6', { id: 'mind-slam' })] }),
    ] }));
    r.start();                                            // the monster acts first
    const hp0 = r.at('rog').hp;
    r.d20(7);                                             // 7 + 10 = 17 against Will 16: a hit by 1
    const lash = r.do({ type: 'Attack', actorId: 'mind', powerId: 'mind-lash', targetIds: ['rog'] } as Command);
    assert.equal(fired(lash, 'Slippery Mind'), 1, 'the hit against Will is answered');
    assert.equal(r.at('rog').hp, hp0, 'Will 18 against the same 17: a miss');
    r.at('mind').actions.standard = 1;
    r.d20(15);
    const slam = r.do({ type: 'Attack', actorId: 'mind', powerId: 'mind-slam', targetIds: ['rog'] } as Command);
    assert.equal(fired(slam, 'Slippery Mind'), 0, 'a hit against AC is not "an attack against your Will defense"');
  });

  it('Avenger\'s Resolve (engine): the oath target\'s hit is not answered; another enemy\'s is', () => {
    const resolve = { ...compile(RESOLVE).def, id: 'pw-resolve' };
    const r = runner(encounter({ combatants: [
      pc('av', { level: 2, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80, className: 'avenger', powers: [resolve] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, ...orcStats, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      monster('gob', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, ...orcStats, powers: [mba(20, '1d6', { id: 'gob-slam' })] }),
    ] }));
    r.start();
    r.at('orc').designations.oathOf = 'av';
    r.d20(15);
    const oath = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['av'] } as Command);
    assert.equal(fired(oath, 'Avenger\'s Resolve'), 0, 'the oath of enmity target');
    r.endTurn();                                          // the goblin
    r.d20(15);
    const other = r.do({ type: 'Attack', actorId: 'gob', powerId: 'gob-slam', targetIds: ['av'] } as Command);
    assert.equal(fired(other, 'Avenger\'s Resolve'), 1, 'an enemy other than the oath target');
  });

  it('Prescient Shield (engine): the interrupt turns the adjacent orc\'s hit into a miss — the roll is judged again against the raised AC', () => {
    const shield = { ...compile(PRESCIENT).def, id: 'pw-shield' };
    const r = runner(encounter({ combatants: [
      pc('ftr', { level: 22, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 150, abilities: { str: 18, con: 14, dex: 10, int: 10, wis: 16, cha: 8 }, defenses: { ac: 20, fort: 20, ref: 18, will: 18 }, powers: [shield] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats, powers: [mba(10, '1d6', { id: 'orc-slam' })] }),
      monster('gob', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats, powers: [mba(10, '1d6', { id: 'gob-shot', area: { kind: 'ranged', range: 10 }, attack: { vs: 'ac', bonus: 10, kind: 'ranged' } })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'ftr', powerId: 'pw-shield' } as Command);
    r.endTurn();                                          // the orc
    const hp0 = r.at('ftr').hp;
    r.d20(11);                                            // 11 + 10 = 21 against AC 20: a hit by 1
    const swing = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['ftr'] } as Command);
    assert.equal(fired(swing, 'Prescient Shield'), 1, 'the interrupt answered the adjacent hit');
    assert.equal(r.at('ftr').hp, hp0, 'AC 23 against the same 21: the hit became a miss, no damage');
    r.endTurn();                                          // the goblin, 4 squares away
    r.d20(11);
    const far = r.do({ type: 'Attack', actorId: 'gob', powerId: 'gob-shot', targetIds: ['ftr'] } as Command);
    assert.equal(fired(far, 'Prescient Shield'), 0, 'a hit from an enemy that is not adjacent: nothing');
    assert.ok(r.at('ftr').hp < hp0, 'that hit lands');
  });

  it('Ebony Razors (engine): the adjacent enemy that hits takes 5 psychic after the hit, once per hit; a hit from farther away does not', () => {
    const razors = { ...compile(EBONY).def, id: 'pw-razors' };
    const r = runner(encounter({ combatants: [
      pc('wiz', { level: 3, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 60, className: 'wizard', powers: [razors] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
      monster('gob', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats, powers: [mba(20, '1d6', { id: 'gob-shot', area: { kind: 'ranged', range: 10 }, attack: { vs: 'ac', bonus: 20, kind: 'ranged' } })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'wiz', powerId: 'pw-razors', origin: { x: 3, y: 3 } } as Command);   // the blast away from both monsters
    r.endTurn();                                          // the orc
    const orc0 = r.at('orc').hp;
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['wiz'] } as Command);
    assert.equal(fired(hit, 'Ebony Razors'), 1, 'one answer to one hit');
    assert.equal(orc0 - r.at('orc').hp, 5, 'the 5 psychic');
    r.endTurn();                                          // the goblin
    const gob0 = r.at('gob').hp;
    r.d20(15);
    const far = r.do({ type: 'Attack', actorId: 'gob', powerId: 'gob-shot', targetIds: ['wiz'] } as Command);
    assert.equal(fired(far, 'Ebony Razors'), 0);
    assert.equal(r.at('gob').hp, gob0, 'not adjacent: nothing');
  });

  it('Bond of Retribution (engine): another enemy\'s miss deals the target the radiant damage once; the target\'s own attack does not', () => {
    const bond = { ...compile(BOND).def, id: 'pw-bond' };
    const r = runner(encounter({ combatants: [
      pc('av', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'avenger', abilities: { str: 10, con: 12, dex: 14, int: 16, wis: 18, cha: 10 }, powers: [bond] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats, powers: [mba(5, '1d6', { id: 'orc-slam' })] }),
      monster('gob', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, ...orcStats, powers: [mba(5, '1d6', { id: 'gob-slam' })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'av', powerId: 'pw-bond', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the orc — the target itself
    const orc0 = r.at('orc').hp;
    r.d20(2);
    const own = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['av'] } as Command);
    assert.equal(fired(own, 'Bond of Retribution'), 0, 'the target\'s own attack is not "an enemy other than the target"');
    r.endTurn();                                          // the goblin
    r.d20(2);                                             // a miss: "hits OR MISSES"
    const miss = r.do({ type: 'Attack', actorId: 'gob', powerId: 'gob-slam', targetIds: ['av'] } as Command);
    assert.equal(fired(miss, 'Bond of Retribution'), 1);
    assert.equal(orc0 - r.at('orc').hp, 3, 'the TARGET takes the radiant damage (Intelligence modifier 3), not the goblin');
    r.at('gob').actions.standard = 1;
    r.d20(2);
    const again = r.do({ type: 'Attack', actorId: 'gob', powerId: 'gob-slam', targetIds: ['av'] } as Command);
    assert.equal(fired(again, 'Bond of Retribution'), 0, 'the first time only');
  });

  it('Balance Restored (engine): the reaction after the hit — the adjacent enemy is knocked prone once the hit has resolved, once', () => {
    const balance = { ...compile(BALANCE).def, id: 'pw-balance' };
    const r = runner(encounter({ combatants: [
      pc('monk', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, className: 'monk', powers: [balance] }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats, powers: [mba(20, '1d6', { id: 'orc-slam' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'monk', powerId: 'pw-balance', targetIds: [] } as Command);
    const at = r.at('monk').pos;
    r.at('orc').pos = { x: at.x + 1, y: at.y, elev: 0 };
    r.endTurn();                                          // the orc, now adjacent
    const monk0 = r.at('monk').hp;
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['monk'] } as Command);
    assert.ok(r.at('monk').hp < monk0, 'the hit resolved (its damage landed)');
    assert.equal(fired(hit, 'Balance Restored'), 1);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'), 'then the orc is prone');
  });
});
