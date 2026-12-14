/**
 * Proving Grounds — MonsterPower.range → RangeSpec.
 *
 * Monster range strings are short and regular ("Melee 1", "Ranged 10",
 * "Close burst 3", "Close blast 5", "Area burst 1 within 10", "Melee
 * touch", "Ranged sight"). Anything unparseable degrades to Melee 1 with
 * attackType as a hint — a monster should never stand still because its
 * range text was odd (the compendium converter is forgiving the same way).
 */

import type { MonsterPower } from '../monsterTypes.js';
export type RangeKind = 'melee' | 'ranged' | 'closeBurst' | 'closeBlast' | 'areaBurst' | 'personal';

/** Parsed range/area shape of a power's range line. */
export interface RangeSpec {
  kind: RangeKind;
  /** Reach / range / burst-blast size. */
  n: number;
  /** areaBurst only: placement range ("Area burst 1 within 10"). */
  within: number;
}

export function parseRangeSpec(power: Pick<MonsterPower, 'range' | 'attackType'>): RangeSpec {
  const raw = (power.range ?? '').trim().toLowerCase();

  const area = raw.match(/area\s+burst\s+(\d+)(?:\s+within\s+(\d+))?/);
  if (area) return { kind: 'areaBurst', n: parseInt(area[1], 10), within: area[2] ? parseInt(area[2], 10) : 10 };

  const blast = raw.match(/close\s+blast\s+(\d+)/);
  if (blast) return { kind: 'closeBlast', n: parseInt(blast[1], 10), within: 0 };

  const burst = raw.match(/close\s+burst\s+(\d+)/);
  if (burst) return { kind: 'closeBurst', n: parseInt(burst[1], 10), within: 0 };

  const ranged = raw.match(/ranged\s+(\d+)/);
  if (ranged) return { kind: 'ranged', n: parseInt(ranged[1], 10), within: 0 };
  if (/ranged\s+sight/.test(raw)) return { kind: 'ranged', n: 20, within: 0 };

  const melee = raw.match(/melee\s+(\d+)/);
  if (melee) return { kind: 'melee', n: parseInt(melee[1], 10), within: 0 };
  if (/melee\s+touch/.test(raw) || /^melee$/.test(raw)) return { kind: 'melee', n: 1, within: 0 };

  if (/personal/.test(raw)) return { kind: 'personal', n: 0, within: 0 };

  // Fall back on the structured attackType hint.
  switch (power.attackType) {
    case 'ranged': return { kind: 'ranged', n: 10, within: 0 };
    case 'close': return { kind: 'closeBurst', n: 1, within: 0 };
    case 'area': return { kind: 'areaBurst', n: 1, within: 10 };
    default: return { kind: 'melee', n: 1, within: 0 };
  }
}
