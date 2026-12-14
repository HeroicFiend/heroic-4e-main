/**
 * Phase 3 correctness pass — marks and challenges (PLAYABLE-NOTES-PLAN)
 *
 * Adversarial checks of the mark rules every fight touches, looking for automation that fires WIDER or EARLIER than
 * its printed text (wrong automation is worse than none). Each case asserts the rule as printed; one the engine
 * still gets wrong stays a `todo` naming the defect. What earlier suites already pin is cited, not re-tested:
 *   - a newer mark supersedes, one mark at a time: conditions.test.ts, gap-conditions-marks.test.ts
 *   - −2 on a single-target attack that leaves the marker out, none when it names the marker: attack-roll.test.ts
 *   - Combat Challenge: not adjacent → no punishment, interrupt before the attack, one immediate per round:
 *     gap-team-mark.test.ts, marks-designations.test.ts
 *   - Divine Challenge: once per round, only its own mark, lapses when neither attacked nor adjacent:
 *     feature-overrides.test.ts, marks-designations.test.ts; an attack at nobody of the paladin's side: sc2
 *   - a mark ends when its marker falls unconscious or dies — a recorded ADJUDICATION (RC p.230 prints no such
 *     clause): gap-conditions-marks.test.ts, marks-designations.test.ts, death-dying.test.ts
 *
 * The movement pass (lane pn-movement) turned the effect-shift todo into a case: a power's own shift now runs through
 * the Move command's step machinery (movement.ts `walkSteps`), so the shift triggers answer it.
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-marks.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';
import {
  cell, encounter, evs, has, mba, monster, pc, power, rba, runner,
  type Command, type EncounterEvent, type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

type Abilities = Record<AbilityKey, number>;
type Over = NonNullable<Parameters<typeof pc>[1]>;
const abil = (over: Partial<Abilities> = {}): Abilities =>
  ({ str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10, ...over });
const at = (x: number, y: number) => ({ x, y, elev: 0 });

/** A hero carrying the class features `names` resolve to (their triggers, flags and granted cards). */
function hero(id: string, cls: string, names: string[], over: Over = {}, abilities: Abilities = abil()): ReturnType<typeof pc> {
  const d = classFeaturesFor(cls, over.level ?? 1, names, { abilities });
  return pc(id, {
    className: cls, abilities,
    ...(d.triggers ? { triggers: d.triggers } : {}),
    ...(d.features ? { features: d.features } : {}),
    ...over,
    powers: [...(over.powers ?? [mba(8, '1d8+3')]), ...(d.powers ?? [])],
  });
}

/** A class-feature card compiled from its printed lines, as the sheet compiles it. */
function featureCard(p: Partial<PcPowerInput> & { name: string }): PowerDef {
  const input: PcPowerInput = {
    id: p.id ?? p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'at-will', usageRaw: 'At-Will',
    actionType: 'Minor', attackType: 'Close', rangeLine: null, keywords: [], className: null, level: null,
    target: 'One creature in burst', attackLine: null, hitLine: null, missLine: null, effectLine: null,
    triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
    secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null, computedAttackBonus: null,
    computedDamageExpression: null, targetDefense: null, type: 'Feature', ...p,
  };
  return compilePcPower(input, { level: 1, abilities: abil({ cha: 18 }) }).def;
}

// The printed lines (compendium rows dc0e987f, ID_FMP_POWER_3322; fixtures/gap-*-sources.json). Every Aegis power
// opens by marking the target "until you use this power against another target"; Ensnarement's row (mirror 2787e485,
// verbatim) words it its own way, adds its own −2 sentence, and ends with its reaction.
const AEGIS_OPENING = 'You mark the target. The target remains marked until you use this power against another target. If you mark other creatures using other powers, the target is still marked. A creature can be subject to only one mark at a time. A new mark supersedes a mark that was already in place.';
const divineChallenge = (): PowerDef => featureCard({
  id: 'pw-dc', name: 'Divine Challenge', rangeLine: 'Close burst 5', keywords: ['divine', 'radiant'], className: 'Paladin',
  effectLine: 'You mark the target. The mark lasts until you use this power again. The mark also ends at the end of your turn if you didn\'t engage the target, meaning you neither attacked it during your turn nor are adjacent to it at the end of your turn. Until the mark ends, the target takes radiant damage the first time each round when it targets any of your allies with an attack power that doesn\'t include you as a target. The damage equals 3 + your Charisma modifier.',
  specialLine: 'You can use this power only once per turn.',
});
const aegisOfAssault = (): PowerDef => featureCard({
  id: 'pw-aegis', name: 'Aegis of Assault', rangeLine: 'Close burst 2', keywords: ['arcane', 'teleportation'], className: 'Swordmage',
  effectLine: `${AEGIS_OPENING}\r\tIf your marked target makes an attack that doesn't include you as a target, it takes a –2 penalty to attack rolls. If that attack hits and the marked target is within 10 squares of you, you can use an immediate reaction to teleport to a square adjacent to the target and make a melee basic attack against it. If no unoccupied space exists adjacent to the target, you can't use this immediate reaction.`,
});
const aegisOfEnsnarement = (): PowerDef => featureCard({
  id: 'pw-ens', name: 'Aegis of Ensnarement', rangeLine: 'Close burst 2', keywords: ['arcane', 'teleportation'], className: 'Swordmage',
  effectLine: "You mark the target. The target remains marked until you use this power against another target. If you mark another creature using other powers, the target is still marked.\rUntil the mark ends, if the target makes any attack that does not include you as a target, it takes a -2 penalty to the attack roll.\rIf a target marked by this power is within 10 squares of you when it hits with an attack that does not include you as a target, you can use an immediate reaction after the target's entire attack is resolved to teleport the target to any space adjacent to you. In addition, the target grants combat advantage to all creatures until the end of your next turn. If no unoccupied space exists adjacent to you, you can't use this immediate reaction, and the target doesn't grant combat advantage as a result of this effect.",
});
// Battlemind's Demand (mirror 6be7e962): a mark on the grammar's own "until you use this power again" clock — no table
// entry times it, so it is the generic clock's case.
const battlemindsDemand = (): PowerDef => featureCard({
  id: 'pw-bd', name: "Battlemind's Demand", rangeLine: 'Close burst 3', keywords: ['augmentable', 'psionic'], className: 'Battlemind',
  effectLine: 'You mark the target until you use this power again or until the end of the encounter.',
});

