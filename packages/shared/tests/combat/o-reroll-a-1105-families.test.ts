/**
 * 0.8.351 (lane O-REROLL-A) — the reroll families wired to the granted-trigger model, each compiled from its prod card
 * text (heroic4e.com/api/entries, read 2026-11-05) and played through the engine:
 *   - action-point grants (Guided, Hunter's, Excellence in Action; Felling and Ruthless Action's point as the price);
 *   - next-roll grants on others (Allied Accuracy, Second Chances, Feral Accuracy);
 *   - standing forced rerolls on enemies (Accursed Shroud, Eye of Ioun, Mark of Six Fingers, Serpent's Resilience);
 *   - bonuses one card adds to another card's reroll (Wild Elf Luck, Bowstring of Accuracy, Boon of Kukulkan, Serene Will).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-a-1105-families.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ev, evs, mba, monsterAttack, noEv, power } from './harness.js';
import type { GrantUse, PowerDef } from '../../src/combat/types.js';
import {
  ACCURSED_SHROUD, ALLIED_ACCURACY_EFFECT, BOWSTRING, EDUCATED, EXCELLENCE, EYE_OF_IOUN, FATED, FELLING, FERAL_ACCURACY, GUIDED, HUNTERS,
  KEEPERS, KUKULKAN, PRECISE, RUTHLESS, SECOND_CHANCES_HIT, SERENE_WILL, SERPENT, SIX_FINGERS, WILD_ELF_LUCK,
  card, feature, grantConds, grantsOf, rerolled, swing, table,
} from './o-reroll-a-1105-fixtures.js';

const slam = (): PowerDef => monsterAttack('Slam', 6, 'ac', '1d8+3', { basic: 'melee' });
const orcSwings = (r: ReturnType<typeof table>) => {
  const before = r.log.length;
  r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
  return r.log.slice(before);
};

describe('O-REROLL-A — action-point grants fire on the spend', () => {
  it('compiles every action-point reroll card of the brief to a spendActionPoint trigger carrying a grant', () => {
    const want: Array<[string, string, GrantUse['uses'], string]> = [
      ['Guided Action', GUIDED, 'nextRoll', 'thisTurn'], ["Keeper's Action", KEEPERS, 'nextRoll', 'thisTurn'], ['Educated Action', EDUCATED, 'nextRoll', 'eont'],
      ["Hunter's Action", HUNTERS, 'standing', 'thisTurn'], ['Precise Action', PRECISE, 'once', 'thisTurn'], ['Excellence in Action', EXCELLENCE, 'once', 'thisTurn'],
      ['Fated Action', FATED, 'once', 'thisTurn'],
    ];
    for (const [name, text, uses, clock] of want) {
      const f = feature(name, text);
      assert.equal(f.triggers.length, 1, name);
      const t = f.triggers[0];
      assert.equal(t.when, 'spendActionPoint', name);
      const g = grantsOf(t.then.effects)[0];
      assert.ok(g, `${name}: a grant`);
      assert.equal(g.grant?.uses, uses, name);
      assert.equal(g.duration, clock, name);
      assert.equal(g.trigger.when, 'missed', name);
    }
    assert.equal(grantsOf(feature('Precise Action', PRECISE).triggers[0].then.effects)[0].grant?.count, 2);
    assert.equal(grantsOf(feature('Excellence in Action', EXCELLENCE).triggers[0].then.effects)[0].trigger.filter?.apAttack, true, 'that attack only');
    assert.equal(feature("Hunter's Action", HUNTERS).triggers[0].filter?.apSpentOn, 'attack');
    // Fated Action: any single d20 — the attack roll and the saving throw; skill checks and initiative stay by hand.
    const fated = feature('Fated Action', FATED);
    assert.equal(grantsOf(fated.triggers[0].then.effects)[0].trigger.alsoWhen, 'saveFailed');
    assert.deepEqual(fated.notes, [], "re-pinned by O-REROLL-B: the skill-check half is made (skillCheckFailed); initiative is never rolled on the user's own turn");
  });

  it('Guided Action: spending the point grants the reroll; the next miss is rerolled, the one after is not', () => {
    const r = table({ hero: { triggers: feature('Guided Action', GUIDED).triggers } });
    r.d20(3); assert.ok(!rerolled(swing(r)), 'no grant before the point is spent');
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(grantConds(r, 'hero').length, 1);
    r.d20(3, 17);
    const events = swing(r);
    assert.ok(rerolled(events));
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(grantConds(r, 'hero').length, 0);
  });

  it("Hunter's Action: every attack roll of the turn after the point bought an attack is rerolled on a miss", () => {
    const r = table({ hero: { triggers: feature("Hunter's Action", HUNTERS).triggers } });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(grantConds(r, 'hero').length, 0, 'the point is not used for an attack yet');
    r.d20(3, 4); assert.ok(rerolled(swing(r)));
    assert.equal(grantConds(r, 'hero').length, 1);
    r.d20(2, 5); assert.ok(rerolled(swing(r)), 'the second attack of the turn too');
    r.endTurn();
    assert.equal(grantConds(r, 'hero').length, 0);
  });

  it('Excellence in Action: only the attack the point bought, once', () => {
    const r = table({ hero: { triggers: feature('Excellence in Action', EXCELLENCE).triggers } });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(3, 4); assert.ok(rerolled(swing(r)), "the point's attack");
    r.d20(3); assert.ok(!rerolled(swing(r)), "the other standard action's attack");
  });

  it("Felling Action: the owner's action point lets an ally who sees it reroll its miss (the point is spent)", () => {
    const f = feature('Felling Action', FELLING);
    assert.equal(f.verdict, 'automated');
    assert.equal(f.triggers[0].when, 'allyMisses');
    assert.equal(f.triggers[0].actionPointCost, 1);
    const r = table({ ally: { triggers: f.triggers } });
    const ap = r.at('ally').actions.actionPoints;
    r.d20(3, 16);
    const events = swing(r, 'hero');
    assert.ok(rerolled(events));
    assert.equal(r.at('ally').actions.actionPoints, ap - 1);
  });

  // Re-pinned by 0.8.351 O-REROLL-B: the price is read now (1d10 + one-half level damage on each reroll) — the grant is made
  // with it (o-reroll-b-1105-shapes.test.ts plays it); a price still unread keeps the refusal (step 0 of readRerollFeature).
  it('Shed Bulk for Speed: the grant is made with its printed price (O-REROLL-B)', () => {
    const f = feature('Shed Bulk for Speed', 'When you spend an action point to take an extra action, you can reroll two different attack rolls before the end of your next turn. When you make one of these rerolls, you take 1d10 + one-half your level damage and use either result.');
    assert.equal(f.verdict, 'automated');
    assert.equal(f.triggers[0].when, 'spendActionPoint');
    assert.ok(grantsOf(f.triggers[0].then.effects)[0].trigger.then.effects?.some(e => e.kind === 'damage'), 'the price rides the reroll');
  });

  it('Ruthless Action: only against the quarry that is a humanoid', () => {
    const t = feature('Ruthless Action', RUTHLESS).triggers[0];
    assert.equal(t.when, 'missed');
    assert.equal(t.actionPointCost, 1);
    assert.equal(t.filter?.designated, 'quarry');
    assert.deepEqual(t.filter?.otherIs, { kind: 'target.creatureType', any: ['humanoid'] });
  });
});

describe('O-REROLL-A — next-roll grants on others', () => {
  it("Allied Accuracy: the chosen ally's next roll against the target is rerolled", () => {
    const c = card({ name: 'Allied Accuracy', attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One enemy', attackLine: 'Wisdom vs. AC', hitLine: '1[W] + Wisdom modifier radiant damage.', effectLine: ALLIED_ACCURACY_EFFECT }, 3);
    const g = grantsOf(c.def.effect)[0];
    assert.deepEqual({ who: g.who, duration: g.duration, grant: g.grant, when: g.trigger.when, filter: g.trigger.filter }, { who: 'oneAllyWithin5', duration: 'eont', grant: { uses: 'nextRoll', spentBy: 'anyRoll' }, when: 'missed', filter: { onlyOther: 'target' } });
    const aa = mba(7, '1d8+4', { id: 'pw-aa', name: 'Allied Accuracy', usage: { kind: 'encounter' }, effect: [g] });
    const r = table({ hero: { powers: [aa] } });
    r.d20(15);
    swing(r, 'hero', 'pw-aa');
    assert.equal(grantConds(r, 'ally').length, 1, 'the ally holds it');
    assert.equal(grantConds(r, 'ally')[0].data!.trigger!.filter?.otherId, 'orc', 'bound to the target');
    r.untilTurn('ally');
    r.d20(3, 18);
    const events = swing(r, 'ally');
    assert.ok(rerolled(events));
    assert.equal(grantConds(r, 'ally').length, 0);
  });

  it("Allied Accuracy: a HIT against the target spends it too (the next attack roll, not the next miss)", () => {
    const c = card({ name: 'Allied Accuracy', attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One enemy', attackLine: 'Wisdom vs. AC', hitLine: '1[W] + Wisdom modifier radiant damage.', effectLine: ALLIED_ACCURACY_EFFECT }, 3);
    const aa = mba(7, '1d8+4', { id: 'pw-aa', name: 'Allied Accuracy', usage: { kind: 'encounter' }, effect: grantsOf(c.def.effect) });
    const r = table({ hero: { powers: [aa] } });
    r.d20(15); swing(r, 'hero', 'pw-aa');
    r.untilTurn('ally');
    r.state.combatants.ally.actions.standard = 2;
    r.d20(15); assert.ok(!rerolled(swing(r, 'ally')));
    assert.equal(grantConds(r, 'ally').length, 0, 'spent by the hit');
    r.d20(3); assert.ok(!rerolled(swing(r, 'ally')));
  });

  it("Second Chances: each ally within 3 squares of the target holds one reroll until the start of the user's next turn", () => {
    const c = card({ name: 'Second Chances', attackType: 'Ranged 10', rangeLine: 'Ranged 10', target: 'One creature', attackLine: 'Charisma vs. Will', hitLine: SECOND_CHANCES_HIT }, 27);
    const g = grantsOf(c.def.hit)[0];
    assert.deepEqual({ who: g.who, duration: g.duration, grant: g.grant }, { who: 'eachAllyWithin3OfTarget', duration: 'sont', grant: { uses: 'once' } });
    assert.equal(g.trigger.offer, true, 'a counted grant is offered to a seat');
    const sc = mba(7, '1d8+4', { id: 'pw-sc', name: 'Second Chances', usage: { kind: 'encounter' }, hit: c.def.hit });
    const r = table({ hero: { powers: [sc] } });
    r.d20(15); swing(r, 'hero', 'pw-sc');
    assert.equal(grantConds(r, 'ally').length, 1);
    assert.equal(grantConds(r, 'hero').length, 0, 'the user is not its own ally');
    r.untilTurn('ally');
    r.d20(3, 18);
    assert.ok(rerolled(swing(r, 'ally')));
  });

  it('Feral Accuracy: a standing reroll of melee and close misses until the end of the next turn', () => {
    const c = card({ name: 'Feral Accuracy', usage: 'Daily', actionType: 'Minor Action', type: 'Utility', effectLine: FERAL_ACCURACY }, 12);
    const g = grantsOf(c.def.effect)[0];
    assert.deepEqual({ duration: g.duration, grant: g.grant, kinds: g.trigger.filter?.attackKind }, { duration: 'eont', grant: { uses: 'standing' }, kinds: ['melee', 'close'] });
    assert.deepEqual(c.notes, []);
  });
});

describe('O-REROLL-A — standing forced rerolls on enemies', () => {
  it('Accursed Shroud: the cursed creature rerolls its hits while the curse holds', () => {
    const c = card({ name: 'Accursed Shroud', usage: 'Daily', type: 'Utility', attackType: 'Ranged 10', rangeLine: 'Ranged 10', target: 'One creature', effectLine: ACCURSED_SHROUD }, 12);
    assert.deepEqual(c.notes, []);
    const shroud = power({ id: 'pw-shroud', name: 'Accursed Shroud', action: 'standard', usage: { kind: 'daily' }, kind: 'utility', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, effect: c.def.effect });
    const r = table({ hero: { powers: [mba(7, '1d8+4'), shroud] }, orc: { powers: [slam()] } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shroud', targetIds: ['orc'] });
    assert.ok(r.at('orc').designations.cursedBy.includes('hero'));
    assert.equal(grantConds(r, 'orc').length, 1, 'the cursed creature holds it');
    r.untilTurn('orc');
    r.d20(15, 2); // 15 + 6 = 21 hits AC 18; the forced reroll 2 + 6 = 8 misses
    const res = ev(orcSwings(r), 'AttackResolved');
    assert.equal(res.rerolled, true);
    assert.equal(res.outcome, 'miss');
    assert.equal(grantConds(r, 'orc').length, 1, 'standing: still there');
  });

  it('Eye of Ioun: once, the user forces the creature it hit to reroll a hit against it', () => {
    const c = card({ name: 'Eye of Ioun', usage: 'Daily', actionType: 'Free Action', type: 'Utility', triggerLine: 'You hit with an attack using this holy symbol', effectLine: EYE_OF_IOUN }, 8);
    assert.deepEqual(c.notes, []);
    const g = grantsOf(c.def.trigger?.then.effects)[0];
    assert.deepEqual({ grant: g.grant, when: g.trigger.when, who: g.trigger.who, filter: g.trigger.filter, duration: g.duration }, { grant: { uses: 'once' }, when: 'hit', who: 'enemy', filter: { onlyActor: 'target' }, duration: 'encounter' });
    const r = table({ hero: { powers: [mba(7, '1d8+4', { effect: [g] })] }, orc: { powers: [slam()] } });
    r.d20(15); swing(r);
    assert.equal(grantConds(r, 'hero')[0].data!.trigger!.filter?.actorId, 'orc');
    r.untilTurn('orc');
    r.d20(15, 2);
    assert.equal(ev(orcSwings(r), 'AttackResolved').outcome, 'miss');
    assert.equal(grantConds(r, 'hero').length, 0, 'spent');
  });

  it("Mark of Six Fingers: the once-per-encounter forced reroll rides the daily power's effect (an enemy within 10 the user sees, on the user or an ally)", () => {
    const c = card({ name: 'Mark of Six Fingers', usage: 'Daily', actionType: 'No Action', type: 'Utility', triggerLine: 'You roll a natural 1 on an attack roll or a saving throw.', effectLine: SIX_FINGERS }, 6);
    const g = grantsOf(c.def.trigger?.then.effects)[0];
    assert.deepEqual({ grant: g.grant, filter: g.trigger.filter, also: g.trigger.also, cost: g.trigger.actionCost }, { grant: { uses: 'once' }, filter: { range: 10, seesSubject: true }, also: [{ when: 'allyHit', filter: { range: 10, seesCounterpart: true } }], cost: 'free' }); // re-pinned by O-REROLL-B: the ally's head checks sight to the enemy
    // The ally's head: the orc hits the ALLY, the user forces the reroll.
    const r = table({ hero: { powers: [mba(7, '1d8+4', { effect: [g] })] }, orc: { powers: [slam()] } });
    r.d20(15); swing(r);
    r.untilTurn('orc');
    r.d20(15, 2);
    const before = r.log.length;
    r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    const res = ev(r.log.slice(before), 'AttackResolved');
    assert.equal(res.rerolled, true);
    assert.equal(grantConds(r, 'hero').length, 0);
  });

  it("Serpent's Resilience: a crit against the owner is rerolled at -5; a miss on the reroll leaves a normal hit; a plain hit is not touched", () => {
    const f = feature("Serpent's Resilience", SERPENT);
    assert.deepEqual(f.notes, [], 're-pinned by O-REROLL-B: the healing surge is spent after an unconfirmed crit');
    const r = table({ hero: { triggers: f.triggers }, orc: { powers: [slam()] } });
    r.untilTurn('orc');
    r.d20(20, 5); // a natural 20, then 5 + 6 - 5 = 6: not confirmed
    const out = orcSwings(r);
    const res = ev(out, 'AttackResolved');
    assert.equal(res.outcome, 'hit', 'a normal hit, never a miss');
    const reroll = evs(out, 'RollMade').find(m => (m.label ?? '').endsWith('(reroll)'));
    assert.ok(reroll?.breakdown.some(t => t.value === -5), 'the -5 is on the reroll');
    r.endTurn(); r.untilTurn('orc');
    r.d20(20, 19); // confirmed: 19 + 6 - 5 = 20 hits
    assert.equal(ev(orcSwings(r), 'AttackResolved').outcome, 'crit');
    r.endTurn(); r.untilTurn('orc');
    r.d20(15);
    noEv(orcSwings(r), 'TriggerFired');
  });
});

describe("O-REROLL-A — bonuses one card adds to another card's reroll", () => {
  const elvenAccuracy = (): PowerDef => power({
    id: 'pw-ea', name: 'Elven Accuracy', action: 'free', usage: { kind: 'encounter' }, kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    trigger: { when: 'madeAttackRoll', who: 'self', actionCost: 'free', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] }, label: 'Elven Accuracy' },
  });

  it('Wild Elf Luck: +1d4 rolled onto the elven accuracy reroll', () => {
    const f = feature('Wild Elf Luck', WILD_ELF_LUCK, 'feat');
    assert.deepEqual(f.modifiers.map(m => ({ applies: m.applies, dice: m.dice, by: m.rerollBy })), [{ applies: 'reroll', dice: '1d4', by: ['elven accuracy'] }]);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), elvenAccuracy()], modifiers: f.modifiers } });
    r.d20(3, 7).die(4, 3); // the reroll 7 + 7 + 3 = 17 hits AC 17
    const res = ev(swing(r), 'AttackResolved');
    assert.equal(res.total, 17);
    assert.equal(res.outcome, 'hit');
  });

  it('Bowstring of Accuracy: +2 only with an eladrin (Fey Step) or drow ally within 10 squares', () => {
    const f = feature('Bowstring of Accuracy', BOWSTRING, 'itemProperty');
    assert.equal(f.verdict, 'automated');
    const feyStep = power({ id: 'pw-fey', name: 'Fey Step', action: 'move', usage: { kind: 'encounter' }, kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' } });
    const without = table({ hero: { powers: [mba(7, '1d8+4'), elvenAccuracy()], modifiers: f.modifiers } });
    without.d20(3, 8);
    assert.equal(ev(swing(without), 'AttackResolved').total, 15);
    const withEladrin = table({ hero: { powers: [mba(7, '1d8+4'), elvenAccuracy()], modifiers: f.modifiers }, ally: { powers: [mba(7, '1d8+2'), feyStep] } });
    withEladrin.d20(3, 8);
    assert.equal(ev(swing(withEladrin), 'AttackResolved').total, 17);
  });

  it('Boon of Kukulkan: +2 power bonus to any attack reroll (0.8.353 O-REROLL-C: and a skill check\'s — no note left)', () => {
    const f = feature('Boon of Kukulkan', KUKULKAN, 'itemProperty');
    assert.deepEqual(f.notes, []);
    assert.equal(f.modifiers[0].rerollChecks, true);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), elvenAccuracy()], modifiers: f.modifiers } });
    r.d20(3, 8);
    assert.equal(ev(swing(r), 'AttackResolved').total, 17);
  });

  it('Serene Will: a missed attack vs Will is rerolled; +2 only when the attack deals no damage', () => {
    const f = feature('Serene Will', SERENE_WILL);
    assert.equal(f.verdict, 'automated');
    assert.equal(f.triggers[0].when, 'missed', 'it had read as an enemy attacking you');
    const willDamage = mba(7, '1d8+4', { id: 'pw-wd', attack: { vs: 'will', bonus: 7, kind: 'melee', weapon: true } });
    const willNoDamage = mba(7, '1d8+4', { id: 'pw-wn', attack: { vs: 'will', bonus: 7, kind: 'melee', weapon: true }, hit: [{ kind: 'condition', condition: 'dazed', duration: 'eont' }] });
    const r = table({ hero: { powers: [willDamage, willNoDamage], triggers: f.triggers } });
    r.state.combatants.hero.actions.standard = 3;
    r.d20(1, 4); // Will 12: the reroll 4 + 7 = 11 misses
    assert.equal(ev(swing(r, 'hero', 'pw-wd'), 'AttackResolved').total, 11);
    r.d20(1, 4); // with no damage: +2 → 13 hits Will 12
    const res = ev(swing(r, 'hero', 'pw-wn'), 'AttackResolved');
    assert.equal(res.total, 13);
    assert.equal(res.outcome, 'hit');
  });
});
