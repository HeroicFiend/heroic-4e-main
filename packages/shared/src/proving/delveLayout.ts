/**
 * Proving Grounds — the delve's layout from its seed, shared (Update 1, S10 D8 / Session H).
 *
 * The client's `buildDelve` rolls the theme, generates the plan and budgets the rooms from the run's seed;
 * the server regenerates the same plan and slot plan at submit to check that the record's rooms and garrisons
 * are the seed's own (`provenance.ts`). Everything here is pure and seeded; nothing reads a database.
 */

import { mulberry32, seedFrom } from './rng.js';
import { generateDungeon, type DungeonPlan, type DungeonSetting, type DungeonStyle } from './dungeonGen.js';
import { roomSlots, type ProvingTier, type RoomSlot } from './budget.js';

/** Theme/style pairings a delve may roll — all verified theme ids. */
export const DELVE_THEMES: Array<{ themeId: string; style: DungeonStyle }> = [
  { themeId: 'crypt', style: 'built' },
  { themeId: 'keep', style: 'built' },
  { themeId: 'sewer', style: 'built' },
  { themeId: 'cave', style: 'cavern' },
];

export function pickDelveTheme(seed: number): { themeId: string; style: DungeonStyle } {
  const pickRng = mulberry32(seedFrom(seed, 'theme'));
  return DELVE_THEMES[Math.floor(pickRng() * DELVE_THEMES.length)];
}

/**
 * The plan a delve is built on (medium, the seed's theme, a door at every crossing).
 *
 * 0.8.314: `genVersion` is the RUN's generator version, because from v10 the room floor itself depends on it —
 * v10 lays bigger rooms on a bigger grid (cramped for a ranged character). Every caller
 * that means "a run's layout" has to pass the run's own version, and `populationProvenance` does, so a v7–v9
 * record still verifies against the layout its seed laid. The default is the pre-v10 shape, which is what the
 * Map Editor's forge and the pinned layout tests want.
 */
export function delvePlan(seed: number, genVersion = 9): DungeonPlan {
  // 0.8.317 (v11): the layout is the SETTING's — cave, small building or manor — read off the seed's theme.
  // 0.8.348 (v12): the same settings, every door across its passage and as wide as it (`layoutRev` 12).
  // 0.8.351 (v13, lane O-GEN): v12 plus a small building's shared-mouth doors (`layoutRev` 13).
  // 0.8.353 (v14, lane O-GEN2): v13 with a small building's hallways carved a square of rock clear of every room they
  // pass (`layoutRev` 14).
  // 0.8.353 (v15, lane O-FLOW-UX2): v14's plan; the ledge room is a room FEATURE laid by the client's build
  // (ledgeRoom1106.ts), not a layout change.
  if (genVersion >= 14) return generateDungeon({ seed, size: 'medium', setting: delveSettingFor(seed), layoutRev: 14 });
  if (genVersion >= 13) return generateDungeon({ seed, size: 'medium', setting: delveSettingFor(seed), layoutRev: 13 });
  if (genVersion >= 12) return generateDungeon({ seed, size: 'medium', setting: delveSettingFor(seed), layoutRev: 12 });
  if (genVersion >= 11) return generateDungeon({ seed, size: 'medium', setting: delveSettingFor(seed) });
  return generateDungeon({
    seed, size: 'medium', style: pickDelveTheme(seed).style, allDoors: true,
    ...(genVersion >= 10 ? { roomScale: 'wide' as const } : {}),
  });
}

/**
 * 0.8.317 (delve generator v11): what kind of place the seed's delve is, from what the delve already knows — its
 * theme. A cave theme is a CAVE. A keep is a MANOR most of the time (dressed stone halls, the lord's war table) and
 * a small building otherwise; a crypt is a small BUILDING most of the time and, now and then, a noble house's
 * grand vault laid out like a manor; a sewer is a small building (brick tunnels, single doors). Its own stream off
 * the seed, so the theme roll and every other roll are untouched. Generator versions before 11 have no setting.
 */
export function delveSettingFor(seed: number): DungeonSetting {
  const { themeId } = pickDelveTheme(seed);
  if (themeId === 'cave') return 'cave';
  const roll = mulberry32(seedFrom(seed, 'setting'))();
  if (themeId === 'keep') return roll < 0.75 ? 'manor' : 'building';
  if (themeId === 'crypt') return roll < 0.25 ? 'manor' : 'building';
  return 'building';
}

/** The three combat rooms' slot plans in delve order, from the same seeded generator `buildDelve` uses
 *  (the rng is consumed room 1 → 2 → 3, so the order is part of the contract). */
export function delveSlotPlans(opts: { seed: number; level: number; partySize: number; tier: ProvingTier; twist?: string | null }): RoomSlot[][] {
  const slotRng = mulberry32(seedFrom(opts.seed, 'slots', opts.tier, opts.partySize, opts.level));
  const out: RoomSlot[][] = [];
  for (let i = 0; i < 3; i++) {
    const slots = roomSlots({ level: opts.level, partySize: opts.partySize, tier: opts.tier, room: (i + 1) as 1 | 2 | 3, rng: slotRng });
    if (opts.twist === 'teeming') slots.push({ groupRole: 'minion', levelMin: opts.level, levelMax: opts.level + 1, count: 2 });
    out.push(slots);
  }
  return out;
}