/** A monster melee swing: +bonus vs AC. */
const swing = (id: string, bonus = 6): PowerDef => power({
  id, name: 'Slam', basic: 'melee', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }],
});
/** A monster close burst 1 against each enemy in it. */
const stomp = (id = 'pw-stomp'): PowerDef => power({
  id, name: 'Stomp', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
  attack: { vs: 'ref', bonus: 5, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }],
});
/** A monster ranged swing. */
const javelin = (id = 'pw-jav'): PowerDef => power({
  id, name: 'Javelin', basic: 'ranged', area: { kind: 'ranged', range: 10, long: 20 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 6, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d6+3', type: [] } }],
});

/** Mark `targetId` as if `byId`'s feature had done it (until the end of the marker's next turn). */
const markCmd = (byId: string, targetId: string, feature: string): Command => ({
  type: 'ApplyEffect', actorId: 'host', targetId,
  effect: { kind: 'mark', duration: 'eont', feature, who: 'target' }, sourceId: byId, label: feature,
});

const fired = (events: EncounterEvent[], re: RegExp) => evs(events, 'TriggerFired').filter(t => re.test(t.label));
const swingsBy = (events: EncounterEvent[], id: string) => evs(events, 'AttackDeclared').filter(a => a.attackerId === id);
const markTerm = (events: EncounterEvent[], targetId: string) =>
  evs(events, 'AttackResolved').filter(a => a.targetId === targetId).flatMap(a => a.terms).filter(t => /marked by/i.test(t.label));

// ── RC p.230, Marked ────────────────────────────────────────────────────────

describe('Marked — the −2 on an area attack (RC p.230: "any attack that doesn\'t include the marking creature as a target")', () => {
  function field(fighterPos = at(3, 2)): Runner {
    const r = runner(encounter({ combatants: [
      hero('ftr', 'fighter', ['Combat Challenge'], { pos: fighterPos, initiativeBonus: 10 }),
      pc('rogue', { pos: at(5, 2), initiativeBonus: 5, className: 'rogue' }),
      pc('cleric', { pos: at(4, 3), initiativeBonus: 4, className: 'cleric' }),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, maxHp: 90, powers: [stomp()] }),
    ] }));
    r.start();
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    return r;
  }

  it('a burst that includes the marker takes no −2 against ANY of its targets, and the fighter is not provoked', () => {
    // GIVEN — the fighter, the rogue and the cleric all stand in the orc's burst 1
    const r = field();
    // WHEN
    r.d20(10, 10, 10);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-stomp', targetIds: ['ftr', 'rogue', 'cleric'] });
    // THEN — the attack includes the marker, so none of its three rolls is penalised …
    assert.equal(evs(events, 'AttackResolved').length, 3);
    for (const id of ['ftr', 'rogue', 'cleric']) assert.equal(markTerm(events, id).length, 0, `no mark penalty against ${id}`);
    // … and Combat Challenge's trigger ("makes an attack that does not include you") never happened.
    assert.equal(fired(events, /Combat Challenge/).length, 0);
    assert.equal(swingsBy(events, 'ftr').length, 0);
  });

  it('positive control: the same burst with the marker outside it takes −2 against every target', () => {
    // GIVEN — the fighter stands far away; only the rogue and the cleric are in the burst
    const r = field(at(9, 9));
    // WHEN
    r.d20(10, 10);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-stomp', targetIds: ['rogue', 'cleric'] });
    // THEN
    assert.equal(markTerm(events, 'rogue').length, 1);
    assert.equal(markTerm(events, 'cleric').length, 1);
    assert.equal(fired(events, /Combat Challenge/).length, 0, 'not adjacent: no punishment');
  });
});

