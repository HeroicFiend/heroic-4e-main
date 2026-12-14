/**
 * Rules battery — Update 1, Session S7 (Phase 7): companions, summons and
 * conjurations, in the engine.
 *
 * Each row: one phrase family reaching the board — the shaman's spirit
 * companion conjured, attacked at its threshold, dismissed as a minor action,
 * moved beside the owner's move action and replaced by a second call; a spirit
 * power made from the spirit's square and refused without it; a summon with
 * the summoning rules' hit points and defenses, whose command spends the
 * summoner's standard, whose Intrinsic Nature runs at the summoner's turn end
 * when it was not commanded, whose clocks arm and expire with the summoner's
 * turn and whose fall costs the summoner a surge; a conjuration that moves,
 * whose aura ticks on the creature beside it, that blocks enemies.
 *
 * Contract: ENGINE-SEMANTICS.md §3.11 and the S7 section.
 *
 * Run: npx tsx --test packages/shared/tests/combat/s7-companions.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, has, monster, noEv, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { Effect, MonsterSetup, PcSetup } from '../../src/combat/index.js';
import { view } from '../../src/combat/view.js';
import type { AuraDef, Modifier } from '../../src/combat/index.js';
// The rows below (the engine-volume stage) also use the harness's basic-attack builder.
import { mba } from './harness.js';

const AB = { str: 10, con: 14, dex: 12, int: 16, wis: 18, cha: 10 };

/** The hero at (2,2) acting first, an orc where the row puts it (three squares off by default), optional extras. */
function duel(powers: PowerDef[], opts: { orcAt?: { x: number; y: number }; hero?: Partial<PcSetup>; extra?: Parameters<typeof encounter>[0]['combatants']; orcHp?: number; orcPowers?: PowerDef[] } = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, maxHp: 60, surges: 8, surgeValue: 15, defenses: { ac: 18, fort: 14, ref: 15, will: 17 }, ...opts.hero }),
    monster('orc', { pos: { ...(opts.orcAt ?? { x: 5, y: 2 }), elev: 0 }, initiativeBonus: 0, maxHp: opts.orcHp ?? 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, ...(opts.orcPowers ? { powers: opts.orcPowers } : {}) }),
    ...(opts.extra ?? []),
  ] }));
  r.start();
  r.d20(15, 15, 15, 15, 15, 15, 15, 15, 15, 15);
  return r;
}

/** Call Spirit Companion as the compiler builds it (effect-text-s7's contract row). */
function callSpirit(extra: Partial<Extract<Effect, { kind: 'conjure' }>> = {}): PowerDef {
  return power({
    id: 'pw-spirit', name: 'Call Spirit Companion', kind: 'feature', action: 'minor', usage: { kind: 'atWill' }, keywords: ['conjuration', 'primal'],
    area: { kind: 'closeBurst', size: 20 }, targets: { count: 'each', filter: 'enemy' },
    requires: { kind: 'companionPresent', present: false, which: 'spirit' },
    effect: [{ kind: 'conjure', label: 'spirit companion', duration: { kind: 'untilEvent', event: 'unconscious', who: 'owner' }, companion: 'spirit', move: { squares: 'speed', cost: 'withMove' }, endAs: 'minor', attackable: { defenses: 'owner', threshold: 12 }, blocks: 'enemies', ...extra }],
  });
}

/** A spirit-origin attack: melee reach 1 from the spirit's square, always hits against AC 10. */
function spiritStrike(): PowerDef {
  return power({
    id: 'pw-spirit-strike', name: 'Stalker\'s Strike', keywords: ['implement', 'primal', 'spirit'],
    area: { kind: 'melee', reach: 1, origin: 'spirit' }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', implement: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    requires: { kind: 'companionPresent', present: true, which: 'spirit' },
  });
}

/** An orc swing with flat damage, for AttackConjuration (the threshold rows). */
function orcSwing(id: string, flat: number): PowerDef {
  return power({ id, name: `Club ${flat}`, keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat, type: [] } }] });
}

/** A summon as the compiler builds it: the summoning rules' blanks, one standard-action command with a flat hit. */
function summonCard(opts: { intrinsic?: Effect[]; firstCommandFree?: boolean; commandHit?: Effect[]; loseSurgeOnLast?: boolean; count?: number } = {}): PowerDef {
  const cmd: PowerDef = power({
    id: 'pw-summon-cmd', name: 'Fire warrior: standard action', keywords: ['arcane', 'fire', 'implement', 'summoning'],
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', implement: true },
    hit: opts.commandHit ?? [{ kind: 'damage', damage: { flat: 7, type: ['fire'] } }],
  });
  const monsterSetup: MonsterSetup = {
    kind: 'monster', id: 'summon-fire-warrior', name: 'Fire warrior', side: 'party', controller: 'host', pos: { x: 0, y: 0, elev: 0 },
    level: 5, role: null, groupRole: 'standard', size: 'medium', maxHp: 0, speed: 6, defenses: { ac: 0, fort: 0, ref: 0, will: 0 }, powers: [cmd],
  };
  return power({
    id: 'pw-summon', name: 'Summon Fire Warrior', kind: 'utility', action: 'minor', usage: { kind: 'daily' }, keywords: ['arcane', 'fire', 'implement', 'summoning'],
    area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
    effect: [{ kind: 'summon', label: 'fire warrior', monster: monsterSetup, duration: 'encounter', shared: { hp: 'bloodied', defenses: 'owner', loseSurgeOnDrop: true, ...(opts.loseSurgeOnLast ? { loseSurgeOnLast: true } : {}) }, ...(opts.intrinsic ? { intrinsic: opts.intrinsic } : {}), ...(opts.firstCommandFree ? { firstCommandFree: true } : {}), ...(opts.count ? { count: opts.count } : {}) }],
  });
}

const spiritOf = (r: Runner) => r.state.conjurations.find(c => c.companion === 'spirit')!;

// ── The spirit companion ───────────────────────────────────────────────────

