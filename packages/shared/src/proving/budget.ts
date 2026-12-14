/**
 * Proving Grounds — room budgets and the small-party doctrine (§3.18 of
 * plans/proving-grounds/ENCOUNTER-ENGINE-PLAN.md).
 *
 * Pure and seeded: the delve builder (client) and the sim battery (node)
 * both call `roomSlots`, so the shapes a tester meets on the live map are
 * the shapes the balance sweep measured. Numbers here are the tuning
 * knobs; tune them against the envelopes in `TARGET_CLEAR_RATES`, never
 * in the callers.
 *
 * Party-honest budgets: partySize is the number of seated PLAYERS. A
 * companion never raises it (DMG2 companions are below PC weight).
 */

export type ProvingTier = 'adventurer' | 'veteran' | 'legend';
export type RoomDifficulty = 'easy' | 'standard' | 'hard';
export type SlotGroupRole = 'minion' | 'standard' | 'elite' | 'solo';

// ── Level bands (Update 1, S12: the tiers above 10) ───────────────────────

/** The three tiers of play (PHB p.28): heroic 1–10, paragon 11–20, epic 21–30. A delve is offered at every
 *  level of all three; the party's level drives the band, the band drives the monster pool it draws from
 *  (`roomSlots` asks for `level - 1 … level + 1`, so a band's edge reaches one level into its neighbour, as
 *  the DMG's encounter tables do). */
export type LevelBand = 'heroic' | 'paragon' | 'epic';

export interface LevelBandInfo {
  id: LevelBand;
  label: string;
  min: number;
  max: number;
}

export const LEVEL_BANDS: Record<LevelBand, LevelBandInfo> = {
  heroic: { id: 'heroic', label: 'Heroic', min: 1, max: 10 },
  paragon: { id: 'paragon', label: 'Paragon', min: 11, max: 20 },
  epic: { id: 'epic', label: 'Epic', min: 21, max: 30 },
};

/** The last level a delve is offered at. */
export const MAX_DELVE_LEVEL = 30;

export function levelBand(level: number): LevelBand {
  const l = Math.round(level);
  return l <= 10 ? 'heroic' : l <= 20 ? 'paragon' : 'epic';
}

/** "Level 15 · Paragon" — the tier picker's band line. */
export function levelBandLabel(level: number): string {
  return `Level ${Math.round(level)} · ${LEVEL_BANDS[levelBand(level)].label}`;
}

export interface TierConfig {
  id: ProvingTier;
  label: string;
  tagline: string;
  /** DMG difficulty band per combat room, in delve order (parties of 3+). */
  roomDifficulties: [RoomDifficulty, RoomDifficulty, RoomDifficulty];
  /** Short rests available across the delve. */
  shortRests: number;
  /** Finale room upgrades toward an elite/solo centerpiece. */
  eliteFinale: boolean;
  /** Forge dressing/loot richness knob. */
  forgeDifficulty: RoomDifficulty;
  /** Rooms whose clear hands every hero a Healing Potion. */
  potionRooms: number[];
}

export const TIERS: Record<ProvingTier, TierConfig> = {
  adventurer: {
    id: 'adventurer',
    label: 'Adventurer',
    // Three rests and three breaks: one after each of the first two rooms, and one more
    // if the delve rolls a side chamber — its clear opens a break like any other, so the
    // third rest is spendable and the line no longer has to promise a break "between
    // rooms" that a player could not find.
    tagline: 'A fair fight, and a rest in every break — after each room, and after a side chamber. Learn the ropes.',
    roomDifficulties: ['easy', 'standard', 'standard'],
    shortRests: 3,
    eliteFinale: false,
    forgeDifficulty: 'easy',
    potionRooms: [1, 2, 3],
  },
  veteran: {
    id: 'veteran',
    label: 'Veteran',
    tagline: 'Standard fare, two rests, a nasty finale. The honest delve.',
    roomDifficulties: ['standard', 'standard', 'hard'],
    shortRests: 2,
    eliteFinale: true,
    forgeDifficulty: 'standard',
    potionRooms: [1, 2],
  },
  legend: {
    id: 'legend',
    label: 'Legend',
    tagline: 'Hard rooms, one rest, a boss at the bottom. Prove the build.',
    roomDifficulties: ['standard', 'hard', 'hard'],
    shortRests: 1,
    eliteFinale: true,
    forgeDifficulty: 'hard',
    potionRooms: [2],
  },
};

