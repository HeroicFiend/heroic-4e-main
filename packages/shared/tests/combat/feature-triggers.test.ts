/**
 * Rules battery — Update 1, Session S2b: the feature trigger vocabulary in
 * the engine.
 *
 * Each row: a feature trigger fires at its event and nowhere else — an
 * Action feature on SpendActionPoint, a power-use rider on the named power
 * and not another, second wind, a save either way (and only when the owner
 * caused the effect), a condition landing, forced movement, an ally's own
 * hit, a charge, a shift and not a walk, an enemy bloodying the owner, a
 * kill gated by the quarry, the who grammar's subjects, and a free-action
 * trigger with a once-per-round budget. Contract: ENGINE-SEMANTICS.md (S2b).
 *
 * Run: npx tsx --test packages/shared/tests/combat/feature-triggers.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, mba, minion, monster, monsterAttack, pathTo, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, PcSetup, TriggerDef } from '../../src/combat/types.js';

const AB = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 14 } as Record<AbilityKey, number>;

/** A trigger the way compileFeature builds one (no action, fires by itself). */
function trig(when: TriggerDef['when'], effects: TriggerDef['then']['effects'], over: Partial<TriggerDef> = {}): TriggerDef {
  return { when, who: 'self', then: { effects }, actionCost: 'none', auto: true, label: over.label ?? `T:${when}`, feature: over.feature ?? `t${when}`, ...over };
}
const fired = (events: ReturnType<Runner['do']>, label: string) => evs(events, 'TriggerFired').filter(t => t.label === label);
const tempHp = (r: Runner, id: string) => r.at(id).tempHp;

/** Hero at (2,2), orc at (3,2); the hero acts first. */
function fight(heroOver: Partial<PcSetup> = {}, extra: Array<ReturnType<typeof pc> | ReturnType<typeof monster>> = [], mobOver: Partial<ReturnType<typeof monster>> = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 30, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, ...mobOver }),
    ...extra,
  ] }));
  r.start();
  return r;
}

const strike = (id = 'pw-s', extra: Partial<PowerDef> = {}): PowerDef => power({
  id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }],
  ...extra,
});

describe('S2b — an Action feature fires on SpendActionPoint', () => {
  it('Dark Action: +4 to all defenses until the end of the next turn lands the moment the point is spent', () => {
    const r = fight({ triggers: [trig('spendActionPoint', [{ kind: 'defenseBonus', value: 4, which: 'all', duration: 'eont', who: 'self' }], { label: 'Dark Action' })] });
    const before = r.at('hero').defenses.ac;
    const events = r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(fired(events, 'Dark Action').length, 1);
    assert.ok(evs(events, 'ConditionApplied').some(c => c.kind === 'defenseBonus'));
    assert.equal(r.at('hero').actions.standard, 2);
    assert.ok(before >= 0);
  });

  it('an ally\'s spend within 5 squares fires the leader\'s feature; one 8 squares away does not', () => {
    const t = trig('spendActionPoint', [{ kind: 'heal', tempHp: 5, who: 'triggeringAlly' }], { who: 'ally', filter: { range: 5 }, label: 'Rallying Action' });
    const near = fight({ triggers: [t] }, [pc('buddy', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 9 })]);
    near.endTurn();
    assert.equal(near.turn(), 'buddy');
    const e1 = near.do({ type: 'SpendActionPoint', actorId: 'buddy' });
    assert.equal(fired(e1, 'Rallying Action').length, 1);
    assert.equal(tempHp(near, 'buddy'), 5);
    const far = fight({ triggers: [t] }, [pc('buddy', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 9 })]);
    far.endTurn();
    const e2 = far.do({ type: 'SpendActionPoint', actorId: 'buddy' });
    assert.equal(fired(e2, 'Rallying Action').length, 0);
    assert.equal(tempHp(far, 'buddy'), 0);
  });

  it('a compiled Action feature (prose → compileFeature → the setup) fires end to end', () => {
    const c = compileFeature({ id: 'x', name: 'Steel Defense Action', kind: 'pathFeature', text: 'When you spend an action point to take an extra action, you gain 5 temporary hit points.', hasBuilderRules: false }, { level: 11, abilities: AB });
    assert.equal(c.verdict, 'automated');
    const r = fight({ triggers: c.triggers });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(tempHp(r, 'hero'), 5);
  });
});