describe('S7 — the spirit companion: conjured at the picked square, one at a time, dismissed as a minor action', () => {
  it('Call Spirit Companion places the spirit in the square the use names; the party view offers its move and its dismissal', () => {
    const r = duel([callSpirit()]);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    const made = ev(events, 'Conjured');
    assert.deepEqual(made.cells, ['4,2']);
    const sp = spiritOf(r);
    assert.equal(sp.companion, 'spirit');
    assert.equal(sp.blocks, 'enemies');
    assert.deepEqual(sp.duration, { kind: 'untilEvent', event: 'unconscious', who: 'owner', ownerId: 'hero', subjectId: 'hero' });
    const v = view(r.state, 'party').conjurations[0];
    assert.equal(v.companion, 'spirit');
    assert.deepEqual(v.canMove, { squares: 'speed', cost: 'withMove' });
    assert.equal(v.canEnd, 'minor');
    assert.equal(v.attackable, true);
    // The enemy's view knows the square and the owner, not the controls.
    const e = view(r.state, 'enemy').conjurations[0];
    assert.equal(e.canMove, undefined);
    assert.equal(e.canEnd, undefined);
  });

  it('a second call while the spirit is up is refused by the card\'s requirement; after a dismissal it is allowed again and the old one is gone', () => {
    const r = duel([callSpirit()]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    const again = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 3) });
    assert.equal(again.legal, false);
    assert.ok(again.reasons.some(x => /spirit companion is already present/.test(x)), again.reasons.join('; '));
    const sp = spiritOf(r);
    // The dismissal costs a minor action (the call spent this turn's; a standard would be downgraded — give it one).
    assert.equal(r.check({ type: 'EndEffect', actorId: 'hero', effectId: sp.id }).cost.action, 'minor');
    r.at('hero').actions.minor = 1;
    const ended = r.do({ type: 'EndEffect', actorId: 'hero', effectId: sp.id });
    assert.equal(ev(ended, 'ConjurationEnded').reason, 'dismissed');
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.state.conjurations.length, 0);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 3) }).legal, true);
  });

  it('the spirit ends when its owner falls unconscious (its "until you fall unconscious" clock)', () => {
    const r = duel([callSpirit()], { orcAt: { x: 3, y: 2 }, orcPowers: [orcSwing('pw-club-70', 70)] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    r.endTurn();
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-70', targetIds: ['hero'] });
    assert.ok(r.at('hero').status.dying);
    assert.equal(ev(events, 'ConjurationEnded').reason, 'event');
    assert.equal(r.state.conjurations.length, 0);
  });
});

describe('S7 — the spirit companion: attacked at its threshold with the owner\'s defenses, blocking enemies', () => {
  it('an attack that deals less than 10 + half level leaves the spirit; one at the threshold ends it', () => {
    const r = duel([callSpirit()], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-5', 5), orcSwing('pw-club-12', 12)] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    const sp = spiritOf(r);
    r.endTurn();
    const light = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: 'pw-club-5', conjurationId: sp.id });
    assert.equal(ev(light, 'ConjurationDamaged').destroyed, false);
    assert.equal(r.state.conjurations.length, 1);
    r.at('orc').actions.standard = 1;
    const heavy = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: 'pw-club-12', conjurationId: sp.id });
    assert.equal(ev(heavy, 'ConjurationDamaged').destroyed, true);
    assert.equal(ev(heavy, 'ConjurationEnded').reason, 'destroyed');
    assert.equal(r.state.conjurations.length, 0);
  });

  it('"it uses your defenses": the swing is rolled against the owner\'s AC, not a default 10', () => {
    const r = duel([callSpirit()], { orcAt: { x: 5, y: 2 }, orcPowers: [power({ id: 'pw-weak', name: 'Weak club', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 0, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 12, type: [] } }] })] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    const sp = spiritOf(r);
    r.endTurn();
    r.d20(15); // 15 + 0 = 15 < the hero's AC 18: a miss against the owner's defenses, a hit against 10
    const events = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: 'pw-weak', conjurationId: sp.id });
    noEv(events, 'ConjurationDamaged');
    assert.equal(r.state.conjurations.length, 1);
  });

  it('"Enemies cannot move through its space, but allies can": the orc cannot step into the spirit\'s square', () => {
    const r = duel([callSpirit()], { orcAt: { x: 5, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    r.endTurn();
    const into = r.check({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'walk' });
    assert.equal(into.legal, false);
    assert.ok(into.reasons.some(x => /spirit companion is in the way/.test(x)), into.reasons.join('; '));
    const around = r.check({ type: 'Move', actorId: 'orc', path: [cell(4, 3)], mode: 'walk' });
    assert.equal(around.legal, true);
  });
});

describe('S7 — the spirit companion: moved beside the owner\'s move action, and by a power\'s rider', () => {
  it('"When you take a move action, you can also move the spirit": after the hero\'s own move the spirit moves for free, once; without a move action of its own the second move costs one', () => {
    const r = duel([callSpirit()], { orcAt: { x: 9, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 2) });
    const sp = spiritOf(r);
    r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    const free = r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(6, 2) });
    assert.equal(free.legal, true);
    assert.equal(free.cost.action, 'free');
    const moved = r.do({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(6, 2) });
    assert.equal(ev(moved, 'ConjurationMoved').cost, 'free');
    assert.deepEqual(spiritOf(r).cells, ['6,2']);
    // A second move this turn is a move action of its own (the hero's standard would be downgraded to pay it).
    const second = r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(7, 2) });
    assert.equal(second.cost.action, 'move');
    r.at('hero').actions.standard = 0;
    assert.equal(r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(7, 2) }).legal, false);
  });

  it('the move is bounded by the printed distance (the owner\'s speed) and refused into an occupied square', () => {
    const r = duel([callSpirit()], { orcAt: { x: 9, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 2) });
    const sp = spiritOf(r);
    const tooFar = r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(10, 2) });
    assert.equal(tooFar.legal, false);
    const onOrc = r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(9, 2) });
    assert.equal(onOrc.legal, false);
  });

  it('"You can teleport your spirit companion to a space adjacent to the target." (Wrath of Winter) lands the spirit beside the target the attack hit', () => {
    const wrath = power({
      id: 'pw-wrath', name: 'Wrath of Winter', keywords: ['cold', 'implement', 'primal', 'teleportation'],
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'fort', bonus: 20, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: ['cold'] } }, { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'companion' }],
    });
    const r = duel([callSpirit(), wrath], { orcAt: { x: 6, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 2) });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-wrath', targetIds: ['orc'] });
    const moved = ev(events, 'ConjurationMoved');
    const [x, y] = moved.cells[0].split(',').map(Number);
    assert.ok(Math.max(Math.abs(x - 6), Math.abs(y - 2)) === 1, `the spirit stands at ${moved.cells[0]}, beside the orc at 6,2`);
  });
});