export const TIER_ORDER: ProvingTier[] = ['adventurer', 'veteran', 'legend'];

export function tierConfig(tier: string | null | undefined): TierConfig {
  return TIERS[(tier ?? 'veteran') as ProvingTier] ?? TIERS.veteran;
}

/** Clear-rate envelopes the sim battery tunes toward (§3.18). */
export const TARGET_CLEAR_RATES: Record<ProvingTier, { min: number; max: number }> = {
  adventurer: { min: 0.65, max: 0.75 },
  veteran: { min: 0.40, max: 0.50 },
  legend: { min: 0.20, max: 0.30 },
};

// ── Monster XP (DMG p.57) ─────────────────────────────────────────────────

/** XP for a standard monster at each level (same table as the client's
 *  monsterMath.ts; shared never imports client code). */
export const MONSTER_XP_BY_LEVEL: Record<number, number> = {
  1: 100, 2: 125, 3: 150, 4: 175, 5: 200,
  6: 250, 7: 300, 8: 350, 9: 400, 10: 500,
  11: 600, 12: 700, 13: 800, 14: 1000, 15: 1200,
  16: 1400, 17: 1600, 18: 2000, 19: 2400, 20: 2800,
  21: 3200, 22: 4150, 23: 5100, 24: 6050, 25: 7000,
  26: 9000, 27: 11000, 28: 13000, 29: 15000, 30: 19000,
  31: 23000, 32: 27000, 33: 31000, 34: 35000, 35: 41000,
  36: 47000, 37: 53000, 38: 59000, 39: 65000, 40: 71000,
};

export function monsterXp(level: number, groupRole: SlotGroupRole | string): number {
  const base = MONSTER_XP_BY_LEVEL[Math.max(1, Math.min(40, Math.round(level)))] ?? 100;
  switch (groupRole) {
    case 'minion': return Math.round(base / 4);
    case 'elite': return base * 2;
    case 'solo': return base * 5;
    default: return base;
  }
}

/** DMG p.56: standard = one monster per PC at party level; easy 75%, hard 125%. */
export function encounterBudget(partySize: number, level: number): Record<RoomDifficulty, number> {
  const standard = monsterXp(level, 'standard') * Math.max(1, partySize);
  return { easy: Math.round(standard * 0.75), standard, hard: Math.round(standard * 1.25) };
}

// ── The small-party doctrine ──────────────────────────────────────────────

/**
 * Room budget as a multiple of ONE standard monster per seated player,
 * for parties of one or two (published on the doctrine page).
 *
 * Sim-tuned (Session B, 2026-09-02, scripts/balance-sweep.mjs, hero bots
 * on synthetic delves): the plan's draft numbers (veteran 0.75/1.0/1.0,
 * legend 1.0/1.25/1.25) cleared 25% and 0% solo. For a lone hero a room
 * with a standard monster is roughly a coin flip and a minion screen is
 * near-certain, so the tiers are shaped by WHERE the standard appears:
 * adventurer never (minion screens, 84% with bots — the on-ramp should be
 * generous, and new players play like bots), veteran in the finale (47%),
 * legend in rooms 2 and 3 with one rest (19%).
 */
export const SMALL_PARTY_MULTIPLIERS: Record<ProvingTier, [number, number, number]> = {
  adventurer: [0.5, 0.75, 0.75],
  veteran: [0.5, 0.75, 1.0],
  legend: [0.75, 0.75, 1.0],
};

/**
 * The tuning knobs the sim battery turns (scripts/balance-sweep.mjs).
 * `standardFit` / `eliteFit`: a standard (elite) joins a room when its XP
 * is at most budget × fit — how far over budget the floor shape may go.
 * `smallMultipliers`: the small-party room budgets per tier.
 */
export interface DoctrineKnobs {
  standardFit: number;
  eliteFit: number;
  smallMultipliers: Record<ProvingTier, [number, number, number]>;
}

export const DOCTRINE: DoctrineKnobs = {
  standardFit: 1.25,
  eliteFit: 1.25,
  smallMultipliers: SMALL_PARTY_MULTIPLIERS,
};

