/**
 * Rules battery — Update 1, Session S12 (Phase 12): paragon and epic tiers, the gauntlet's rotation, the
 * leaderboards' legality split.
 *
 *   1. The level bands and the DMG budget table above 10 (budget.ts).
 *   2. The quick kits' XP to level 30 (monsterKits.ts).
 *   3. The hero fixtures at 15 and 25: the numbers, the tier's powers, the epic at-will dice (heroFixtures.ts).
 *   4. The brain squeezes a Large creature through a one-wide exit after a kiting enemy (brain.ts).
 *   5. The gauntlet week: one paragon and one epic week in every four, heroic the rest (runTypes.ts).
 *   6. A run's legality from its clones: every pack list empty and every sheet element official, or homebrew
 *      (runTypes.ts; the server derives it at submit, the seat prints it before Start).
 *
 * Contract: ENGINE-SEMANTICS.md (S12).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, has, mba, monster, pc, runner } from './harness.js';
import {
  LEVEL_BANDS, MAX_DELVE_LEVEL, encounterBudget, levelBand, levelBandLabel, monsterXp, roomShape, roomSlots, slotsXp,
} from '../../src/proving/budget.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import {
  HERO_ARCHETYPES, HERO_LEVELS, HERO_MAX_LEVEL, armorEnhancement, epicAtWillDice, heroSetup, heroSummary, weaponEnhancement,
} from '../../src/proving/heroFixtures.js';
import { nextCommand, runBrainTurn } from '../../src/proving/brain.js';
import { simPlaybookFor } from '../../src/proving/sim.js';
import { mulberry32 } from '../../src/proving/rng.js';
import {
  gauntletLevelFor, gauntletWeekFor, isoWeekId, runLegality, sheetHomebrewIds,
} from '../../src/proving/runTypes.js';
import type { PowerDef } from '../../src/combat/types.js';

const HERO_CELL = { x: 2, y: 2, elev: 0 };

// ── 1. Level bands and the DMG table ──────────────────────────────────────

describe('S12 — the level bands and the DMG budget above 10', () => {
  it('names the band by level: heroic to 10, paragon to 20, epic to 30', () => {
    assert.equal(levelBand(1), 'heroic');
    assert.equal(levelBand(10), 'heroic');
    assert.equal(levelBand(11), 'paragon');
    assert.equal(levelBand(20), 'paragon');
    assert.equal(levelBand(21), 'epic');
    assert.equal(levelBand(30), 'epic');
    assert.equal(levelBandLabel(15), 'Level 15 · Paragon');
    assert.equal(levelBandLabel(25), 'Level 25 · Epic');
    assert.equal(MAX_DELVE_LEVEL, 30);
    assert.deepEqual([LEVEL_BANDS.heroic.min, LEVEL_BANDS.heroic.max, LEVEL_BANDS.paragon.min, LEVEL_BANDS.paragon.max, LEVEL_BANDS.epic.min, LEVEL_BANDS.epic.max], [1, 10, 11, 20, 21, 30]);
  });

  it('a room budget above 10 is the DMG table\'s: a standard monster of the level per player, ×0.75 / ×1 / ×1.25', () => {
    // DMG p.57: L15 standard 1,200 XP; L25 7,000 XP.
    assert.equal(monsterXp(15, 'standard'), 1200);
    assert.equal(monsterXp(25, 'standard'), 7000);
    assert.equal(monsterXp(30, 'minion'), Math.round(19000 / 4));
    assert.deepEqual(encounterBudget(4, 15), { easy: 3600, standard: 4800, hard: 6000 });
    assert.deepEqual(encounterBudget(5, 25), { easy: 26250, standard: 35000, hard: 43750 });
    const finale15 = roomShape({ level: 15, partySize: 4, tier: 'veteran', room: 3 });
    assert.equal(finale15.budget, 6000);
    assert.equal(finale15.band, 'paragon');
    assert.equal(finale15.finale, 'elite');
    const opener25 = roomShape({ level: 25, partySize: 4, tier: 'adventurer', room: 1 });
    assert.equal(opener25.budget, 21000);
    assert.equal(opener25.band, 'epic');
    // The small-party doctrine scales with the same table.
    const solo25 = roomShape({ level: 25, partySize: 1, tier: 'veteran', room: 3 });
    assert.equal(solo25.budget, 7000);
  });

  it('a slot plan at 15 and 25 spends the same doctrine as at 5: inside the caps, on the budget, one level either side', () => {
    for (const level of [15, 25]) {
      for (const [tier, partySize] of [['veteran', 4], ['legend', 1], ['adventurer', 2]] as const) {
        for (const room of [1, 2, 3] as const) {
          const shape = roomShape({ level, partySize, tier, room });
          const slots = roomSlots({ level, partySize, tier, room, rng: mulberry32(level * 7 + room) });
          const nonMinions = slots.filter(s => s.groupRole !== 'minion').reduce((n, s) => n + s.count, 0);
          const minions = slots.filter(s => s.groupRole === 'minion').reduce((n, s) => n + s.count, 0);
          const solo = slots.some(s => s.groupRole === 'solo');
          if (!solo) assert.ok(nonMinions <= shape.nonMinionCap, `${tier} p${partySize} L${level} r${room}: ${nonMinions} non-minions`);
          assert.ok(minions <= shape.minionCap, `${tier} p${partySize} L${level} r${room}: ${minions} minions`);
          for (const s of slots) {
            assert.ok(s.levelMin >= level - 1 && s.levelMax <= level + 1, `${tier} p${partySize} L${level} r${room}: slot ${s.groupRole} ${s.levelMin}–${s.levelMax}`);
          }
          const xp = slotsXp(slots, level);
          assert.ok(xp >= shape.budget * 0.4, `${tier} p${partySize} L${level} r${room}: ${xp} XP of ${shape.budget}`);
        }
      }
    }
  });
});

// ── 2. Quick kits to 30 ───────────────────────────────────────────────────

describe('S12 — the quick kits carry the DMG XP to level 30', () => {
  it('a level-25 standard is 7,000 XP, its minion 1,750, a level-30 solo 95,000', () => {
    const at = (level: number, groupRole: 'standard' | 'minion' | 'elite' | 'solo') =>
      quickMonsterSetup(level, 'brute', groupRole, { id: 'm', pos: { x: 1, y: 1, elev: 0 } }).xp;
    assert.equal(at(25, 'standard'), 7000);
    assert.equal(at(25, 'minion'), 1750);
    assert.equal(at(30, 'solo'), 95000);
    assert.equal(at(21, 'elite'), 6400);
    // The heroic numbers are what they were.
    assert.equal(at(5, 'standard'), 200);
    assert.equal(at(1, 'minion'), 25);
  });
});

// ── 3. The fixtures at 15 and 25 ─────────────────────────────────────────

describe('S12 — the hero fixtures grow to 30', () => {
  it('the sweep now carries 15 and 25 and the range ends at 30', () => {
    assert.deepEqual([...HERO_LEVELS], [1, 3, 5, 7, 10, 15, 25]);
    assert.equal(HERO_MAX_LEVEL, 30);
  });

  it('the paragon and epic numbers: enhancement, expertise, the ability bumps, half level', () => {
    assert.equal(weaponEnhancement(15), 3);
    assert.equal(weaponEnhancement(25), 5);
    assert.equal(weaponEnhancement(30), 6);
    assert.equal(armorEnhancement(15), 3);
    assert.equal(armorEnhancement(25), 5);
    const f15 = heroSetup('defender', 15, { id: 'hero', pos: HERO_CELL });
    const f25 = heroSetup('defender', 25, { id: 'hero', pos: HERO_CELL });
    // Str 18 +1 (4) +1 (8) +1 (11, all) +1 (14) = 22 at 15; +1 (18) +1 (21, all) +1 (24) = 25 at 25.
    assert.equal(f15.abilities.str, 22);
    assert.equal(f25.abilities.str, 25);
    // Every ability took the 11th- and 21st-level point: Cha 8 → 9 → 10.
    assert.equal(f15.abilities.cha, 9);
    assert.equal(f25.abilities.cha, 10);
    // Attack workup: half level + Str + proficiency 3 + enhancement + expertise.
    assert.equal(heroSummary(f15).attackBonus, 7 + 6 + 3 + 3 + 2);
    assert.equal(heroSummary(f25).attackBonus, 12 + 7 + 3 + 5 + 3);
    assert.equal(f25.weapon?.enhancement, 5);
    assert.equal(f25.maxHp, 15 + f25.abilities.con + 6 * 24);
  });

  it('each archetype gains its tier\'s encounter and daily from the compendium cards', () => {
    const names = (a: typeof HERO_ARCHETYPES[number], level: number) => heroSetup(a, level, { id: 'hero', pos: HERO_CELL }).powers.map(p => p.name);
    assert.ok(names('defender', 15).includes('Anvil of Doom') && names('defender', 15).includes('Unerring Blow'));
    assert.ok(!names('defender', 15).includes('Skullcrusher'));
    assert.ok(names('defender', 25).includes('Skullcrusher') && names('defender', 25).includes('Reign of Terror'));
    assert.ok(names('striker', 15).includes('Armor Splinter') && names('striker', 15).includes('Stunning Steel'));
    assert.ok(names('striker', 25).includes('Flickering Blades') && names('striker', 25).includes('Circling Cascade'));
    assert.ok(names('leader', 15).includes('Plague of Doom') && names('leader', 15).includes('Holy Spark'));
    assert.ok(names('leader', 25).includes('Haunting Strike') && names('leader', 25).includes('Sacred Word'));
    assert.ok(names('controller', 15).includes('Thunderlance') && names('controller', 15).includes('Blast of Cold'));
    assert.ok(names('controller', 25).includes('Thunderclap') && names('controller', 25).includes('Necrotic Web'));
    // A level-13 encounter is not on a level-12 sheet.
    assert.ok(!names('controller', 12).includes('Thunderlance'));
    assert.ok(names('controller', 13).includes('Thunderlance'));
  });

  it('at 21 every at-will attack\'s dice double — 1[W] to 2[W], 2d4 to 4d4 — and nothing else does', () => {
    const w20 = heroSetup('controller', 20, { id: 'hero', pos: HERO_CELL });
    const w21 = heroSetup('controller', 21, { id: 'hero', pos: HERO_CELL });
    const spec = (s: typeof w20, name: string) => {
      const p = s.powers.find(x => x.name === name)!;
      const e = p.hit.find(x => x.kind === 'damage')!;
      return e.kind === 'damage' ? e.damage : null;
    };
    assert.equal(spec(w20, 'Magic Missile')?.dice, '2d4');
    assert.equal(spec(w21, 'Magic Missile')?.dice, '4d4');
    assert.equal(spec(w20, 'Melee Basic Attack')?.weaponDice, 1);
    assert.equal(spec(w21, 'Melee Basic Attack')?.weaponDice, 2);
    // An encounter power keeps its dice; the fighter's Cleave splash (a flat number) is untouched.
    const f21 = heroSetup('defender', 21, { id: 'hero', pos: HERO_CELL });
    assert.equal(spec(f21, 'Anvil of Doom')?.weaponDice, 2);
    const cleave = f21.powers.find(p => p.name === 'Cleave')!;
    const splash = cleave.hit.filter(e => e.kind === 'damage')[1];
    assert.ok(splash.kind === 'damage' && splash.damage.flat != null && splash.damage.weaponDice == null);
    // The pass is a pure function of the power list (a level-20 Cleave, still 1[W], as the input).
    const cleave20 = heroSetup('defender', 20, { id: 'hero', pos: HERO_CELL }).powers.find(p => p.name === 'Cleave')!;
    const atWill: PowerDef = { ...cleave20, usage: { kind: 'atWill' } };
    const daily: PowerDef = { ...cleave20, usage: { kind: 'daily' } };
    const [a, d] = epicAtWillDice([atWill, daily], 21);
    assert.equal((a.hit[0] as Extract<PowerDef['hit'][number], { kind: 'damage' }>).damage.weaponDice, 2);
    assert.equal((d.hit[0] as Extract<PowerDef['hit'][number], { kind: 'damage' }>).damage.weaponDice, 1);
    assert.equal(epicAtWillDice([atWill], 20)[0], atWill);
  });
});

// ── 4. The brain squeezes ────────────────────────────────────────────────

describe('S12 — a Large creature squeezes through a one-wide exit after a kiting enemy', () => {
  /** A 6×6 room (x 1–6, y 1–6) whose only exit is a one-wide corridor along y = 3 from x = 7 to 13. */
  function corridorMap() {
    const bf = arena(15, 8);
    for (let x = 7; x <= 13; x++) for (let y = 0; y <= 7; y++) if (y !== 3) bf.blocked.push(`${x},${y}`);
    for (let x = 0; x <= 6; x++) { bf.blocked.push(`${x},0`); bf.blocked.push(`${x},7`); }
    bf.blocked = [...new Set(bf.blocked)];
    return bf;
  }

  function seated() {
    const st = encounter({ battlefield: corridorMap(), combatants: [
      pc('archer', { pos: { x: 11, y: 3, elev: 0 }, initiativeBonus: -5, maxHp: 80 }),
      monster('ogre', { pos: { x: 3, y: 3, elev: 0 }, size: 'large', role: 'brute', initiativeBonus: 10, speed: 6, maxHp: 200, powers: [mba(12, '2d10+6')] }),
    ] });
    const r = runner(st); r.start();
    return r;
  }

  it('the walk stops at the corridor mouth, so the brain proposes a squeeze that the engine accepts', () => {
    // GIVEN — an ogre (2×2) at the corridor's mouth, the archer six squares down it
    const r = seated();
    assert.equal(r.at('ogre').sizeCells, 2);
    r.untilTurn('ogre');
    const walk = nextCommand(r.state, 'ogre', mulberry32(1));
    assert.ok(walk && walk.command.type === 'Move' && walk.command.mode === 'walk', walk?.rationale);
    r.do(walk.command); // to (5,3): the footprint now touches the corridor's mouth and can walk no closer
    // WHEN
    const step = nextCommand(r.state, 'ogre', mulberry32(1));
    // THEN — a squeeze, not a walk, and it goes INTO the corridor
    assert.ok(step, 'the ogre proposed nothing');
    assert.equal(step.command.type, 'Move');
    const cmd = step.command as Extract<typeof step.command, { type: 'Move' }>;
    assert.equal(cmd.mode, 'squeeze', step.rationale);
    assert.ok(cmd.path.some(c => c.x >= 7 && c.y === 3), `path stays in the room: ${cmd.path.map(c => `${c.x},${c.y}`).join('>')}`);
    assert.equal(r.check(cmd).legal, true, r.check(cmd).reasons.join('; '));
    r.do(cmd);
    assert.ok(has(r.at('ogre'), 'squeezing'), 'the ogre is squeezing');
    assert.ok(r.at('ogre').pos.x >= 7, 'the ogre is in the corridor');
  });

  it('over a whole turn the ogre squeezes, and on a later turn reaches and attacks the archer', () => {
    const r = seated();
    let attacked = false;
    for (let i = 0; i < 4 && !attacked; i++) {
      r.untilTurn('ogre');
      const res = runBrainTurn(r.state, 'ogre', r.rng, mulberry32(i + 1), simPlaybookFor);
      r.state = res.state;
      assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal).map(c => [c.command.type, c.reasons])));
      if (res.events.some(e => e.body.type === 'AttackDeclared' && e.body.attackerId === 'ogre')) attacked = true;
      // The archer holds still (its turn is skipped by ending it).
      r.untilTurn('archer');
      r.do({ type: 'EndTurn', actorId: 'archer' });
    }
    assert.ok(attacked, 'the ogre never reached the archer');
  });

  it('a Medium creature never squeezes, and a Large one that CAN walk closer walks', () => {
    const bf = arena(15, 8);
    const st = encounter({ battlefield: bf, combatants: [
      pc('archer', { pos: { x: 12, y: 3, elev: 0 }, initiativeBonus: -5, maxHp: 80 }),
      monster('ogre', { pos: { x: 2, y: 3, elev: 0 }, size: 'large', role: 'brute', initiativeBonus: 10, speed: 6, maxHp: 200, powers: [mba(12, '2d10+6')] }),
    ] });
    const r = runner(st); r.start(); r.untilTurn('ogre');
    const step = nextCommand(r.state, 'ogre', mulberry32(1));
    assert.ok(step && (step.command.type === 'Charge' || (step.command.type === 'Move' && step.command.mode !== 'squeeze')), step?.rationale);
  });
});