describe('S7 — a power made from the spirit ("Melee spirit 1")', () => {
  it('reaches an enemy adjacent to the SPIRIT, not to the shaman; is refused with the card\'s words when no spirit is up', () => {
    const r = duel([callSpirit(), spiritStrike()], { orcAt: { x: 7, y: 2 } });
    const without = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-spirit-strike', targetIds: ['orc'] });
    assert.equal(without.legal, false);
    assert.ok(without.reasons.some(x => /spirit companion must be present/.test(x)), without.reasons.join('; '));
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(6, 2) });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-spirit-strike', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('"each ally adjacent to your spirit companion" reaches the ally beside the spirit and not the one beside the shaman', () => {
    const boon = power({ id: 'pw-boon', name: 'Spirit Boon Strike', kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'heal', amount: 3, who: 'eachAllyAdjacentToCompanion' }] });
    const r = duel([callSpirit(), boon], { orcAt: { x: 9, y: 2 }, extra: [
      pc('near-spirit', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 5, abilities: AB, maxHp: 40, hp: 20 }),
      pc('near-shaman', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 4, abilities: AB, maxHp: 40, hp: 20 }),
    ] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(6, 2) });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-boon' });
    assert.equal(r.at('near-spirit').hp, 23);
    assert.equal(r.at('near-shaman').hp, 20);
  });
});

// ── Summons ────────────────────────────────────────────────────────────────

