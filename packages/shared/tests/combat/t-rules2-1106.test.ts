/**
 * Lane T-RULES2 (0.8.353, 2026-11-06) — the T-RULES by-hand / unverified / found-not-fixed list, plus the granted-swing
 * bonus T-WARLORD-C found on the enemy.
 *
 * Item 4 — the bonus a granted swing carries is the SWINGER's. Prod text (Nov 6, /api/entries/<id>):
 *   Leader's Instincts (99dcb028-…), Hit: "2[W] + Strength modifier damage. As a free action, one ally you can see can make
 *     a basic attack against the target with a +2 power bonus to the attack roll."
 *   Partners in Battle (6ed44738-…), Miss: "As a free action, one ally you can see can make a basic attack against the target
 *     with a power bonus to the attack roll equal to your Intelligence modifier or Charisma modifier. …"
 *   Loyal Squadron (1ce46731-…), Miss: "As a free action, each ally can make a melee basic attack against the target with a
 *     bonus to the attack roll equal to your Intelligence or Wisdom modifier."
 *   White Raven's Gambit (296d8488-…), Hit: "… one ally adjacent to the target can make a melee basic attack against the target
 *     with a power bonus to the damage roll equal to your Wisdom modifier."
 *   Dramatic Finish (9948260d-…), Effect: "… you can either make a melee basic attack against the target with a +5 bonus to
 *     the attack roll or spend a healing surge."
 *   Anarchic Strike (fc546805-…), Hit: "… it makes a melee basic attack as a free action against an enemy you choose. The
 *     attack gains a +2 power bonus to the attack roll."
 *   Charm of Misplaced Wrath (537134ee-…), Effect: "The target makes a basic attack against a creature of your choice as a
 *     free action. The basic attack gains a +2 power bonus to the damage roll."
 *   Mind of Rage (b26822c8-…), Effect: "… at the start of its turn it charges a creature of your choice as a free action. The
 *     charge attack gains a +4 power bonus to the attack roll and the damage roll. …"
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-rules2-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Battlefield, Effect, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import { cell as at, encounter, monsterAttack, power } from './harness.js';
import type { Combatant, Command, ZoneEffects } from '../../src/combat/types.js';
import { monsterPlaybook, reachableSquares, pathFromReach, runBrainTurn } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { zoneDangerCells } from '../../src/proving/brainZoneDangers1106.js';
import { footprintCells, keyOf } from '../../src/combat/geometry.js';
import { buildTerrain } from '../../src/combat/geometry.js';

const WARLORD: Record<AbilityKey, number> = { str: 16, con: 12, dex: 14, int: 16, wis: 14, cha: 12 };
const ctx = { level: 1, abilities: WARLORD, weaponDieExpr: '1d10' };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: over.usage ?? 'Daily', usageRaw: null, actionType: over.actionType ?? 'Standard Action',
    attackType: over.attackType ?? 'Melee', rangeLine: over.rangeLine ?? 'Melee weapon', keywords: over.keywords ?? ['Martial', 'Weapon'], className: over.className ?? 'Warlord', level: 1,
    target: over.target ?? 'One creature', attackLine: over.attackLine ?? 'Strength vs. AC', hitLine: over.hitLine ?? null, missLine: over.missLine ?? null, effectLine: over.effectLine ?? null,
    triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: over.computedAttackBonus ?? 20, computedDamageExpression: over.computedDamageExpression ?? '2d10+3', targetDefense: 'AC', type: null,
    ...over,
  } as PcPowerInput;
}
const compiled = (over: Partial<PcPowerInput> & { name: string }) => compilePcPower(card(over), ctx);
type Mod = Extract<Effect, { kind: 'modifier' }>;
const mods = (list: Effect[] | undefined): Mod[] => {
  const out: Mod[] = [];
  // 0.8.358: a swing's own bonuses are part of the swing (`usePower.carries`) — the same bonuses, looked for there too.
  const walk = (l: Effect[]) => { for (const e of l) { if (e.kind === 'modifier') out.push(e); const o = (e as { options?: Array<{ then: Effect[] }> }).options; if (o) for (const b of o) walk(b.then); const t = (e as { then?: Effect[] }).then; if (Array.isArray(t)) walk(t); const c = (e as { carries?: Effect[] }).carries; if (c) walk(c); } };
  walk(list ?? []);
  return out;
};
const swing = (list: Effect[] | undefined) => (list ?? []).find(e => e.kind === 'usePower') as Extract<Effect, { kind: 'usePower' }> | undefined;

const LEADERS_INSTINCTS = (): PowerDef => compiled({ id: 'li', name: "Leader's Instincts",
  hitLine: '2[W] + Strength modifier damage. As a free action, one ally you can see can make a basic attack against the target with a +2 power bonus to the attack roll.' }).def;

describe('T-RULES2 4 — a granted swing\'s bonus is the swinger\'s, never the enemy\'s', () => {
  it('Leader\'s Instincts: the +2 is the swinging ally\'s (was `who: target`, the enemy)', () => {
    const def = LEADERS_INSTINCTS();
    const [m] = mods(def.hit);
    assert.equal(m.modifier.applies, 'attack');
    assert.equal(m.modifier.value, 2);
    assert.equal(m.who, 'ally');
    assert.equal(m.swingBonus, true);
    assert.equal(m.oneUse, true);
    assert.equal(swing(def.hit)?.by, 'ally');
  });

  it('Partners in Battle (Miss) and Loyal Squadron (Miss): the ability bonus rides the swingers', () => {
    const pib = compiled({ id: 'pib', name: 'Partners in Battle', attackType: 'Ranged', rangeLine: 'Ranged weapon',
      hitLine: '4[W] + Strength modifier damage, and the target is dazed (save ends).',
      missLine: 'As a free action, one ally you can see can make a basic attack against the target with a power bonus to the attack roll equal to your Intelligence modifier or Charisma modifier. On a hit, the target is dazed until the end of your next turn, and during your next turn, you can use this power against the target again.' }).def;
    assert.deepEqual(mods(pib.miss).map(m => [m.modifier.applies, m.modifier.value, m.who, m.swingBonus]), [['attack', 3, 'ally', true]]);
    const ls = compiled({ id: 'ls', name: 'Loyal Squadron', hitLine: '4[W] + Strength modifier damage.',
      missLine: 'As a free action, each ally can make a melee basic attack against the target with a bonus to the attack roll equal to your Intelligence or Wisdom modifier.' }).def;
    const by = swing(ls.miss)!.by;
    assert.deepEqual(mods(ls.miss).map(m => [m.modifier.applies, m.modifier.value, m.who]), [['attack', 3, by]]);
  });

  it('White Raven\'s Gambit: the damage bonus resolves the way the swing does (was the printed "one ally adjacent to the target")', () => {
    const wrg = compiled({ id: 'wrg', name: "White Raven's Gambit",
      hitLine: '4[W] + Strength modifier damage. As a free action, one ally adjacent to the target can make a melee basic attack against the target with a power bonus to the damage roll equal to your Wisdom modifier.' }).def;
    const s = swing(wrg.hit)!;
    assert.deepEqual(mods(wrg.hit).map(m => [m.modifier.applies, m.who, m.swingBonus]), [['damage', s.by, true]]);
  });

  it('Dramatic Finish: the user\'s own swing takes its +5 (was the target\'s)', () => {
    const df = compiled({ id: 'df', name: 'Dramatic Finish', attackLine: 'Dexterity vs. AC',
      hitLine: '4[W] + Dexterity modifier damage, or 6[W] + Dexterity modifier damage if either you or the target is bloodied.',
      effectLine: 'If this attack fails to reduce the target to 0 hit points, you can either make a melee basic attack against the target with a +5 bonus to the attack roll or spend a healing surge.' }).def;
    const m = mods(df.effect).find(x => x.modifier.value === 5)!;
    assert.ok(m, JSON.stringify(df.effect));
    assert.equal(m.who, 'self');
  });

  it('"The attack gains …" after a charmed target\'s swing is the target\'s (Anarchic Strike, Charm of Misplaced Wrath); Mind of Rage\'s is reported', () => {
    const as = compiled({ id: 'as', name: 'Anarchic Strike', usage: 'Encounter', className: 'Psion', attackLine: 'Charisma vs. AC', keywords: ['Charm', 'Psionic', 'Weapon'],
      hitLine: '1[W] + Charisma modifier damage. You slide the target 1 square, and it makes a melee basic attack as a free action against an enemy you choose. The attack gains a +2 power bonus to the attack roll.' }).def;
    assert.deepEqual(mods(as.hit).map(m => [m.modifier.applies, m.modifier.value, m.who]), [['attack', 2, 'target']]);
    assert.equal(swing(as.hit)?.by, 'target');
    const cm = compiled({ id: 'cm', name: 'Charm of Misplaced Wrath', usage: 'Encounter', className: 'Wizard', attackType: 'Ranged', rangeLine: 'Ranged 10', attackLine: 'Intelligence vs. Will', target: 'One enemy', keywords: ['Arcane', 'Charm', 'Implement'],
      hitLine: 'You slide the target up to 3 squares. The target is then dazed until the end of your next turn.',
      effectLine: 'The target makes a basic attack against a creature of your choice as a free action. The basic attack gains a +2 power bonus to the damage roll.' }).def;
    assert.deepEqual(mods(cm.effect).map(m => [m.modifier.applies, m.modifier.value, m.who]), [['damage', 2, 'target']]);
    const mr = compiled({ id: 'mr', name: 'Mind of Rage', className: 'Psion', attackType: 'Ranged', rangeLine: 'Ranged 10', attackLine: null, target: 'One enemy', keywords: ['Charm', 'Psionic'],
      effectLine: 'The target is affected by mind of rage (save ends). This effect also ends if you or any of your allies attacks or deals damage to the target. While the target is affected by mind of rage, at the start of its turn it charges a creature of your choice as a free action. The charge attack gains a +4 power bonus to the attack roll and the damage roll. In addition, when an ally of the target ends its turn adjacent to the target, the target makes a melee basic attack against that ally as a free action.' });
    assert.deepEqual(mods(mr.def.effect), [], 'the user no longer gets +4 to its own next attack');
    assert.ok(mr.notAutomated.some(n => /charge attack gains a \+4/.test(n)), JSON.stringify(mr.notAutomated));
  });

  const FOE = { initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } };
  const setupOf = (combatants: Array<PcSetup | MonsterSetup>, auto: boolean, battlefield: Battlefield = arena(16, 12)): EncounterSetup => ({
    seed: 42, battlefield, combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  });
  const party = (auto: boolean) => {
    const setup = setupOf([
      pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [LEADERS_INSTINCTS(), mba(5)] }),
      pc('ana', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(5, '1d4', { id: 'a-mba' })] }),
      pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 10, powers: [mba(5, '1d8', { id: 'f-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, ...FOE }),
    ], auto);
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.d20(15, 10, 10, 10);
    r.do({ type: 'Attack', actorId: 'bledo', powerId: 'li', targetIds: ['orc'] });
    return { r, setup };
  };
  const swingRolls = (r: Runner) => evs(r.log, 'AttackResolved').filter(a => a.attackerId !== 'bledo');
  const replayOk = (b: { r: Runner; setup: EncounterSetup }) => {
    const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
    assert.deepEqual(rep.rejected, []);
    assert.deepEqual(rep.state, b.r.state);
  };

  for (const auto of [true, false]) {
    it(`Leader's Instincts at the table (${auto ? 'autopilot' : 'a seat that is asked'}): the ally who swings has the +2; the orc has nothing; no pick for the bonus alone`, () => {
      const b = party(auto);
      assert.ok(!b.r.state.pendingDecisions.some(d => d.kind === 'chooseTarget'), JSON.stringify(b.r.state.pendingDecisions));
      // 0.8.358: with two allies able to make the attack, a seat that is asked picks WHICH ally swings (it was the
      // engine's pick, unasked). The bonus goes with the ally picked — here the second of the two.
      const which = b.r.state.pendingDecisions.find(d => d.kind === 'chooseEffect' && d.forId === 'bledo');
      assert.equal(!!which, !auto, 'the warlord\'s seat is asked which ally; the autopilot is not');
      if (which) {
        assert.deepEqual((which as { options: Array<{ label: string }> }).options.map(o => o.label).sort(), ['ana', 'fighter']);
        const pick = (which as { options: Array<{ key: string; label: string }> }).options.find(o => o.label === 'fighter')!;
        b.r.do({ type: 'ChooseEffect', actorId: 'bledo', decisionId: which.id, option: pick.key });
        assert.equal(swingRolls(b.r)[0]?.attackerId, 'fighter', 'the ally the seat picked');
      }
      const [s] = swingRolls(b.r);
      assert.ok(s, 'an ally swung');
      assert.equal(s.natural, 10);
      assert.ok(s.terms.some(t => /Leader's Instincts/.test(t.label) && t.value === 2), JSON.stringify(s.terms));
      assert.equal(s.total, 17, 'd20 10 + 5 + 2');
      assert.ok(!b.r.state.combatants.orc.conditions.some(c => c.kind === 'modifier'), 'nothing on the enemy');
      replayOk(b);
    });
  }
});

// ── Item 1: the brain prices zone squares (T-RULES' leftovers) ──────────────────────────────────────────────────────────


const playbookFor = (c: Combatant) => (c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role));
const flail = monsterAttack('Heavy Flail', 7, 'ac', '2d6+6', { basic: 'melee' });
/** A zone power of the wizard's: an area burst `size` whose entry does `onEnter` to enemies. */
const zonePower = (onEnter: Effect[], size = 1, label = 'Test Zone'): PowerDef => {
  const effects: ZoneEffects = { onEnter, filter: 'enemy' };
  return power({
    id: 'pw-zone', name: label, usage: { kind: 'daily' }, keywords: ['arcane', 'implement', 'zone'],
    area: { kind: 'areaBurst', size, within: 20 }, targets: { count: 'each', filter: 'enemy' },
    effect: [{ kind: 'zone', label, shape: { kind: 'areaBurst', size, within: 20 }, duration: 'encounter', effects }],
  });
};
/** The wizard lays the zone at `origin`, then the monster's turn comes up. */
function zoneRoom(onEnter: Effect[], origin: { x: number; y: number }, mover: { pos: { x: number; y: number }; size?: 'medium' | 'large'; speed?: number }, opts: { size?: number; hero?: { x: number; y: number } } = {}): Runner {
  const r = runner(encounter({ battlefield: arena(18, 14), combatants: [
    pc('wizo', { pos: { x: 0, y: 13, elev: 0 }, initiativeBonus: 20, powers: [zonePower(onEnter, opts.size ?? 1)] }),
    pc('bledo', { pos: { ...(opts.hero ?? { x: 16, y: 1 }), elev: 0 }, initiativeBonus: 15, maxHp: 60 }),
    monster('brute', { name: 'Iron Circle Enforcer', pos: { ...mover.pos, elev: 0 }, size: mover.size ?? 'medium', initiativeBonus: 0, maxHp: 90, speed: mover.speed ?? 6, powers: [flail] }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'wizo', powerId: 'pw-zone', origin: at(origin.x, origin.y) });
  r.untilTurn('brute');
  return r;
}
const zoneCells = (r: Runner): Set<string> => new Set(r.state.zones.flatMap(z => z.cells));
const reachOf = (r: Runner, budget: number) => {
  const a = r.at('brute');
  return reachableSquares(r.state, buildTerrain(r.state.battlefield, r.state.zones), a, budget);
};
/** Every square the mover's footprint covers along the path (the end square excluded). */
const passedThrough = (r: Runner, path: Array<{ x: number; y: number }>): string[] => {
  const a = r.at('brute');
  return path.slice(0, -1).flatMap(p => footprintCells(p, a.sizeCells).map(keyOf));
};

describe('T-RULES2 1 — the brain prices zone squares (T-RULES 0.8.351 leftovers)', () => {
  it('lying prone is priced: beside the warlord it takes the plain square over the closer chasm square, and swings standing', () => {
    // Chasm squares x 7–9, y 4–6 (east of Bledo at 6,5); the monster at 11,5. On main it ended its walk in the chasm square
    // (7,4) — one square cheaper — fell prone and swung at −2 with Bledo's allies getting combat advantage on it.
    const r = zoneRoom([{ kind: 'knockProne' }], { x: 8, y: 5 }, { pos: { x: 11, y: 5 } }, { hero: { x: 6, y: 5 } });
    const zone = zoneCells(r);
    assert.equal(zone.size, 9);
    const res = runBrainTurn(r.state, 'brute', r.rng, mulberry32(3), playbookFor);
    const kinds = res.commands.map(c => c.command.type);
    const move = res.commands.map(c => c.command).find((c): c is Extract<Command, { type: 'Move' }> => c.type === 'Move');
    assert.ok(move, kinds.join(' > '));
    const end = move.path[move.path.length - 1];
    assert.equal(zone.has(`${end.x},${end.y}`), false, `it ended in the chasm at ${end.x},${end.y}`);
    assert.equal(passedThrough(r, move.path).some(k => zone.has(k)), false);
    assert.ok(kinds.includes('Attack'), kinds.join(' > '));
    assert.equal(evs(res.events, 'AttackResolved').some(a => a.terms.some(t => /prone/i.test(t.label))), false, 'standing when it swings');
  });

  it('an entry that immobilizes is never walked through (it ends the move); the route goes round, and the zone square may still end a walk', () => {
    const r = zoneRoom([{ kind: 'condition', condition: 'immobilized', duration: 'eont' }], { x: 5, y: 6 }, { pos: { x: 2, y: 6 } });
    const zone = zoneCells(r);
    const d = zoneDangerCells(r.state, r.at('brute'));
    assert.equal(d.get('5,6')?.stops, true);
    const reach = reachOf(r, 10);
    const path = pathFromReach(reach, at(8, 6));
    assert.ok(path.length > 0, 'the far side is reached');
    assert.equal(passedThrough(r, path).some(k => zone.has(k)), false, JSON.stringify(path));
    assert.equal(reach.get('4,6')?.endOk, true, 'a walk may end on the zone\'s first square');
    for (const e of reach.values()) if (e.prev) assert.equal(zone.has(e.prev), false, `a route passes through ${e.prev}`);
  });

  it('an entry that slides the mover is never walked through either', () => {
    const r = zoneRoom([{ kind: 'forcedMove', move: 'slide', squares: 2 } as Effect], { x: 5, y: 6 }, { pos: { x: 2, y: 6 } });
    const zone = zoneCells(r);
    assert.equal(zoneDangerCells(r.state, r.at('brute')).get('5,6')?.forced, true);
    const path = pathFromReach(reachOf(r, 10), at(8, 6));
    assert.ok(path.length > 0);
    assert.equal(passedThrough(r, path).some(k => zone.has(k)), false, JSON.stringify(path));
  });

  it('an entry that hurts is walked round when the detour is about as cheap, and through when it is the only way in budget', () => {
    // A 5×5 zone (x 3–7, y 4–8), 15 expected damage on entry (≈ 3 squares of detour).
    const r = zoneRoom([{ kind: 'damage', damage: { flat: 15, type: ['fire'] } } as Effect], { x: 5, y: 6 }, { pos: { x: 1, y: 6 } }, { size: 2 });
    const zone = zoneCells(r);
    assert.equal(zoneDangerCells(r.state, r.at('brute')).get('5,6')?.damage, 15);
    const wide = reachOf(r, 14);
    const round = pathFromReach(wide, at(9, 6));
    assert.equal(round.some(p => zone.has(`${p.x},${p.y}`)), false, `went through: ${JSON.stringify(round)}`);
    assert.equal(wide.get('9,6')?.routeDamage ?? 0, 0);
    // With only 8 squares the straight line is the one way to 9,6: it is still reachable, the damage on its books.
    const tight = reachOf(r, 8);
    const straight = pathFromReach(tight, at(9, 6));
    assert.ok(straight.length > 0, 'still reachable');
    assert.equal(tight.get('9,6')?.routeDamage, 15);
  });

  it('a Large (2×2) mover: its footprint never steps into an immobilizing or knock-prone square on the way', () => {
    for (const onEnter of [[{ kind: 'condition', condition: 'immobilized', duration: 'eont' }], [{ kind: 'knockProne' }]] as Effect[][]) {
      const r = zoneRoom(onEnter, { x: 6, y: 6 }, { pos: { x: 1, y: 5 }, size: 'large' });
      const a = r.at('brute');
      assert.equal(a.sizeCells, 2);
      const zone = zoneCells(r);
      const reach = reachOf(r, 12);
      const path = pathFromReach(reach, at(10, 5));
      assert.ok(path.length > 0, `the Large mover reaches the far side (${onEnter[0].kind})`);
      assert.equal(passedThrough(r, path).some(k => zone.has(k)), false, `${onEnter[0].kind}: ${JSON.stringify(path)}`);
      // A footprint that only clips the zone's edge enters it (default occupancy: any square) — nothing expands past one.
      for (const e of reach.values()) {
        if (!e.prev) continue;
        const prev = reach.get(e.prev)!;
        if (prev.prev === null) continue;
        assert.equal(footprintCells(prev.cell, 2).some(f => zone.has(keyOf(f))), false, `expanded past ${e.prev}`);
      }
    }
  });

  it('with no zone on the map the reach search is the old one (no danger fields, same costs)', () => {
    const r = runner(encounter({ battlefield: arena(18, 14), combatants: [
      pc('bledo', { pos: { x: 16, y: 1, elev: 0 }, initiativeBonus: 15 }),
      monster('brute', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 0, speed: 6 }),
    ] }));
    r.start();
    const reach = reachOf(r, 6);
    for (const e of reach.values()) { assert.equal(e.danger, undefined); assert.equal(e.routeDamage, undefined); }
    assert.equal(reach.get('8,6')?.cost, 6);
  });
});
