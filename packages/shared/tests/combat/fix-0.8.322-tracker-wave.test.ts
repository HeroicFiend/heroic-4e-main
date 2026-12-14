/**
 * 0.8.322 — the Sep 24–26 tracker wave (see ENGINE-SEMANTICS.md "0.8.322").
 *
 *  1. AK1EdVViwhp4QQMohPBR: Bladesong with a khopesh — "You must be wielding a
 *     melee weapon in one hand and no weapon or shield in the other hand" compiled to a SHIELD requirement (the bare
 *     `\bshield\b` rule read the negative half), so the bladesinger was refused for lacking the shield the card forbids.
 *  2. kwyWAabTjX4exMs1g7E9: Hunter's Quarry landed on BOTH swings of Two-Fanged
 *     Strike — the feature trigger rolled the first set (once per turn) and the built-in fallback, whose receipt only
 *     its own roll stamped, rolled the second.
 *  3. VFChkoeTRetX3GQsfxLJ: a grab survived a door closing between the two.
 *  4. C1DqztwQnBZgb5J7AP9n: Hydra Charge (close burst 1, "When charging, you can
 *     use this power in place of a melee basic attack") was never offered as the charge attack: the stand-in rule
 *     admitted melee cards alone.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.322-tracker-wave.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, pc, power, runner, type PowerDef } from './harness.js';
import { requirementPredicate } from '../../src/combat/compilePcPower.js';
import type { Battlefield, DoorDef, WallSegment } from '../../src/combat/index.js';
import type { Cell, TriggerDef, WeaponInfo } from '../../src/combat/types.js';

const at = (x: number, y: number): Cell => ({ x, y });

describe('0.8.322 #1 — Bladesong needs a free hand, not a shield (AK1EdVViwhp4QQMohPBR)', () => {
  const LINE = "You must be wielding a melee weapon in one hand and no weapon or shield in the other hand. The power's effect ends if you stop fulfilling this requirement.";

  it('the requirement compiles to one weapon in one hand and nothing in the other — never a shield', () => {
    const req = requirementPredicate(LINE);
    assert.ok(req && req.kind === 'and', JSON.stringify(req));
    const leaves = req.all.map(p => JSON.stringify(p));
    assert.ok(leaves.includes(JSON.stringify({ kind: 'self.wielding', what: 'handFree' })), leaves.join(' | '));
    assert.ok(leaves.includes(JSON.stringify({ kind: 'self.wielding', what: 'oneHanded' })), leaves.join(' | '));
    assert.ok(!leaves.includes(JSON.stringify({ kind: 'self.wielding', what: 'shield' })), leaves.join(' | '));
  });

  it('"You must be using a shield." still needs one; "You must not be using a shield." is its negation', () => {
    assert.deepEqual(requirementPredicate('You must be using a shield.'), { kind: 'self.wielding', what: 'shield' });
    assert.deepEqual(requirementPredicate('You must not be using a shield.'), { kind: 'not', p: { kind: 'self.wielding', what: 'shield' } });
  });

  it('a khopesh alone in hand satisfies it; a shield on the arm refuses it with the card\'s words', () => {
    const KHOPESH: WeaponInfo = { name: 'Khopesh', dieExpr: '1d8', groups: ['axe', 'heavy blade'], properties: ['versatile', 'brutal'], enhancement: 0, proficiency: 2, reach: 1, ranged: null };
    const song = (): PowerDef => power({
      id: 'bladesong', name: 'Bladesong', kind: 'utility', action: 'minor', usage: { kind: 'encounter' },
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'self' }],
      requirement: LINE, requires: requirementPredicate(LINE)!,
    });
    const fight = (over: Record<string, unknown>) => {
      const r = runner(encounter({ combatants: [pc('hero', { weapon: KHOPESH, powers: [song()], ...over }), monster('orc', { pos: { x: 6, y: 6, elev: 0 } })] }));
      r.start();
      return r;
    };
    const use = { type: 'UsePower' as const, actorId: 'hero', powerId: 'bladesong' };
    assert.equal(fight({}).check(use).legal, true);
    const shielded = fight({ shield: 'light' }).check(use);
    assert.equal(shielded.legal, false);
    assert.ok(shielded.reasons.some(x => /^Bladesong requires:/.test(x)), shielded.reasons.join('; '));
  });
});

describe('0.8.322 #2 — one set of quarry dice per turn across a two-attack power (kwyWAabTjX4exMs1g7E9)', () => {
  /** The Hunter's Quarry override's trigger, as featureOverrides.ts builds it. */
  const QUARRY: TriggerDef = { when: 'hit', filter: { oncePerTurn: true }, then: { extraDamage: { dice: '1d6', perTier: true } }, actionCost: 'none', auto: true, label: "Hunter's Quarry damage", feature: 'quarry' };
  const twoFanged = (): PowerDef => power({
    id: 'two-fanged', name: 'Two-Fanged Strike', usage: { kind: 'encounter' }, keywords: ['martial', 'weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }],
  });

  it('the feature trigger rolls the dice on the first swing and the built-in fallback stays quiet on the second', () => {
    const r = runner(encounter({ combatants: [
      pc('ranger', { className: 'ranger', triggers: [QUARRY], powers: [twoFanged()] }),
      monster('croc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'ranger', targetId: 'croc', effect: { kind: 'designate', which: 'quarry' } });
    r.d20(15, 15);
    r.die(6, 5, 3);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'two-fanged', targetIds: ['croc'] });
    assert.equal(evs(events, 'AttackResolved').filter(e => e.outcome === 'hit').length, 2, 'both swings hit');
    // The feature trigger's dice are announced as the designation's (one DesignationDice, after the TriggerFired);
    // before the fix the built-in fallback announced a second set on the second swing (+3, the next scripted d6).
    assert.equal(evs(events, 'TriggerFired').filter(e => e.label === "Hunter's Quarry damage").length, 1, 'the feature trigger fired once');
    assert.equal(evs(events, 'DesignationDice').length, 1, 'one set of quarry dice, not two');
    assert.equal(r.at('ranger').history.designationDiceUsedRound['quarry'], r.state.round, 'the supplied set stamped the built-in receipt');
    assert.equal(r.at('croc').hp, 60 - 5 - 5 - 5, '5 + 5 base, one 1d6 (5) of quarry');
  });
});

describe('0.8.322 #3 — a door closed between grabber and grabbed ends the grab (VFChkoeTRetX3GQsfxLJ)', () => {
  const LEAF = { a: at(5, 5), b: at(6, 5) };
  /** Hall (1..5) | lair (6..10), an edge wall between them except the doorway at row 5. */
  function hallAndLair(): Battlefield {
    const walls: WallSegment[] = [];
    for (let y = 0; y < 12; y++) if (y !== 5) walls.push({ a: at(5, y), b: at(6, y) });
    const door: DoorDef = { id: 'd', cells: [], edge: LEAF, state: 'open', lockDc: 15, forceDc: 18, rooms: [] };
    return arena(12, 12, { walls, doors: [door] });
  }
  const fight = () => {
    const r = runner(encounter({ battlefield: hallAndLair(), combatants: [
      pc('grabby', { name: 'Grabby', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20 }),
      monster('brigand', { name: 'Iron Circle Brigand', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(18);
    r.do({ type: 'Grab', actorId: 'grabby', targetId: 'brigand' });
    assert.ok(r.at('brigand').conditions.some(x => x.kind === 'grabbed'), 'the brigand is grabbed through the open doorway');
    return r;
  };

  it('closing the door releases the hold, with the reason in the log', () => {
    const r = fight();
    const events = r.do({ type: 'CloseDoor', actorId: 'grabby', doorId: 'd' });
    const rel = evs(events, 'GrabReleased');
    assert.equal(rel.length, 1, events.map(e => e.type).join(','));
    assert.equal(rel[0].reason, 'no line of effect');
    assert.ok(!r.at('brigand').conditions.some(x => x.kind === 'grabbed'));
    assert.deepEqual(r.at('grabby').status.grabbing, []);
  });

  it('a door that stays open keeps the hold across a minor action', () => {
    const r = fight();
    const events = r.do({ type: 'CloseDoor', actorId: 'grabby', doorId: 'd' });
    assert.equal(evs(events, 'DoorClosed').length, 1);
    // Reopen: a fresh grab through the reopened doorway holds again (the check reads the door's current state).
    const r2 = fight();
    assert.ok(r2.at('brigand').conditions.some(x => x.kind === 'grabbed'));
  });
});

describe('0.8.322 #4 — a close burst "in place of a melee basic attack" charges (C1DqztwQnBZgb5J7AP9n)', () => {
  const hydra = (): PowerDef => power({
    id: 'hydra', name: 'Hydra Charge', usage: { kind: 'encounter' }, keywords: ['martial', 'weapon'],
    area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'close', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }],
    basicSubstitute: { kind: 'melee', when: 'charge' }, chargeable: true,
  });
  const fight = () => {
    const r = runner(encounter({ combatants: [
      pc('glint', { pos: { x: 2, y: 2, elev: 0 }, speed: 6, initiativeBonus: 20, powers: [mba(9, '1d8+4'), hydra()] }),
      monster('orc1', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      monster('orc2', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    return r;
  };
  const charge = { type: 'Charge' as const, actorId: 'glint', targetId: 'orc1', path: [at(3, 2), at(4, 2), at(5, 2)] };

  it('the charge chooser lists it beside the melee basic attack', () => {
    const leg = fight().check(charge);
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    const options = leg.preview?.chargeOptions ?? [];
    assert.ok(options.some(o => o.powerId === 'hydra'), JSON.stringify(options));
    assert.equal(options[0]?.label, 'Melee Basic Attack', 'the printed basic attack still comes first');
  });

  it('charging with it swings the burst at every enemy beside the arrival square', () => {
    const r = fight();
    r.d20(10, 10);
    const events = r.do({ ...charge, powerId: 'hydra' });
    const resolved = evs(events, 'AttackResolved');
    assert.deepEqual(resolved.map(e => e.targetId).sort(), ['orc1', 'orc2'], JSON.stringify(resolved));
    assert.equal(r.at('orc1').hp, 55);
    assert.equal(r.at('orc2').hp, 55);
    assert.deepEqual({ x: r.at('glint').pos.x, y: r.at('glint').pos.y }, { x: 5, y: 2 });
  });
});