describe('S7 — a summon: the summoning rules\' blanks, its command, its Intrinsic Nature, its fall', () => {
  it('the summon takes the summoner\'s bloodied value as hit points and the summoner\'s defenses; it is owned, acts on the owner\'s turn and takes no turn of its own', () => {
    const r = duel([summonCard()]);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) });
    const id = ev(events, 'Summoned').combatantId;
    const s = r.at(id);
    assert.equal(s.maxHp, 30);
    assert.deepEqual(s.defenses, { ac: 18, fort: 14, ref: 15, will: 17 });
    assert.equal(s.ownerId, 'hero');
    assert.deepEqual({ kind: s.companion?.kind, acts: s.companion?.acts }, { kind: 'summon', acts: 'ownersTurn' });
    assert.ok(!r.state.order.includes(id) || r.state.order.indexOf(id) < 0, 'the summon is not in the order');
    const v = view(r.state, 'party').combatants.find(c => c.id === id)!;
    assert.equal(v.ownerId, 'hero');
    assert.equal(v.companion?.acts, 'ownersTurn');
  });

  it('its command is used on the summoner\'s turn and spends the summoner\'s standard action; the command counts as commanded, so no Intrinsic Nature runs', () => {
    const r = duel([summonCard({ intrinsic: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'self' }] })], { orcAt: { x: 5, y: 2 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    const events = r.do({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').amount, 7);
    assert.equal(r.at('hero').actions.standard, 0);
    const end = r.endTurn();
    noEv(end, 'IntrinsicNature');
    assert.equal(has(r.at('hero'), 'dazed'), false);
  });

  it('with no command that turn, the Intrinsic Nature runs at the summoner\'s turn end as the summoner\'s effect with the summon as its target ("you are dazed" dazes the summoner)', () => {
    const r = duel([summonCard({ intrinsic: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'self' }] })]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) });
    const end = r.endTurn();
    // 0.8.367 (lane S follow-up): the log names the summon as the creature is named, not by the grammar's lower-case noun.
    assert.equal(ev(end, 'IntrinsicNature').label, 'Fire warrior');
    assert.equal(has(r.at('hero'), 'dazed'), true);
  });

  it('"you give the first command as part of using this power": the first command is free of the summoner\'s budget', () => {
    const r = duel([summonCard({ firstCommandFree: true })], { orcAt: { x: 5, y: 2 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    r.do({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    assert.equal(r.at('hero').actions.standard, 1);
    // The second command that turn costs the standard.
    const again = r.check({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    assert.equal(again.legal, true);
    assert.equal(again.cost.action, 'standard');
  });

  it('a clock the command puts on the target ("until the end of your next turn") arms at the summoner\'s next turn and expires at its end — the summon has no turn of its own', () => {
    const r = duel([summonCard({ commandHit: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }] })], { orcAt: { x: 5, y: 2 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    r.do({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    assert.equal(has(r.at('orc'), 'dazed'), true);
    r.endTurn(); // hero's turn ends
    assert.equal(has(r.at('orc'), 'dazed'), true);
    r.endTurn(); // orc's turn ends; the hero's next turn starts and arms the clock
    assert.equal(has(r.at('orc'), 'dazed'), true);
    r.endTurn(); // the hero's next turn ends: expired
    assert.equal(has(r.at('orc'), 'dazed'), false);
  });

  it('a summon that drops to 0 costs its summoner a healing surge (SummonDestroyed)', () => {
    const r = duel([summonCard()], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-40', 40)] });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    const surges = r.at('hero').surges;
    r.endTurn();
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id] });
    const gone = ev(events, 'SummonDestroyed');
    assert.equal(gone.surgeLost, true);
    assert.equal(r.at('hero').surges, surges - 1);
  });

  it('"Until all the weirds… are reduced to 0 hit points, you do not lose the healing surge": three summoned, the surge goes only with the last', () => {
    const r = duel([summonCard({ count: 3, loseSurgeOnLast: true })], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-40', 40)] });
    const ids = evs(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').map(s => s.combatantId);
    assert.equal(ids.length, 3);
    const surges = r.at('hero').surges;
    r.endTurn();
    for (const [i, id] of ids.entries()) {
      r.at('orc').actions.standard = 1;
      const t = r.at(id);
      r.at('orc').pos = { x: t.pos.x + 1, y: t.pos.y, elev: 0 };
      const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id] });
      if (i < 2) { noEv(events, 'SummonDestroyed'); assert.equal(r.at('hero').surges, surges); }
      else { assert.equal(ev(events, 'SummonDestroyed').surgeLost, true); assert.equal(r.at('hero').surges, surges - 1); }
    }
  });
});

// ── Conjurations that act ──────────────────────────────────────────────────

describe('S7 — a conjuration that acts: moved by a move action, its aura on the creature beside it, the card\'s attack from its square', () => {
  const sphere = (): PowerDef => power({
    id: 'pw-sphere', name: 'Flaming Sphere', usage: { kind: 'daily' }, keywords: ['arcane', 'conjuration', 'fire', 'implement'],
    area: { kind: 'ranged', range: 10, origin: 'conjuration' }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 20, kind: 'ranged', implement: true },
    hit: [{ kind: 'damage', damage: { flat: 9, type: ['fire'] } }],
    effect: [{ kind: 'conjure', label: 'Flaming Sphere', duration: 'sustainMinor', move: { squares: 6, cost: 'move' }, aura: { radius: 1, effects: { onStartTurn: [{ kind: 'damage', damage: { flat: 4, type: ['fire'], auto: true } }], filter: 'creature' } } }],
  });

  it('the sphere is conjured at the picked square beside the orc and the card\'s own attack is made from it — the orc four squares from the wizard is in reach', () => {
    const r = duel([sphere()], { orcAt: { x: 6, y: 2 } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sphere', targetIds: ['orc'], origin: cell(5, 2) });
    assert.deepEqual(ev(events, 'Conjured').cells, ['5,2']);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(ev(events, 'DamageApplied').amount, 9);
  });

  it('"Any creature that starts its turn adjacent to the sphere takes … fire damage": the orc beside it is ticked at its turn start', () => {
    const r = duel([sphere()], { orcAt: { x: 6, y: 2 } });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sphere', targetIds: ['orc'], origin: cell(5, 2) });
    const hpAfterHit = r.at('orc').hp;
    const events = r.endTurn();
    assert.equal(ev(events, 'ZoneTicked').when, 'start');
    assert.equal(r.at('orc').hp, hpAfterHit - 4);
  });

  it('"As a move action, you can move the sphere up to 6 squares": the move costs the owner\'s move action and is bounded', () => {
    const r = duel([sphere()], { orcAt: { x: 6, y: 2 } });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sphere', targetIds: ['orc'], origin: cell(5, 2) });
    const cj = r.state.conjurations[0];
    const leg = r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: cj.id, to: cell(5, 6) });
    assert.equal(leg.legal, true);
    assert.equal(leg.cost.action, 'move');
    const moved = r.do({ type: 'MoveConjuration', actorId: 'hero', conjurationId: cj.id, to: cell(5, 6) });
    assert.equal(ev(moved, 'ConjurationMoved').cost, 'move');
    assert.equal(r.at('hero').actions.move, 0);
    assert.deepEqual(r.state.conjurations[0].cells, ['5,6']);
    assert.equal(r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: cj.id, to: cell(5, 2) }).legal, false);
  });
});

// ── The Spirit Boon (the companion aura), and the subjects, predicates and
//    destinations around the companion ─────────────────────────────────────

/** The Companion Spirit's Spirit Boon as compileFeature builds it: an aura the SPIRIT carries, whose
 *  `whileInside` rider is for allies ("Any ally adjacent to your spirit companion gains a +3 bonus to
 *  damage rolls against bloodied enemies"). */
const stalkerBoon: AuraDef = {
  id: 'companion:stalker', label: 'Stalker Spirit', radius: 1,
  effects: {
    whileInside: [{ kind: 'modifier', modifier: { source: 'Stalker Spirit', applies: 'damage', type: 'untyped', value: 3, predicate: { kind: 'target.isBloodied' } }, duration: 'encounter' }],
    filter: 'ally', filters: { whileInside: 'ally' },
  },
};

/** The `while inZone` rider the spirit's aura put on a creature, keyed by the conjuration. */
function boonOn(r: Runner, id: string, cjId: string): boolean {
  return r.at(id).conditions.some(x => x.kind === 'modifier' && x.duration.kind === 'while' && x.duration.state === 'inZone' && x.duration.zoneId === cjId);
}

describe('S7 — the Spirit Boon: the aura the spirit carries for the allies beside it', () => {
  it('the ally beside the spirit carries the boon on a "while inZone" clock keyed by the spirit; the shaman itself does not ("any ALLY"); the dismissal takes it away', () => {
    const r = duel([callSpirit()], { orcAt: { x: 9, y: 2 }, hero: { companionAuras: [stalkerBoon] }, extra: [
      pc('ally', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 5, abilities: AB, maxHp: 40 }),
    ] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 2) });
    const sp = spiritOf(r);
    assert.equal(sp.aura?.radius, 1, 'the spirit carries its owner\'s Spirit Boon as its aura');
    assert.equal(boonOn(r, 'ally', sp.id), true);
    assert.equal(boonOn(r, 'hero', sp.id), false);
    r.at('hero').actions.minor = 1;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: sp.id });
    assert.equal(boonOn(r, 'ally', sp.id), false);
  });

  it('the boon follows the spirit: moved away, the ally it left behind loses the rider', () => {
    const r = duel([callSpirit()], { orcAt: { x: 9, y: 2 }, hero: { companionAuras: [stalkerBoon] }, extra: [
      pc('ally', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 5, abilities: AB, maxHp: 40 }),
    ] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 2) });
    const sp = spiritOf(r);
    assert.equal(boonOn(r, 'ally', sp.id), true);
    r.do({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(8, 6) });
    assert.equal(boonOn(r, 'ally', sp.id), false);
  });
});

