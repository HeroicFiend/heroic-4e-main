/**
 * Rules battery — the Session E / Appendix D vocabulary: every effect,
 * filter, predicate and trait the compilers learned to emit today, each with
 * the neighbouring negative row that proves the rule has an edge.
 *
 * Contract: ENGINE-SEMANTICS.md (Appendix D) + the PHB/MM powers each item
 * was lifted from (named in the describe titles).
 *
 *   npx tsx --test packages/shared/tests/combat/vocabulary.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, dagger, encounter, ev, evs, has, key, longsword, mba, minion, monster, monsterAttack,
  noEv, pathTo, pc, power, rba, runner,
  type PowerDef, type Runner, type TriggerDef,
} from './harness.js';
import type { WeaponInfo } from '../../src/combat/index.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** A plain melee attack power. */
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

// ── Appendix D #1: usePower ──────────────────────────────────────────────

describe('Appendix D #1 — usePower ("makes two claw attacks")', () => {
  const claw = (): PowerDef => monsterAttack('Claw', 6, 'ac', '1d6+3', { id: 'pw-claw' });

  function drake(effect: PowerDef['effect']): PowerDef {
    return power({
      id: 'pw-double', name: 'Double Attack', kind: 'utility',
      area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
      effect,
    });
  }

  it('times: 2 makes two attacks with the named power', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: -5, maxHp: 60 }),
      monster('drake', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, powers: [drake([{ kind: 'usePower', power: 'Claw', times: 2 }]), claw()] }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'UsePower', actorId: 'drake', powerId: 'pw-double', targetIds: ['hero'] });
    // THEN
    const claws = evs(events, 'AttackDeclared').filter(a => a.powerName === 'Claw');
    assert.equal(claws.length, 2, `expected two Claw attacks, saw ${claws.length}`);
    for (const c of claws) assert.deepEqual(c.targetIds, ['hero']);
  });

  it('who: newTarget lets the engine pick a legal target', () => {
    // GIVEN — two heroes; only the near one is in reach
    const r = runner(encounter({ combatants: [
      pc('near', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: -5 }),
      pc('far', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: -6 }),
      monster('drake', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, powers: [drake([{ kind: 'usePower', power: 'Claw', who: 'newTarget' }]), claw()] }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'UsePower', actorId: 'drake', powerId: 'pw-double', targetIds: ['near'] });
    // THEN
    const claws = evs(events, 'AttackDeclared').filter(a => a.powerName === 'Claw');
    assert.equal(claws.length, 1);
    assert.deepEqual(claws[0].targetIds, ['near']);
  });

  it('a power name the creature does not have fails loud', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: -5 }),
      monster('drake', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, powers: [drake([{ kind: 'usePower', power: 'Bite', times: 2 }]), claw()] }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'drake', powerId: 'pw-double', targetIds: ['hero'] });
    // THEN
    const na = ev(events, 'NotAutomated');
    assert.match(na.text, /no power named Bite/);
    assert.equal(evs(events, 'AttackDeclared').length, 0);
  });
});

// ── Appendix D #2: ZoneEffects.filters ───────────────────────────────────

describe('Appendix D #2 — per-field zone filters (Vexing Cloud)', () => {
  const cloud = (): PowerDef => power({
    id: 'pw-cloud', name: 'Vexing Cloud', usage: { kind: 'daily' }, kind: 'utility',
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'creature' },
    effect: [{
      kind: 'zone', label: 'Vexing Cloud', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter',
      effects: { attackPenalty: 2, concealment: true, filters: { attackPenalty: 'enemy', concealment: 'ally' } },
    }],
  });

  /** wizard (zone owner) outside; fighter (ally) and orc (enemy) both inside. */
  function cast(): Runner {
    const r = runner(encounter({ combatants: [
      pc('wizard', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, className: 'wizard', powers: [cloud(), rba(8, '1d6+3', { id: 'wiz-bolt' })] }),
      pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, powers: [melee('f-strike', 9)] }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, powers: [melee('orc-axe', 8, { name: 'Axe' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wizard', powerId: 'pw-cloud', origin: cell(6, 5) });
    return r;
  }

  it('an enemy inside the cloud attacks at −2 and the ally inside it is concealed', () => {
    // GIVEN
    const r = cast();
    r.untilTurn('orc');
    // WHEN — the orc (an enemy of the owner) swings at the fighter (an ally of the owner)
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['fighter'] });
    // THEN
    const terms = ev(events, 'AttackResolved').terms;
    assert.ok(terms.some(t => t.label === 'zone/aura penalty' && t.value === -2), JSON.stringify(terms));
    assert.ok(terms.some(t => t.label === 'concealment' && t.value === -2), JSON.stringify(terms));
  });

  it('the ally inside takes no penalty and the enemy inside gains no concealment', () => {
    // GIVEN
    const r = cast();
    r.untilTurn('fighter');
    // WHEN — the fighter (an ally of the owner) swings at the orc (an enemy of the owner)
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-strike', targetIds: ['orc'] });
    // THEN
    const terms = ev(events, 'AttackResolved').terms;
    assert.equal(terms.some(t => t.label === 'zone/aura penalty'), false, JSON.stringify(terms));
    assert.equal(terms.some(t => t.label === 'concealment'), false, JSON.stringify(terms));
  });
});

// ── Appendix D #3: oneAdjacentEnemy (Cleave) ─────────────────────────────

describe('Appendix D #3 — oneAdjacentEnemy (Cleave)', () => {
  const cleave = (): PowerDef => melee('pw-cleave', 9, {
    name: 'Cleave',
    hit: [
      { kind: 'damage', damage: { weaponDice: 1, type: [] } },
      { kind: 'damage', damage: { flat: 4, type: [] }, who: 'oneAdjacentEnemy' },
    ],
  });

  it('the rider damages an adjacent enemy other than the target', () => {
    // GIVEN — orc-a is the target, orc-b is the other adjacent enemy
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [cleave()] }),
      monster('orc-a', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
      monster('orc-b', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: -1 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cleave', targetIds: ['orc-a'] });
    // THEN
    const splash = evs(events, 'DamageApplied').filter(d => d.targetId === 'orc-b');
    assert.equal(splash.length, 1, 'the second orc is cleaved');
    assert.equal(splash[0].amount, 4);
  });

  it('nothing happens with no second adjacent enemy', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [cleave()] }),
      monster('orc-a', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
      monster('orc-far', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: -1 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cleave', targetIds: ['orc-a'] });
    // THEN
    assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId !== 'orc-a').length, 0);
  });

  it('at the table, two candidates open a chooseTarget decision the seat answers', () => {
    // GIVEN — table mode, a seated player, two other adjacent orcs
    const r = runner(encounter({
      options: { mode: 'table' },
      combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, controller: 'player:p1', powers: [cleave()] }),
        monster('orc-a', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
        monster('orc-b', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: -1 }),
        monster('orc-c', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: -2 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cleave', targetIds: ['orc-a'] });
    // THEN
    const opened = evs(events, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'chooseTarget');
    assert.ok(opened, 'a chooseTarget decision opens');
    const choice = opened as Extract<typeof opened, { kind: 'chooseTarget' }>;
    assert.deepEqual([...choice.candidates].sort(), ['orc-b', 'orc-c']);
    assert.ok(choice.pending, 'the parked effect rides on the decision');
    assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId === 'orc-c').length, 0);
    // AND — answering it lands the damage on the chosen orc
    const after = r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: choice.id, targetId: 'orc-c' });
    const splash = evs(after, 'DamageApplied').filter(d => d.targetId === 'orc-c');
    assert.equal(splash.length, 1);
    assert.equal(splash[0].amount, 4);
  });
});

