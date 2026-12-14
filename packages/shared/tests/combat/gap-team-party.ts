/**
 * pass69 gap hunt — the party under test.
 *
 * `fixtures/gap-team-party.json` is written by `rules-compiler/pass69-party-fixture.mjs`,
 * which runs the real path for four level-1 heroes: builder-v3 restore ->
 * serializePayload -> reopen -> deriveCharacterSnapshot -> loadHeroSources ->
 * buildHeroSetup. Nothing here hand-writes a power: every `PowerDef` below came
 * out of the compiler from a retained compendium row.
 *
 * The party is the classic four roles at level 1:
 *   fighter  (defender)  Cleave, Reaping Strike, Covering Attack, Combat Challenge
 *   cleric   (leader)    Astral Seal, Blessing of Battle, Divine Glow, Healing Word
 *   rogue    (striker)   Sly Flourish, Deft Strike, Sneak Attack, First Strike
 *   wizard   (controller) Arc Lightning, Cloud of Daggers, Burning Hands, Flaming Sphere
 */
import { readFileSync } from 'node:fs';
import type { MonsterSetup, PcSetup, PowerDef } from '../../src/combat/index.js';
import { monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { monster, monsterAttack, power } from './harness.js';

interface PartyFixture {
  generator: string;
  snapshot: string;
  heroes: Array<{
    seatId: string; fixtureId: string; family: string; className: string;
    setup: PcSetup;
    sheetPowerNames: string[];
    powerIndex: Array<{ id: string; name: string; action: string; usage: { kind: string }; kind: string; basic: string | null }>;
    features: Array<{ id: string; name: string }>;
    notAutomated: string[];
    warnings: string[];
  }>;
}

export const PARTY: PartyFixture = JSON.parse(
  readFileSync(new URL('./fixtures/gap-team-party.json', import.meta.url), 'utf8'),
) as PartyFixture;

export type SeatId = 'fighter' | 'cleric' | 'rogue' | 'wizard';

/** The compiled setup for one seat, deep-cloned, with overrides applied. */
export function hero(seat: SeatId, over: Partial<PcSetup> = {}): PcSetup {
  const row = PARTY.heroes.find(h => h.seatId === seat);
  if (!row) throw new Error(`[gap-team] no fixture seat ${seat}`);
  return { ...structuredClone(row.setup), ...structuredClone(over) } as PcSetup;
}

/** A compiled power off a seat's card, by printed name (throws if absent). */
export function heroPower(seat: SeatId, name: string): PowerDef {
  const row = PARTY.heroes.find(h => h.seatId === seat);
  if (!row) throw new Error(`[gap-team] no fixture seat ${seat}`);
  const p = row.setup.powers.find(x => x.name === name);
  if (!p) throw new Error(`[gap-team] ${seat} has no power "${name}"; has: ${row.setup.powers.map(x => x.name).join(', ')}`);
  return structuredClone(p) as PowerDef;
}

/** The power id on the seat's card (what a `Command` carries). */
export function pid(seat: SeatId, name: string): string {
  return heroPower(seat, name).id;
}

// ── Monsters ─────────────────────────────────────────────────────────────
//
// Two sources, both the ones the product uses:
//   * `quickMonsterSetup` — the delve generator's own offline kit (the path
//     `buildSyntheticDelve` and `net-delve-gen.mjs` take when the compendium
//     fetcher returns null). The fuzz uses it through `buildSyntheticDelve`.
//   * `compileMonster` on a retained compendium statblock — the Gnome
//     Arcanist HTML fixture already in this battery, for the real aura probe.
// Scripted Part A probes need an exactly-known power line (a monster with a
// ranged attack ONLY, a Large footprint, a damaging aura), so those are built
// on the battery's own `monster()`/`monsterAttack()` builders and each one
// says which printed rule the numbers stand in for.

/** Level-1 soldier from the delve generator's own kit (no hand-written stats). */
export function foeSoldier(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  const base = quickMonsterSetup(1, 'soldier', 'standard', {
    id, name: over.name ?? 'Soldier L1', pos: over.pos ?? { x: 3, y: 2, elev: 0 }, controller: 'brain',
  });
  return { ...base, ...over } as MonsterSetup;
}

/** Level-1 brute from the generator's kit. */
export function foeBrute(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  const base = quickMonsterSetup(1, 'brute', 'standard', {
    id, name: over.name ?? 'Brute L1', pos: over.pos ?? { x: 3, y: 2, elev: 0 }, controller: 'brain',
  });
  return { ...base, ...over } as MonsterSetup;
}

/** A monster whose ONLY attack is a melee basic — the mark-punishment probes
 *  need to know exactly what it can do. */
export function foeMelee(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  return monster(id, {
    name: over.name ?? 'Marked Foe', level: 1, role: 'soldier', groupRole: 'standard',
    maxHp: 32, speed: 6, initiativeBonus: 0,
    defenses: { ac: 16, fort: 14, ref: 13, will: 12 },
    powers: [monsterAttack('Spear', 6, 'ac', '1d8+2', { basic: 'melee' })],
    ...over,
  });
}

/** A monster whose only attack is RANGED — "a ranged attack while adjacent
 *  provokes" (RC p.246) needs a foe that cannot answer in melee. */
export function foeArcher(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  return monster(id, {
    name: over.name ?? 'Sharpshooter', level: 1, role: 'artillery', groupRole: 'standard',
    maxHp: 24, speed: 6, initiativeBonus: 0,
    defenses: { ac: 15, fort: 12, ref: 15, will: 12 },
    powers: [bolt(6)],
    ...over,
  });
}

/** Large brute — flanking must work across a 2x2 footprint (RC p.221). */
export function foeLarge(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  return monster(id, {
    name: over.name ?? 'Ogre Savage', level: 2, role: 'brute', groupRole: 'standard',
    size: 'large', maxHp: 60, speed: 8, initiativeBonus: 0,
    defenses: { ac: 15, fort: 16, ref: 12, will: 12 },
    powers: [monsterAttack('Greatclub', 6, 'ac', '2d4+5', { basic: 'melee', area: { kind: 'melee', reach: 2 } })],
    ...over,
  });
}

/** A damaging enemy aura in the shape `compileMonster` emits for
 *  "Aura 1; any enemy that starts its turn in the aura takes 5 fire damage".
 *  No retained level 1-3 row in this repo carries a damaging aura, so the
 *  numbers are a stand-in; the SHAPE is the compiler's (`AuraDef`). */
export function foeAura(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  return monster(id, {
    name: over.name ?? 'Fire Harrier', level: 2, role: 'controller', groupRole: 'standard',
    maxHp: 36, speed: 6, initiativeBonus: 0,
    defenses: { ac: 16, fort: 13, ref: 15, will: 14 },
    powers: [monsterAttack('Claw', 7, 'ac', '1d6+3', { basic: 'melee' })],
    passives: {
      auras: [{
        id: 'aura-bloodfire', label: 'Bloodfire', radius: 1,
        effects: { onStartTurn: [{ kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true } }], filter: 'enemy' },
      }],
      resist: [], vulnerable: [], immune: [], traits: [], triggers: [], features: [],
    },
    ...over,
  } as Partial<MonsterSetup>);
}

