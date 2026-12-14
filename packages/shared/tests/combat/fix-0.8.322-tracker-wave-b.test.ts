/**
 * 0.8.322 — the Sep 24–26 tracker wave, part B (see ENGINE-SEMANTICS.md "0.8.322").
 *
 *  5. dY7uG1aNHLyMBaR74cBT (Gauntlet 2026-W38): "shield edge block never triggers" — an immediate interrupt on
 *     "An enemy adjacent to you hits or misses you with a close or a melee attack" compiled to `afterAttack`, the
 *     whole-attack event, which fires in the reaction phase where an interrupt is never paid. It answers the hit stage
 *     now (`when: 'hit'`, where its -4 re-judges the swing) and the miss (`alsoWhen: 'enemyMissesMe'`).
 *  6. The same ticket, Pass Forward: "You pick an adjacent enemy and move up to your speed. As long as you end this
 *     movement in a square adjacent to that enemy, your movement does not provoke opportunity attacks from that
 *     enemy." The subject reader took the enemy for the mover (a free forced move of the enemy, "an opportunity attack
 *     before I ever moved") and the second sentence was reported. It is a pick around the fighter's own move, with
 *     the exemption judged from where the walk ends.
 *  7. ZjDbolqCcAxDVpDMU6Yn + vel3osZaf3Uc4eOK4whQ: Victim of the Feywild's "you can teleport one or two allies
 *     within 5 squares of the target each to different squares adjacent to the target" was reported whole; the
 *     reporter's ally never moved, and a target the hit dropped gave no square at all.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.322-tracker-wave-b.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, monsterAttack, pc, power, runner, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey, Effect } from '../../src/combat/types.js';

const FIGHTER: Record<AbilityKey, number> = { str: 18, con: 15, dex: 13, int: 10, wis: 12, cha: 8 };

function cardInput(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name,
    usage: over.usage ?? 'at-will', usageRaw: over.usageRaw ?? null, actionType: over.actionType ?? 'Standard',
    attackType: over.attackType ?? null, rangeLine: over.rangeLine ?? null, keywords: over.keywords ?? [],
    className: over.className ?? null, level: over.level ?? null, target: over.target ?? null,
    attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null,
    effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null,
    requirementLine: over.requirementLine ?? null, sustainLine: over.sustainLine ?? null,
    secondaryAttackLine: over.secondaryAttackLine ?? null, secondaryTargetLine: over.secondaryTargetLine ?? null,
    secondaryHitLine: over.secondaryHitLine ?? null, secondaryMissLine: over.secondaryMissLine ?? null, secondaryEffectLine: over.secondaryEffectLine ?? null,
    computedAttackBonus: over.computedAttackBonus ?? null, computedDamageExpression: over.computedDamageExpression ?? null,
    targetDefense: over.targetDefense ?? null, type: over.type ?? null,
  } as PcPowerInput;
}

const pos = (r: ReturnType<typeof runner>, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });
const attackersOf = (events: ReturnType<ReturnType<typeof runner>['do']>) => evs(events, 'AttackDeclared').map(e => e.attackerId);

// ── 5. Shield Edge Block ──────────────────────────────────────────────────

describe('0.8.322 #5 — Shield Edge Block interrupts the hit and the miss (dY7uG1aNHLyMBaR74cBT)', () => {
  const compiled = compilePcPower(cardInput({
    name: 'Shield Edge Block', usage: 'encounter', actionType: 'Immediate Interrupt', attackType: 'Melee', rangeLine: 'Melee 1',
    keywords: ['martial'], className: 'Fighter', level: 3, target: 'The triggering enemy',
    attackLine: 'Strength + 2 vs. Fortitude', hitLine: '2d6 + Strength modifier damage.',
    effectLine: 'The target takes a –4 penalty to the attack roll.',
    triggerLine: 'An enemy adjacent to you hits or misses you with a close or a melee attack',
    requirementLine: 'You must be using a shield.', targetDefense: 'Fortitude', type: 'Attack', computedAttackBonus: 7,
  }), { level: 3, abilities: FIGHTER });
  const SEB: PowerDef = compiled.def;

  it('compiles to a hit-stage interrupt that also answers the miss', () => {
    assert.deepEqual(compiled.notAutomated, []);
    assert.equal(SEB.trigger?.when, 'hit');
    assert.equal(SEB.trigger?.alsoWhen, 'enemyMissesMe');
    assert.equal(SEB.trigger?.who, 'enemy');
    assert.equal(SEB.trigger?.actionCost, 'immediateInterrupt');
    assert.deepEqual(SEB.trigger?.filter?.attackKind, ['close', 'melee']);
    assert.equal(SEB.trigger?.filter?.adjacent, true);
    assert.ok(SEB.trigger?.then.power, 'the card answers with its own attack');
  });

  function fight() {
    const club = monsterAttack('Club', 9, 'ac', '1d8+3', { basic: 'melee' });
    const r = runner(encounter({
      combatants: [
        pc('hero', { level: 3, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 40, defenses: { ac: 18, fort: 16, ref: 13, will: 12 }, shield: 'light', controller: 'player:u', abilities: FIGHTER, powers: [mba(9), SEB] }),
        monster('foe', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [club] }),
      ],
      options: { autoPlayerReactions: false, reactionWindowMs: 0 },
    }));
    r.start();
    r.endTurn();
    assert.equal(r.turn(), 'foe');
    return { r, attack: { type: 'Attack' as const, actorId: 'foe', powerId: club.id, targetIds: ['hero'] } };
  }

  it('on a hit: the window opens, the block lands, and the -4 turns the swing into a miss', () => {
    const { r, attack } = fight();
    r.d20(10); // 10 + 9 = 19 vs AC 18: a hit by one
    r.do(attack);
    // The hit stage's window is the defender's `attackHit` (the "Pause — react" one); the block is answered into it.
    const d = r.state.pendingDecisions.find(x => (x.kind === 'attackHit' || x.kind === 'reaction') && x.forId === 'hero');
    assert.ok(d, `the interrupt window opened: ${r.state.pendingDecisions.map(x => x.kind).join(',')}`);
    r.d20(15); r.die(6, 3, 3); // the block: 15 + 7 vs Fort; 2d6 = 6
    const events = r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: SEB.id });
    const resolved = evs(events, 'AttackResolved');
    assert.ok(resolved.some(e => e.attackerId === 'hero' && e.targetId === 'foe' && (e.outcome === 'hit' || e.outcome === 'crit')), JSON.stringify(resolved));
    assert.ok(resolved.some(e => e.attackerId === 'foe' && e.targetId === 'hero' && e.outcome === 'miss'), `the club is re-judged at -4: ${JSON.stringify(resolved)}`);
    assert.equal(r.at('foe').hp, 80 - (3 + 3 + 4), '2d6 + Str');
    assert.equal(r.at('hero').hp, 40, 'the swing that was a hit by one misses at -4');
  });

  it('on a miss: the window still opens and the block still swings', () => {
    const { r, attack } = fight();
    r.d20(5); // 14 vs AC 18: a miss
    r.do(attack);
    const d = r.state.pendingDecisions.find(x => x.kind === 'reaction' && x.forId === 'hero');
    assert.ok(d, `the interrupt window opened on the miss: ${r.state.pendingDecisions.map(x => x.kind).join(',')}`);
    r.d20(15); r.die(6, 3, 3);
    const events = r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: SEB.id });
    assert.ok(evs(events, 'AttackResolved').some(e => e.attackerId === 'hero' && e.targetId === 'foe'), JSON.stringify(evs(events, 'AttackResolved')));
    assert.equal(r.at('foe').hp, 70);
    assert.equal(r.at('hero').hp, 40);
  });
});

// ── 6. Pass Forward ───────────────────────────────────────────────────────

describe('0.8.322 #6 — Pass Forward moves the fighter, picks the enemy, and exempts it only when the walk ends beside it', () => {
  const TEXT = 'You pick an adjacent enemy and move up to your speed. As long as you end this movement in a square adjacent to that enemy, your movement does not provoke opportunity attacks from that enemy.';
  const read = parseEffectText(TEXT, { who: 'effect', sourceLabel: 'Pass Forward' });

  it('compiles to a pick of one adjacent enemy around the user\'s own move, with the conditional exemption', () => {
    assert.deepEqual(read.notAutomated, []);
    assert.deepEqual(read.effects, [{ kind: 'choose', who: 'oneAdjacentEnemy', then: [
      { kind: 'move', squares: 'speed', who: 'self', noProvoke: 'target', noProvokeIf: 'endsAdjacentToTarget' },
    ] }]);
  });

  function fight() {
    const pf = power({ id: 'pf', name: 'Pass Forward', kind: 'utility', action: 'move', usage: { kind: 'atWill' }, keywords: ['martial'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: read.effects as Effect[] });
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, speed: 6, initiativeBonus: 30, maxHp: 60, controller: 'player:u', powers: [mba(9), pf] }),
        monster('orcA', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
        monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
      ],
      options: { autoPlayerReactions: false, reactionWindowMs: 0 },
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pf' });
    const pick = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget' && x.forId === 'hero');
    assert.ok(pick, `the enemy pick opened: ${r.state.pendingDecisions.map(x => x.kind).join(',')}`);
    assert.deepEqual([...(pick.candidates ?? [])].sort(), ['orcA', 'orcB']);
    r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: pick.id, targetId: 'orcA' });
    const dest = r.state.pendingDecisions.find(x => x.kind === 'moveDestination' && x.forId === 'hero');
    assert.ok(dest, `the destination window opened for the fighter: ${r.state.pendingDecisions.map(x => x.kind).join(',')}`);
    return { r, dest };
  }

  it('ending beside the picked enemy: only the other enemy gets its opportunity attack', () => {
    const { r, dest } = fight();
    r.d20(1, 1);
    const events = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: dest.id, cell: { x: 4, y: 4 } });
    assert.deepEqual(pos(r, 'hero'), { x: 4, y: 4 });
    const attackers = attackersOf(events);
    assert.ok(attackers.includes('orcB'), `orcB attacks as the fighter leaves its reach: ${attackers.join(',')}`);
    assert.ok(!attackers.includes('orcA'), `orcA is exempt — the walk ends beside it: ${attackers.join(',')}`);
    assert.deepEqual(pos(r, 'orcA'), { x: 4, y: 3 }, 'the enemy picked never moved');
  });

  it('ending away from the picked enemy: it attacks like any other', () => {
    const { r, dest } = fight();
    r.d20(1, 1);
    const events = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: dest.id, cell: { x: 6, y: 5 } });
    assert.deepEqual(pos(r, 'hero'), { x: 6, y: 5 });
    const attackers = attackersOf(events);
    assert.ok(attackers.includes('orcA') && attackers.includes('orcB'), `both attack: ${attackers.join(',')}`);
    assert.ok(evs(events, 'Note').some(n => /does not end adjacent to orcA/.test(String(n.text ?? ''))), 'the log says why');
  });
});

// ── 7. Victim of the Feywild ──────────────────────────────────────────────

describe('0.8.322 #7 — Victim of the Feywild teleports one or two allies beside the target', () => {
  const TEXT = 'you can teleport one or two allies within 5 squares of the target each to different squares adjacent to the target';
  const read = parseEffectText(TEXT, { who: 'hit', sourceLabel: 'Victim of the Feywild' });

  it('compiles to a declinable pick of an ally within 5 of the target, teleported beside it, then a second pick that leaves the first out', () => {
    assert.deepEqual(read.notAutomated, []);
    const port = { kind: 'teleport', squares: 'any', who: 'ally', destination: 'adjacentToTarget' };
    assert.deepEqual(read.effects, [{ kind: 'choose', who: 'oneAllyWithin5OfTarget', optional: true, then: [
      port, { kind: 'choose', who: 'oneAllyWithin5OfTarget', optional: true, except: 'pickedThisList', then: [port] },
    ] }]);
  });

  const beside = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1;

  function fight(orcHp: number) {
    const vf = power({
      id: 'vf', name: 'Victim of the Feywild', usage: { kind: 'encounter' }, keywords: ['arcane', 'force', 'implement', 'teleportation'],
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'will', bonus: 20, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '5', type: ['force'] } }, ...(read.effects as Effect[])],
    });
    const r = runner(encounter({ combatants: [
      pc('bard', { className: 'bard', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [vf] }),
      pc('a', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20 }),
      pc('b', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 15 }),
      pc('c', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: orcHp, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'bard', powerId: 'vf', targetIds: ['orc'] });
    return { r, events };
  }

  it('two allies within 5 of the target arrive beside it; the one 6 away stays', () => {
    const { r } = fight(60);
    assert.ok(beside(pos(r, 'a'), { x: 7, y: 2 }), `a beside the orc: ${JSON.stringify(pos(r, 'a'))}`);
    assert.ok(beside(pos(r, 'b'), { x: 7, y: 2 }), `b beside the orc: ${JSON.stringify(pos(r, 'b'))}`);
    assert.notDeepEqual(pos(r, 'a'), pos(r, 'b'), 'different squares');
    assert.deepEqual(pos(r, 'c'), { x: 2, y: 8 }, 'six squares away is not within 5');
  });

  it('a target the hit drops still anchors the teleport where it fell', () => {
    const { r } = fight(3);
    assert.ok(r.at('orc').status.dead);
    assert.ok(beside(pos(r, 'a'), { x: 7, y: 2 }), JSON.stringify(pos(r, 'a')));
    assert.ok(beside(pos(r, 'b'), { x: 7, y: 2 }), JSON.stringify(pos(r, 'b')));
  });
});