// ── Appendix D #4: PowerDef.noProvoke ────────────────────────────────────

describe('Appendix D #4 — noProvoke ranged attacks', () => {
  function setup(noProvoke: boolean): Runner {
    return runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [rba(8, '1d8+3', { id: 'pw-shot', name: 'Careful Shot', ...(noProvoke ? { noProvoke: true } : {}) })] }),
      monster('guard', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
      monster('mark', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: -1 }),
    ] }));
  }

  it('a ranged attack next to an enemy provokes', () => {
    // GIVEN
    const r = setup(false);
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['mark'] });
    // THEN
    assert.equal(ev(events, 'OAProvoked').byId, 'guard');
  });

  it('noProvoke: true keeps the guard\'s blade sheathed', () => {
    // GIVEN
    const r = setup(true);
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['mark'] });
    // THEN
    noEv(events, 'OAProvoked');
    noEv(events, 'OATaken');
  });
});

// ── Appendix D #5/#16: engine-chosen movement ────────────────────────────

describe('Appendix D #5/#16 — shift, teleport and move destinations', () => {
  it('shift { squares: "speed" } steps the actor away from the enemy', () => {
    // GIVEN — a goblin with Goblin Tactics on its own hit line
    const shifty = melee('pw-shifty', 8, { name: 'Tactics Jab', hit: [{ kind: 'damage', damage: { dice: '1d6+2', type: [] } }, { kind: 'shift', squares: 'speed', who: 'self' }] });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: -5 }),
      monster('goblin', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, powers: [shifty] }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'goblin', powerId: 'pw-shifty', targetIds: ['hero'] });
    // THEN
    const shifted = ev(events, 'Shifted');
    assert.equal(shifted.combatantId, 'goblin');
    const dist = Math.max(Math.abs(r.at('goblin').pos.x - 5), Math.abs(r.at('goblin').pos.y - 5));
    assert.ok(dist > 1, `the goblin backed off (distance ${dist})`);
  });

  it('teleport { destination: "adjacentToTarget" } lands the caster beside the target', () => {
    // GIVEN
    const blink = power({
      id: 'pw-blink', name: 'Blink Strike', keywords: ['arcane', 'teleportation'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 8, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }, { kind: 'teleport', squares: 5, who: 'self', destination: 'adjacentToTarget' }],
      noProvoke: true,
    });
    const r = runner(encounter({ combatants: [
      pc('swordmage', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [blink] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'swordmage', powerId: 'pw-blink', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'Teleported').combatantId, 'swordmage');
    const d = Math.max(Math.abs(r.at('swordmage').pos.x - 6), Math.abs(r.at('swordmage').pos.y - 5));
    assert.equal(d, 1, 'the swordmage stands beside the orc');
  });

  it('shift { destination: "vacatedByTarget" } follows the push into the square the target left', () => {
    // GIVEN — push 1, then step into the vacated square
    const bash = melee('pw-bash', 9, {
      name: 'Shield Bash',
      hit: [
        { kind: 'damage', damage: { weaponDice: 1, type: [] } },
        { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' },
        { kind: 'shift', squares: 1, who: 'self', destination: 'vacatedByTarget' },
      ],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, powers: [bash] }),
      monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bash', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'ForcedMoved').targetId, 'orc');
    assert.equal(ev(events, 'Shifted').combatantId, 'hero');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 4, y: 5 });
  });

  it('a move rider provokes, and noProvoke: true does not', () => {
    // GIVEN — a guard beside the archer, a mark downrange
    const shoot = (noProvoke: boolean): PowerDef => rba(8, '1d8+3', {
      id: `pw-shoot-${noProvoke}`, name: 'Rolling Shot', noProvoke: true,
      hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }, { kind: 'move', squares: 3, who: 'self', noProvoke }],
    });
    const build = (noProvoke: boolean): Runner => runner(encounter({ combatants: [
      pc('archer', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, powers: [shoot(noProvoke)] }),
      monster('guard', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('mark', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: -1 }),
    ] }));
    // WHEN
    const provoking = build(false);
    provoking.start();
    provoking.d20(15, 15);
    const withOa = provoking.do({ type: 'Attack', actorId: 'archer', powerId: 'pw-shoot-false', targetIds: ['mark'] });
    const quiet = build(true);
    quiet.start();
    quiet.d20(15);
    const noOa = quiet.do({ type: 'Attack', actorId: 'archer', powerId: 'pw-shoot-true', targetIds: ['mark'] });
    // THEN
    assert.equal(ev(withOa, 'OAProvoked').byId, 'guard');
    noEv(noOa, 'OAProvoked');
  });
});

// ── Appendix D #6: DamageSpec.alternates ─────────────────────────────────