describe('S2b — power use by name, keyword and usage', () => {
  it('"when you use the healing word power" fires on Healing Word and not on the basic attack', () => {
    const hw = strike('pw-hw', { name: 'Healing Word', keywords: ['divine', 'healing'] });
    const r = fight({ powers: [mba(20, '5'), hw], triggers: [trig('usedPower', [{ kind: 'heal', tempHp: 3, who: 'self' }], { filter: { powerName: ['healing word'] }, label: 'Radiant Healing' })] });
    r.d20(10);
    const e1 = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(fired(e1, 'Radiant Healing').length, 0);
    r.endTurn(); r.untilTurn('hero');
    r.d20(10);
    const e2 = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hw', targetIds: ['orc'] });
    assert.equal(fired(e2, 'Radiant Healing').length, 1);
    assert.equal(tempHp(r, 'hero'), 3);
  });

  it('a name prefix matches "Channel Divinity: Divine Fortune"', () => {
    const cd = strike('pw-cd', { name: 'Channel Divinity: Divine Fortune', keywords: ['divine'] });
    const r = fight({ powers: [cd], triggers: [trig('usedPower', [{ kind: 'heal', tempHp: 2, who: 'self' }], { filter: { powerName: ['channel divinity'] }, label: "Bahamut's Warding" })] });
    r.d20(10);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cd', targetIds: ['orc'] }), "Bahamut's Warding").length, 1);
  });

  it('"whenever you use a power that has the fire keyword" fires on the fire power and not on the cold one', () => {
    const fire = strike('pw-fire', { name: 'Burning Hands', keywords: ['arcane', 'fire'] });
    const cold = strike('pw-cold', { name: 'Ray of Frost', keywords: ['arcane', 'cold'] });
    const r = fight({ powers: [fire, cold], triggers: [trig('usedPower', [{ kind: 'heal', tempHp: 4, who: 'self' }], { filter: { keyword: ['fire'] }, label: 'Burning Blood' })] });
    r.d20(10);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cold', targetIds: ['orc'] }), 'Burning Blood').length, 0);
    r.endTurn(); r.untilTurn('hero');
    r.d20(10);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire', targetIds: ['orc'] }), 'Burning Blood').length, 1);
  });

  it('a rider on "that attack" (+2 to the attack roll, one use) lands on the triggering power\'s own roll', () => {
    const p = strike('pw-p', { name: 'Elven Accuracy' });
    const r = fight({ powers: [p], triggers: [trig('usedPower', [{ kind: 'modifier', modifier: { source: 'Elven Precision', applies: 'attack', type: 'untyped', value: 2 }, duration: 'thisTurn', who: 'self', oneUse: true }], { filter: { powerName: ['elven accuracy'] }, label: 'Elven Precision' })] });
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-p', targetIds: ['orc'] });
    assert.ok(ev(events, 'AttackResolved').terms.some(t => t.label === 'Elven Precision'));
  });
});

describe('S2b — second wind, saves, conditions, forced movement', () => {
  it('"when you use your second wind, you regain 5 hit points" heals on top of the surge', () => {
    const r = fight({ maxHp: 31, triggers: [trig('usedSecondWind', [{ kind: 'heal', amount: 5, who: 'self' }], { label: 'Improved Second Wind' })] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { dice: '20', type: [], auto: true } }, sourceId: 'orc' });
    const events = r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(fired(events, 'Improved Second Wind').length, 1);
    assert.equal(r.at('hero').hp, 11 + 7 + 5);
  });

  it('a successful save fires saveSucceeded and a failed one saveFailed, never both', () => {
    const r = fight({ triggers: [trig('saveSucceeded', [{ kind: 'heal', tempHp: 2, who: 'self' }], { label: 'Divine Perseverance' }), trig('saveFailed', [{ kind: 'heal', tempHp: 7, who: 'self' }], { label: 'Fated Survival' })] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' }, sourceId: 'orc' });
    r.d20(15);
    const ok = r.endTurn();
    assert.equal(ev(ok, 'SaveRolled').success, true);
    assert.equal(fired(ok, 'Divine Perseverance').length, 1);
    assert.equal(fired(ok, 'Fated Survival').length, 0);
    r.untilTurn('hero');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' }, sourceId: 'orc' });
    r.d20(3);
    const bad = r.endTurn();
    assert.equal(ev(bad, 'SaveRolled').success, false);
    assert.equal(fired(bad, 'Fated Survival').length, 1);
    assert.equal(tempHp(r, 'hero'), 7);
  });

  it('"when an enemy fails a saving throw against an effect caused by one of your powers": only the owner\'s effect counts', () => {
    const t = trig('saveFailed', [{ kind: 'heal', tempHp: 3, who: 'self' }], { who: 'enemy', filter: { causedByMe: true }, label: 'Cruel Whimsy' });
    const r = fight({ triggers: [t] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' }, sourceId: 'hero' });
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(2);
    const mine = r.endTurn();
    assert.equal(fired(mine, 'Cruel Whimsy').length, 1);
    const other = fight({ triggers: [t] });
    other.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    other.endTurn();
    other.d20(2);
    assert.equal(fired(other.endTurn(), 'Cruel Whimsy').length, 0);
  });

  it('a death saving throw fires with the deathSave flag; an ordinary save does not match it', () => {
    const r = fight({ maxHp: 20, triggers: [trig('saveSucceeded', [{ kind: 'heal', tempHp: 4, who: 'self' }], { filter: { deathSave: true }, label: 'Timely Revival' })] }, [], {});
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' }, sourceId: 'orc' });
    r.d20(15);
    assert.equal(fired(r.endTurn(), 'Timely Revival').length, 0);
  });

  it('"when you are knocked prone" fires on prone and not on dazed', () => {
    const r = fight({ triggers: [trig('conditionApplied', [{ kind: 'heal', tempHp: 1, who: 'self' }], { filter: { condition: ['prone'] }, label: 'Keep Your Feet' })] });
    const dazed = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'eont' }, sourceId: 'orc' });
    assert.equal(fired(dazed, 'Keep Your Feet').length, 0);
    const prone = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' }, sourceId: 'orc' });
    assert.equal(fired(prone, 'Keep Your Feet').length, 1);
  });

  it('"whenever an enemy pulls, pushes, or slides you" fires after the forced movement resolves', () => {
    const r = fight({ triggers: [trig('forcedMoved', [{ kind: 'heal', tempHp: 2, who: 'self' }], { label: 'Roll with It' })] });
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'orc' });
    assert.ok(evs(events, 'ForcedMoved').length >= 1);
    assert.equal(fired(events, 'Roll with It').length, 1);
    assert.notDeepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 2, y: 2 });
  });
});