describe('S7 — the subjects around the companion: within N squares of it, adjacent to it', () => {
  it('"one ally within 5 squares of your spirit companion regains hit points" reaches the ally 4 squares from the SPIRIT and 8 from the shaman, and not the one beside the shaman', () => {
    const mend = power({ id: 'pw-mend', name: 'Spirit\'s Mercy', kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'heal', amount: 3, who: 'oneAllyWithin5OfCompanion' }] });
    const r = duel([callSpirit(), mend], { orcAt: { x: 5, y: 6 }, extra: [
      pc('far-ally', { pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: 5, abilities: AB, maxHp: 40, hp: 20 }),
      pc('near-shaman', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 4, abilities: AB, maxHp: 40, hp: 20 }),
    ] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(10, 2) });
    r.at('hero').actions.minor = 1;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mend' });
    assert.equal(r.at('far-ally').hp, 23, 'four squares from the spirit is within 5 of it');
    assert.equal(r.at('near-shaman').hp, 20, 'seven squares from the spirit is not, however close to the shaman');
  });

  it('"each enemy adjacent to your spirit companion takes damage" hits the orc beside the SPIRIT and leaves the one beside the shaman alone', () => {
    const lash = power({ id: 'pw-lash', name: 'Spirit\'s Lash', kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'damage', damage: { flat: 6, type: [], auto: true }, who: 'eachEnemyAdjacentToCompanion' }] });
    const r = duel([callSpirit(), lash], { orcAt: { x: 7, y: 2 }, extra: [
      monster('orc-near-shaman', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(6, 2) });
    const hpNear = r.at('orc-near-shaman').hp;
    r.at('hero').actions.minor = 1;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-lash' });
    assert.equal(r.at('orc').hp, 194);
    assert.equal(r.at('orc-near-shaman').hp, hpNear);
  });

  it('the companion adjacency PREDICATES on a standing modifier: "while adjacent to your spirit companion" reads the shaman\'s square, "against enemies adjacent to your spirit companion" the target\'s', () => {
    const bolt = power({ id: 'pw-bolt', name: 'Spirit Bolt', keywords: ['implement', 'primal'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const beside: Modifier = { source: 'Spirit\'s Shelter', applies: 'damage', type: 'untyped', value: 2, predicate: { kind: 'self.adjacentToCompanion' } };
    const against: Modifier = { source: 'Stalker\'s Mark', applies: 'damage', type: 'untyped', value: 4, predicate: { kind: 'target.adjacentToCompanion' } };
    const r = duel([callSpirit(), bolt], { orcAt: { x: 7, y: 2 }, hero: { modifiers: [beside, against] } });
    // No spirit: neither predicate holds.
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['orc'] }), 'DamageApplied').amount, 5);
    // The spirit stands beside the ORC, four squares from the shaman: the target's predicate alone.
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(6, 2) });
    r.at('hero').actions.standard = 1;
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['orc'] }), 'DamageApplied').amount, 9);
    // Moved beside the SHAMAN (and away from the orc): the actor's predicate alone.
    r.do({ type: 'MoveConjuration', actorId: 'hero', conjurationId: spiritOf(r).id, to: cell(3, 2) });
    r.at('hero').actions.standard = 1;
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['orc'] }), 'DamageApplied').amount, 7);
  });

  it('"companionPresent" as a standing modifier\'s predicate and as a conditional rider ("if your spirit companion is present")', () => {
    const bolt = power({ id: 'pw-bolt2', name: 'Guided Bolt', keywords: ['implement', 'primal'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const guided: Modifier = { source: 'Spirit Guide', applies: 'damage', type: 'untyped', value: 4, predicate: { kind: 'companionPresent', present: true, which: 'spirit' } };
    const rally = power({ id: 'pw-rally', name: 'Spirit\'s Comfort', kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'when', predicate: { kind: 'companionPresent', present: true, which: 'spirit' }, then: [{ kind: 'heal', amount: 4, who: 'self' }] }] });
    const r = duel([callSpirit(), bolt, rally], { orcAt: { x: 7, y: 2 }, hero: { modifiers: [guided], hp: 20 } });
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt2', targetIds: ['orc'] }), 'DamageApplied').amount, 5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-rally' });
    assert.equal(r.at('hero').hp, 20, 'with no spirit up the rider does not fire');
    r.at('hero').actions.minor = 2;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(6, 2) });
    r.at('hero').actions.standard = 1;
    assert.equal(ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt2', targetIds: ['orc'] }), 'DamageApplied').amount, 9);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-rally' });
    assert.equal(r.at('hero').hp, 24);
  });
});

// ── Summons: the Symbiosis, the surge with none left, the Intrinsic Nature
//    that moves the creature, the turn's bookkeeping ────────────────────────

/** The summon card above with more of `Effect.summon` filled in (the Symbiosis line, `commandAll`, a
 *  command of its own). */
function summonWith(extra: Partial<Extract<Effect, { kind: 'summon' }>>): PowerDef {
  const base = summonCard();
  const e = base.effect[0] as Extract<Effect, { kind: 'summon' }>;
  return { ...base, effect: [{ ...e, ...extra }] };
}