export interface RoomShape {
  /** Room index 1..3. */
  room: 1 | 2 | 3;
  /** The party's tier of play (S12): the budget is the DMG table's for this level; the band names the pool. */
  band: LevelBand;
  /** XP the slots may spend (the body floor may exceed it on purpose). */
  budget: number;
  /** Max non-minion enemies (standards + elites + solos). */
  nonMinionCap: number;
  /** Max minions (Infinity for parties of 3+). */
  minionCap: number;
  /** Minimum bodies in the room (padded with level minions). */
  bodyFloor: number;
  /** A solo monster may own the finale (never for parties of 1–2). */
  allowSoloMonster: boolean;
  /** The finale centrepiece for this tier × party. */
  finale: 'none' | 'elite';
  /** The room's clear hands every hero a Healing Potion. */
  potion: boolean;
}

/** What a room is allowed to look like — the contract the delve-gen net
 *  asserts and `roomSlots` implements. */
export function roomShape(opts: { level: number; partySize: number; tier: ProvingTier; room: 1 | 2 | 3; knobs?: Partial<DoctrineKnobs> }): RoomShape {
  const { level, tier, room } = opts;
  const knobs = { ...DOCTRINE, ...(opts.knobs ?? {}) };
  const partySize = Math.max(1, Math.floor(opts.partySize));
  const cfg = TIERS[tier] ?? TIERS.veteran;
  const small = partySize <= 2;
  const budget = small
    ? Math.round(monsterXp(level, 'standard') * partySize * (knobs.smallMultipliers[cfg.id] ?? SMALL_PARTY_MULTIPLIERS[cfg.id])[room - 1])
    : encounterBudget(partySize, level)[cfg.roomDifficulties[room - 1]];
  const nonMinionCap = small ? (tier === 'adventurer' && partySize === 1 ? 1 : 2) : 2 + partySize;
  const minionCap = partySize === 1 ? 3 : partySize === 2 ? 4 : Infinity;
  const bodyFloor = partySize === 1 ? 2 : partySize === 2 ? 3 : 4;
  const finale: RoomShape['finale'] = room === 3 && cfg.eliteFinale ? 'elite' : 'none';
  return {
    room, band: levelBand(level), budget, nonMinionCap, minionCap, bodyFloor,
    allowSoloMonster: !small && finale === 'elite',
    finale,
    potion: cfg.potionRooms.includes(room),
  };
}

export interface RoomSlot {
  groupRole: SlotGroupRole;
  levelMin: number;
  levelMax: number;
  count: number;
}

/**
 * Seeded slot plan for one combat room. `rng` is a unit-interval
 * generator (mulberry32); the call order is fixed so a seed reproduces the
 * plan. Non-minion slots are one monster each; minions come singly for
 * parties of 1–2 and in the classic pack of four otherwise.
 */
export function roomSlots(opts: { level: number; partySize: number; tier: ProvingTier; room: 1 | 2 | 3; rng: () => number; knobs?: Partial<DoctrineKnobs> }): RoomSlot[] {
  const { level, rng } = opts;
  const knobs = { ...DOCTRINE, ...(opts.knobs ?? {}) };
  const shape = roomShape(opts);
  const partySize = Math.max(1, Math.floor(opts.partySize));
  const small = partySize <= 2;
  const std = monsterXp(level, 'standard');
  const minionXp = monsterXp(level, 'minion');
  const eliteXp = monsterXp(level, 'elite');
  const soloXp = monsterXp(level, 'solo');
  const slots: RoomSlot[] = [];
  let remaining = shape.budget;
  let nonMinions = 0;
  let minions = 0;
  const push = (groupRole: SlotGroupRole, count: number, levelMin: number, levelMax: number): void => {
    slots.push({ groupRole, levelMin: Math.max(1, levelMin), levelMax: Math.max(1, levelMax), count });
    if (groupRole === 'minion') minions += count; else nonMinions += count;
  };

  // Finale centrepiece. The elite must fit the budget (×1.25): a lone
  // hero's finale is a standard with minions until the budget can carry an
  // elite — the first sim sweep (Session B) put an elite-and-minion finale
  // at 0% clears for every solo archetype.
  if (shape.finale === 'elite') {
    if (shape.allowSoloMonster && soloXp <= shape.budget * 1.25 && rng() < 0.4) {
      push('solo', 1, level, level + 1);
      return slots; // the boss IS the room
    }
    if (eliteXp <= Math.round(shape.budget * knobs.eliteFit)) {
      push('elite', 1, level, level + 1);
      remaining -= eliteXp;
    }
  }

  // Small parties: when the budget carries a standard, buy it first (the
  // doctrine's "one standard plus a minion" floor shape); a smaller budget
  // is a minion screen — half a standard monster is two or three minions.
  if (small && nonMinions === 0 && std <= Math.round(shape.budget * knobs.standardFit)) {
    push('standard', 1, level - 1, level);
    remaining -= std;
  }

  // Fill: standards up to the cap, minions up to theirs.
  const minionPack = small ? 1 : 4;
  let guard = 0;
  while (guard++ < 16) {
    const canStandard = nonMinions < shape.nonMinionCap && std <= remaining;
    const canMinions = minions + minionPack <= shape.minionCap && minionXp * minionPack <= remaining;
    if (!canStandard && !canMinions) break;
    const wantMinions = canMinions && (!canStandard || rng() < (small ? 0.35 : 0.3));
    if (wantMinions) {
      push('minion', minionPack, level, level + 1);
      remaining -= minionXp * minionPack;
    } else {
      push('standard', 1, level - 1, level + 1);
      remaining -= std;
    }
  }
  // Parties of three or more never meet a minions-only room.
  if (nonMinions === 0 && !small) push('standard', 1, level - 1, level);
  if (slots.length === 0) push('minion', Math.min(shape.minionCap, 2), level, level + 1);

  // Body floor: pad thin rooms with level minions (never past the minion cap
  // for small parties; solo bosses keep their arena).
  const bodies = slots.reduce((s, x) => s + x.count, 0);
  if (bodies < shape.bodyFloor && !slots.some(s => s.groupRole === 'solo')) {
    const want = Math.min(shape.bodyFloor - bodies, Math.max(0, shape.minionCap - minions), 3);
    if (want > 0) push('minion', want, level, level + 1);
  }
  return slots;
}