// ── PHB p.76, Combat Challenge ─────────────────────────────────────────────

describe('Combat Challenge (PHB p.76: "adjacent to you and shifts or makes an attack that does not include you")', () => {
  function field(orcPos = at(4, 2), orcPowers: PowerDef[] = [swing('pw-orc')]): Runner {
    const r = runner(encounter({ combatants: [
      hero('ftr', 'fighter', ['Combat Challenge'], { pos: at(3, 2), initiativeBonus: 10 }),
      pc('rogue', { pos: at(3, 5), initiativeBonus: 5, className: 'rogue' }),
      monster('orc', { pos: orcPos, initiativeBonus: 0, maxHp: 90, powers: orcPowers }),
    ] }));
    r.start();
    return r;
  }

  it('a marked adjacent enemy that WALKS away provokes the ordinary opportunity attack, never the interrupt', () => {
    // GIVEN — the orc is marked and beside the fighter
    const r = field();
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    // WHEN — it walks two squares away (a move, not a shift)
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(5, 2), cell(6, 2)], mode: 'walk' });
    // THEN — one opportunity attack; the interrupt's trigger is a shift and did not happen
    assert.equal(evs(events, 'OATaken').length, 1);
    assert.equal(fired(events, /marked enemy shifts/).length, 0);
    assert.equal(r.at('ftr').actions.immediateUsedRound, null, 'the immediate action is untouched');
  });

  it('a marked enemy that shifts INTO adjacency was not adjacent when it shifted — no interrupt', () => {
    // GIVEN — the marked orc stands two squares from the fighter
    const r = field(at(5, 2));
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    // WHEN — it shifts one square, ending beside the fighter
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'shift' });
    // THEN
    assert.equal(fired(events, /Combat Challenge/).length, 0);
    assert.equal(swingsBy(events, 'ftr').length, 0);
  });

  it('positive control: the marked orc beside the fighter that shifts away eats the interrupt', () => {
    const r = field();
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(5, 2)], mode: 'shift' });
    assert.equal(fired(events, /marked enemy shifts/).length, 1);
  });

  it('a marked adjacent enemy that TELEPORTS away has not shifted — no interrupt', () => {
    // GIVEN — the orc can blink 3 squares
    const blink = power({ id: 'pw-blink', name: 'Blink', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'teleport', squares: 3, who: 'self' }] });
    const r = field(at(4, 2), [swing('pw-orc'), blink]);
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-blink', targetIds: ['orc'] });
    // THEN — it moved away without a shift
    assert.notDeepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 4, y: 2 }, 'the orc teleported');
    assert.equal(fired(events, /Combat Challenge/).length, 0);
    assert.equal(evs(events, 'OATaken').length, 0);
  });

  it('a marked adjacent enemy that shifts by its OWN POWER\'s effect line eats the interrupt', () => {
    // Was a todo (WRONG, silent): an effect-driven shift fired neither markedEnemyShifts nor enemyShiftsFrom — only the
    // Move command's shift did. A shift is a shift however it is granted: the power's shift now runs through the Move
    // command's step machinery (movement.ts `walkSteps`), which sets the shift triggers off before each square changes.
    // GIVEN — the orc's power moves it by a shift
    const sidestep = power({ id: 'pw-side', name: 'Sidestep', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'shift', squares: 1, who: 'self' }] });
    const r = field(at(4, 2), [swing('pw-orc'), sidestep]);
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    // WHEN
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-side', targetIds: ['orc'] });
    // THEN — "adjacent to you and shifts": the interrupt answers it
    assert.equal(evs(events, 'Shifted').length, 1, 'the orc shifted');
    assert.equal(fired(events, /marked enemy shifts/).length, 1);
  });

  /** "Close In" / "Sidle": the orc shifts 1 square to a square beside the creature it names. */
  const shiftBeside = (id: string, name: string, range: number): PowerDef => power({
    id, name, action: 'move', area: { kind: 'ranged', range }, targets: { count: 'one', filter: 'enemy' },
    effect: [{ kind: 'shift', squares: 1, who: 'self', destination: 'adjacentToTarget' }],
  });

  it('negative control: a marked enemy two squares away that shifts by its power INTO adjacency draws no interrupt', () => {
    // GIVEN — the marked orc stands two squares from the fighter
    const r = field(at(5, 2), [swing('pw-orc'), shiftBeside('pw-close', 'Close In', 5)]);
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    // WHEN — its card shifts it beside the fighter
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-close', targetIds: ['ftr'] });
    // THEN — it was not adjacent when it shifted
    assert.equal(evs(events, 'Shifted').length, 1, 'the orc shifted');
    assert.equal(fired(events, /Combat Challenge/).length, 0);
    assert.equal(swingsBy(events, 'ftr').length, 0);
  });

  it('a marked enemy whose power shift keeps it beside the fighter still eats the interrupt ("adjacent to you and shifts" — leaving is not asked)', () => {
    // GIVEN — the marked orc beside the fighter can only shift to another square beside it
    const r = field(at(4, 2), [swing('pw-orc'), shiftBeside('pw-sidle', 'Sidle', 1)]);
    r.do(markCmd('ftr', 'orc', 'combatChallenge'));
    r.untilTurn('orc');
    // WHEN
    r.d20(15); r.die(8, 4);
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-sidle', targetIds: ['ftr'] });
    // THEN — the interrupt answers, and a shift provokes no opportunity attack
    assert.equal(evs(events, 'Shifted').length, 1, 'the orc shifted');
    assert.ok(Math.max(Math.abs(r.at('orc').pos.x - 3), Math.abs(r.at('orc').pos.y - 2)) === 1, 'still beside the fighter');
    assert.equal(fired(events, /marked enemy shifts/).length, 1);
    assert.equal(evs(events, 'OATaken').length, 0);
  });

  it('negative control: an UNMARKED adjacent enemy that shifts by its own power draws no Combat Challenge', () => {
    const sidestep = power({ id: 'pw-side', name: 'Sidestep', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'shift', squares: 1, who: 'self' }] });
    const r = field(at(4, 2), [swing('pw-orc'), sidestep]);
    r.untilTurn('orc');
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-side', targetIds: ['orc'] });
    assert.equal(evs(events, 'Shifted').length, 1, 'the orc shifted');
    assert.equal(fired(events, /Combat Challenge/).length, 0);
    assert.equal(swingsBy(events, 'ftr').length, 0);
  });

  it('a mark from an attack on the ENEMY\'s turn (an opportunity attack) ends at the end of the fighter\'s very next turn', () => {
    // GIVEN — the orc is unmarked; it walks away from the fighter and eats the opportunity attack, which marks it
    const r = field();
    r.untilTurn('orc');
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Move', actorId: 'orc', path: [cell(5, 2), cell(6, 2)], mode: 'walk' });
    assert.equal(r.at('orc').marks.markedBy, 'ftr', 'the opportunity attack marked it');
    // WHEN — the fighter's next turn comes and goes
    r.untilTurn('ftr');
    assert.equal(r.at('orc').marks.markedBy, 'ftr', 'still marked during the fighter\'s next turn');
    r.endTurn();
    // THEN — "until the end of your next turn": that was the next turn
    assert.equal(r.at('orc').marks.markedBy, null);
  });

  it('a mark from the fighter\'s own turn outlasts that turn and the enemy\'s, and ends at the end of the fighter\'s next', () => {
    const r = field();
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'ftr', powerId: r.at('ftr').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(r.at('orc').marks.markedBy, 'ftr');
    r.endTurn();
    assert.equal(r.at('orc').marks.markedBy, 'ftr', 'not ended by the turn that placed it');
    r.untilTurn('ftr');
    assert.equal(r.at('orc').marks.markedBy, 'ftr');
    r.endTurn();
    assert.equal(r.at('orc').marks.markedBy, null);
  });

  // The immediate budget (PHB p.268: "If you take an immediate action, you can't take another one until the start of
  // your next turn"): it comes back at the start of the fighter's own turn, not at the top of the round.
  /** orcA acts before the fighter, orcB after (or `order` says otherwise); both beside the fighter and the rogue. */
  function economy(order: { orcA: number; orcB: number } = { orcA: 20, orcB: 0 }): Runner {
    const r = runner(encounter({ combatants: [
      monster('orcA', { pos: at(3, 2), initiativeBonus: order.orcA, maxHp: 90, powers: [swing('pw-a')] }),
      hero('ftr', 'fighter', ['Combat Challenge'], { pos: at(3, 3), initiativeBonus: 10 }),
      pc('rogue', { pos: at(4, 2), initiativeBonus: 5, className: 'rogue', maxHp: 90 }),
      monster('orcB', { pos: at(4, 3), initiativeBonus: order.orcB, maxHp: 90, powers: [swing('pw-b')] }),
    ] }));
    r.start();
    return r;
  }
  const swingAtRogue = (r: Runner, orc: 'orcA' | 'orcB'): EncounterEvent[] => {
    r.d20(15, 15);
    return r.do({ type: 'Attack', actorId: orc, powerId: orc === 'orcA' ? 'pw-a' : 'pw-b', targetIds: ['rogue'] });
  };

  it('the interrupt taken after the fighter\'s turn is not refreshed by the round boundary before its next turn (PHB p.268)', () => {
    // GIVEN — both orcs are marked; orcB's round-1 swing at the rogue, after the fighter's turn, eats the interrupt
    const r = economy();
    r.untilTurn('ftr');
    r.do(markCmd('ftr', 'orcA', 'combatChallenge'));
    r.do(markCmd('ftr', 'orcB', 'combatChallenge'));
    r.untilTurn('orcB');
    assert.equal(swingsBy(swingAtRogue(r, 'orcB'), 'ftr').length, 1, 'round 1, after the fighter\'s turn: the interrupt');
    // WHEN — round 2 opens with orcA, before the fighter's next turn
    r.untilTurn('orcA');
    const second = swingAtRogue(r, 'orcA');
    // THEN — the fighter's immediate action is still spent
    assert.equal(swingsBy(second, 'ftr').length, 0);
    // … and the start of the fighter's own turn gives it back (the marks end with that turn: laid again on it)
    r.untilTurn('ftr');
    assert.equal(r.at('ftr').actions.immediateUsedRound, null);
    r.do(markCmd('ftr', 'orcB', 'combatChallenge'));
    r.untilTurn('orcB');
    assert.equal(swingsBy(swingAtRogue(r, 'orcB'), 'ftr').length, 1, 'round 2, after the fighter\'s turn: the interrupt again');
  });

  it('before its first turn the fighter has its one immediate action, and only the one', () => {
    // GIVEN — both orcs act before the fighter, marked by it before it has had a turn
    const r = economy({ orcA: 20, orcB: 15 });
    r.do(markCmd('ftr', 'orcA', 'combatChallenge'));
    r.do(markCmd('ftr', 'orcB', 'combatChallenge'));
    // WHEN
    const first = swingAtRogue(r, 'orcA');
    r.endTurn();
    const second = swingAtRogue(r, 'orcB');
    // THEN
    assert.equal(swingsBy(first, 'ftr').length, 1);
    assert.equal(swingsBy(second, 'ftr').length, 0, 'spent until its first turn starts');
  });

  it('a fighter that delays gets its immediate action back when it takes the delayed turn, not when its initiative comes up', () => {
    // GIVEN — the round-1 interrupt is spent after the fighter's turn
    const r = economy();
    r.untilTurn('ftr');
    r.do(markCmd('ftr', 'orcA', 'combatChallenge'));
    r.do(markCmd('ftr', 'orcB', 'combatChallenge'));
    r.untilTurn('orcB');
    assert.equal(swingsBy(swingAtRogue(r, 'orcB'), 'ftr').length, 1);
    // WHEN — round 2: its initiative comes up and it delays; orcB swings at the rogue while it waits
    r.untilTurn('ftr');
    r.do({ type: 'Delay', actorId: 'ftr' });
    r.untilTurn('orcB');
    const waiting = swingAtRogue(r, 'orcB');
    // THEN — still spent while it delays. 0.8.365 (RC p.241: "if the creature stunned an enemy until the end of its next
    // turn, the stunned condition ends as soon as the creature delays"): its marks, clocked to the end of its turn and
    // helping its side, end at the delay, so no Combat Challenge either way …
    assert.equal(r.at('orcB').marks.markedBy, null);
    assert.notEqual(r.at('ftr').actions.immediateUsedRound, null);
    assert.equal(swingsBy(waiting, 'ftr').length, 0);
    // … and given back as it steps in and takes the delayed turn
    r.do({ type: 'ResumeDelayed', actorId: 'ftr' });
    assert.equal(r.turn(), 'ftr');
    assert.equal(r.at('ftr').actions.immediateUsedRound, null);
  });

  it('a readied attack is taken as the fighter\'s immediate action — the interrupt after it is not (PHB p.268)', () => {
    // GIVEN — orcB is marked; the fighter readies its melee basic attack for the start of orcB's turn
    const r = economy({ orcA: 1, orcB: 0 });
    r.untilTurn('ftr');
    r.do(markCmd('ftr', 'orcB', 'combatChallenge'));
    r.do({ type: 'Ready', actorId: 'ftr', trigger: 'creatureActs', creatureId: 'orcB', powerId: r.at('ftr').powers[0].def.id, targetIds: ['orcB'] });
    // WHEN — orcB's turn starts (the readied swing), and it swings at the rogue
    r.d20(15); r.die(8, 4);
    const opening = r.untilTurn('orcB');
    const swing = swingAtRogue(r, 'orcB');
    // THEN
    assert.equal(evs(opening, 'ReadiedTriggered').length, 1);
    assert.equal(swingsBy(opening, 'ftr').length, 1, 'the readied swing');
    assert.equal(r.at('ftr').actions.immediateUsedRound, r.state.round, 'paid with the immediate action');
    assert.equal(swingsBy(swing, 'ftr').length, 0, 'no immediate left for Combat Challenge');
  });

  it('a readied attack whose trigger comes after the fighter spent its immediate action is lost', () => {
    // GIVEN — orcA (marked) acts between the fighter and orcB; the fighter readies its swing for orcB's turn
    const r = economy({ orcA: 7, orcB: 0 });
    r.untilTurn('ftr');
    r.do(markCmd('ftr', 'orcA', 'combatChallenge'));
    r.do({ type: 'Ready', actorId: 'ftr', trigger: 'creatureActs', creatureId: 'orcB', powerId: r.at('ftr').powers[0].def.id, targetIds: ['orcB'] });
    r.untilTurn('orcA');
    assert.equal(swingsBy(swingAtRogue(r, 'orcA'), 'ftr').length, 1, 'Combat Challenge spends the immediate action');
    // WHEN — orcB's turn starts
    const opening = r.untilTurn('orcB');
    // THEN — no swing; the readied action is gone, and the log says why
    assert.equal(swingsBy(opening, 'ftr').length, 0);
    assert.equal(r.at('ftr').actions.readied, null);
    assert.ok(evs(opening, 'Note').some(n => /readied .* is lost/.test(n.text)), 'a note names the lost readied action');
  });
});