describe('Appendix D #6 — conditional damage dice (alternates)', () => {
  function fury(): PowerDef {
    return melee('pw-fury', 9, {
      name: 'Bloodied Fury',
      hit: [{ kind: 'damage', damage: { dice: '1d12', type: [], alternates: [{ predicate: { kind: 'self.bloodied' }, dice: '2d12' }] } }],
    });
  }

  function damageExpr(events: ReturnType<Runner['do']>): string {
    return evs(events, 'RollMade').filter(e => e.kind === 'damage')[0]?.expr ?? '';
  }

  it('a bloodied attacker rolls the alternate dice', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, maxHp: 30, powers: [fury()] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 10 });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fury', targetIds: ['orc'] });
    // THEN
    assert.equal(damageExpr(events), '2d12');
  });

  it('an unhurt attacker rolls the base dice', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, maxHp: 30, powers: [fury()] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fury', targetIds: ['orc'] });
    // THEN
    assert.equal(damageExpr(events), '1d12');
  });

  it('target.grantsCA swaps the dice only while the target grants it', () => {
    // GIVEN
    const sly = (): PowerDef => melee('pw-sly', 9, {
      name: 'Sly Cut',
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [], alternates: [{ predicate: { kind: 'target.grantsCA' }, dice: '2d8' }] } }],
    });
    const build = (prone: boolean): Runner => {
      const r = runner(encounter({ combatants: [
        pc('rogue', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [sly()] }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      ] }));
      r.start();
      if (prone) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
      return r;
    };
    // WHEN
    const flat = build(true);
    flat.d20(15);
    const withCa = flat.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-sly', targetIds: ['orc'] });
    const up = build(false);
    up.d20(15);
    const noCa = up.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-sly', targetIds: ['orc'] });
    // THEN
    assert.equal(damageExpr(withCa), '2d8');
    assert.equal(damageExpr(noCa), '1d8');
  });
});

// ── Appendix D #7: save / rerollAttack ───────────────────────────────────

describe('Appendix D #7 — a save now (leader) and a forced reroll', () => {
  const rally = (): PowerDef => power({
    id: 'pw-rally', name: 'Shake It Off', kind: 'utility', action: 'minor',
    area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'ally' },
    effect: [{ kind: 'save', who: 'target', bonus: 2 }],
  });

  it('the ally rolls a save now, with the bonus, and shakes the effect off', () => {
    // GIVEN — the fighter is dazed (save ends)
    const r = runner(encounter({ combatants: [
      pc('warlord', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, className: 'warlord', role: 'leader', powers: [rally()] }),
      pc('fighter', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'fighter', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' }, sourceId: 'orc' });
    // WHEN — a natural 8 plus the power's +2 clears the DC 10 save
    r.d20(8);
    const events = r.do({ type: 'UsePower', actorId: 'warlord', powerId: 'pw-rally', targetIds: ['fighter'] });
    // THEN
    const save = ev(events, 'SaveRolled');
    assert.equal(save.combatantId, 'fighter');
    assert.equal(save.natural, 8);
    assert.equal(save.total, 10);
    assert.equal(save.success, true);
    assert.equal(has(r.at('fighter'), 'dazed'), false);
  });

  it('an ally with nothing to save against rolls nothing', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('warlord', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [rally()] }),
      pc('fighter', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'warlord', powerId: 'pw-rally', targetIds: ['fighter'] });
    // THEN
    noEv(events, 'SaveRolled');
  });

  it('rerollAttack makes the attacker roll again and keep the second result', () => {
    // GIVEN — an orc with Second Chance: 18 hits, the reroll of 3 does not
    const secondChance: TriggerDef = {
      when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', interruptEffect: 'rerollAttack',
      auto: true, label: 'Second Chance', then: {},
    };
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [melee('pw-hit', 9)] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, passives: { triggers: [secondChance] } }),
    ] }));
    r.start();
    // WHEN
    r.d20(18, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hit', targetIds: ['orc'] });
    // THEN
    const rolls = evs(events, 'RollMade').filter(e => e.kind === 'd20');
    assert.equal(rolls.length, 2, `expected two d20 rolls, saw ${rolls.length}`);
    assert.equal(rolls[0].natural, 18);
    assert.equal(rolls[1].natural, 3);
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.rerolled, true);
    assert.equal(resolved.natural, 3);
    assert.equal(resolved.outcome, 'miss');
  });
});

// ── Appendix D #8: onSurge ───────────────────────────────────────────────

describe('Appendix D #8 — an aura that punishes spending a healing surge', () => {
  const graveAura = {
    id: 'aura-grave', label: 'Grave Aura', radius: 2,
    effects: { onSurge: [{ kind: 'condition' as const, condition: 'weakened' as const, duration: 'eont' as const }], filter: 'enemy' as const },
  };

  function setup(heroPos: { x: number; y: number }): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: heroPos.x, y: heroPos.y, elev: 0 }, initiativeBonus: 10, maxHp: 40 }),
      monster('wight', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, passives: { auras: [graveAura] } }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 10 });
    return r;
  }

  it('a hero who spends a surge inside the aura is weakened', () => {
    // GIVEN — the hero stands two squares from the wight
    const r = setup({ x: 4, y: 5 });
    // WHEN
    const events = r.do({ type: 'SecondWind', actorId: 'hero' });
    // THEN
    const ticked = ev(events, 'AuraTicked');
    assert.equal(ticked.when, 'surge');
    assert.equal(ticked.combatantId, 'hero');
    assert.ok(evs(events, 'ConditionApplied').some(c => c.kind === 'weakened'));
    assert.equal(has(r.at('hero'), 'weakened'), true);
  });

  it('a hero outside the aura keeps its strength', () => {
    // GIVEN — five squares away
    const r = setup({ x: 1, y: 5 });
    // WHEN
    const events = r.do({ type: 'SecondWind', actorId: 'hero' });
    // THEN
    noEv(events, 'AuraTicked');
    assert.equal(has(r.at('hero'), 'weakened'), false);
  });
});

// ── Session E conditions: noOpportunityActions / cannotShift ─────────────

describe('Session E conditions — noOpportunityActions and cannotShift', () => {
  it('a creature that cannot take opportunity actions never swings at a passer-by', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'noOpportunityActions', duration: 'encounter' } });
    // WHEN — the hero walks out of the orc's reach
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 3), cell(3, 6)), mode: 'walk' });
    // THEN
    noEv(events, 'OAProvoked');
    noEv(events, 'OATaken');
  });

  it('without the condition the same walk provokes', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 3), cell(3, 6)), mode: 'walk' });
    // THEN
    assert.equal(ev(events, 'OAProvoked').byId, 'orc');
  });

  it('cannotShift refuses a shift but not a walk', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'cannotShift', duration: 'encounter' } });
    // WHEN
    const shift = r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 3)], mode: 'shift' });
    const walk = r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 3)], mode: 'walk' });
    // THEN
    assert.equal(shift.legal, false, shift.reasons.join('; '));
    assert.equal(walk.legal, true, walk.reasons.join('; '));
  });
});

// ── Appendix D #10: interruptEffect 'redirect' ───────────────────────────