/** Side chamber (optional bonus fight): scales with the party. */
export function sideChamberSlots(opts: { level: number; partySize: number }): RoomSlot[] {
  const partySize = Math.max(1, Math.floor(opts.partySize));
  const minions = partySize === 1 ? 1 : 2;
  return [
    { groupRole: 'standard', levelMin: Math.max(1, opts.level - 1), levelMax: opts.level, count: 1 },
    { groupRole: 'minion', levelMin: opts.level, levelMax: opts.level, count: minions },
  ];
}

// ── Kit eligibility (population gate) ─────────────────────────────────────

/** A statblock-shaped object with power text (the shared Monster type). */
export interface KitLike {
  powers?: Array<{ hitEffect?: string | null; effect?: string | null; missEffect?: string | null; actionType?: string; defense?: string | null; hitDamage?: string | null; attackBonus?: number | null }> | null;
  /** Session F swarm eligibility: the name and keywords the swarm shape is read from. */
  name?: string | null;
  keywords?: string[] | null;
  /** Session E pool hygiene: the numbers the curve gate reads (all optional —
   *  a kit without them is judged on its powers alone). */
  level?: number | null;
  groupRole?: string | null;
  role?: string | null;
  hp?: number | null;
  hpOverride?: number | null;
  ac?: number | null;
  fortitude?: number | null;
  reflex?: number | null;
  will?: number | null;
  acOverride?: number | null;
  fortOverride?: number | null;
  refOverride?: number | null;
  willOverride?: number | null;
}

// ── Pool hygiene: the MM3 curve gate ──────────────────────────────────────
//
// Adventure-book statblocks sometimes carry impossible numbers (the "Weak
// Kruthik Zombies" of Seekers of the Ashen Crown: a level-4 minion stored
// with AC 30, Fort 28, Ref 28 and a +13 claw). A level-3 fighter needed a
// natural 20 to hit it and run 1 of the engine build died to it over fifteen
// rounds. The pool refuses anything that sits further from the MM3 curve than
// a tolerance: AC 14+L, other defenses 12+L, attacks 5+L vs AC / 3+L vs the
// others (±CURVE_TOLERANCE), hit points off by more than half, or no level.
// `scripts/audit-monster-outliers.mjs` lists everything the gate rejects for
// curation.

export const CURVE_TOLERANCE = 4;

export interface CurveCheck { ok: boolean; reasons: string[] }

/** MM3 hit points a standard monster of this role and level carries (Con
 *  taken as 12): brute 10/level, artillery and lurker 6/level, others 8/level. */