describe('S7 — a summon: the Symbiosis clock, the fall with no surges left, the Intrinsic Nature that moves it', () => {
  it('"Symbiosis: while the fire warrior is present, you gain a +1 bonus to all defenses" rides a "while companionPresent" clock labelled by the summon, and ends when it dies', () => {
    const r = duel([summonWith({ symbiosis: [{ kind: 'defenseBonus', value: 1, which: 'all', duration: 'encounter' }] })], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-40', 40)] });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    const clock = r.at('hero').conditions.find(x => x.kind === 'defenseBonus' && x.duration.kind === 'while' && x.duration.state === 'companionPresent');
    assert.ok(clock, 'the summoner carries the Symbiosis on a companionPresent clock');
    assert.equal(clock.duration.kind === 'while' ? clock.duration.label : null, 'fire warrior');
    r.endTurn();
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id] });
    assert.equal(r.at(id).status.dead, true);
    assert.equal(r.at('hero').conditions.some(x => x.kind === 'defenseBonus'), false, 'the creature fell: the Symbiosis ends with it, at once');
  });

  it('a summon that drops with the summoner out of healing surges costs it hit points equal to its surge value instead (SummonDestroyed surgeLost false)', () => {
    const r = duel([summonCard()], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-40', 40)], hero: { surges: 0 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    const hp = r.at('hero').hp;
    r.endTurn();
    const gone = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id] }), 'SummonDestroyed');
    assert.equal(gone.surgeLost, false);
    assert.equal(gone.hpLost, 15);
    assert.equal(r.at('hero').surges, 0);
    assert.equal(r.at('hero').hp, hp - 15);
  });

  it('an Intrinsic Nature that MOVES the creature ("the fire warrior shifts 1 square") shifts the summon at the summoner\'s turn end and names it in the event; a command that turn calls it off', () => {
    const card = summonCard({ intrinsic: [{ kind: 'shift', squares: 1, who: 'target' }] });
    const r = duel([card], { orcAt: { x: 9, y: 2 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    assert.deepEqual({ x: r.at(id).pos.x, y: r.at(id).pos.y }, { x: 4, y: 2 });
    const end = r.endTurn();
    assert.equal(ev(end, 'IntrinsicNature').combatantId, id);
    assert.notDeepEqual({ x: r.at(id).pos.x, y: r.at(id).pos.y }, { x: 4, y: 2 }, 'the uncommanded summon shifted on its own');
    // Commanded: no Intrinsic Nature, and it stands where the command left it.
    const r2 = duel([card], { orcAt: { x: 5, y: 2 } });
    const id2 = ev(r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    r2.do({ type: 'Attack', actorId: id2, powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    const end2 = r2.endTurn();
    noEv(end2, 'IntrinsicNature');
    assert.deepEqual({ x: r2.at(id2).pos.x, y: r2.at(id2).pos.y }, { x: 4, y: 2 });
  });

  it('a summon\'s turn-scoped bookkeeping is its OWNER\'s: a once-per-turn command refused a second time this turn is legal again on the summoner\'s next turn', () => {
    const base = summonCard();
    const e = base.effect[0] as Extract<Effect, { kind: 'summon' }>;
    const once: PowerDef = { ...e.monster.powers[0], oncePerTurn: true };
    const card: PowerDef = { ...base, effect: [{ ...e, monster: { ...e.monster, powers: [once] } }] };
    const r = duel([card], { orcAt: { x: 5, y: 2 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    r.do({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    r.at('hero').actions.standard = 1;
    const again = r.check({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    assert.equal(again.legal, false);
    assert.ok(again.reasons.some(x => /only once per turn/.test(x)), again.reasons.join('; '));
    r.endTurn(); // the summoner's turn ends
    r.endTurn(); // the orc's; the summoner's next turn starts and resets the creatures it owns
    assert.equal(r.turn(), 'hero');
    assert.equal(r.check({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] }).legal, true);
  });

  it('`commandAll` is RECORDED on every creature the use summoned, not enforced: commanding one leaves the other uncommanded, and its Intrinsic Nature still runs', () => {
    const r = duel([summonWith({ count: 2, commandAll: true, intrinsic: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'self' }] })], { orcAt: { x: 5, y: 2 } });
    const ids = evs(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').map(s => s.combatantId);
    assert.equal(ids.length, 2);
    for (const id of ids) assert.equal(r.at(id).companion?.commandAll, true);
    r.do({ type: 'Attack', actorId: ids[0], powerId: 'pw-summon-cmd', targetIds: ['orc'] });
    assert.equal(r.at(ids[0]).companion?.commandedRound, r.state.round);
    assert.equal(r.at(ids[1]).companion?.commandedRound, null, 'the second creature is not commanded with the first');
    const end = r.endTurn();
    assert.deepEqual(evs(end, 'IntrinsicNature').map(x => x.combatantId), [ids[1]]);
  });
});

// ── Conjurations that are not the spirit: dismissed, attacked, shaped, moved ─

/** A conjuration card as the compiler builds one: the label, the clock, and whatever of `Effect.conjure` the
 *  row is about (the dismissal cost, the pool, the shape, the move). */
function conjureCard(id: string, name: string, e: Partial<Extract<Effect, { kind: 'conjure' }>> = {}): PowerDef {
  return power({
    id, name, kind: 'utility', action: 'standard', usage: { kind: 'atWill' }, keywords: ['arcane', 'conjuration', 'implement'],
    area: { kind: 'closeBurst', size: 20 }, targets: { count: 'each', filter: 'enemy' },
    effect: [{ kind: 'conjure', label: name.toLowerCase(), duration: 'encounter', ...e }],
  });
}

describe('S7 — a conjuration dismissed, attacked at a pool, shaped, and moved', () => {
  it('"you can dismiss it as a minor action" costs the minor; a SUSTAINED conjuration is dropped for free (the sustain is simply not paid)', () => {
    const r = duel([conjureCard('pw-dup', 'Duplicate', { endAs: 'minor', move: { squares: 6, cost: 'move' } }), conjureCard('pw-cloud', 'Cloud of Daggers', { duration: 'sustainMinor' })], { orcAt: { x: 7, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-dup', origin: cell(4, 2) });
    const dup = r.state.conjurations[0];
    assert.equal(r.check({ type: 'EndEffect', actorId: 'hero', effectId: dup.id }).cost.action, 'minor');
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: dup.id });
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.state.conjurations.length, 0);
    r.at('hero').actions.standard = 1;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud', origin: cell(4, 2) });
    const cloud = r.state.conjurations[0];
    assert.equal(r.check({ type: 'EndEffect', actorId: 'hero', effectId: cloud.id }).cost.action, 'free');
    assert.equal(ev(r.do({ type: 'EndEffect', actorId: 'hero', effectId: cloud.id }), 'ConjurationEnded').reason, 'dismissed');
    assert.equal(r.state.conjurations.length, 0);
  });

  it('a conjuration with a hit point pool ("the wall has 20 hit points") takes the damage across two attacks and is destroyed at 0; a threshold beside the pool ends it on the first attack that reaches it', () => {
    const defenses = { ac: 10, fort: 10, ref: 10, will: 10 };
    const r = duel([conjureCard('pw-wall', 'Wall of Fire', { attackable: { hp: 20, defenses } })], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-12', 12)] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wall', origin: cell(4, 2) });
    const wall = r.state.conjurations[0];
    r.endTurn();
    const first = ev(r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: 'pw-club-12', conjurationId: wall.id }), 'ConjurationDamaged');
    assert.deepEqual({ hpAfter: first.hpAfter, destroyed: first.destroyed }, { hpAfter: 8, destroyed: false });
    r.at('orc').actions.standard = 1;
    const second = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: 'pw-club-12', conjurationId: wall.id });
    assert.deepEqual({ hpAfter: ev(second, 'ConjurationDamaged').hpAfter, destroyed: ev(second, 'ConjurationDamaged').destroyed }, { hpAfter: 0, destroyed: true });
    assert.equal(ev(second, 'ConjurationEnded').reason, 'destroyed');
    // The same pool with a threshold: 12 damage is under the 20 hit points but at the threshold, and ends it.
    const r2 = duel([conjureCard('pw-wall2', 'Warded Wall', { attackable: { hp: 20, threshold: 10, defenses } })], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-12', 12)] });
    r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wall2', origin: cell(4, 2) });
    const warded = r2.state.conjurations[0];
    r2.endTurn();
    const hit = ev(r2.do({ type: 'AttackConjuration', actorId: 'orc', powerId: 'pw-club-12', conjurationId: warded.id }), 'ConjurationDamaged');
    assert.deepEqual({ hpAfter: hit.hpAfter, destroyed: hit.destroyed }, { hpAfter: 8, destroyed: true });
    assert.equal(r2.state.conjurations.length, 0);
  });

  it('a SHAPED conjuration keeps its footprint when it is moved: every square shifts by the same step', () => {
    const r = duel([conjureCard('pw-fog', 'Bank of Fog', { shape: { kind: 'areaBurst', size: 1, within: 10 }, move: { squares: 4, cost: 'move' } })], { orcAt: { x: 5, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-fog', origin: cell(7, 7) });
    const cj = r.state.conjurations[0];
    const before = [...cj.cells];
    assert.equal(before.length, 9, 'an area burst 1 is a three-by-three footprint');
    const [fx, fy] = before[0].split(',').map(Number);
    r.do({ type: 'MoveConjuration', actorId: 'hero', conjurationId: cj.id, to: cell(fx + 1, fy) });
    assert.deepEqual(r.state.conjurations[0].cells, before.map(k => { const [x, y] = k.split(',').map(Number); return `${x + 1},${y}`; }));
  });

  it('MoveConjuration is refused off the map, into a wall, onto a creature and beyond the printed distance, each with its reason', () => {
    const r = duel([callSpirit()], { orcAt: { x: 5, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 2) });
    const sp = spiritOf(r);
    const why = (to: { x: number; y: number }): string[] => r.check({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to }).reasons;
    assert.ok(why(cell(-1, 2)).some(x => /that square is blocked/.test(x)), why(cell(-1, 2)).join('; '));
    assert.ok(why(cell(0, 2)).some(x => /that square is blocked/.test(x)), why(cell(0, 2)).join('; '));
    assert.ok(why(cell(5, 2)).some(x => /that square is occupied/.test(x)), why(cell(5, 2)).join('; '));
    assert.ok(why(cell(9, 2)).some(x => /moves at most 5 squares/.test(x)), why(cell(9, 2)).join('; '));
  });
});

// ── The creatures the SHEET owns: the beast companion and the delve's
//    companion character; what the two sides read ──────────────────────────

/** The ranger's beast companion as heroSetup stamps it onto `PcSetup.companions`. */
function beastSetup(over: Partial<MonsterSetup> = {}): MonsterSetup {
  return monster('beast', {
    name: 'Bear', side: 'party', controller: 'host', pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 3, maxHp: 40,
    defenses: { ac: 16, fort: 15, ref: 12, will: 12 },
    companion: { kind: 'beast', acts: 'ownersTurn' },
    powers: [mba(20, '1d6+2', { id: 'pw-bite', name: 'Bite' })],
    ...over,
  });
}

const wildBond: Modifier = { source: 'Wild Bond', applies: 'save', type: 'untyped', value: 2, predicate: { kind: 'always' } };

describe('S7 — the creatures the sheet owns: the beast companion and the companion character', () => {
  it('the beast is seated beside the ranger, owned by it, carrying the sheet\'s companionModifiers; it takes no turn of its own and its attack spends the RANGER\'s standard action', () => {
    const r = duel([], { orcAt: { x: 6, y: 2 }, hero: { powers: [mba(20, '1d8+4')], companions: [beastSetup()], companionModifiers: [wildBond] } });
    const beast = r.at('beast');
    assert.equal(beast.ownerId, 'hero');
    assert.deepEqual({ kind: beast.companion?.kind, acts: beast.companion?.acts }, { kind: 'beast', acts: 'ownersTurn' });
    assert.equal(beast.modifiers.some(m => m.source === 'Wild Bond'), true, 'the feat about the beast rides the beast');
    assert.equal(r.turn(), 'hero');
    assert.equal(r.state.order.includes('beast'), true, 'it keeps its seat in the order and is SKIPPED there, not removed from it');
    const events = r.do({ type: 'Attack', actorId: 'beast', powerId: 'pw-bite', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(r.at('hero').actions.standard, 0, 'the beast swings on the ranger\'s action');
    // Initiative 3 sits between the ranger's 10 and the orc's 0: the beast is skipped all the same.
    r.endTurn();
    assert.equal(r.turn(), 'orc');
  });

  it('"Melee beast 1": the power is made from the BEAST\'s square (the orc four squares from the ranger is in reach), and is refused with the card\'s words when no beast stands', () => {
    const maul = power({ id: 'pw-maul', name: 'Beast Strike', keywords: ['weapon', 'beast'], area: { kind: 'melee', reach: 1, origin: 'beast' }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat: 6, type: [] } }] });
    const without = duel([maul], { orcAt: { x: 6, y: 2 } });
    const refused = without.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-maul', targetIds: ['orc'] });
    assert.equal(refused.legal, false);
    assert.ok(refused.reasons.some(x => /beast companion must be present/.test(x)), refused.reasons.join('; '));
    const r = duel([maul], { orcAt: { x: 6, y: 2 }, hero: { powers: [maul], companions: [beastSetup()] } });
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-maul', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(ev(events, 'DamageApplied').amount, 6);
  });

  it('the delve\'s companion CHARACTER (`acts: "ownTurn"`) keeps its own place in the initiative order', () => {
    const sister = monster('sister', { name: 'Shield Sister', side: 'party', controller: 'host', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 5, maxHp: 40, companion: { kind: 'character', acts: 'ownTurn' }, powers: [mba(20, '1d8+3', { id: 'pw-sister-sword', name: 'Longsword' })] });
    const r = duel([], { orcAt: { x: 6, y: 2 }, hero: { powers: [mba(20, '1d8+4')], companions: [sister] } });
    assert.equal(r.at('sister').ownerId, 'hero');
    assert.equal(r.state.order.includes('sister'), true);
    r.endTurn();
    assert.equal(r.turn(), 'sister', 'initiative 5 falls between the hero\'s 10 and the orc\'s 0');
    const v = view(r.state, 'party').combatants.find(c => c.id === 'sister')!;
    assert.deepEqual({ ownerId: v.ownerId, acts: v.companion?.acts, isTurn: v.isTurn }, { ownerId: 'hero', acts: 'ownTurn', isTurn: true });
  });

  it('the view: the enemy side reads the spirit\'s square, its owner and that it can be attacked but gets no controls; a summon reads isTurn on its owner\'s turn', () => {
    const r = duel([callSpirit(), summonCard()], { orcAt: { x: 9, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    const e = view(r.state, 'enemy').conjurations[0];
    assert.deepEqual({ cells: e.cells, ownerId: e.ownerId, companion: e.companion, attackable: e.attackable }, { cells: ['4,2'], ownerId: 'hero', companion: 'spirit', attackable: true });
    assert.deepEqual({ canMove: e.canMove, canEnd: e.canEnd }, { canMove: undefined, canEnd: undefined });
    r.at('hero').actions.minor = 1;
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(2, 3) }), 'Summoned').combatantId;
    const party = view(r.state, 'party').combatants;
    assert.equal(party.find(c => c.id === id)!.isTurn, true, 'the summon acts on its owner\'s turn: the tracker says so');
    assert.equal(party.find(c => c.id === 'orc')!.isTurn, false);
  });

  it('"Miss: Your spirit companion disappears." on a card\'s Miss line ends the spirit', () => {
    const sacrifice = power({
      id: 'pw-sac', name: 'Spirit Sacrifice', keywords: ['implement', 'primal'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 20, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
      miss: [{ kind: 'endEffects', which: 'companion', who: 'self' }],
    });
    const r = duel([callSpirit(), sacrifice], { orcAt: { x: 6, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    r.at('orc').defenses.ref = 40; // 15 + 20 misses
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sac', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(ev(events, 'ConjurationEnded').reason, 'dismissed');
    assert.equal(r.state.conjurations.length, 0);
  });

  it('the spirit destroyed by an attack at its threshold: the card\'s requirement lets the shaman call it again', () => {
    const r = duel([callSpirit()], { orcAt: { x: 5, y: 2 }, orcPowers: [orcSwing('pw-club-12', 12)] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    const sp = spiritOf(r);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 3) }).legal, false);
    r.endTurn();
    const gone = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: 'pw-club-12', conjurationId: sp.id });
    assert.equal(ev(gone, 'ConjurationEnded').reason, 'destroyed');
    r.endTurn();
    assert.equal(r.turn(), 'hero');
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 3) }).legal, true);
  });
});

// ── The matrix's findings (9dc2ee11) and the third review's (the room boundary) ──

describe('S7 — the view prices an owned creature\'s card against its owner; a dismiss control only when payable; the spirit outlasts a room', () => {
  it('a summon\'s command is usable on the OWNER\'s turn and greys once the owner\'s standard is spent — the same answer the engine gives', () => {
    const r = duel([summonCard()], { orcAt: { x: 5, y: 2 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 2) }), 'Summoned').combatantId;
    const card = () => view(r.state, 'party').combatants.find(c => c.id === id)!.powers!.find(p => p.id === 'pw-summon-cmd')!;
    assert.equal(card().usable, true);
    assert.equal(r.check({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] }).legal, true);
    r.at('hero').actions.standard = 0;
    assert.deepEqual({ usable: card().usable, whyNot: card().whyNot }, { usable: false, whyNot: 'no standard action left' });
    assert.equal(r.check({ type: 'Attack', actorId: id, powerId: 'pw-summon-cmd', targetIds: ['orc'] }).legal, false);
    r.at('hero').actions.standard = 1;
    r.endTurn();
    assert.ok(/turn/.test(card().whyNot ?? ''), `on the orc's turn: ${card().whyNot}`);
  });

  it('the spirit\'s dismiss control is offered while the owner can pay a minor (a move or a standard stands in) and withheld with nothing left', () => {
    const r = duel([callSpirit()]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(4, 2) });
    const canEnd = () => view(r.state, 'party').conjurations[0].canEnd;
    assert.equal(canEnd(), 'minor');
    r.at('hero').actions.minor = 0; r.at('hero').actions.move = 0; r.at('hero').actions.standard = 0;
    assert.equal(canEnd(), undefined);
    r.at('hero').actions.standard = 1;
    assert.equal(canEnd(), 'minor');
  });

  it('the spirit outlasts the encounter\'s end (its clock is the card\'s) and starts the next fight with its free-move bookkeeping reset', () => {
    const bolt = power({ id: 'pw-bolt', name: 'Bolt', keywords: ['implement'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 20, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });
    const r = duel([callSpirit(), bolt], { orcAt: { x: 9, y: 2 }, orcHp: 1 });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-spirit', origin: cell(3, 2) });
    const sp = spiritOf(r);
    r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    r.do({ type: 'MoveConjuration', actorId: 'hero', conjurationId: sp.id, to: cell(4, 2) });
    assert.equal(spiritOf(r).movedFreeRound, 1);
    // The kill clears the room: the encounter's end-of-fight sweep runs.
    const end = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['orc'] });
    ev(end, 'EncounterCleared');
    noEv(end, 'ConjurationEnded');
    assert.equal(r.state.conjurations.length, 1);
    assert.equal(spiritOf(r).movedFreeRound, null);
  });
});
