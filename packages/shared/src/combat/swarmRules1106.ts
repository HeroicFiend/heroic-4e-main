/**
 * 0.8.353 (T-STACK, V7japyTXATsjT8aTcaEB — "I can't click to attack the bat swarm because it's flying on top of
 * downed Battlebrain"): the Swarm keyword, as the cards print it.
 *
 *   "The swarm can occupy the same space as another creature, and an enemy can enter its space, which is difficult
 *    terrain. The swarm cannot be pulled, pushed, or slid by melee or ranged attacks."            (Bat Swarm, Dun211)
 *   "Resist half damage against melee and ranged attacks; Vulnerable 10 against area and close attacks"   (same card)
 *
 * Sharing squares was already the engine's (geometry.ts `sharesSquares`). This module adds:
 *   - the space of an ENEMY swarm is difficult terrain to enter (`swarmSpaceExtraFor`, read by `checkStep`);
 *   - every creature on a square is asked, not the first one found (`occupantsAt`): with a swarm and a hero on one square,
 *     a third creature that is not a swarm met the swarm first, was told "swarms share", and ended its move on the hero;
 *   - the card's own swarm defences (`swarmDefenseFeatures`, compiled by compileMonster from the Resist / Vulnerable lines):
 *     half damage from melee and ranged attacks, a printed number against close and area attacks. A swarm with no card
 *     behind it (a condition, a power's form) keeps the engine's tier values (conditions.ts).
 */
import type { Cell, Combatant, EncounterState } from './types.js';
import { traitActive } from './conditions.js';

const cellsOf = (pos: Cell, size: number): string[] => {
  const out: string[] = [];
  for (let dx = 0; dx < size; dx++) for (let dy = 0; dy < size; dy++) out.push(`${pos.x + dx},${pos.y + dy}`);
  return out;
};

/** Every creature whose space holds `cell` (objects, the dead and the removed are not occupants — `occupiedBy`'s rule;
 *  a dying or prone creature still is). */
export function occupantsAt(state: EncounterState, cell: Cell, except?: string): Combatant[] {
  const out: Combatant[] = [];
  for (const c of Object.values(state.combatants)) {
    if (c.id === except || c.status.dead || c.status.removed || c.kind === 'object') continue;
    if (c.pos.x <= cell.x && cell.x < c.pos.x + c.sizeCells && c.pos.y <= cell.y && cell.y < c.pos.y + c.sizeCells) out.push(c);
  }
  return out;
}

/**
 * "An enemy can enter its space, which is difficult terrain": the squares of every swarm hostile to `mover`, as the extra
 * square each costs to enter (1). Undefined when there is none, so `checkStep` pays nothing extra. A flier pays it too —
 * the swarm is a creature in the air with it, not terrain on the ground (RC p.210 exempts fliers from GROUND terrain only).
 * A creature that ignores difficult terrain ignores it (`entryCost` skips the extra then).
 */
export function swarmSpaceExtraFor(state: EncounterState, mover: Combatant): ((k: string) => number) | undefined {
  let cells: Set<string> | null = null;
  for (const c of Object.values(state.combatants)) {
    if (c.id === mover.id || c.side === mover.side || c.status.dead || c.status.removed || c.kind === 'object') continue;
    if (!traitActive(c, 'swarm')) continue;
    cells ??= new Set<string>();
    for (const k of cellsOf(c.pos, c.sizeCells)) cells.add(k);
  }
  if (!cells) return undefined;
  const set = cells;
  return (k: string) => (set.has(k) ? 1 : 0);
}

/** Two extras for one square: the larger stands (a zone's 2 and a swarm's 1 cost 2, not 3 — difficult terrain once). */
export function combineExtra(a: ((k: string, flying: boolean) => number) | undefined, b: ((k: string) => number) | undefined): ((k: string, flying: boolean) => number) | undefined {
  if (!b) return a;
  if (!a) return (k: string) => b(k);
  return (k: string, flying: boolean) => Math.max(a(k, flying), b(k));
}

// ── The card's own swarm defences ───────────────────────────────────────────

/** The feature flags the defences compile to (Passives.features). `printed` = the card was read: no tier fallback. */
export const SWARM_PRINTED = 'swarmDefense:printed';
export const SWARM_HALF = 'swarmDefense:half';
const SWARM_RESIST = 'swarmDefense:resist:';
const SWARM_VULN = 'swarmDefense:vuln:';

const MELEE_RANGED = /^(?:(?:against|to|from|vs\.?)\s+)?(?:melee and ranged|ranged and melee)(?:\s+attacks?)?$/i;
const CLOSE_AREA = /^(?:(?:against|to|from|vs\.?)\s+)?(?:close and area|area and close)(?:\s+attacks?)?$/i;
const HALF_MELEE_RANGED = /^half(?: damage)?\s+(?:against|to|from|vs\.?)\s+(?:melee and ranged|ranged and melee)(?:\s+attacks?)?$/i;

/**
 * The printed Resist / Vulnerable rows that are a swarm's defences, as feature flags, and the rows left over (which stay
 * typed resistances). The parser keeps "half damage from melee and ranged attacks" as a row of value 0 (compendiumMonster
 * `parseResistList`); the numbered ones arrive as "against area and close attacks" 10, which no damage type ever matched.
 */
export function swarmDefenseFeatures<R extends { type: string; value: number }>(resist: readonly R[], vulnerable: readonly R[]): {
  features: string[]; resist: R[]; vulnerable: R[];
} {
  const features: string[] = [];
  const keptResist: R[] = [];
  for (const r of resist) {
    const t = String(r.type).trim();
    if (HALF_MELEE_RANGED.test(t)) { features.push(SWARM_HALF); continue; }
    if (MELEE_RANGED.test(t) && r.value > 0) { features.push(`${SWARM_RESIST}${r.value}`); continue; }
    keptResist.push(r);
  }
  const keptVuln: R[] = [];
  for (const v of vulnerable) {
    const t = String(v.type).trim();
    if (CLOSE_AREA.test(t) && v.value > 0) { features.push(`${SWARM_VULN}${v.value}`); continue; }
    keptVuln.push(v);
  }
  return { features, resist: keptResist, vulnerable: keptVuln };
}

type AttackKindLike = 'melee' | 'ranged' | 'close' | 'area' | string | null;

/** The card's swarm resistance to this attack (a number), when it prints one. */
export function printedSwarmResist(c: Combatant, attackKind: AttackKindLike): number | null {
  if (attackKind !== 'melee' && attackKind !== 'ranged') return null;
  const f = c.passives.features.find(x => x.startsWith(SWARM_RESIST));
  return f ? Number(f.slice(SWARM_RESIST.length)) || null : null;
}

/** The card's swarm vulnerability to this attack, when it prints one. */
export function printedSwarmVulnerable(c: Combatant, attackKind: AttackKindLike): number | null {
  if (attackKind !== 'close' && attackKind !== 'area') return null;
  const f = c.passives.features.find(x => x.startsWith(SWARM_VULN));
  return f ? Number(f.slice(SWARM_VULN.length)) || null : null;
}

/** "Resist half damage against melee and ranged attacks" — the attack's damage is halved. */
export function swarmHalvesDamage(c: Combatant, attackKind: AttackKindLike): boolean {
  return (attackKind === 'melee' || attackKind === 'ranged') && c.passives.features.includes(SWARM_HALF) && traitActive(c, 'swarm');
}

/** The card was read: the tier fallback stands aside (the card's own lines, or none, are the defences). */
export function swarmDefensePrinted(c: Combatant): boolean {
  return c.passives.features.includes(SWARM_PRINTED);
}
