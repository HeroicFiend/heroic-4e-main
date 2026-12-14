/**
 * Hero archetype fixtures — the sim battery's party data (§3.18).
 *
 * These are not rules tests: they are a CONTRACT check that every fixture
 * the battery will run 500+ delves with is a shape the engine actually
 * accepts. Every attack power of every archetype × level is proposed and
 * executed in a fresh arena, so a power that the engine would silently
 * refuse (a bad area, an illegal target filter, an unreachable anchor)
 * fails here instead of quietly costing the bot its turn.
 *
 *   npx tsx --test packages/shared/tests/combat/hero-fixtures.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { createEncounter } from '../../src/combat/index.js';
import type { Cell, Command, EncounterEvent, PcSetup, PowerDef } from '../../src/combat/index.js';
import {
  ARCHETYPE_CLASS, HERO_ARCHETYPES, HERO_FIXTURE_NOTES, HERO_LEVELS,
  defaultParty, heroParty, heroSetup, heroSummary,
} from '../../src/proving/heroFixtures.js';
import type { HeroArchetype } from '../../src/proving/heroFixtures.js';
import { arena, encounter, ev, evs, monster, runner } from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const HERO_CELL = { x: 3, y: 3, elev: 0 };
/** Adjacent (melee / close) and five squares off (ranged / area). */
const NEAR: Cell = { x: 4, y: 3 };
const FAR: Cell = { x: 8, y: 3 };

function hero(archetype: HeroArchetype, level: number, over: Partial<PcSetup> = {}): PcSetup {
  return {
    ...heroSetup(archetype, level, { id: 'hero', pos: HERO_CELL, controller: 'host' }),
    ...over,
  };
}

/** A punching bag: never dies, never wins initiative, always hit on a 15. */
function bag(id: string, pos: Cell, over: Record<string, unknown> = {}) {
  return monster(id, {
    pos: { ...pos, elev: 0 },
    maxHp: 500,
    initiativeBonus: -20,
    defenses: { ac: 10, fort: 10, ref: 10, will: 10 },
    ...over,
  });
}

/** All attack powers of a fixture (the ones the sweep must be able to use). */
function attackPowers(setup: PcSetup): PowerDef[] {
  return setup.powers.filter(p => p.attack != null);
}

/** Where the target has to stand for this power to be in range. */
function cellFor(p: PowerDef): Cell {
  switch (p.area.kind) {
    case 'ranged': case 'areaBurst': case 'wall': return FAR;
    default: return NEAR;
  }
}

/** The command the sweep issues for one power. */
function attackCommand(p: PowerDef, targetId: string, targetCell: Cell): Command {
  const base = { type: 'Attack' as const, actorId: 'hero', powerId: p.id };
  switch (p.area.kind) {
    case 'areaBurst': case 'wall':
      return { ...base, origin: targetCell };
    case 'closeBlast':
      // Top-left of the N×N square: adjacent to the hero, never overlapping
      // it, and covering the adjacent target at (4,3).
      return { ...base, origin: { x: HERO_CELL.x + 1, y: HERO_CELL.y - 1 } };
    case 'closeBurst':
      return base;
    default:
      return { ...base, targetIds: [targetId] };
  }
}

/** Fresh arena, hero first, one bag in range; returns the command's events. */
function fireOnce(setup: PcSetup, p: PowerDef): { events: EncounterEvent[]; reasons: string[] } {
  const cell = cellFor(p);
  const r = runner(encounter({
    battlefield: arena(14, 14),
    combatants: [setup, bag('mob', cell)],
  }));
  r.start();
  assert.equal(r.turn(), 'hero', `${setup.className} L${setup.level}: the hero should act first`);
  const cmd = attackCommand(p, 'mob', cell);
  const legality = r.check(cmd);
  if (!legality.legal) return { events: [], reasons: legality.reasons };
  r.d20(15, 15, 15, 15, 15, 15);
  return { events: r.do(cmd), reasons: [] };
}

// ── construction ──────────────────────────────────────────────────────────