describe('Appendix D #10 — Lead from the Rear re-aims a ranged attack', () => {
  const leadFromTheRear: TriggerDef = {
    when: 'attacked', who: 'enemy', filter: { attackKind: ['ranged'] },
    actionCost: 'immediateInterrupt', interruptEffect: 'redirect', auto: true,
    label: 'Lead from the Rear', then: {},
  };

  it('the hexer pushes a minion into the arrow\'s path', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('archer', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [rba(8, '1d10+3', { id: 'pw-arrow' })] }),
      monster('hexer', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, passives: { triggers: [leadFromTheRear] } }),
      minion('goblin', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: -1 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'archer', powerId: 'pw-arrow', targetIds: ['hexer'] });
    // THEN
    const redirected = ev(events, 'AttackRedirected');
    assert.equal(redirected.fromId, 'hexer');
    assert.equal(redirected.toId, 'goblin');
    assert.equal(ev(events, 'AttackResolved').targetId, 'goblin');
  });

  it('a melee attack is not redirected', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 10, powers: [melee('pw-swing', 9)] }),
      monster('hexer', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, passives: { triggers: [leadFromTheRear] } }),
      minion('goblin', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: -1 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-swing', targetIds: ['hexer'] });
    // THEN
    noEv(events, 'AttackRedirected');
    assert.equal(ev(events, 'AttackResolved').targetId, 'hexer');
  });
});

// ── Appendix D #11: echoDamage ───────────────────────────────────────────

describe('Appendix D #11 — echoDamage (Mind Spike)', () => {
  const mindSpike: TriggerDef = {
    when: 'allyHit', filter: { onlyIfMarkedByMe: true }, actionCost: 'immediateReaction', auto: true,
    label: 'Mind Spike',
    then: { effects: [{ kind: 'echoDamage', of: 'triggeringAttack', type: ['psychic'], who: 'triggering' }] },
  };

  /** The same trigger with the default `who` (the effect's target = the creature
   *  the response is aimed at, which for `allyHit` is the attacker). */
  const mindSpikeDefaultWho: TriggerDef = {
    ...mindSpike,
    then: { effects: [{ kind: 'echoDamage', of: 'triggeringAttack', type: ['psychic'] }] },
  };

  it('the attacker takes back exactly what its hit dealt', () => {
    // GIVEN — the psion has marked the orc; the orc hits the fighter
    const r = runner(encounter({ combatants: [
      pc('psion', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 10, className: 'psion', triggers: [mindSpike] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [melee('orc-axe', 8, { name: 'Axe', hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }] })] }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'psion' });
    r.untilTurn('orc');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['fighter'] });
    // THEN
    const toFighter = evs(events, 'DamageApplied').find(d => d.targetId === 'fighter');
    const echo = evs(events, 'DamageApplied').find(d => d.targetId === 'orc');
    assert.ok(toFighter, 'the orc hits');
    assert.ok(echo, `expected an echo on the orc; damage went to ${evs(events, 'DamageApplied').map(d => d.targetId).join(', ')}`);
    assert.equal(echo!.amount, toFighter!.amount);
    assert.deepEqual(echo!.damageType, ['psychic']);
  });

  it('with the default who the echo lands on the marked attacker', () => {
    // GIVEN — the psion has marked the orc; the orc hits the fighter
    const r = runner(encounter({ combatants: [
      pc('psion', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 10, className: 'psion', triggers: [mindSpikeDefaultWho] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [melee('orc-axe', 8, { name: 'Axe', hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }] })] }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'psion' });
    r.untilTurn('orc');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['fighter'] });
    // THEN
    const toFighter = evs(events, 'DamageApplied').find(d => d.targetId === 'fighter');
    const echo = evs(events, 'DamageApplied').find(d => d.targetId === 'orc');
    assert.ok(toFighter, 'the orc hits');
    assert.ok(echo, `expected an echo on the orc; damage went to ${evs(events, 'DamageApplied').map(d => d.targetId).join(', ')}`);
    assert.equal(echo!.amount, toFighter!.amount);
    assert.deepEqual(echo!.damageType, ['psychic']);
  });

  it('an unmarked attacker takes nothing back', () => {
    // GIVEN — no mark
    const r = runner(encounter({ combatants: [
      pc('psion', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 10, triggers: [mindSpikeDefaultWho] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [melee('orc-axe', 8, { name: 'Axe', hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }] })] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['fighter'] });
    // THEN
    assert.equal(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'), false);
  });
});

// ── Appendix D #12/#13/#15/#18: trigger filters ──────────────────────────

