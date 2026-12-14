/**
 * Rules battery — Session E, "every rule for real": the ten wrongs the
 * rules audit found on the held build, each with its own row.
 * Contract: ENGINE-SEMANTICS.md (Session E corrections) + RC/PHB citations.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, dagger, encounter, ev, evs, longsword, monster, noEv, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';

function melee(id: string, bonus: number, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    ...extra,
  });
}

describe('Appendix D #29 — "an ally gains…" never lands on the enemy (Lance of Faith)', () => {
  const lance = power({
    id: 'pw-lance', name: 'Lance of Faith', keywords: ['divine', 'implement', 'radiant'],
    area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ref', bonus: 8, kind: 'ranged' },
    hit: [{ kind: 'damage', damage: { dice: '1d8', flat: 3, type: ['radiant'] } }],
    effect: [{ kind: 'attackBonus', value: 2, duration: 'eont', who: 'ally' }],
  });

  it('the +2 goes to an ally of the cleric, not to the target', () => {
    // GIVEN — cleric, a fighter ally next to the orc, the orc
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'cleric', role: 'leader', powers: [lance] }),
      pc('fighter', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'cleric', powerId: 'pw-lance', targetIds: ['orc'] });
    // THEN
    const applied = evs(events, 'ConditionApplied').filter(e => e.kind === 'attackBonus');
    assert.equal(applied.length, 1);
    assert.equal(applied[0].targetId, 'fighter');
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'attackBonus'), false);
    assert.equal(r.at('fighter').conditions.some(c => c.kind === 'attackBonus'), true);
  });

  it('with no ally in the fight the rider does nothing (never the enemy, never the cleric)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'cleric', powers: [lance] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'cleric', powerId: 'pw-lance', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'ConditionApplied').filter(e => e.kind === 'attackBonus').length, 0);
  });
});

describe('Appendix D #31 — Twin Strike swings the off-hand weapon second', () => {
  it('two attacks with two weapons: longsword then dagger', () => {
    // GIVEN — ranger wielding a longsword (1d8) and a dagger (1d4)
    const twin = melee('pw-twin', 9, { name: 'Twin Strike', targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 } });
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'ranger', role: 'striker', powers: [twin], weapon: longsword, offHand: dagger }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    // WHEN — both hit
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-twin', targetIds: ['orc'] });
    // THEN
    const dmg = evs(events, 'RollMade').filter(e => e.kind === 'damage');
    assert.equal(dmg.length, 2);
    assert.ok(dmg[0].expr.startsWith('1d8'), dmg[0].expr);
    assert.ok(dmg[1].expr.startsWith('1d4'), dmg[1].expr);
  });

  it('with a shield in the off hand both swings use the main weapon', () => {
    // GIVEN
    const twin = melee('pw-twin2', 9, { name: 'Twin Strike', targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 } });
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [twin], weapon: longsword, offHand: { name: 'Heavy Shield', dieExpr: '1d4', groups: [], properties: [], shield: true } }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-twin2', targetIds: ['orc'] });
    // THEN
    const dmg = evs(events, 'RollMade').filter(e => e.kind === 'damage');
    assert.equal(dmg.length, 2);
    assert.ok(dmg.every(d => d.expr.startsWith('1d8')), dmg.map(d => d.expr).join(', '));
  });
});

describe('Appendix D #32 — an Effect-line "each ally" heal applies once per use (Beacon of Hope)', () => {
  it('three enemies hit, the ally in the burst is healed once', () => {
    // GIVEN — close burst 3 vs Will hitting each enemy; Effect: allies in the burst regain 5
    const beacon = power({
      id: 'pw-beacon', name: 'Beacon of Hope', keywords: ['divine', 'healing', 'implement'],
      usage: { kind: 'daily' }, area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'will', bonus: 30, kind: 'close' },
      hit: [{ kind: 'condition', condition: 'weakened', duration: 'eont' }],
      effect: [{ kind: 'heal', amount: 5, who: 'eachAllyInArea' }],
    });
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 10, className: 'cleric', powers: [beacon] }),
      pc('fighter', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 5, hp: 20 }),
      monster('orc1', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 0 }),
      monster('orc2', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('orc3', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15, 15);
    const events = r.do({ type: 'Attack', actorId: 'cleric', powerId: 'pw-beacon' });
    // THEN — one heal, +5, not ×3
    const heals = evs(events, 'Healed').filter(e => e.targetId === 'fighter');
    assert.equal(heals.length, 1);
    assert.equal(r.at('fighter').hp, 25);
    assert.equal(evs(events, 'AttackResolved').length, 3);
  });
});

describe('Appendix D #30 — Healer\'s Lore adds to cleric healing powers', () => {
  const lore = { id: 'mod-lore', source: "Healer's Lore", applies: 'healing' as const, type: 'untyped' as const, value: 3, predicate: { kind: 'and' as const, all: [{ kind: 'keyword' as const, any: ['healing'] }, { kind: 'power.class' as const, any: ['cleric'] }] } };
  const word = power({
    id: 'pw-word', name: 'Healing Word', keywords: ['divine', 'healing'], className: 'cleric', action: 'minor',
    usage: { kind: 'encounter', uses: 2 }, area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
    effect: [{ kind: 'heal', amount: 5, who: 'target' }],
  });
  const potionLike = power({
    id: 'pw-tonic', name: 'Tonic', keywords: ['item'], className: 'cleric', action: 'minor',
    area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
    effect: [{ kind: 'heal', amount: 5, who: 'target' }],
  });

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'cleric', powers: [word, potionLike], modifiers: [lore] }),
      pc('fighter', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, hp: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }

  it('a healing-keyword cleric power heals +Wis', () => {
    // GIVEN
    const r = setup();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-word', targetIds: ['fighter'] });
    // THEN
    assert.equal(ev(events, 'Healed').amount, 8);
    assert.equal(r.at('fighter').hp, 18);
  });

  it('a heal without the healing keyword gets nothing from the feature', () => {
    // GIVEN
    const r = setup();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-tonic', targetIds: ['fighter'] });
    // THEN
    assert.equal(ev(events, 'Healed').amount, 5);
  });
});

describe('Conditional defense modifiers apply against the attack they name', () => {
  it('"+2 AC vs opportunity attacks" raises AC only for the OA', () => {
    // GIVEN — the hero's shield feat; the orc's melee basic +6 vs AC 18
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, modifiers: [
        { id: 'mod-oa', source: 'Defensive Mobility', applies: 'defense', type: 'feat', value: 2, defenses: ['ac'], predicate: { kind: 'opportunityAttack' } },
      ] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
    ] }));
    r.start();
    // WHEN — the orc's normal attack, then the hero walks away and provokes
    r.d20(10);
    const normal = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    r.endTurn();
    r.d20(10);
    const moved = r.do({ type: 'Move', actorId: 'hero', path: [cell(1, 2)], mode: 'walk' });
    // THEN
    assert.equal(ev(normal, 'AttackResolved').defenseValue, 18);
    const oa = evs(moved, 'AttackResolved')[0];
    assert.ok(oa, 'the orc took its opportunity attack');
    assert.equal(oa.defenseValue, 20);
    assert.ok(oa.defenseTerms.some(t => t.label === 'Defensive Mobility'));
  });
});

describe('Save bonuses against an effect type', () => {
  const charmSave = { id: 'mod-fey', source: 'Fey Origin', applies: 'save' as const, type: 'racial' as const, value: 5, predicate: { kind: 'keyword' as const, any: ['charm'] } };

  it('+5 to saves vs charm applies to a charm effect and to nothing else', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, modifiers: [charmSave] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds', data: { keywords: ['charm'] } }, sourceId: 'orc', label: 'Beguiling Strands' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds', data: { keywords: ['cold'] } }, sourceId: 'orc', label: 'Frost' });
    // WHEN — both saves roll a 6
    r.d20(6, 6);
    const events = r.endTurn();
    // THEN
    const saves = evs(events, 'SaveRolled');
    assert.equal(saves.length, 2);
    const charm = saves.find(s => s.kind === 'dazed')!;
    const cold = saves.find(s => s.kind === 'slowed')!;
    assert.equal(charm.total, 11);
    assert.equal(charm.success, true);
    assert.equal(cold.total, 6);
    assert.equal(cold.success, false);
  });
});

describe('Power requirements are enforced', () => {
  it('"you must be wielding two melee weapons" refuses a one-weapon hero and admits a two-weapon one', () => {
    // GIVEN
    const twin = melee('pw-req', 9, { name: 'Twin Strike', requirement: 'You must be wielding two melee weapons or a ranged weapon.', targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 } });
    const one = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [twin], weapon: longsword, offHand: null }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    one.start();
    const two = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [twin], weapon: longsword, offHand: dagger }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    two.start();
    // WHEN / THEN
    const legOne = one.check({ type: 'Attack', actorId: 'ranger', powerId: 'pw-req', targetIds: ['orc'] });
    assert.equal(legOne.legal, false);
    assert.ok(legOne.reasons.some(x => /requires/.test(x)), legOne.reasons.join('; '));
    assert.equal(two.check({ type: 'Attack', actorId: 'ranger', powerId: 'pw-req', targetIds: ['orc'] }).legal, true);
  });

  it('a compiled `requires` predicate is honoured (prone target)', () => {
    // GIVEN
    const stomp = melee('pw-stomp', 9, { name: 'Stomp', requires: { kind: 'target.has', condition: 'prone' } });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [stomp] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN / THEN
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-stomp', targetIds: ['orc'] }).legal, false);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-stomp', targetIds: ['orc'] }).legal, true);
  });
});

describe('Aid Another is scoped to one enemy and one use (RC p.238)', () => {
  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      pc('aider', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('striker', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, powers: [melee('pw-s', 5, { name: 'Strike' })] }),
      monster('orc1', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      monster('orc2', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    return r;
  }

  it('the +2 applies only against the aided enemy, and only once', () => {
    // GIVEN — aid succeeds (DC 10 + half level) against orc1
    const r = setup();
    r.d20(15);
    const aid = r.do({ type: 'AidAnother', actorId: 'aider', allyId: 'striker', mode: 'attack', targetId: 'orc1' });
    assert.equal(ev(aid, 'AidedAnother').success, true);
    r.endTurn();
    // WHEN — the striker swings at orc2, then orc1, then orc1 again
    r.d20(10);
    const vsOther = r.do({ type: 'Attack', actorId: 'striker', powerId: 'pw-s', targetIds: ['orc2'] });
    r.do({ type: 'SpendActionPoint', actorId: 'striker' });
    r.d20(10);
    const vsAided = r.do({ type: 'Attack', actorId: 'striker', powerId: 'pw-s', targetIds: ['orc1'] });
    const again = r.check({ type: 'Attack', actorId: 'striker', powerId: 'pw-s', targetIds: ['orc1'] });
    // THEN
    assert.equal(ev(vsOther, 'AttackResolved').terms.some(t => /aided/.test(t.label)), false);
    assert.equal(ev(vsAided, 'AttackResolved').terms.some(t => /aided/.test(t.label)), true);
    assert.equal(again.preview?.perTarget?.[0]?.terms.some(t => /aided/.test(t.label)) ?? false, false);
    assert.equal(r.at('striker').conditions.some(c => c.kind === 'attackBonus'), false);
  });

  it('the aided enemy must be adjacent to the aider', () => {
    // GIVEN
    const r = setup();
    r.do({ type: 'Move', actorId: 'aider', path: [cell(1, 2)], mode: 'shift' });
    // WHEN
    const leg = r.check({ type: 'AidAnother', actorId: 'aider', allyId: 'striker', mode: 'attack', targetId: 'orc1' });
    // THEN
    assert.equal(leg.legal, false);
  });
});

describe('Melee attacks need line of effect', () => {
  it('a wall segment between two adjacent squares stops the swing', () => {
    // GIVEN — hero at (2,2), orc at (3,2), a wall on the edge between them
    const bf = { ...encounter({ combatants: [] }).battlefield, walls: [{ a: { x: 2, y: 2 }, b: { x: 3, y: 2 } }] };
    const r = runner(encounter({ battlefield: bf, combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [melee('pw-wall', 9)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-wall', targetIds: ['orc'] });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /wall/.test(x)), leg.reasons.join('; '));
    // and diagonally around the wall the swing is fine
    r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-wall', targetIds: ['orc'] }).legal, true);
  });
});

describe('Reliable dailies and shared use pools', () => {
  it('a reliable daily that misses is not expended', () => {
    // GIVEN
    const brute = melee('pw-brute', 5, { name: 'Brute Strike', usage: { kind: 'daily', reliable: true } });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [brute] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN — a miss
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-brute', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(r.at('hero').powers[0].expended, false);
    noEv(events, 'CommandRejected');
  });

  it('two powers drawing on one pool share its uses', () => {
    // GIVEN — Healing Infusion: two powers, one pool of 2 uses
    const mk = (id: string, name: string): PowerDef => power({
      id, name, keywords: ['healing'], action: 'minor', usage: { kind: 'encounter', uses: 2, pool: 'healingInfusion' },
      area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
      effect: [{ kind: 'heal', amount: 5, who: 'target' }],
    });
    const r = runner(encounter({ combatants: [
      pc('artificer', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [mk('pw-cure', 'Curative Admixture'), mk('pw-resist', 'Resistive Formula')], hp: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.do({ type: 'UsePower', actorId: 'artificer', powerId: 'pw-cure', targetIds: ['artificer'] });
    r.do({ type: 'UsePower', actorId: 'artificer', powerId: 'pw-resist', targetIds: ['artificer'] });
    const third = r.check({ type: 'UsePower', actorId: 'artificer', powerId: 'pw-cure', targetIds: ['artificer'] });
    // THEN
    assert.equal(r.at('artificer').usage.pools?.healingInfusion, 0);
    assert.equal(third.legal, false);
    assert.ok(third.reasons.some(x => /healingInfusion/.test(x)), third.reasons.join('; '));
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('artificer').usage.pools?.healingInfusion, 2);
  });
});

describe('Timed generic modifiers and delegated basic attacks (lane A vocabulary requests)', () => {
  it('"+2 power bonus to damage rolls until the end of your next turn" rides the next attack and expires', () => {
    // GIVEN — a utility that grants the bonus, then a strike with 5 flat damage
    const rally = power({ id: 'pw-rally', name: 'Rally', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'modifier', modifier: { source: 'Rally', applies: 'damage', type: 'power', value: 2 }, duration: 'eont', who: 'self' }] });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rally, melee('pw-hit', 9, { hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    // WHEN
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-rally' });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hit', targetIds: ['orc'] });
    // THEN — 5 + 2, and the bonus is gone after the hero's next turn ends
    assert.equal(ev(events, 'DamageApplied').amount, 7);
    r.endTurn();
    r.untilTurn('hero');
    r.endTurn();
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'modifier'), false);
  });

  it('a skill bonus and a speed bonus reach the checks and the move budget', () => {
    // GIVEN
    const boost = power({ id: 'pw-boost', name: 'Boost', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [
        { kind: 'modifier', modifier: { source: 'Boost', applies: 'skill', skill: 'Athletics', type: 'power', value: 5 }, duration: 'encounter', who: 'self' },
        { kind: 'modifier', modifier: { source: 'Boost', applies: 'speed', type: 'power', value: 2 }, duration: 'encounter', who: 'self' },
      ] });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5, powers: [boost] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-boost' });
    // WHEN
    r.d20(10);
    const check = r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'Athletics', dc: 20 });
    const seven = r.check({ type: 'Move', actorId: 'hero', path: [cell(3, 2), cell(4, 2), cell(5, 2), cell(6, 2), cell(7, 2), cell(8, 2), cell(8, 3)], mode: 'walk' });
    // THEN — 10 + 4 (Str) + 0 (half level) + 5 = 19 fails DC 20; speed 5 + 2 = 7 squares is legal
    assert.equal(ev(check, 'SkillChecked').total, 19);
    assert.equal(seven.legal, true);
  });

  it('"one ally adjacent to the target makes a melee basic attack" is swung by that ally', () => {
    // GIVEN — Hammer and Anvil: the warlord hits, the adjacent fighter swings
    const hammer = melee('pw-hammer', 9, { name: 'Hammer and Anvil', hit: [
      { kind: 'damage', damage: { flat: 5, type: [] } },
      { kind: 'usePower', power: '$mba', by: 'ally', who: 'target' },
    ] });
    const r = runner(encounter({ combatants: [
      pc('warlord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'warlord', powers: [hammer] }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    // WHEN — both hit
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'warlord', powerId: 'pw-hammer', targetIds: ['orc'] });
    // THEN
    const declared = evs(events, 'AttackDeclared');
    assert.equal(declared.length, 2);
    assert.equal(declared[1].attackerId, 'fighter');
    assert.equal(declared[1].targetIds[0], 'orc');
    assert.equal(evs(events, 'DamageApplied').length, 2);
    assert.equal(r.at('fighter').actions.standard, 1, 'the free swing costs the ally nothing');
  });
});