// ── 5. The gauntlet's rotation ───────────────────────────────────────────

describe('S12 — the gauntlet week: one paragon and one epic week in every four', () => {
  it('heroic weeks keep the 3 → 5 → 7 rotation; the second week of four is paragon 15, the fourth epic 25', () => {
    // 2026-W36 (the launch week, live as this row is written) stays level 3 — nothing already posted moves.
    assert.deepEqual(gauntletWeekFor('2026-W36'), { level: 3, band: 'heroic' });
    assert.equal(gauntletLevelFor('2026-W36'), 3);
    assert.deepEqual(gauntletWeekFor('2026-W37'), { level: 15, band: 'paragon' });
    assert.deepEqual(gauntletWeekFor('2026-W38'), { level: 7, band: 'heroic' });
    assert.deepEqual(gauntletWeekFor('2026-W39'), { level: 25, band: 'epic' });
    assert.deepEqual(gauntletWeekFor('2026-W40'), { level: 5, band: 'heroic' });
    assert.deepEqual(gauntletWeekFor('2026-W41'), { level: 15, band: 'paragon' });
    assert.deepEqual(gauntletWeekFor('2026-W43'), { level: 25, band: 'epic' });
    // Across a year: two heroic weeks, one paragon and one epic in every four.
    const counts = { heroic: 0, paragon: 0, epic: 0 };
    for (let w = 1; w <= 52; w++) counts[gauntletWeekFor(`2027-W${String(w).padStart(2, '0')}`).band]++;
    assert.deepEqual(counts, { heroic: 26, paragon: 13, epic: 13 });
    // gauntletLevelFor is the same function's level.
    for (let w = 1; w <= 52; w++) { const id = `2027-W${String(w).padStart(2, '0')}`; assert.equal(gauntletLevelFor(id), gauntletWeekFor(id).level); }
  });

  it('a week id round-trips through the ISO week and the rotation reads only its number', () => {
    const w = isoWeekId(new Date(Date.UTC(2026, 8, 6)));
    assert.equal(w, '2026-W36');
    assert.equal(gauntletWeekFor(w).band, 'heroic');
  });
});