describe('Appendix D #12/#13/#15/#18 — trigger filters', () => {
  it('markFeature fires only the trigger whose mark feature matches', () => {
    // GIVEN — a paladin with a Divine Challenge trigger and a Sanction trigger
    const triggers: TriggerDef[] = [
      { when: 'markedEnemyAttacksOther', filter: { markFeature: 'divineChallenge' }, actionCost: 'none', auto: true, label: 'Divine Challenge', then: { effects: [{ kind: 'damage', damage: { flat: 6, type: ['radiant'], auto: true }, who: 'target' }] } },
      { when: 'markedEnemyAttacksOther', filter: { markFeature: 'sanction' }, actionCost: 'none', auto: true, label: 'Divine Sanction', then: { effects: [{ kind: 'damage', damage: { flat: 3, type: ['radiant'], auto: true }, who: 'target' }] } },
    ];
    const r = runner(encounter({ combatants: [
      pc('paladin', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 10, className: 'paladin', triggers }),
      pc('cleric', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [melee('orc-axe', 8, { name: 'Axe' })] }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', feature: 'divineChallenge' }, sourceId: 'paladin' });
    r.untilTurn('orc');
    // WHEN — the orc attacks somebody other than its marker
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['cleric'] });
    // THEN
    const fired = evs(events, 'TriggerFired').map(t => t.label);
    assert.deepEqual(fired, ['Divine Challenge'], fired.join(', '));
  });

  it('filter.basic fires on a basic attack and not on a named power', () => {
    // GIVEN — a trigger that answers a basic melee hit
    const punish: TriggerDef = { when: 'hit', who: 'enemy', filter: { basic: 'melee' }, actionCost: 'none', auto: true, label: 'Answer the Basic', then: { effects: [{ kind: 'damage', damage: { flat: 5, type: [], auto: true }, who: 'triggering' }] } };
    const build = (basic: boolean): Runner => {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, triggers: [punish] }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [melee('orc-swing', 8, { name: 'Swing', ...(basic ? { basic: 'melee' as const } : {}) })] }),
      ] }));
      r.start();
      r.untilTurn('orc');
      r.d20(15);
      return r;
    };
    // WHEN
    const withBasic = build(true);
    const basicEvents = withBasic.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-swing', targetIds: ['hero'] });
    const withNamed = build(false);
    const namedEvents = withNamed.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-swing', targetIds: ['hero'] });
    // THEN
    assert.equal(evs(basicEvents, 'TriggerFired').length, 1);
    assert.equal(evs(namedEvents, 'TriggerFired').length, 0);
  });

  it('filter.onlyOnHit waits for the marked enemy to actually connect', () => {
    // GIVEN — Aegis of Assault: only after a hit
    const aegis: TriggerDef = { when: 'markedEnemyAttacksOther', filter: { onlyOnHit: true }, actionCost: 'none', auto: true, label: 'Aegis of Assault', then: { effects: [{ kind: 'damage', damage: { flat: 6, type: ['force'], auto: true }, who: 'target' }] } };
    const build = (): Runner => {
      const r = runner(encounter({ combatants: [
        pc('swordmage', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 10, triggers: [aegis] }),
        pc('cleric', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [melee('orc-axe', 8, { name: 'Axe' })] }),
      ] }));
      r.start();
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'swordmage' });
      r.untilTurn('orc');
      return r;
    };
    // WHEN
    const hitRun = build();
    hitRun.d20(19);
    const onHit = hitRun.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['cleric'] });
    const missRun = build();
    missRun.d20(2);
    const onMiss = missRun.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['cleric'] });
    // THEN
    assert.equal(evs(onHit, 'TriggerFired').filter(t => t.label === 'Aegis of Assault').length, 1);
    assert.equal(evs(onMiss, 'TriggerFired').filter(t => t.label === 'Aegis of Assault').length, 0);
  });

  it('filter.movedAtLeast measures the distance from where the turn started', () => {
    // GIVEN — Shadow Walk: three squares or more
    const shadowWalk: TriggerDef = { when: 'moved', who: 'self', filter: { movedAtLeast: 3 }, actionCost: 'none', auto: true, label: 'Shadow Walk', then: { effects: [{ kind: 'condition', condition: 'concealed', duration: 'eont', who: 'self' }] } };
    const build = (): Runner => {
      const r = runner(encounter({ combatants: [
        pc('rogue', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, speed: 6, triggers: [shadowWalk] }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ] }));
      r.start();
      return r;
    };
    // WHEN
    const far = build();
    const threeSquares = far.do({ type: 'Move', actorId: 'rogue', path: pathTo(cell(3, 3), cell(6, 3)), mode: 'walk' });
    const near = build();
    const twoSquares = near.do({ type: 'Move', actorId: 'rogue', path: pathTo(cell(3, 3), cell(5, 3)), mode: 'walk' });
    // THEN
    assert.equal(evs(threeSquares, 'TriggerFired').filter(t => t.label === 'Shadow Walk').length, 1);
    assert.equal(evs(twoSquares, 'TriggerFired').filter(t => t.label === 'Shadow Walk').length, 0);
  });
});

// ── Session E triggers: allyMissed / allyBloodiesEnemy / triggeringAlly ──

describe('Session E — bard virtues (allyMissed, allyBloodiesEnemy, triggeringAlly)', () => {
  it('an enemy attack that misses an ally slides that ally one square', () => {
    // GIVEN — Virtue of Cunning
    const cunning: TriggerDef = {
      when: 'allyMissed', actionCost: 'immediateReaction', auto: true, label: 'Virtue of Cunning',
      then: { effects: [{ kind: 'forcedMove', move: 'slide', squares: 1, chooser: 'engine', who: 'triggeringAlly' }] },
    };
    const r = runner(encounter({ combatants: [
      pc('bard', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 10, className: 'bard', role: 'leader', triggers: [cunning] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, powers: [melee('orc-axe', 8, { name: 'Axe' })] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    // WHEN — the orc misses
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['fighter'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    const slide = ev(events, 'ForcedMoved');
    assert.equal(slide.targetId, 'fighter');
    assert.equal(slide.move, 'slide');
  });

  it('a hit on the ally slides nobody', () => {
    // GIVEN
    const cunning: TriggerDef = {
      when: 'allyMissed', actionCost: 'immediateReaction', auto: true, label: 'Virtue of Cunning',
      then: { effects: [{ kind: 'forcedMove', move: 'slide', squares: 1, chooser: 'engine', who: 'triggeringAlly' }] },
    };
    const r = runner(encounter({ combatants: [
      pc('bard', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 10, triggers: [cunning] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, powers: [melee('orc-axe', 8, { name: 'Axe' })] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    // WHEN
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['fighter'] });
    // THEN
    noEv(events, 'ForcedMoved');
  });

  it('the ally that bloodies an enemy gets the temporary hit points', () => {
    // GIVEN — Virtue of Valour
    const valour: TriggerDef = {
      when: 'allyBloodiesEnemy', actionCost: 'free', auto: true, label: 'Virtue of Valour',
      then: { effects: [{ kind: 'heal', tempHp: 5, who: 'triggeringAlly' }] },
    };
    const r = runner(encounter({ combatants: [
      pc('bard', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 10, triggers: [valour] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [melee('f-strike', 20, { hit: [{ kind: 'damage', damage: { dice: '20', type: [] } }] })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 30 }),
    ] }));
    r.start();
    r.untilTurn('fighter');
    // WHEN — a 20-damage hit bloodies a 30 hp orc
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-strike', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'Bloodied').combatantId, 'orc');
    const temp = ev(events, 'TempHpGranted');
    assert.equal(temp.targetId, 'fighter');
    assert.equal(temp.amount, 5);
  });
});

// ── grantCA.to: 'ownerSide' ──────────────────────────────────────────────

describe('Session E — grantCA scoped to the owner\'s side', () => {
  const openUp = (): PowerDef => melee('pw-open', 9, {
    name: 'Open the Guard',
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }, { kind: 'grantCA', duration: 'eont', who: 'target', to: 'ownerSide' }],
  });

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      pc('warden', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, powers: [openUp()] }),
      pc('ally', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 15, powers: [melee('a-strike', 9)] }),
      monster('orc-a', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 80 }),
      monster('orc-b', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 80, powers: [melee('b-swing', 8, { name: 'Wild Swing', targets: { count: 'one', filter: 'creature' } })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'warden', powerId: 'pw-open', targetIds: ['orc-a'] });
    return r;
  }

  it('an ally of the warden attacks the opened target with combat advantage', () => {
    // GIVEN
    const r = setup();
    r.untilTurn('ally');
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'ally', powerId: 'a-strike', targetIds: ['orc-a'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('a creature on the other side gets nothing from it', () => {
    // GIVEN — orc-b swings wildly at orc-a (the scope proof: not the warden\'s side)
    const r = setup();
    r.untilTurn('orc-b');
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'orc-b', powerId: 'b-swing', targetIds: ['orc-a'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });
});

// ── defenseBonus.which: 'attacked' (Virtue of Prescience) ────────────────

describe('Appendix D — defenseBonus on the defence the attack targets', () => {
  const prescience: TriggerDef = {
    when: 'allyAttacked', actionCost: 'immediateInterrupt', auto: true, label: 'Virtue of Prescience',
    then: { effects: [{ kind: 'defenseBonus', value: 4, which: 'attacked', duration: 'eont', who: 'triggeringAlly' }] },
  };

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      pc('bard', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 20, triggers: [prescience] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 15 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, actionPoints: 1, powers: [
        melee('orc-ac', 8, { name: 'Axe' }),
        power({ id: 'orc-will', name: 'Snarl', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'will', bonus: 8, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['psychic'] } }] }),
      ] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    return r;
  }

  it('the bonus lands on the defence the attack aimed at', () => {
    // GIVEN
    const r = setup();
    // WHEN — the orc swings at AC
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-ac', targetIds: ['fighter'] });
    // THEN
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.vsDefense, 'ac');
    assert.ok(resolved.defenseTerms.some(t => t.value === 4), JSON.stringify(resolved.defenseTerms));
  });

  it('a later attack against a different defence sees no bonus', () => {
    // GIVEN — the first attack fixed the bonus on AC
    const r = setup();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-ac', targetIds: ['fighter'] });
    // WHEN — the second swing targets Will (the immediate action is spent, so no second interrupt)
    r.do({ type: 'SpendActionPoint', actorId: 'orc' });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-will', targetIds: ['fighter'] });
    // THEN
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.vsDefense, 'will');
    assert.equal(resolved.defenseTerms.some(t => t.value === 4), false, JSON.stringify(resolved.defenseTerms));
  });
});

// ── Appendix D #20: Defender Aura exemptions ─────────────────────────────

describe('Appendix D #20 — Defender Aura (unlessTargets, exemptIfMarked)', () => {
  const defenderAura = {
    id: 'aura-defender', label: 'Defender Aura', radius: 1,
    effects: { attackPenalty: 2, unlessTargets: 'auraOwner' as const, exemptIfMarked: true, filter: 'enemy' as const },
  };

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      pc('knight', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, auras: [defenderAura] }),
      pc('wizard', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 15 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, powers: [melee('orc-axe', 8, { name: 'Axe' })] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    return r;
  }

  it('an enemy inside the aura attacking somebody else takes −2', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['wizard'] });
    // THEN
    assert.ok(ev(events, 'AttackResolved').terms.some(t => t.label === 'zone/aura penalty' && t.value === -2));
  });

  it('attacking the aura\'s owner waives the penalty', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['knight'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => t.label === 'zone/aura penalty'), false);
  });

  it('a marked enemy is exempt', () => {
    // GIVEN
    const r = setup();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'knight' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-axe', targetIds: ['wizard'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => t.label === 'zone/aura penalty'), false);
  });
});