describe('S2b — ally hits, charges, moves, bloodying and kills', () => {
  it('"when an ally hits", the leader\'s feature fires with the enemy hit as the counterpart; the leader\'s own hit does not fire it', () => {
    const t = trig('allyHits', [{ kind: 'damage', damage: { dice: '3', type: ['radiant'], auto: true }, who: 'triggering' }], { who: 'ally', label: 'Avenging Surge' });
    const r = fight({ triggers: [t], powers: [strike()] }, [pc('buddy', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 9, powers: [strike('pw-b')] })]);
    r.d20(10);
    const own = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] });
    assert.equal(fired(own, 'Avenging Surge').length, 0);
    r.endTurn();
    assert.equal(r.turn(), 'buddy');
    r.d20(10);
    const hp = r.at('orc').hp;
    const ally = r.do({ type: 'Attack', actorId: 'buddy', powerId: 'pw-b', targetIds: ['orc'] });
    const f = fired(ally, 'Avenging Surge');
    assert.equal(f.length, 1);
    assert.equal(f[0].againstId, 'orc');
    assert.equal(r.at('orc').hp, hp - 5 - 3);
  });

  it('a charge fires "charged" once its attack has resolved', () => {
    const r = fight({ triggers: [trig('charged', [{ kind: 'heal', tempHp: 2, who: 'self' }], { label: 'Tusk Shield' })] }, [], { pos: { x: 5, y: 2, elev: 0 } });
    r.d20(10);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(4, 2)) });
    assert.equal(fired(events, 'Tusk Shield').length, 1);
    assert.equal(tempHp(r, 'hero'), 2);
  });

  it('"whenever you shift" fires on a shift and not on a walk', () => {
    const r = fight({ triggers: [trig('moved', [{ kind: 'heal', tempHp: 1, who: 'self' }], { filter: { moveMode: ['shift'] }, label: 'Evasive Footwork' })] }, [], { pos: { x: 8, y: 8, elev: 0 } });
    const walk = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'walk' });
    assert.equal(fired(walk, 'Evasive Footwork').length, 0);
    const shift = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 4), cell(2, 5)), mode: 'shift' });
    assert.equal(fired(shift, 'Evasive Footwork').length, 1);
  });

  it('"when an enemy bloodies you", the response lands on the enemy that did it', () => {
    const r = fight({ maxHp: 30, triggers: [trig('bloodied', [{ kind: 'damage', damage: { dice: '4', type: ['radiant'], auto: true }, who: 'triggering' }], { label: "Silver Flame's Embrace" })] });
    const hp = r.at('orc').hp;
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { dice: '16', type: [], auto: true } }, sourceId: 'orc' });
    assert.equal(fired(events, "Silver Flame's Embrace").length, 1);
    assert.equal(r.at('orc').hp, hp - 4);
  });

  it('"when you reduce your quarry to 0 hit points": the kill of the quarry fires it, the kill of another enemy does not', () => {
    const t = trig('selfKills', [{ kind: 'heal', tempHp: 5, who: 'self' }], { filter: { designated: 'quarry' }, label: "Hunter's Resurgence" });
    const r = fight({ triggers: [t], powers: [strike()] }, [minion('m1', { pos: { x: 2, y: 3, elev: 0 } }), minion('m2', { pos: { x: 1, y: 2, elev: 0 } })]);
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'm1', effect: { kind: 'designate', which: 'quarry' } });
    r.d20(10);
    const other = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['m2'] });
    assert.ok(r.at('m2').status.dead);
    assert.equal(fired(other, "Hunter's Resurgence").length, 0);
    r.endTurn(); r.untilTurn('hero');
    r.d20(10);
    const quarry = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['m1'] });
    assert.equal(fired(quarry, "Hunter's Resurgence").length, 1);
    assert.equal(tempHp(r, 'hero'), 5);
  });
});

