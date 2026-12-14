/**
 * Rules battery — the attack roll: the total, crits and auto-misses,
 * typed stacking, situational modifiers, defence math, predicates and
 * the hit/miss/effect/secondary structure of a power.
 * Contract: ENGINE-SEMANTICS.md (Attack resolution) + RC p.221–226.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, has, minion, monster, noEv, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** A melee attack power with an explicit bonus and 5 flat damage. */
function atk(id: string, bonus: number, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Test Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    ...extra,
  });
}

/** Hero with `powers`, an orc at (3,2); the hero acts first. */
function duel(powers: PowerDef[], heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcOver }),
  ] }));
  r.start();
  return r;
}

describe('The attack roll total (RC p.221)', () => {
  it('the total is the natural roll plus the power attack bonus', () => {
    // GIVEN — +6 vs AC 17
    const r = duel([atk('pw-a6', 6)]);
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a6', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.natural, 10);
    assert.equal(res.total, 16);
    assert.equal(res.defenseValue, 17);
    assert.equal(res.outcome, 'miss');
  });

  it('a total that reaches the defence hits', () => {
    // GIVEN — +7 vs AC 17
    const r = duel([atk('pw-a7', 7)]);
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a7', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.total, 17);
    assert.equal(res.outcome, 'hit');
  });

  it('a natural 20 below defence automatically hits without a critical (RC p.216)', () => {
    // Local Critical Hit glossary158: only meeting defence also scores a critical.
    const r = duel([atk('pw-a0', 0)], {}, { defenses: { ac: 40, fort: 15, ref: 13, will: 12 } });
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a0', targetIds: ['orc'] });
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.natural, 20);
    assert.ok(resolved.total < resolved.defenseValue);
    assert.equal(resolved.outcome, 'hit');
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('a natural 1 always misses (RC p.221)', () => {
    // GIVEN — +30 against AC 17
    const r = duel([atk('pw-a30', 30)]);
    // WHEN
    r.d20(1);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a30', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.outcome, 'autoMiss');
    noEv(events, 'DamageApplied');
  });

  it('a crit range of 19 makes a natural 19 a critical hit', () => {
    // GIVEN
    const r = duel([atk('pw-a19', 6)], { critRange: 19 });
    // WHEN
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-a19', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
  });

  it('an attack against Reflex uses the Reflex defence', () => {
    // GIVEN
    const r = duel([atk('pw-ref', 6, { attack: { vs: 'ref', bonus: 6, kind: 'melee', weapon: true } })]);
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ref', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.vsDefense, 'ref');
    assert.equal(res.defenseValue, 13);
    assert.equal(res.outcome, 'hit');
  });
});

describe('Typed bonus stacking (RC p.222)', () => {
  it('two feat bonuses do not stack: only the higher applies', () => {
    // GIVEN
    const r = duel([atk('pw-feat', 6)], {
      modifiers: [
        { id: 'mod-focus', source: 'Weapon Focus', applies: 'attack', type: 'feat', value: 1, predicate: { kind: 'always' } },
        { id: 'mod-expert', source: 'Weapon Expertise', applies: 'attack', type: 'feat', value: 2, predicate: { kind: 'always' } },
      ],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-feat', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.total, 18);
    assert.equal(res.terms.filter(t => t.type === 'feat').reduce((s, t) => s + t.value, 0), 2);
  });

  it('two untyped bonuses both apply', () => {
    // GIVEN
    const r = duel([atk('pw-untyped', 6)], {
      modifiers: [
        { id: 'mod-u1', source: 'Blessing', applies: 'attack', type: 'untyped', value: 1, predicate: { kind: 'always' } },
        { id: 'mod-u2', source: 'Focus', applies: 'attack', type: 'untyped', value: 1, predicate: { kind: 'always' } },
      ],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-untyped', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('penalties stack with bonuses', () => {
    // GIVEN — an untyped +2 and the −2 for attacking someone other than the marker
    const r = runner(encounter({ combatants: [
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [atk('pw-mixed', 6)],
        modifiers: [{ id: 'mod-plus2', source: 'Blessing', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'always' } }],
      }),
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'orcB' });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mixed', targetIds: ['orcA'] });
    // THEN — 10 + 6 + 2 − 2
    assert.equal(ev(events, 'AttackResolved').total, 16);
  });
});

describe('Situational attack modifiers (RC p.222)', () => {
  it('a marked attacker takes −2 when the marker is not a target (RC p.230)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [atk('pw-marked', 6)] }),
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'orcB' });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-marked', targetIds: ['orcA'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /mark/i.test(t.label) && t.value === -2), true);
    assert.equal(res.total, 14);
  });

  it('a marked attacker takes no penalty when the marker is a target', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [atk('pw-marked2', 6)] }),
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'orcB' });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-marked2', targetIds: ['orcB'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /mark/i.test(t.label)), false);
    assert.equal(res.total, 16);
  });

  it('a prone attacker takes −2 (RC p.232)', () => {
    // GIVEN
    const r = duel([atk('pw-prone', 6)]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-prone', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /prone/i.test(t.label) && t.value === -2), true);
    assert.equal(res.total, 14);
  });

  it('a restrained attacker takes −2 (RC p.233)', () => {
    // GIVEN
    const r = duel([atk('pw-restr', 6)]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'restrained', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-restr', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /restrain/i.test(t.label) && t.value === -2), true);
  });

  it('combat advantage adds +2', () => {
    // GIVEN
    const r = duel([atk('pw-ca', 6)]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ca', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.ca, true);
    assert.equal(res.total, 18);
  });

  it('an attackPenalty condition subtracts its value until the encounter ends', () => {
    // GIVEN — the Shroud of Gloom shape: −2 to attacks (save ends is not used here)
    const r = duel([atk('pw-shroud', 6)]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'attackPenalty', value: 2, duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shroud', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 14);
    assert.equal(has(r.at('hero'), 'attackPenalty'), true);
  });

  it('a weakened attacker deals half damage (RC p.233)', () => {
    // GIVEN
    const r = duel([atk('pw-weak', 12)]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'weakened', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-weak', targetIds: ['orc'] });
    // THEN — 5 flat damage halved and rounded down
    assert.equal(ev(events, 'DamageApplied').amount, 2);
  });
});

describe('Defence math (RC p.222)', () => {
  it('a defenceBonus condition raises the defence', () => {
    // GIVEN — AC 17 plus 2
    const r = duel([atk('pw-def', 6)]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'encounter' } });
    // WHEN
    r.d20(11);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-def', targetIds: ['orc'] });
    // THEN — 17 would have hit AC 17, but the defence is 19
    const res = ev(events, 'AttackResolved');
    assert.equal(res.defenseValue, 19);
    assert.equal(res.outcome, 'miss');
    assert.equal(res.defenseTerms.some(t => t.value === 2), true);
  });

  it('TotalDefense adds +2 to every defence (RC p.246)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, powers: [atk('pw-td', 6)] }),
    ] }));
    r.start();
    r.do({ type: 'TotalDefense', actorId: 'orc' });
    r.endTurn();
    // WHEN
    r.d20(11);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-td', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').defenseValue, 19);
    assert.equal(has(r.at('orc'), 'totalDefense'), true);
  });

  it('total defence ends at the start of the defender next turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, powers: [atk('pw-td2', 6)] }),
    ] }));
    r.start();
    r.do({ type: 'TotalDefense', actorId: 'orc' });
    // WHEN
    r.endTurn();
    r.untilTurn('orc');
    // THEN
    assert.equal(has(r.at('orc'), 'totalDefense'), false);
  });

  it('Second Wind adds +2 to every defence (RC p.246)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 31, hp: 15 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SecondWind', actorId: 'hero' });
    r.endTurn();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN — AC 18 + 2
    assert.equal(ev(events, 'AttackResolved').defenseValue, 20);
    assert.equal(has(r.at('hero'), 'secondWindDefense'), true);
  });

  it('an unconscious target takes −5 to every defence (RC p.233)', () => {
    // GIVEN
    const r = duel([atk('pw-unc', 6)]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-unc', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.defenseValue, 12);
    assert.equal(res.defenseTerms.some(t => t.value === -5), true);
  });
});