// ── Appendix D #18/#21: new predicates ───────────────────────────────────

describe('Appendix D #18/#21 — power.class, target.hasNotActed, alliesAdjacentToTarget, target.isHelpless', () => {
  function withModifier(predicate: Parameters<typeof melee>[2] extends never ? never : NonNullable<PowerDef['modifiers']>[number]['predicate']): Runner {
    return runner(encounter({ combatants: [
      pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, className: 'fighter', powers: [
        melee('pw-fighter', 9, { name: 'Fighter Strike', className: 'fighter' }),
        melee('pw-wizard', 9, { name: 'Arcane Strike', className: 'wizard' }),
      ], modifiers: [{ source: 'test', applies: 'attack', type: 'feat', value: 2, predicate }] }),
      pc('ally', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 15 }),
      monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
    ] }));
  }

  const bonusApplied = (events: ReturnType<Runner['do']>): boolean =>
    ev(events, 'AttackResolved').terms.some(t => t.value === 2 && /test/i.test(t.label));

  it('power.class applies to the fighter power and not the wizard one', () => {
    // GIVEN
    const r = withModifier({ kind: 'power.class', any: ['fighter'] });
    r.start();
    // WHEN
    r.d20(15);
    const asFighter = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fighter', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(15);
    const asWizard = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-wizard', targetIds: ['orc'] });
    // THEN
    assert.equal(bonusApplied(asFighter), true, JSON.stringify(ev(asFighter, 'AttackResolved').terms));
    assert.equal(bonusApplied(asWizard), false, JSON.stringify(ev(asWizard, 'AttackResolved').terms));
  });

  it('target.hasNotActed applies before the target\'s first turn and not after', () => {
    // GIVEN
    const r = withModifier({ kind: 'target.hasNotActed' });
    r.start();
    // WHEN — round 1: the orc has not acted
    r.d20(15);
    const first = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fighter', targetIds: ['orc'] });
    r.endTurn();
    r.untilTurn('hero');
    r.d20(15);
    const second = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fighter', targetIds: ['orc'] });
    // THEN
    assert.equal(bonusApplied(first), true);
    assert.equal(bonusApplied(second), false);
  });

  it('alliesAdjacentToTarget counts the attacker\'s allies beside the target', () => {
    // GIVEN — the ally at (6,4) is adjacent to the orc at (5,5)
    const r = withModifier({ kind: 'alliesAdjacentToTarget', min: 1 });
    r.start();
    // WHEN
    r.d20(15);
    const packed = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fighter', targetIds: ['orc'] });
    // AND — the ally walks away
    r.endTurn();
    r.untilTurn('ally');
    r.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(6, 4), cell(9, 2)), mode: 'walk' });
    r.untilTurn('hero');
    r.d20(15);
    const alone = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fighter', targetIds: ['orc'] });
    // THEN
    assert.equal(bonusApplied(packed), true);
    assert.equal(bonusApplied(alone), false);
  });

  it('target.isHelpless applies only against a helpless target', () => {
    // GIVEN
    const r = withModifier({ kind: 'target.isHelpless' });
    r.start();
    // WHEN
    r.d20(15);
    const standing = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fighter', targetIds: ['orc'] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(15);
    const down = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-fighter', targetIds: ['orc'] });
    // THEN
    assert.equal(bonusApplied(standing), false);
    assert.equal(bonusApplied(down), true);
  });
});