// ── PHB p.91, Divine Challenge ─────────────────────────────────────────────

describe('Divine Challenge (PHB p.91, updated text: "neither attacked it during your turn nor are adjacent to it")', () => {
  function field(palPos = at(2, 2), orc: NonNullable<Parameters<typeof monster>[1]> = {}): Runner {
    const r = runner(encounter({ combatants: [
      hero('pal', 'paladin', ['Divine Challenge'], { pos: palPos, initiativeBonus: 10, powers: [mba(8, '1d8+3'), rba(8, '1d10+3'), divineChallenge()] }, abil({ cha: 18 })),
      pc('ftr', { pos: at(6, 3), initiativeBonus: 5 }),
      monster('orcA', { pos: at(5, 2), initiativeBonus: 3, maxHp: 90, powers: [swing('pw-a')], ...orc }),
      monster('orcB', { pos: at(3, 3), initiativeBonus: 1, maxHp: 90, powers: [swing('pw-b')] }),
    ] }));
    r.start();
    return r;
  }

  it('the paladin that ATTACKED the challenged enemy this turn keeps the mark, though it ends the turn out of reach', () => {
    // GIVEN — the paladin challenges orcA three squares away
    const r = field();
    r.do({ type: 'UsePower', actorId: 'pal', powerId: 'pw-dc', targetIds: ['orcA'] });
    assert.equal(r.at('orcA').marks.markedBy, 'pal');
    // WHEN — it shoots orcA and ends its turn where it stands
    r.d20(15); r.die(10, 5);
    r.do({ type: 'Attack', actorId: 'pal', powerId: r.at('pal').powers.find(p => p.def.basic === 'ranged')!.def.id, targetIds: ['orcA'] });
    r.endTurn();
    // THEN — it engaged the target by attacking it
    assert.equal(r.at('orcA').marks.markedBy, 'pal');
  });

  it('negative control: challenged, neither attacked nor adjacent — the mark ends with the paladin\'s turn', () => {
    const r = field();
    r.do({ type: 'UsePower', actorId: 'pal', powerId: 'pw-dc', targetIds: ['orcA'] });
    const events = r.endTurn();
    assert.equal(r.at('orcA').marks.markedBy, null);
    assert.equal(evs(events, 'MarkEnded')[0]?.reason, 'notEngaged');
  });

  it('a LARGE challenged enemy the paladin stands beside (by its far square) is adjacent — the mark stays', () => {
    // GIVEN — a Large orc at (3,1) fills (3..4, 1..2); the paladin at (5,2) is beside its (4,2) square
    const r = field(at(5, 2), { pos: at(3, 1), size: 'large' });
    r.do({ type: 'UsePower', actorId: 'pal', powerId: 'pw-dc', targetIds: ['orcA'] });
    // WHEN — the paladin ends its turn there without attacking
    r.endTurn();
    // THEN
    assert.equal(r.at('orcA').marks.markedBy, 'pal');
  });

  it('challenging a second enemy ends the first challenge ("The mark lasts until you use this power again")', () => {
    // GIVEN — the paladin stands beside both orcs and challenges orcA; a second use this turn is refused (Special)
    const r = field(at(4, 2));
    r.do({ type: 'UsePower', actorId: 'pal', powerId: 'pw-dc', targetIds: ['orcA'] });
    assert.equal(r.tryDo({ type: 'UsePower', actorId: 'pal', powerId: 'pw-dc', targetIds: ['orcB'] }).legality.legal, false, 'only once per turn');
    r.endTurn();
    r.untilTurn('pal');
    assert.equal(r.at('orcA').marks.markedBy, 'pal', 'engaged by standing beside it');
    // WHEN — on its next turn it challenges orcB
    const events = r.do({ type: 'UsePower', actorId: 'pal', powerId: 'pw-dc', targetIds: ['orcB'] });
    // THEN — only orcB is challenged, and orcA's swing at the fighter is not punished
    assert.equal(r.at('orcB').marks.markedBy, 'pal');
    assert.equal(r.at('orcA').marks.markedBy, null, 'the first challenge ended');
    assert.equal(evs(events, 'MarkEnded').filter(m => m.targetId === 'orcA').length, 1);
    r.endTurn();
    r.untilTurn('orcA');
    r.d20(15);
    const swingEvents = r.do({ type: 'Attack', actorId: 'orcA', powerId: 'pw-a', targetIds: ['ftr'] });
    assert.equal(fired(swingEvents, /Divine Challenge/).length, 0);
    assert.equal(markTerm(swingEvents, 'ftr').length, 0, 'no −2 either: orcA is no longer marked');
  });

  it('a burst that includes the paladin and an ally is not punished', () => {
    // GIVEN — the challenged orcA can stomp; the paladin and the fighter both stand beside it
    const r = field(at(4, 2), { powers: [stomp('pw-sa')] });
    r.do({ type: 'UsePower', actorId: 'pal', powerId: 'pw-dc', targetIds: ['orcA'] });
    r.untilTurn('orcA');
    // WHEN
    r.d20(10, 10);
    const events = r.do({ type: 'Attack', actorId: 'orcA', powerId: 'pw-sa', targetIds: ['pal', 'ftr'] });
    // THEN
    assert.equal(fired(events, /Divine Challenge/).length, 0);
    assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId === 'orcA').length, 0);
  });
});