describe('hero fixtures — construction', () => {
  it('every archetype × level builds and createEncounter accepts it', () => {
    for (const a of HERO_ARCHETYPES) {
      for (const level of HERO_LEVELS) {
        const setup = heroSetup(a, level, { id: 'hero', pos: HERO_CELL });
        assert.equal(setup.kind, 'pc');
        assert.equal(setup.role, a);
        assert.equal(setup.className, ARCHETYPE_CLASS[a]);
        assert.equal(setup.level, level);
        assert.ok(setup.powers.length >= 5, `${a} L${level} has only ${setup.powers.length} powers`);
        const state = createEncounter({
          seed: 1,
          battlefield: arena(14, 14),
          combatants: [setup, bag('mob', NEAR)],
          options: { mode: 'delve', exploration: false },
        });
        const c = state.combatants['hero'];
        assert.ok(c, `${a} L${level} is missing from the encounter`);
        assert.equal(c.maxHp, setup.maxHp);
        assert.equal(c.hp, setup.maxHp);
        assert.equal(c.surges, setup.surges);
        assert.equal(c.powers.length, setup.powers.length);
        // Power ids must be unique within one hero (the engine looks powers
        // up by id on the combatant).
        const ids = new Set(setup.powers.map(p => p.id));
        assert.equal(ids.size, setup.powers.length, `${a} L${level} has duplicate power ids`);
      }
    }
  });

  it('accepts any level 1-30 and refuses everything else', () => {
    // S12: the range grew from heroic (1-10) to the delve's whole ladder (1-30); the out-of-range rows moved
    // to 0, 31 and a fraction.
    for (let level = 1; level <= 30; level++) {
      const setup = heroSetup('defender', level, { id: 'hero', pos: HERO_CELL });
      assert.equal(setup.level, level);
    }
    assert.throws(() => heroSetup('defender', 0, { id: 'hero', pos: HERO_CELL }), /out of range/);
    assert.throws(() => heroSetup('defender', 31, { id: 'hero', pos: HERO_CELL }), /out of range/);
    assert.throws(() => heroSetup('defender', 3.5, { id: 'hero', pos: HERO_CELL }), /out of range/);
  });

  it('interpolates powers between the defined tiers', () => {
    const names = (level: number): string[] =>
      heroSetup('controller', level, { id: 'hero', pos: HERO_CELL }).powers.map(p => p.name);
    // L4 has the L3 encounter but not the L5 daily; L6 has both.
    assert.ok(names(4).includes('Fire Shroud'));
    assert.ok(!names(4).includes('Fireball'));
    assert.ok(names(6).includes('Fireball'));
    assert.ok(!names(6).includes('Fire Burst'));
    assert.deepEqual(names(3), names(4).filter(n => names(3).includes(n)));
  });

  it('no fixture power carries notAutomated', () => {
    for (const a of HERO_ARCHETYPES) {
      for (const level of HERO_LEVELS) {
        for (const p of heroSetup(a, level, { id: 'hero', pos: HERO_CELL }).powers) {
          assert.equal(p.notAutomated, undefined, `${a} L${level}: ${p.name} carries notAutomated`);
        }
      }
    }
  });

  it('documents every approximation it makes', () => {
    assert.ok(HERO_FIXTURE_NOTES.length >= 15, 'the approximation list looks suspiciously short');
    for (const n of HERO_FIXTURE_NOTES) assert.ok(n.length > 20, `note too terse: ${n}`);
  });
});

// ── scaling ───────────────────────────────────────────────────────────────

describe('hero fixtures — scaling', () => {
  it('hp, surges, defenses and attack bonus never go backwards', () => {
    for (const a of HERO_ARCHETYPES) {
      let prev: ReturnType<typeof heroSummary> | null = null;
      for (const level of HERO_LEVELS) {
        const s = heroSummary(heroSetup(a, level, { id: 'hero', pos: HERO_CELL }));
        if (prev) {
          assert.ok(s.hp > prev.hp, `${a}: hp ${prev.hp} → ${s.hp} at L${level}`);
          assert.ok(s.ac > prev.ac, `${a}: ac ${prev.ac} → ${s.ac} at L${level}`);
          assert.ok(s.fort > prev.fort, `${a}: fort ${prev.fort} → ${s.fort} at L${level}`);
          assert.ok(s.ref > prev.ref, `${a}: ref ${prev.ref} → ${s.ref} at L${level}`);
          assert.ok(s.will > prev.will, `${a}: will ${prev.will} → ${s.will} at L${level}`);
          assert.ok(s.attackBonus > prev.attackBonus, `${a}: attack ${prev.attackBonus} → ${s.attackBonus} at L${level}`);
          assert.ok(s.surges >= prev.surges, `${a}: surges ${prev.surges} → ${s.surges} at L${level}`);
          assert.ok(s.avgAtWillDamage >= prev.avgAtWillDamage, `${a}: at-will damage fell at L${level}`);
        }
        prev = s;
      }
    }
  });

  it('the number of powers grows at every defined tier', () => {
    for (const a of HERO_ARCHETYPES) {
      const counts = HERO_LEVELS.map(l => heroSetup(a, l, { id: 'hero', pos: HERO_CELL }).powers.length);
      for (let i = 1; i < counts.length; i++) {
        assert.ok(counts[i] > counts[i - 1], `${a}: ${counts.join(' → ')} at L${HERO_LEVELS[i]}`);
      }
    }
  });
});