// ── Appendix D #22: damageDie modifier ───────────────────────────────────

describe('Appendix D #22 — a damageDie modifier upgrades [W]', () => {
  const shuriken: WeaponInfo = { name: 'Shuriken', dieExpr: '1d4', groups: ['shuriken'], properties: ['light thrown'], ranged: { normal: 6, long: 12 } };
  const talent = { source: 'Rogue Weapon Talent', applies: 'damageDie' as const, type: 'feat' as const, value: 6, predicate: { kind: 'self.wielding' as const, what: 'shuriken' as const } };

  function throwIt(weapon: WeaponInfo): string {
    const r = runner(encounter({ combatants: [
      pc('rogue', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, weapon, modifiers: [talent], powers: [melee('pw-cut', 9, { name: 'Cut' })] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-cut', targetIds: ['orc'] });
    return evs(events, 'RollMade').filter(e => e.kind === 'damage')[0]?.expr ?? '';
  }

  it('[W] is a d6 with a shuriken', () => {
    assert.equal(throwIt(shuriken), '1d6');
  });

  it('[W] stays a d4 with a dagger', () => {
    assert.equal(throwIt(dagger), '1d4');
  });
});

// ── Appendix D — extraDamage.stacksMinus (Assassin's Shroud) ─────────────

describe('Assassin\'s Shroud — stacksMinus on a miss, all stacks on a hit', () => {
  const shroudHit: TriggerDef = { when: 'hit', feature: 'shroud', actionCost: 'none', auto: true, label: 'Assassin\'s Shroud', then: { extraDamage: { dicePerStack: 'd6', type: ['necrotic'] } } };
  const shroudMiss: TriggerDef = { when: 'missed', feature: 'shroud', actionCost: 'none', auto: true, label: 'Assassin\'s Shroud (miss)', then: { extraDamage: { dicePerStack: 'd6', stacksMinus: 1, type: ['necrotic'] } } };

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      pc('assassin', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, className: 'assassin', triggers: [shroudHit, shroudMiss], powers: [
        melee('pw-strike', 9, { name: 'Shrouded Strike' }),
        power({ id: 'pw-shroud', name: 'Assassin\'s Shroud', kind: 'utility', action: 'minor', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'designate', which: 'shroud', who: 'target' }] }),
      ] }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 120 }),
    ] }));
    r.start();
    // Three shrouds on the orc.
    for (let i = 0; i < 3; i++) {
      r.do({ type: 'UsePower', actorId: 'assassin', powerId: 'pw-shroud', targetIds: ['orc'] });
      if (i < 2) { r.endTurn(); r.untilTurn('assassin'); }
    }
    return r;
  }

  it('a miss with three shrouds deals two dice of automatic damage and clears them', () => {
    // GIVEN
    const r = setup();
    assert.equal(r.at('orc').designations.shroudsBy[0].stacks, 3);
    // WHEN
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'assassin', powerId: 'pw-strike', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    const expr = evs(events, 'RollMade').filter(e => e.kind === 'damage').map(e => e.expr);
    assert.deepEqual(expr, ['2d6'], expr.join(', '));
    const missDamage = evs(events, 'DamageApplied').find(d => /miss/i.test(d.label ?? ''));
    assert.ok(missDamage, `expected a "(miss)" DamageApplied; saw ${evs(events, 'DamageApplied').map(d => d.label).join(', ')}`);
    assert.equal(r.at('orc').designations.shroudsBy.length, 0);
  });

  it('a hit with three shrouds deals three dice and clears them', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'assassin', powerId: 'pw-strike', targetIds: ['orc'] });
    // THEN
    const expr = evs(events, 'RollMade').filter(e => e.kind === 'damage').map(e => e.expr);
    assert.ok(expr.includes('3d6'), expr.join(', '));
    assert.equal(r.at('orc').designations.shroudsBy.length, 0);
  });
});

// ── stance.aura (Rain of Steel) ──────────────────────────────────────────

describe('Session E — a stance that carries an aura (Rain of Steel)', () => {
  const rainOfSteel = (): PowerDef => power({
    id: 'pw-rain', name: 'Rain of Steel', usage: { kind: 'daily' }, kind: 'utility', action: 'standard',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{
      kind: 'stance', label: 'Rain of Steel', modifiers: [],
      aura: { label: 'Rain of Steel', radius: 1, effects: { onStartTurn: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }], filter: 'enemy' } },
    }],
  });
  const guarded = (): PowerDef => power({
    id: 'pw-guard', name: 'Unyielding Stance', usage: { kind: 'daily' }, kind: 'utility', action: 'standard',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'stance', label: 'Unyielding Stance', modifiers: [] }],
  });

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, weapon: longsword, powers: [rainOfSteel(), guarded()] }),
      monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'fighter', powerId: 'pw-rain' });
    return r;
  }

  it('an enemy that starts its turn adjacent takes the stance\'s damage', () => {
    // GIVEN
    const r = setup();
    // WHEN — the orc's turn starts beside the fighter
    const events = r.endTurn();
    // THEN
    const ticked = evs(events, 'AuraTicked').find(a => a.combatantId === 'orc' && a.when === 'start');
    assert.ok(ticked, `expected an AuraTicked for the orc; saw ${evs(events, 'AuraTicked').map(a => `${a.combatantId}/${a.when}`).join(', ') || '(none)'}`);
    assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'), 'the orc bleeds');
  });

  it('a replacement stance takes the aura with it', () => {
    // GIVEN
    const r = setup();
    r.endTurn();
    r.untilTurn('fighter');
    // WHEN
    const swap = r.do({ type: 'UsePower', actorId: 'fighter', powerId: 'pw-guard' });
    const next = r.endTurn();
    // THEN
    assert.equal(ev(swap, 'StanceEntered').replaced, 'Rain of Steel');
    assert.equal(r.at('fighter').passives.auras.length, 0);
    assert.equal(evs(next, 'AuraTicked').length, 0);
  });
});

// ── Pass-through, square sharing, phasing, flanking immunity ─────────────