export function curveHp(level: number, role: string | null | undefined, groupRole: string | null | undefined): number {
  const r = (role ?? '').toLowerCase();
  const per = r.includes('brute') ? 10 : r.includes('artillery') || r.includes('lurker') ? 6 : 8;
  const standard = per * (level + 1) + 12;
  const g = (groupRole ?? 'standard').toLowerCase();
  if (g === 'minion') return 1;
  if (g === 'elite') return standard * 2;
  if (g === 'solo') return standard * 4;
  return standard;
}

/** Where a statblock sits against the MM3 curve for its level. */
export function curveCheck(m: KitLike): CurveCheck {
  const reasons: string[] = [];
  const L = m.level;
  if (L == null || !Number.isFinite(L) || L < 1) return { ok: false, reasons: ['level missing'] };
  const tol = CURVE_TOLERANCE;
  const ac = m.acOverride ?? m.ac;
  const fort = m.fortOverride ?? m.fortitude;
  const ref = m.refOverride ?? m.reflex;
  const will = m.willOverride ?? m.will;
  if (ac != null && Math.abs(ac - (14 + L)) > tol) reasons.push(`AC ${ac} vs curve ${14 + L}`);
  for (const [label, v] of [['Fort', fort], ['Ref', ref], ['Will', will]] as const) {
    if (v != null && Math.abs(v - (12 + L)) > tol) reasons.push(`${label} ${v} vs curve ${12 + L}`);
  }
  const hp = m.hpOverride ?? m.hp;
  const g = (m.groupRole ?? 'standard').toLowerCase();
  if (hp != null) {
    if (g === 'minion') { if (hp > 5) reasons.push(`minion with ${hp} hp`); }
    else {
      const exp = curveHp(L, m.role, g);
      if (hp < exp / 2 || hp > exp * 2) reasons.push(`${hp} hp vs curve ~${exp}`);
    }
  }
  for (const p of m.powers ?? []) {
    if (p.attackBonus == null || !p.defense) continue;
    const vsAc = /^ac$/i.test(p.defense.trim());
    const exp = (vsAc ? 5 : 3) + L;
    if (Math.abs(p.attackBonus - exp) > tol) reasons.push(`attack +${p.attackBonus} vs ${p.defense} (curve +${exp})`);
  }
  return { ok: reasons.length === 0, reasons };
}

const HARD_CONTROL = /\b(stunned|dominated)\b/i;

/** True when the kit stacks hard control (stun/dominate on at least one
 *  power): ineligible for parties of one or two — a lone hero who cannot
 *  act is a player who isn't playing. */
export function hardControlHeavy(m: KitLike): boolean {
  return (m.powers ?? []).some(p => HARD_CONTROL.test(`${p.hitEffect ?? ''} ${p.effect ?? ''} ${p.missEffect ?? ''}`));
}

/** Can the brain run this kit at all (a standard attack with damage)? */
export function hasRunnableAttack(m: KitLike): boolean {
  return (m.powers ?? []).some(p => p.actionType === 'standard' && !!p.defense && !!p.hitDamage);
}

const SWARM_SHAPE = /\b(swarm|zombies|horde|throng|mob)\b/i;

/** A swarm, or a minion statblock that IS a crowd (the "Weak Kruthik
 *  Zombies" / "Goblin Horde" shape): resist-everything-melee bodies that
 *  turn a solo melee hero's fight into a fifteen-round slog (run 1 of the
 *  engine build wiped on one). Session F: no swarms for parties of one or
 *  two; the plural-named minion groups count as swarms for this gate. */
export function swarmLike(m: KitLike): boolean {
  const keywords = (m.keywords ?? []).map(k => String(k).toLowerCase());
  if (keywords.some(k => /\bswarm\b/.test(k))) return true;
  const minion = /minion/i.test(m.groupRole ?? '');
  return minion && SWARM_SHAPE.test(m.name ?? '');
}

export function kitEligible(m: KitLike, partySize: number): boolean {
  if (!hasRunnableAttack(m)) return false;
  if (!curveCheck(m).ok) return false;
  if (partySize <= 2 && hardControlHeavy(m)) return false;
  if (partySize <= 2 && swarmLike(m)) return false;
  return true;
}

/** Total XP of a slot plan (for the net's budget assertions). */
export function slotsXp(slots: RoomSlot[], level: number): number {
  return slots.reduce((s, x) => s + monsterXp(level, x.groupRole) * x.count, 0);
}