// ── the sweep: every attack power is usable ───────────────────────────────

describe('hero fixtures — every attack power resolves', () => {
  for (const a of HERO_ARCHETYPES) {
    for (const level of HERO_LEVELS) {
      it(`${a} L${level}`, () => {
        const setup = hero(a, level);
        const powers = attackPowers(setup);
        assert.ok(powers.length >= 4, `${a} L${level} has only ${powers.length} attack powers`);
        for (const p of powers) {
          const { events, reasons } = fireOnce(setup, p);
          assert.equal(reasons.length, 0, `${a} L${level}: ${p.name} was illegal — ${reasons.join('; ')}`);
          const resolved = evs(events, 'AttackResolved');
          assert.ok(resolved.length > 0, `${a} L${level}: ${p.name} rolled no attack`);
          for (const x of resolved) assert.equal(x.targetId, 'mob');
          // The forced d20 of 15 beats every defence the bag has.
          assert.ok(
            resolved.some(x => x.outcome === 'hit' || x.outcome === 'crit'),
            `${a} L${level}: ${p.name} never hit on a 15 (${resolved.map(x => x.outcome).join(', ')})`,
          );
          // A fixture power must never fall back to "the table applies this".
          assert.equal(evs(events, 'NotAutomated').length, 0, `${a} L${level}: ${p.name} emitted NotAutomated`);
        }
      });
    }
  }
});

// ── archetype signatures ──────────────────────────────────────────────────

describe('defender — Combat Challenge', () => {
  it('a melee basic attack that hits marks the target', () => {
    const setup = hero('defender', 1);
    const mba = setup.powers.find(p => p.basic === 'melee')!;
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [setup, bag('mob', NEAR)] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: mba.id, targetIds: ['mob'] });
    const mark = ev(events, 'MarkApplied');
    assert.equal(mark.targetId, 'mob');
    assert.equal(mark.byId, 'hero');
    assert.equal(mark.feature, 'combatChallenge');
    assert.equal(r.at('mob').marks.markedBy, 'hero');
  });

  it('carries the Combat Superiority flag and its opportunity-attack bonus', () => {
    const setup = heroSetup('defender', 5, { id: 'hero', pos: HERO_CELL });
    assert.ok(setup.features?.includes('combatSuperiority'));
    const m = (setup.modifiers ?? []).find(x => x.source === 'Combat Superiority');
    assert.ok(m, 'no Combat Superiority modifier');
    assert.equal(m.applies, 'attack');
    assert.equal(m.value, 1, 'Wis 13 → +1 to opportunity attacks');
  });
});

describe('striker — Hunter\'s Quarry', () => {
  it('designating the quarry then hitting it adds the tier dice', () => {
    const setup = hero('striker', 1);
    const quarry = setup.powers.find(p => p.name === "Hunter's Quarry")!;
    const mba = setup.powers.find(p => p.basic === 'melee')!;
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [setup, bag('mob', NEAR)] }));
    r.start();
    const designate = r.do({ type: 'UsePower', actorId: 'hero', powerId: quarry.id, targetIds: ['mob'] });
    assert.equal(ev(designate, 'DesignationApplied').which, 'quarry');
    assert.equal(r.at('mob').designations.quarryOf, 'hero');
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'hero', powerId: mba.id, targetIds: ['mob'] });
    const dice = ev(hit, 'DesignationDice');
    assert.equal(dice.which, 'quarry');
    assert.equal(dice.expr, '1d6', 'heroic tier is one die');
    assert.ok(dice.value >= 1 && dice.value <= 6);
  });

  it('quarry designation is a minor action, so the attack still happens', () => {
    const setup = heroSetup('striker', 1, { id: 'hero', pos: HERO_CELL });
    const quarry = setup.powers.find(p => p.name === "Hunter's Quarry")!;
    assert.equal(quarry.action, 'minor');
    assert.equal(quarry.usage.kind, 'atWill');
  });
});