// ── PHB2, warden ─────────────────────────────────────────────────────────────

describe('Warden (PHB2): Fury is a melee weapon interrupt, Grasp a close burst 5 reaction', () => {
  function field(orcPos: { x: number; y: number; elev: number }): Runner {
    const r = runner(encounter({ combatants: [
      hero('wd', 'warden', ["Warden's Fury", "Warden's Grasp"], { pos: at(2, 2), initiativeBonus: 10 }, abil({ str: 18, con: 16 })),
      pc('rogue', { pos: at(8, 2), initiativeBonus: 5, className: 'rogue' }),
      monster('orc', { pos: orcPos, initiativeBonus: 0, maxHp: 90, powers: [javelin()] }),
    ] }));
    r.start();
    r.do(markCmd('wd', 'orc', 'naturesWrath'));
    r.untilTurn('orc');
    return r;
  }

  // Both cases log a "Warden's Fury — not used: out of reach" line (its trigger carries no reach filter; the use is
  // refused and the immediate action refunded). Noise in the feed, not a wrong result: asserted on what happens.
  it("Warden's Fury does not swing at a marked enemy out of the warden's reach; Warden's Grasp answers instead", () => {
    // GIVEN — the marked orc stands three squares from the warden
    const r = field(at(5, 2));
    // WHEN — it throws at the rogue
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-jav', targetIds: ['rogue'] });
    // THEN — no melee swing from three squares; the burst-5 reaction is the answer, on the one immediate action
    assert.equal(swingsBy(events, 'wd').length, 0);
    assert.equal(fired(events, /Warden's Grasp/).length, 1);
    assert.equal(evs(events, 'ForcedMoved').filter(f => f.targetId === 'orc').length, 1, 'slid 1');
    assert.equal(r.at('wd').actions.immediateUsedRound, r.state.round);
  });

  it("Warden's Grasp does not answer a marked enemy more than 5 squares away (and Fury cannot reach it)", () => {
    const r = field(at(9, 3));
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-jav', targetIds: ['rogue'] });
    assert.equal(swingsBy(events, 'wd').length, 0);
    assert.equal(fired(events, /Warden's Grasp/).length, 0);
    assert.equal(evs(events, 'ForcedMoved').length, 0);
    assert.equal(r.at('wd').actions.immediateUsedRound, null, 'the refused Fury is refunded');
  });
});

// ── PHB3 / FRPG, swordmage ─────────────────────────────────────────────────

describe('Aegis powers (PHB3: "The target remains marked until you use this power against another target")', () => {
  function field(cards: PowerDef[], names: string[]): Runner {
    const r = runner(encounter({ combatants: [
      hero('sm', 'swordmage', names, { pos: at(2, 2), initiativeBonus: 10, powers: [mba(8, '1d8+3'), ...cards] }, abil({ int: 18, con: 14 })),
      pc('ftr', { pos: at(5, 2), initiativeBonus: 5, maxHp: 90 }),
      monster('orcA', { pos: at(4, 2), initiativeBonus: 3, maxHp: 90, powers: [swing('pw-a')] }),
      monster('orcB', { pos: at(2, 3), initiativeBonus: 1, maxHp: 90, powers: [swing('pw-b')] }),
    ] }));
    r.start();
    return r;
  }

  it('Aegis of Assault on a second enemy ends the first mark', () => {
    const r = field([aegisOfAssault()], ['Aegis of Assault']);
    r.do({ type: 'UsePower', actorId: 'sm', powerId: 'pw-aegis', targetIds: ['orcA'] });
    assert.equal(r.at('orcA').marks.markedBy, 'sm');
    r.endTurn();
    r.untilTurn('sm');
    r.do({ type: 'UsePower', actorId: 'sm', powerId: 'pw-aegis', targetIds: ['orcB'] });
    assert.equal(r.at('orcB').marks.markedBy, 'sm');
    assert.equal(r.at('orcA').marks.markedBy, null, 'the first aegis mark ended');
  });

  // Phase 3 (marks) — the three Ensnarement cases were todos (WRONG): read from its Effect line, the card marked with the
  // class's generic 'aegis' feature, so its reaction (filtered 'aegisEnsnarement') never fired; the reaction's "In
  // addition, the target grants combat advantage …" landed on the marking use; and the mark rode the grammar's "until
  // you use this power again" clock, which carried no power name, so ANY power ended it. The card is a
  // compilePcPower FEATURE_EFFECTS entry now, like its siblings, and that clock names its power (Battlemind's Demand below).
  it('Aegis of Ensnarement: marking the target does not yet make it grant combat advantage (that is the reaction\'s "In addition")', () => {
    const r = field([aegisOfEnsnarement()], ['Aegis of Ensnarement']);
    const events = r.do({ type: 'UsePower', actorId: 'sm', powerId: 'pw-ens', targetIds: ['orcA'] });
    assert.equal(r.at('orcA').marks.markedBy, 'sm');
    assert.equal(r.at('orcA').marks.feature, 'aegisEnsnarement', 'the feature its reaction filters');
    // Only the mark: no combat advantage, and no second −2 from the printed sentence the mark's own penalty already is.
    assert.deepEqual(evs(events, 'ConditionApplied').filter(c => c.targetId === 'orcA').map(c => c.kind), ['marked']);
  });

  it('Aegis of Ensnarement: the enemy it marked hits an ally — the reaction teleports it beside the swordmage, and then it grants combat advantage', () => {
    const r = field([aegisOfEnsnarement()], ['Aegis of Ensnarement']);
    r.do({ type: 'UsePower', actorId: 'sm', powerId: 'pw-ens', targetIds: ['orcA'] });
    r.untilTurn('orcA');
    assert.equal(has(r.at('orcA'), 'grantingAdvantage'), false, 'not before its trigger');
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'orcA', powerId: 'pw-a', targetIds: ['ftr'] });
    assert.equal(fired(events, /Ensnarement/).length, 1);
    const [sm, orcA] = [r.at('sm').pos, r.at('orcA').pos];
    assert.equal(Math.max(Math.abs(sm.x - orcA.x), Math.abs(sm.y - orcA.y)), 1, 'teleported to a space adjacent to the swordmage');
    assert.equal(has(r.at('orcA'), 'grantingAdvantage'), true);
  });

  it('Aegis of Ensnarement: the mark outlasts the swordmage\'s OTHER powers, and a use against another target ends it', () => {
    const r = field([aegisOfEnsnarement()], ['Aegis of Ensnarement']);
    r.do({ type: 'UsePower', actorId: 'sm', powerId: 'pw-ens', targetIds: ['orcA'] });
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'sm', powerId: r.at('sm').powers[0].def.id, targetIds: ['orcB'] });
    assert.equal(r.at('orcA').marks.markedBy, 'sm');
    r.endTurn();
    r.untilTurn('sm');
    r.do({ type: 'UsePower', actorId: 'sm', powerId: 'pw-ens', targetIds: ['orcB'] });
    assert.equal(r.at('orcB').marks.markedBy, 'sm');
    assert.equal(r.at('orcA').marks.markedBy, null, 'the first aegis mark ended');
  });
});