/** The retained Gnome Arcanist statblock (level 3 controller) compiled by the
 *  real `compileMonster`: "Aura of Illusion (Illusion) aura 5; the gnome
 *  arcanist and all allies in the aura gain concealment." An ALLY-filtered
 *  aura — the negative control for "not the monster's allies unless printed". */
export function gnomeArcanist(id: string, pos: { x: number; y: number; elev?: number }): MonsterSetup {
  const html = readFileSync(new URL('./fixtures/gnome-arcanist.html', import.meta.url), 'utf8');
  const m = parseCompendiumMonster({ id: 'gnome-arcanist', name: 'gnome-arcanist', level: null, fields: {}, description: html } as never);
  return monsterSetupFrom(m, { id, pos: { elev: 0, ...pos }, alerted: true });
}

/** A dummy the heroes can beat on without the fight ending. */
export function dummy(id: string, over: Partial<MonsterSetup> = {}): MonsterSetup {
  return monster(id, {
    name: over.name ?? 'Practice Dummy', level: 1, maxHp: 500, initiativeBonus: -20,
    defenses: { ac: 10, fort: 10, ref: 10, will: 10 },
    powers: [],
    ...over,
  });
}

/** A ranged-only monster attack (for "ranged attack while adjacent provokes"). */
export function bolt(bonus = 6): PowerDef {
  return power({
    name: 'Bolt', keywords: [], basic: 'ranged',
    area: { kind: 'ranged', range: 10, long: 20 },
    targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus, kind: 'ranged' },
    hit: [{ kind: 'damage', damage: { dice: '1d6+3', type: [] } }],
  });
}