describe('leader — Healing Word', () => {
  it('heals a bloodied ally by spending its surge', () => {
    const cleric = hero('leader', 1);
    const ally = heroSetup('defender', 1, { id: 'ally', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' });
    const wounded: PcSetup = { ...ally, hp: 4 };
    const word = cleric.powers.find(p => p.name === 'Healing Word')!;
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [cleric, wounded, bag('mob', FAR)] }));
    r.start();
    r.untilTurn('hero'); // the fighter's Dex puts it ahead of the cleric
    assert.equal(r.at('ally').hp, 4);
    const surgesBefore = r.at('ally').surges;
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: word.id, targetIds: ['ally'] });
    const healed = ev(events, 'Healed');
    assert.equal(healed.targetId, 'ally');
    assert.equal(healed.surgeSpent, true);
    assert.ok(healed.amount >= r.at('ally').surgeValue + 1, `healed ${healed.amount}`);
    assert.equal(r.at('ally').surges, surgesBefore - 1);
    assert.ok(r.at('ally').hp > 4);
  });

  it('is a minor action, twice per encounter, once per round', () => {
    const cleric = heroSetup('leader', 1, { id: 'hero', pos: HERO_CELL });
    const word = cleric.powers.find(p => p.name === 'Healing Word')!;
    assert.equal(word.action, 'minor');
    assert.deepEqual(word.usage, { kind: 'encounter', uses: 2 });
    assert.equal(word.oncePerRound, true);
    assert.equal(word.area.kind, 'closeBurst');
    assert.equal(word.targets.filter, 'allyOrSelf');
    assert.equal(cleric.powers.filter(p => p.name === 'Healing Word').length, 1);
  });

  it('the level-10 Flame Strike halves its damage on a miss', () => {
    const cleric = hero('leader', 10);
    const strike = cleric.powers.find(p => p.name === 'Flame Strike')!;
    const tough = bag('mob', FAR, { defenses: { ac: 40, fort: 40, ref: 40, will: 40 } });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [cleric, tough] }));
    r.start();
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: strike.id, origin: FAR });
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    const half = evs(events, 'DamageApplied').find(d => (d.label ?? '').includes('half damage'));
    assert.ok(half, `no half-damage line: ${evs(events, 'DamageApplied').map(d => d.label).join(', ')}`);
    assert.ok(half.amount > 0, 'half of nothing is nothing');
  });
});

describe('controller — area coverage', () => {
  it('Scorching Burst catches two adjacent monsters with one burst', () => {
    const wizard = hero('controller', 1);
    const burst = wizard.powers.find(p => p.name === 'Scorching Burst')!;
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [wizard, bag('mobA', FAR), bag('mobB', { x: FAR.x, y: FAR.y + 1 })],
    }));
    r.start();
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: burst.id, origin: FAR });
    const resolved = evs(events, 'AttackResolved');
    assert.equal(resolved.length, 2, 'both monsters should be in the burst');
    assert.deepEqual(resolved.map(x => x.targetId).sort(), ['mobA', 'mobB']);
    for (const x of resolved) assert.equal(x.vsDefense, 'ref');
    // Close/area powers share one damage roll across the targets.
    const damage = evs(events, 'DamageApplied').filter(d => d.sourceId === 'hero');
    assert.equal(damage.length, 2);
    assert.equal(damage[0].amount, damage[1].amount);
  });

  it('Thunderwave is a close blast the caller anchors itself', () => {
    const wizard = hero('controller', 1);
    const wave = wizard.powers.find(p => p.name === 'Thunderwave')!;
    assert.equal(wave.area.kind, 'closeBlast');
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [wizard, bag('mob', NEAR)] }));
    r.start();
    // Without an origin a host-controlled blast is refused (only the brain
    // gets an engine-picked anchor).
    const blind = r.check({ type: 'Attack', actorId: 'hero', powerId: wave.id });
    assert.equal(blind.legal, false);
    assert.ok(blind.reasons.some(x => /origin/.test(x)), blind.reasons.join('; '));
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: wave.id, origin: { x: 4, y: 2 } });
    assert.equal(ev(events, 'AttackResolved').targetId, 'mob');
    assert.ok(evs(events, 'ForcedMoved').some(f => f.move === 'push'), 'Thunderwave pushes');
  });
});