describe('Battlemind\'s Demand (PHB3: "You mark the target until you use this power again or until the end of the encounter")', () => {
  it('the mark outlasts the battlemind\'s other powers, and ends when Battlemind\'s Demand is used again', () => {
    // GIVEN — the battlemind demands orcA, three squares away
    const r = runner(encounter({ combatants: [
      pc('bm', { pos: at(2, 2), initiativeBonus: 10, className: 'battlemind', powers: [mba(8, '1d8+3'), battlemindsDemand()] }),
      monster('orcA', { pos: at(5, 2), initiativeBonus: 3, maxHp: 90, powers: [swing('pw-a')] }),
      monster('orcB', { pos: at(2, 3), initiativeBonus: 1, maxHp: 90, powers: [swing('pw-b')] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'bm', powerId: 'pw-bd', targetIds: ['orcA'] });
    assert.equal(r.at('orcA').marks.markedBy, 'bm');
    // WHEN — it swings its melee basic attack at orcB
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'bm', powerId: r.at('bm').powers[0].def.id, targetIds: ['orcB'] });
    // THEN — "this power" is Battlemind's Demand: another power's use leaves the mark on
    assert.equal(r.at('orcA').marks.markedBy, 'bm');
    // WHEN — on its next turn it demands orcB
    r.endTurn();
    r.untilTurn('bm');
    const events = r.do({ type: 'UsePower', actorId: 'bm', powerId: 'pw-bd', targetIds: ['orcB'] });
    // THEN — the power's own use ended the first mark, and orcB is marked
    assert.equal(r.at('orcA').marks.markedBy, null);
    assert.equal(evs(events, 'MarkEnded').find(m => m.targetId === 'orcA')?.reason, 'event');
    assert.equal(r.at('orcB').marks.markedBy, 'bm');
  });
});