describe('RC p.201 — passing through squares, sharing squares, phasing', () => {
  function field(extra: Parameters<typeof arena>[2] = {}) { return arena(12, 12, extra); }

  it('a mover passes through a helpless enemy\'s square but cannot end there', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: field(),
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6 }),
        monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    // WHEN
    const through = r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 5), cell(5, 5)], mode: 'walk' });
    const onto = r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 5)], mode: 'walk' });
    // THEN
    assert.equal(through.legal, true, through.reasons.join('; '));
    assert.equal(onto.legal, false, 'the square is still occupied');
  });

  it('a mover passes through a Tiny enemy\'s square but not a standing Medium one', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: field(),
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6 }),
        monster('sprite', { pos: { x: 4, y: 5, elev: 0 }, size: 'tiny', initiativeBonus: 0 }),
        monster('orc', { pos: { x: 4, y: 7, elev: 0 }, initiativeBonus: -1 }),
      ],
    }));
    r.start();
    // WHEN
    const pastSprite = r.check({ type: 'Move', actorId: 'hero', path: [cell(4, 5), cell(5, 5)], mode: 'walk' });
    const pastOrc = r.check({ type: 'Move', actorId: 'hero', path: [cell(3, 6), cell(4, 7), cell(5, 7)], mode: 'walk' });
    // THEN
    assert.equal(pastSprite.legal, true, pastSprite.reasons.join('; '));
    assert.equal(pastOrc.legal, false, 'a standing medium enemy blocks the square');
  });

  it('a swarm and a hero share a square', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: field(),
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6 }),
        monster('swarm', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, speed: 6, passives: { traits: ['swarm'] } }),
      ],
    }));
    r.start();
    // WHEN — the hero steps into the swarm, and the swarm later steps onto the hero
    const heroIn = r.do({ type: 'Move', actorId: 'hero', path: [cell(4, 5), cell(5, 5)], mode: 'walk' });
    r.endTurn();
    const swarmOn = r.check({ type: 'Move', actorId: 'swarm', path: [cell(4, 5)], mode: 'walk' });
    // THEN
    assert.equal(ev(heroIn, 'Moved').to.x, 5);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 5 });
    assert.equal(swarmOn.legal, true, swarmOn.reasons.join('; '));
  });

  it('a phasing creature walks through a wall but cannot stop inside it', () => {
    // GIVEN — a solid block at (5,5)
    const r = runner(encounter({
      battlefield: field({ blocked: [key(5, 5)] }),
      combatants: [
        monster('wraith', { pos: { x: 4, y: 5, elev: 0 }, side: 'party', controller: 'host', initiativeBonus: 10, speed: 6, passives: { traits: ['phasing'] } }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const through = r.check({ type: 'Move', actorId: 'wraith', path: [cell(5, 5), cell(6, 5)], mode: 'walk' });
    const into = r.check({ type: 'Move', actorId: 'wraith', path: [cell(5, 5)], mode: 'walk' });
    // THEN
    assert.equal(through.legal, true, through.reasons.join('; '));
    assert.equal(into.legal, false, 'nobody ends its move inside the stone');
  });

  it('a phasing creature walks through a closed door', () => {
    // GIVEN
    const bf = field();
    bf.doors = [{ id: 'door-1', cells: [cell(5, 5)], state: 'closed', rooms: ['a', 'b'] }];
    const r = runner(encounter({
      battlefield: bf,
      combatants: [
        monster('wraith', { pos: { x: 4, y: 5, elev: 0 }, side: 'party', controller: 'host', initiativeBonus: 10, speed: 6, passives: { traits: ['phasing'] } }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const through = r.check({ type: 'Move', actorId: 'wraith', path: [cell(5, 5), cell(6, 5)], mode: 'walk' });
    // THEN
    assert.equal(through.legal, true, through.reasons.join('; '));
  });

  it('immuneToFlanking denies the flank', () => {
    // GIVEN — two heroes on opposite sides of the ooze
    const build = (immune: boolean): Runner => {
      const r = runner(encounter({
        battlefield: field(),
        combatants: [
          pc('a', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, powers: [melee('a-strike', 9)] }),
          pc('b', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 15 }),
          monster('ooze', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, ...(immune ? { passives: { traits: ['immuneToFlanking' as const] } } : {}) }),
        ],
      }));
      r.start();
      r.d20(10);
      return r;
    };
    // WHEN
    const flanked = build(false).do({ type: 'Attack', actorId: 'a', powerId: 'a-strike', targetIds: ['ooze'] });
    const immune = build(true).do({ type: 'Attack', actorId: 'a', powerId: 'a-strike', targetIds: ['ooze'] });
    // THEN
    assert.equal(ev(flanked, 'AttackResolved').ca, true);
    assert.equal(ev(immune, 'AttackResolved').ca, false);
  });
});

// ── suppressTrait ────────────────────────────────────────────────────────

describe('Session E — suppressTrait switches a trait off for a duration', () => {
  function haunt(): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, powers: [melee('pw-plain', 9, { name: 'Plain Swing', hit: [{ kind: 'damage', damage: { dice: '10', type: [] } }] })] }),
      monster('wraith', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 120, passives: { traits: ['insubstantial'] } }),
    ] }));
    r.start();
    return r;
  }

  it('a suppressed trait stops halving the next hit', () => {
    // GIVEN — the wraith loses insubstantial until the end of the hero's next turn
    const r = haunt();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'wraith', sourceId: 'hero', effect: { kind: 'suppressTrait', trait: 'insubstantial', duration: 'eont', who: 'target' } });
    assert.equal(r.at('wraith').conditions.some(c => c.kind === 'suppressed'), true);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-plain', targetIds: ['wraith'] });
    // THEN
    const full = ev(events, 'DamageApplied');
    assert.equal(full.intake.halved, 0, JSON.stringify(full.intake));
    assert.equal(full.amount, 10);
  });

  it('the trait comes back when the suppression expires', () => {
    // GIVEN
    const r = haunt();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'wraith', sourceId: 'hero', effect: { kind: 'suppressTrait', trait: 'insubstantial', duration: 'eont', who: 'target' } });
    // WHEN — two of the hero's turn ends later the suppression is gone
    r.endTurn();
    r.untilTurn('hero');
    r.endTurn();
    r.untilTurn('hero');
    assert.equal(r.at('wraith').conditions.some(c => c.kind === 'suppressed'), false);
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-plain', targetIds: ['wraith'] });
    // THEN
    const halved = ev(events, 'DamageApplied');
    assert.ok(halved.intake.halved > 0, JSON.stringify(halved.intake));
    assert.equal(halved.amount, 5);
  });

  it('without the suppression the same swing is halved', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, powers: [melee('pw-plain', 9, { name: 'Plain Swing', hit: [{ kind: 'damage', damage: { dice: '10', type: [] } }] })] }),
      monster('wraith', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 120, passives: { traits: ['insubstantial'] } }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-plain', targetIds: ['wraith'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });
});