describe('Modifier predicates (semantics §3.5)', () => {
  it('a target.isBloodied damage modifier applies only when the target is bloodied', () => {
    // GIVEN — the orc is on 10 of 30 HP (bloodied at 15)
    const r = duel([atk('pw-bloodhunt', 12)], {
      modifiers: [{ id: 'mod-bh', source: 'Bloodhunt', applies: 'damage', type: 'untyped', value: 5, predicate: { kind: 'target.isBloodied' } }],
    }, { hp: 10 });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bloodhunt', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 10);
  });

  it('a target.isBloodied damage modifier is absent against a healthy target', () => {
    // GIVEN
    const r = duel([atk('pw-bloodhunt2', 12)], {
      modifiers: [{ id: 'mod-bh2', source: 'Bloodhunt', applies: 'damage', type: 'untyped', value: 5, predicate: { kind: 'target.isBloodied' } }],
    });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bloodhunt2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('a target.isolated modifier applies to a lone enemy', () => {
    // GIVEN
    const r = duel([atk('pw-isolated', 6)], {
      modifiers: [{ id: 'mod-iso', source: 'Ruthless', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'target.isolated' } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-isolated', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('a self.bloodied modifier applies only while the attacker is bloodied', () => {
    // GIVEN — hero on 10 of 31 HP
    const r = duel([atk('pw-rage', 6)], {
      maxHp: 31, hp: 10,
      modifiers: [{ id: 'mod-rage', source: 'Rage', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'self.bloodied' } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rage', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('an attackType melee modifier does not apply to a ranged attack', () => {
    // GIVEN
    const shot = power({
      id: 'pw-shot', name: 'Shot', keywords: ['weapon'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 6, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    });
    const r = duel([atk('pw-melee', 6), shot], {
      modifiers: [{ id: 'mod-melee', source: 'Melee Training', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'attackType', any: ['melee'] } }],
    });
    // WHEN
    r.d20(10, 10);
    const meleeEvents = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-melee', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const rangedEvents = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(meleeEvents, 'AttackResolved').total, 18);
    assert.equal(ev(rangedEvents, 'AttackResolved').total, 16);
  });

  it('a keyword modifier applies only to powers with that keyword', () => {
    // GIVEN
    const r = duel([atk('pw-fire', 6, { keywords: ['weapon', 'fire'] })], {
      modifiers: [{ id: 'mod-pyro', source: 'Pyromancer', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'keyword', any: ['fire'] } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fire', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('a usage modifier applies only to powers of that usage', () => {
    // GIVEN
    const r = duel([atk('pw-enc', 6, { usage: { kind: 'encounter' } })], {
      modifiers: [{ id: 'mod-enc', source: 'Encounter Focus', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'usage', any: ['encounter'] } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-enc', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('a vsDefense modifier applies only against that defence', () => {
    // GIVEN
    const r = duel([atk('pw-vsref', 6, { attack: { vs: 'ref', bonus: 6, kind: 'melee', weapon: true } })], {
      modifiers: [{ id: 'mod-vsref', source: 'Precise', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'vsDefense', any: ['ref'] } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-vsref', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('a basic-attack modifier applies to a melee basic attack', () => {
    // GIVEN
    const r = duel([atk('pw-basic', 6, { basic: 'melee' })], {
      modifiers: [{ id: 'mod-basic', source: 'Weapon Focus', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'basic', which: 'melee' } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-basic', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('a manual predicate is off unless the player turns it on', () => {
    // GIVEN
    const r = duel([atk('pw-manual', 6)], {
      modifiers: [{ id: 'mod-manual', source: 'DM call', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'manual', label: 'DM call' } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-manual', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.total, 16);
    assert.equal(res.terms.some(t => /dm call/i.test(t.label)), false);
  });

  it('a manual predicate switched on adds its term', () => {
    // GIVEN
    const r = duel([atk('pw-manual2', 6)], {
      modifiers: [{ id: 'mod-manual', source: 'DM call', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'manual', label: 'DM call' } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-manual2', targetIds: ['orc'], options: { manualOverrides: { 'mod-manual': 'on' } } });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 18);
  });

  it('a manual predicate switched off stays out', () => {
    // GIVEN
    const r = duel([atk('pw-manual3', 6)], {
      modifiers: [{ id: 'mod-manual', source: 'DM call', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'manual', label: 'DM call' } }],
    });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-manual3', targetIds: ['orc'], options: { manualOverrides: { 'mod-manual': 'off' } } });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 16);
  });
});

describe('Oath of Enmity (avenger reroll)', () => {
  it('the avenger rolls twice and keeps the higher roll against its oath target', () => {
    // GIVEN
    const r = duel([atk('pw-oath', 6)], { className: 'avenger', features: ['oathReroll'] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'designate', which: 'oath' }, sourceId: 'hero' });
    // WHEN
    r.d20(3, 18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-oath', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.rerolled, true);
    assert.equal(res.natural, 18);
    assert.equal(res.total, 24);
  });

  it('the oath reroll is lost while another enemy is adjacent to the avenger', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'avenger', features: ['oathReroll'], powers: [atk('pw-oath2', 6)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'designate', which: 'oath' }, sourceId: 'hero' });
    // WHEN
    r.d20(3, 18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-oath2', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.rerolled ?? false, false);
    assert.equal(res.natural, 3);
  });
});

describe('Hit, miss and effect lines (RC p.223)', () => {
  it('a half-damage miss line applies half the rolled damage', () => {
    // GIVEN — 2d6, half on a miss
    const half = atk('pw-half', 6, {
      hit: [{ kind: 'damage', damage: { dice: '2d6', type: [], halfOnMiss: true } }],
    });
    const r = duel([half]);
    // WHEN — a miss with 3 + 3 rolled
    r.d20(2); r.die(6, 3, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-half', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(ev(events, 'DamageApplied').amount, 3);
  });

  it('a half-damage miss line never damages a minion (RC p.283)', () => {
    // GIVEN
    const half = atk('pw-half2', 6, {
      hit: [{ kind: 'damage', damage: { dice: '2d6', type: [], halfOnMiss: true } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [half] }),
      minion('rat', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(2); r.die(6, 3, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-half2', targetIds: ['rat'] });
    // THEN
    noEv(events, 'DamageApplied');
    assert.equal(r.at('rat').hp, 1);
  });

  it('an effect line applies on a miss', () => {
    // GIVEN
    const marker = atk('pw-effect', 6, {
      effect: [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' }],
    });
    const r = duel([marker]);
    // WHEN
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-effect', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(has(r.at('orc'), 'slowed'), true);
  });

  it('a secondary attack chains only after the primary hits', () => {
    // GIVEN
    const secondary = atk('pw-sec', 6, { name: 'Follow Through' });
    const primary = atk('pw-prim', 6, { secondary });
    const r = duel([primary]);
    // WHEN — the primary hits
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-prim', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'AttackDeclared').some(a => a.powerName === 'Follow Through'), true);
  });

  it('a secondary attack does not chain after a miss', () => {
    // GIVEN
    const secondary = atk('pw-sec2', 6, { name: 'Follow Through' });
    const primary = atk('pw-prim2', 6, { secondary });
    const r = duel([primary]);
    // WHEN
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-prim2', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'AttackDeclared').some(a => a.powerName === 'Follow Through'), false);
  });

  it('secondaryAlways chains the secondary even on a miss', () => {
    // GIVEN
    const secondary = atk('pw-sec3', 6, { name: 'Follow Through' });
    const primary = atk('pw-prim3', 6, { secondary, secondaryAlways: true });
    const r = duel([primary]);
    // WHEN
    r.d20(2, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-prim3', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'AttackDeclared').some(a => a.powerName === 'Follow Through'), true);
  });

  it('bothHit riders apply when both attacks against the target hit', () => {
    // GIVEN
    const twinCut = atk('pw-both', 6, {
      targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 },
      bothHit: [{ kind: 'knockProne', who: 'target' }],
    });
    const r = duel([twinCut]);
    // WHEN
    r.d20(15, 16);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-both', targetIds: ['orc'] });
    // THEN
    assert.equal(has(r.at('orc'), 'prone'), true);
  });

  it('bothHit riders do not apply when one attack misses', () => {
    // GIVEN
    const twinCut = atk('pw-both2', 6, {
      targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 },
      bothHit: [{ kind: 'knockProne', who: 'target' }],
    });
    const r = duel([twinCut]);
    // WHEN
    r.d20(15, 2);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-both2', targetIds: ['orc'] });
    // THEN
    assert.equal(has(r.at('orc'), 'prone'), false);
  });
});

describe('Damage rolls per attack shape (semantics: Attack resolution)', () => {
  it('a multi-target melee power rolls damage separately for each target', () => {
    // GIVEN
    const cleave = power({
      id: 'pw-cleave', name: 'Cleave', keywords: ['weapon'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'two', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [cleave] }),
      monster('a', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('b', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15); r.die(6, 2, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cleave', targetIds: ['a', 'b'] });
    // THEN
    const damageRolls = evs(events, 'RollMade').filter(x => x.kind === 'damage');
    assert.equal(damageRolls.length, 2);
    const applied = evs(events, 'DamageApplied');
    assert.deepEqual(applied.map(d => d.amount).sort(), [2, 5]);
  });

  it('an area burst rolls damage once for every target (RC p.223)', () => {
    // GIVEN
    const burst = power({
      id: 'pw-areadmg', name: 'Fire Burst', keywords: ['implement', 'fire'],
      area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 10, kind: 'area', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [burst] }),
      monster('a', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('b', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15); r.die(6, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-areadmg', origin: cell(6, 5) });
    // THEN
    const damageRolls = evs(events, 'RollMade').filter(x => x.kind === 'damage');
    assert.equal(damageRolls.length, 1);
    const applied = evs(events, 'DamageApplied');
    assert.equal(applied.length, 2);
    assert.equal(applied[0].intake.initial, applied[1].intake.initial);
  });
});