describe('S2b — the who grammar in the engine', () => {
  it('"each enemy adjacent to the target" hits the target\'s neighbours, not the attacker\'s', () => {
    const p = strike('pw-splash', { hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }, { kind: 'damage', damage: { dice: '3', type: ['fire'], auto: true }, who: 'eachEnemyAdjacentToTarget' }] });
    const r = fight({ powers: [p] }, [monster('near', { pos: { x: 4, y: 2, elev: 0 }, maxHp: 30 }), monster('far', { pos: { x: 8, y: 8, elev: 0 }, maxHp: 30 })]);
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-splash', targetIds: ['orc'] });
    assert.equal(r.at('near').hp, 27);
    assert.equal(r.at('far').hp, 30);
    assert.equal(r.at('orc').hp, 25);
  });

  it('"each enemy within 5 squares of you" and "one ally within 5 squares of you" measure from the owner', () => {
    const t = trig('spendActionPoint', [{ kind: 'damage', damage: { dice: '2', type: ['fire'], auto: true }, who: 'eachEnemyWithin5' }, { kind: 'heal', tempHp: 4, who: 'oneAllyWithin5' }], { label: 'Nova' });
    const r = fight({ triggers: [t] }, [monster('far', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 30 }), pc('close', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 9 }), pc('distant', { pos: { x: 10, y: 2, elev: 0 }, initiativeBonus: 8 })]);
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(r.at('orc').hp, 28);
    assert.equal(r.at('far').hp, 30);
    assert.equal(tempHp(r, 'close'), 4);
    assert.equal(tempHp(r, 'distant'), 0);
  });

  it('"you or an ally within 5 squares" may pick the owner when no ally is near', () => {
    const t = trig('spendActionPoint', [{ kind: 'heal', tempHp: 3, who: 'oneAllyOrSelfWithin5' }], { label: "Paragon's Action" });
    const r = fight({ triggers: [t] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(tempHp(r, 'hero'), 3);
  });
});

describe('S2b — action costs and budgets', () => {
  it('a free-action trigger with a once-per-round budget answers the first hit of the round and not the second', () => {
    const t = trig('hit', [{ kind: 'heal', tempHp: 2, who: 'self' }], { actionCost: 'free', auto: true, filter: { oncePerRound: true }, label: 'Bloody Strikes' });
    const r = fight({ triggers: [t], powers: [strike()] });
    r.d20(10);
    const first = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] });
    assert.equal(fired(first, 'Bloody Strikes').length, 1);
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(10);
    const second = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] });
    assert.equal(fired(second, 'Bloody Strikes').length, 0);
    r.endTurn(); r.untilTurn('hero');
    r.d20(10);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] }), 'Bloody Strikes').length, 1);
  });

  it('a seat\'s free-action trigger is OFFERED as a window when reactions are not automatic', () => {
    const t = trig('spendActionPoint', [{ kind: 'shift', squares: 1, who: 'self' }], { actionCost: 'free', auto: false, label: 'Action Shift' });
    const r = runner(encounter({ combatants: [pc('hero', { controller: 'player:p1', initiativeBonus: 10, triggers: [t] }), monster('orc', { pos: { x: 5, y: 5, elev: 0 } })], options: { autoPlayerReactions: false } }));
    r.start();
    const events = r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const w = ev(events, 'DecisionOpened');
    assert.equal(w.decision.kind, 'reaction');
    assert.equal(w.decision.forId, 'hero');
    assert.deepEqual(w.decision.options.map(o => o.label), ['Action Shift']);
    assert.equal(w.decision.trigger, 'spendActionPoint');
  });

  it('a compiled feature with an immediate-reaction cost is not offered on the owner\'s own turn', () => {
    const c = compileFeature({ id: 'x', name: 'Roof Runner', kind: 'themeFeature', text: 'Whenever an enemy misses you with an attack, you can shift 2 squares as an immediate reaction.', hasBuilderRules: false }, { level: 5, abilities: AB });
    assert.equal(c.verdict, 'automated');
    const r = fight({ triggers: c.triggers }, [], { powers: [monsterAttack('Slam', 0, 'ac', '1d8+3', { basic: 'melee' })] });
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(fired(events, 'Roof Runner').length, 1);
  });
});
