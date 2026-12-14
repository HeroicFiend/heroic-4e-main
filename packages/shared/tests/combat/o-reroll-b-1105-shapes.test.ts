/**
 * 0.8.351 (lane O-REROLL-B) — the reroll shapes O-REROLL-A left unmade, each compiled from its prod text
 * (heroic4e.com/api/entries, read 2026-11-05) and played: Kulkor Persistence ("misses every target"), Pouncing Action
 * (the charge's reroll), Speaker's Action, Shed Bulk for Speed's price, Predatory Spirit, Elven Beast Mastery, Undying
 * Enmity and Sign of Challenge (an extra d20 rolled WITH the roll — not a reroll on a miss), and the partial gaps:
 * Serpent's Resilience's healing surge, Eyes of the Mage ending its other effects, Mark of Six Fingers' sight on the
 * ally's head.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-b-1105-shapes.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, mba, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import type { Effect, WeaponInfo } from '../../src/combat/types.js';
import { SERPENT, SIX_FINGERS, card, feature, grantConds, rerolled, swing, table } from './o-reroll-a-1105-fixtures.js';

const PROD = {
  kulkor: 'When you spend an action point to attack with an axe, a hammer, or a mace that has the versatile property, and that attack misses every target, you can reroll one attack roll but must use the second result.',
  pouncing: "When you spend an action point to make a charge attack, you move your speed + 2 as part of the charge, your movement for the charge doesn't provoke opportunity attacks, and you can reroll one attack roll made as part of the charge.",
  speakers: 'When you spend an action point to take an extra action, you can also reroll one die you roll during the same turn for an attack roll, a damage roll, a skill check, or a saving throw and use either result.',
  shedBulk: 'When you spend an action point to take an extra action, you can reroll two different attack rolls before the end of your next turn. When you make one of these rerolls, you take 1d10 + one-half your level damage and use either result.',
  predatory: 'When you use longtooth shifting or razorclaw shifting, once before the end of your next turn you can reroll one attack roll with a primal attack power that misses and take either result.',
  beastMastery: 'Your beast companion ignores difficult terrain when it shifts. You can use your elven accuracy racial power to reroll an attack roll you made or one your beast companion made.',
  undying: 'You roll an extra d20 for the next attack you make and choose which die to use as the attack roll (you cannot reroll any of these attack rolls). If you are bloodied when you use this power, roll two extra d20s instead of one.',
  sign: 'Whenever you attack the target, you roll twice and use either result. Whenever you hit the target, each ally you can see gains a +2 bonus to attack rolls against any enemy other than the target until the end of your next turn. These benefits last until the end of the encounter.',
  eyes: "Until the end of the encounter, you gain a +5 power bonus to Perception checks, you ignore attack penalties for targets that have concealment or total concealment, and you can see invisible targets as if they were visible. While this power is active, you can force an enemy within line of sight to reroll an attack roll made against you or an ally, with a penalty equal to your Constitution modifier. The enemy must use the new result. Using this benefit ends the power's effects immediately.",
  elvenAccuracy: { trigger: 'You make an attack roll and dislike the result.', effect: "Reroll the attack roll. Use the second roll, even if it's lower." },
};

const battleaxe: WeaponInfo = { name: 'Battleaxe', dieExpr: '1d10', groups: ['axe'], properties: ['versatile'], enhancement: 0 };
const greataxe: WeaponInfo = { name: 'Greataxe', dieExpr: '1d12', groups: ['axe'], properties: ['high crit'], enhancement: 0, twoHanded: true };
const grantsIn = (list: readonly Effect[] | undefined) => (list ?? []).filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');

describe('O-REROLL-B — Kulkor Persistence: the action point\'s attack, rerolled when it misses every target', () => {
  it('compiles to the stage-one miss with the action point, the weapon and the "misses every target" gate', () => {
    const f = feature('Kulkor Persistence', PROD.kulkor);
    assert.equal(f.verdict, 'automated');
    assert.deepEqual(f.triggers[0].filter, { apAttack: true, weaponGroups: ['axe', 'hammer', 'mace'], weaponProperty: ['versatile'], missesEveryTarget: true });
  });
  it('a versatile axe after the point is spent: the miss is rerolled; without the point, or with a greataxe, it is not', () => {
    const f = feature('Kulkor Persistence', PROD.kulkor);
    const r = table({ hero: { weapon: battleaxe, triggers: f.triggers } });
    r.d20(3); assert.ok(!rerolled(swing(r)), 'no action point');
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(3, 17); assert.ok(rerolled(swing(r)), "the point's attack");
    const g = table({ hero: { weapon: greataxe, triggers: f.triggers } });
    g.do({ type: 'SpendActionPoint', actorId: 'hero' });
    g.d20(3); assert.ok(!rerolled(swing(g)), 'a greataxe is not versatile');
  });
});

describe('O-REROLL-B — Pouncing Action, Speaker\'s Action, Shed Bulk for Speed, Predatory Spirit', () => {
  it('Pouncing Action: the charge\'s reroll is made (point + charging); the movement clauses stay by hand', () => {
    const f = feature('Pouncing Action', PROD.pouncing);
    assert.deepEqual(f.triggers[0].filter, { apAttack: true, ownerIs: { kind: 'self.has', condition: 'charging' } });
    assert.equal(f.notes.length, 1);
    assert.match(f.notes[0], /speed \+ 2 .* by hand/);
  });
  it('Speaker\'s Action: the point grants one d20 of the turn rolled again, either result (attack roll or saving throw)', () => {
    const f = feature("Speaker's Action", PROD.speakers);
    const g = grantsIn(f.triggers[0].then.effects)[0];
    assert.deepEqual({ duration: g.duration, grant: g.grant, alsoWhen: g.trigger.alsoWhen }, { duration: 'thisTurn', grant: { uses: 'once' }, alsoWhen: 'saveFailed' });
    // 0.8.353 (O-REROLL-C): the damage-die and skill-check halves are heads of the same grant now — no note left.
    assert.deepEqual(f.notes, []);
    assert.deepEqual(g.trigger.also?.map(h => h.when), ['hit', 'skillCheckFailed']);
    const r = table({ hero: { triggers: f.triggers } });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(3, 17);
    assert.equal(ev(swing(r), 'AttackResolved').outcome, 'hit');
    assert.equal(grantConds(r, 'hero').length, 0, 'spent');
  });
  it('Shed Bulk for Speed: two rerolls until the end of the next turn, each costing 1d10 + one-half level damage', () => {
    const f = feature('Shed Bulk for Speed', PROD.shedBulk);
    assert.equal(f.verdict, 'automated');
    const g = grantsIn(f.triggers[0].then.effects)[0];
    assert.deepEqual({ duration: g.duration, grant: g.grant }, { duration: 'eont', grant: { uses: 'once', count: 2 } });
    const r = table({ hero: { triggers: f.triggers, maxHp: 60 } });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const hp = r.at('hero').hp;
    r.d20(3, 17).die(10, 4);
    const events = swing(r);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(r.at('hero').hp, hp - (4 + 10), '1d10 (4) + one-half level 20 (10)');
  });
  it('Predatory Spirit: the shifting power grants one primal reroll, either result', () => {
    const f = feature('Predatory Spirit', PROD.predatory, 'feat');
    assert.equal(f.verdict, 'automated');
    assert.deepEqual(f.triggers[0].filter, { powerName: ['longtooth shifting', 'razorclaw shifting'] });
    const g = grantsIn(f.triggers[0].then.effects)[0];
    assert.deepEqual({ duration: g.duration, grant: g.grant, filter: g.trigger.filter }, { duration: 'eont', grant: { uses: 'once' }, filter: { keyword: ['primal'] } });
  });
});

describe('O-REROLL-B — Elven Beast Mastery: elven accuracy answers the beast companion\'s roll', () => {
  it('the owner\'s Elven Accuracy rerolls the beast\'s missed roll', () => {
    const f = feature('Elven Beast Mastery', PROD.beastMastery, 'feat');
    assert.ok(f.notes.every(n => !/elven accuracy/i.test(n)));
    const ea = card({ name: 'Elven Accuracy', actionType: 'Free Action', triggerLine: PROD.elvenAccuracy.trigger, effectLine: PROD.elvenAccuracy.effect, usage: 'Encounter', type: 'Utility' }, 1);
    const build = (features: string[]): Runner => {
      const r = runner(encounter({
        combatants: [
          pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(7, '1d8+4'), ea.def], features }),
          monster('beast', { side: 'party', controller: 'host', ownerId: 'hero', companion: { kind: 'beast', acts: 'ownersTurn' } as never, pos: { x: 3, y: 3, elev: 0 }, powers: [mba(6, '1d6+2')] }),
          monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        ],
        options: { autoPlayerReactions: true },
      }));
      r.start();
      return r;
    };
    const r = build(['elvenBeastMastery']);
    r.d20(3, 18);
    const events = r.do({ type: 'Attack', actorId: 'beast', powerId: r.at('beast').powers[0].def.id, targetIds: ['orc'] });
    assert.ok(rerolled(events), "the beast's roll is rerolled by the owner's elven accuracy");
    const plain = build([]);
    plain.d20(3);
    assert.ok(!rerolled(plain.do({ type: 'Attack', actorId: 'beast', powerId: plain.at('beast').powers[0].def.id, targetIds: ['orc'] })), 'without the feat it is not');
  });
});

describe('O-REROLL-B — an extra d20 rolled with the roll (not a reroll on a miss)', () => {
  it('Undying Enmity: the next attack rolls an extra d20 and keeps the better; then it is spent', () => {
    const u = card({ name: 'Undying Enmity', actionType: 'Free Action', effectLine: PROD.undying, usage: 'Encounter', type: 'Utility' }, 26);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), u.def] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: u.def.id });
    r.d20(3, 15);
    const first = swing(r);
    assert.equal(ev(first, 'AttackResolved').natural, 15);
    r.endTurn(); r.untilTurn('hero');
    r.d20(3);
    assert.equal(ev(swing(r), 'AttackResolved').natural, 3, 'one die again: the extra d20 was for the next attack only');
  });
  it('Undying Enmity used while bloodied: two extra d20s', () => {
    const u = card({ name: 'Undying Enmity', actionType: 'Free Action', effectLine: PROD.undying, usage: 'Encounter', type: 'Utility' }, 26);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), u.def] } });
    r.at('hero').hp = 10;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: u.def.id });
    r.d20(3, 4, 16);
    assert.equal(ev(swing(r), 'AttackResolved').natural, 16);
  });
  it('Sign of Challenge: against the target only, for the encounter', () => {
    const s = card({ name: 'Sign of Challenge', actionType: 'Minor Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'One nonminion creature in burst', effectLine: PROD.sign, usage: 'Daily', type: 'Feature' }, 21);
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(7, '1d8+4'), s.def] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        monster('orc2', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ],
      options: { autoPlayerReactions: true },
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: s.def.id, targetIds: ['orc'] });
    r.d20(3, 14);
    assert.equal(ev(swing(r), 'AttackResolved').natural, 14, 'the target: two dice');
    r.endTurn(); r.untilTurn('hero');
    r.d20(3, 14);
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc2'] }), 'AttackResolved').natural, 3, 'another enemy: one die');
  });
});

describe('O-REROLL-B — guards: a reroll with nothing to answer stays by hand', () => {
  it('Battle Awareness ("+10 to your initiative check" on a disliked initiative) and Sea Legs (an untracked balance check) are by hand', () => {
    const ba = card({ name: 'Battle Awareness', actionType: 'No Action', triggerLine: 'You roll initiative and dislike the result.', effectLine: 'You gain a +10 bonus to your initiative check.', usage: 'Daily', type: 'Utility' }, 10);
    assert.equal(ba.def.trigger, undefined);
    assert.match(ba.notes[0], /disliked initiative roll is not automated/);
    const sl = card({ name: 'Sea Legs', actionType: 'Free Action', triggerLine: 'You roll an Acrobatics check to balance or hop down, and you dislike the result.', effectLine: 'You reroll the Acrobatics check and keep the higher result.', usage: 'At-Will', type: 'Utility' }, 10);
    assert.deepEqual(sl.def.effect, []);
    assert.ok(sl.notes.some(n => /reroll of the check is not automated/.test(n)));
  });
});

describe('O-REROLL-B — O-REROLL-A\'s partial gaps', () => {
  it('Serpent\'s Resilience: after an unconfirmed crit the defender spends a healing surge once the damage is taken', () => {
    const f = feature("Serpent's Resilience", SERPENT);
    assert.equal(f.verdict, 'automated');
    const r = table({ hero: { triggers: f.triggers }, orc: { powers: [monsterAttack('Slam', 6, 'ac', '1d8+3', { basic: 'melee' })] } });
    const surges = r.at('hero').surges;
    r.untilTurn('orc');
    r.d20(20, 2).die(8, 4);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit', 'a normal hit');
    assert.equal(r.at('hero').surges, surges - 1, 'a surge spent');
    assert.equal(r.at('hero').hp, r.at('hero').maxHp, '7 damage, then the surge (7) heals it back');
  });
  it('Eyes of the Mage: forcing the reroll ends the power\'s other effects', () => {
    const e = card({ name: 'Eyes of the Mage', actionType: 'Minor Action', effectLine: PROD.eyes, usage: 'Daily', type: 'Utility' }, 22);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), e.def] }, orc: { powers: [monsterAttack('Slam', 6, 'ac', '1d8+3', { basic: 'melee' })] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: e.def.id });
    const mine = () => r.at('hero').conditions.filter(c => /eyes of the mage/i.test(c.sourceLabel ?? ''));
    // (The first sentence's +5 Perception and sight benefits are not modelled in the delve — no play effect; the grant is.)
    assert.ok(mine().length >= 1, 'the grant');
    const g = r.at('hero').conditions.find(c => !!c.data?.grant)!.data!.trigger!;
    assert.ok((g.then.effects ?? []).some(x => x.kind === 'endEffects'), "the forced reroll ends the power's effects");
    r.untilTurn('orc');
    r.d20(15, 2);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    assert.ok(rerolled(events));
    assert.equal(mine().length, 0, "the power's effects end immediately");
  });
  it('Mark of Six Fingers: the ally\'s head checks that the user sees the enemy', () => {
    const c = card({ name: 'Mark of Six Fingers', actionType: 'No Action', triggerLine: 'You roll a natural 1 on an attack roll or a saving throw.', effectLine: SIX_FINGERS, usage: 'Daily', type: 'Utility' }, 6);
    const g = [...(c.def.trigger?.then.effects ?? []), ...(c.def.effect ?? [])].flatMap(x => (x.kind === 'grantTrigger' ? [x] : []))[0];
    assert.ok(g);
    assert.deepEqual(g.trigger.also?.[0], { when: 'allyHit', filter: { range: 10, seesCounterpart: true } });
  });
});

void evs;