// ── 6. Legality from the clones ──────────────────────────────────────────

describe('S12 — a run\'s legality is derived from its clone docs', () => {
  const official = { usedHomebrewPacks: [], payload: { raceInternalId: 'ID_FMP_RACE_1', classInternalId: 'ID_FMP_CLASS_2', selectedFeats: [{ id: 'f1', internalId: 'ID_FMP_FEAT_1' }], selectedPowers: { 'at-will-1': { id: 'p1', internalId: 'ID_FMP_POWER_3' } }, selectedEquipment: [{ id: 'e1', internalId: 'ID_INTERNAL_ITEM_9' }] } };

  it('every clone with no packs and no homebrew element on its sheet → official', () => {
    const v = runLegality([official, official]);
    assert.equal(v.legality, 'official');
    assert.deepEqual(v.reasons, []);
  });

  it('a stamped pack list makes the run homebrew and names the clone and the pack', () => {
    const v = runLegality([official, { name: 'Anka', usedHomebrewPacks: [{ id: 'pk1', name: 'Example Races' }], payload: official.payload }]);
    assert.equal(v.legality, 'homebrew');
    assert.equal(v.reasons.length, 1);
    assert.ok(/Anka/.test(v.reasons[0]) && /Example Races/.test(v.reasons[0]), v.reasons[0]);
  });

  it('a homebrew element on the sheet counts even when the pack list is empty (an older save)', () => {
    const payload = { ...official.payload, selectedFeats: [{ id: 'f1', internalId: 'homebrew:pk9:feat-7' }] };
    assert.deepEqual(sheetHomebrewIds(payload), ['homebrew:pk9:feat-7']);
    const v = runLegality([{ name: 'Borin', usedHomebrewPacks: [], payload }]);
    assert.equal(v.legality, 'homebrew');
    assert.ok(/Borin/.test(v.reasons[0]) && /homebrew:pk9/.test(v.reasons[0]), v.reasons[0]);
  });

  it('the sheet scan reads the race, class, path, destiny, powers, feats, items, enchantments, choices and the snapshot', () => {
    const payload = {
      raceInternalId: 'homebrew:a:race', classInternalId: 'ID_FMP_CLASS_2', paragonPathInternalId: 'homebrew:a:path', epicDestinyInternalId: null,
      selectedPowers: { s1: { id: 'x', internalId: 'homebrew:b:power' }, s2: { id: 'homebrew:b:power2' } },
      selectedFeats: [{ id: 'homebrew:c:feat' }],
      selectedEquipment: [{ id: 'e', internalId: 'ID_ITEM', enchantment: { id: 'homebrew:d:ench' } }],
      resolvedChoices: { 'choice-1': 'homebrew:e:trait', 'choice-2': 'ID_FMP_FEAT_2' },
      homebrewSnapshot: { packs: [{ id: 'f', name: 'Pack F' }], entries: [] },
    };
    assert.deepEqual(sheetHomebrewIds(payload).sort(), ['homebrew:a:path', 'homebrew:a:race', 'homebrew:b:power', 'homebrew:b:power2', 'homebrew:c:feat', 'homebrew:d:ench', 'homebrew:e:trait'].sort());
    // The snapshot alone (no ids left on the sheet) still marks the run.
    const v = runLegality([{ usedHomebrewPacks: [], payload: { homebrewSnapshot: { packs: [{ id: 'f', name: 'Pack F' }] } } }]);
    assert.equal(v.legality, 'homebrew');
    assert.ok(/Pack F/.test(v.reasons[0]), v.reasons[0]);
  });

  it('no clones at all is official by default with a stated reason (nothing to judge)', () => {
    const v = runLegality([]);
    assert.equal(v.legality, 'official');
  });
});