// ── parties ───────────────────────────────────────────────────────────────

describe('hero fixtures — parties', () => {
  it('defaultParty fills the roles in order', () => {
    assert.deepEqual(defaultParty(1), ['striker']);
    assert.deepEqual(defaultParty(2), ['defender', 'striker']);
    assert.deepEqual(defaultParty(3), ['defender', 'striker', 'leader']);
    assert.deepEqual(defaultParty(4), ['defender', 'striker', 'leader', 'controller']);
    assert.deepEqual(defaultParty(5), ['defender', 'striker', 'leader', 'controller', 'striker']);
    assert.deepEqual(defaultParty(0), []);
    assert.throws(() => defaultParty(-1));
  });

  it('heroParty builds a whole encounter-ready party', () => {
    const positions = [
      { x: 2, y: 2, elev: 0 }, { x: 3, y: 2, elev: 0 },
      { x: 2, y: 3, elev: 0 }, { x: 3, y: 3, elev: 0 },
    ];
    for (const level of HERO_LEVELS) {
      const party = heroParty(level, defaultParty(4), positions, { controller: 'brain' });
      assert.equal(party.length, 4);
      assert.equal(new Set(party.map(p => p.id)).size, 4, 'ids must be unique');
      for (const p of party) {
        assert.equal(p.controller, 'brain');
        assert.equal(p.level, level);
      }
      const state = createEncounter({
        seed: 3,
        battlefield: arena(14, 14),
        combatants: [...party, bag('mob', FAR)],
        options: { mode: 'delve', exploration: false },
      });
      assert.equal(Object.keys(state.combatants).length, 5);
    }
  });

  it('refuses a party with too few positions', () => {
    assert.throws(() => heroParty(1, defaultParty(4), [{ x: 2, y: 2, elev: 0 }]), /positions/);
  });

  it('a full party runs a round without any command being refused', () => {
    const positions = [
      { x: 2, y: 6, elev: 0 }, { x: 3, y: 6, elev: 0 },
      { x: 2, y: 7, elev: 0 }, { x: 3, y: 7, elev: 0 },
    ];
    const party = heroParty(5, defaultParty(4), positions, { controller: 'host' });
    const r = runner(encounter({
      battlefield: arena(16, 16),
      combatants: [...party, bag('mob', { x: 8, y: 6 })],
    }));
    r.start();
    for (const p of party) {
      r.untilTurn(p.id);
      assert.equal(r.turn(), p.id);
      r.endTurn();
    }
    assert.equal(evs(r.log, 'CommandRejected').length, 0);
  });
});

// ── the printout ──────────────────────────────────────────────────────────

describe('hero fixtures — summary table', () => {
  it('prints the battery calibration table', () => {
    const pad = (v: string | number, n: number): string => String(v).padStart(n);
    const rows: string[] = [
      'archetype    class     lvl    hp  sur    ac  fort   ref  will   atk  avgAtWill',
    ];
    for (const a of HERO_ARCHETYPES) {
      for (const level of HERO_LEVELS) {
        const setup = heroSetup(a, level, { id: 'hero', pos: HERO_CELL });
        const s = heroSummary(setup);
        rows.push(
          `${a.padEnd(12)} ${(setup.className ?? '').padEnd(9)} ${pad(level, 3)} ${pad(s.hp, 5)} ${pad(s.surges, 4)}`
          + ` ${pad(s.ac, 5)} ${pad(s.fort, 5)} ${pad(s.ref, 5)} ${pad(s.will, 5)} ${pad(s.attackBonus, 5)}`
          + ` ${pad(s.avgAtWillDamage, 10)}`,
        );
        for (const v of Object.values(s)) assert.ok(Number.isFinite(v), `${a} L${level}: non-finite summary value`);
      }
    }
    console.log(`\n${rows.join('\n')}\n`);
    assert.equal(rows.length, 1 + HERO_ARCHETYPES.length * HERO_LEVELS.length);
  });
});
