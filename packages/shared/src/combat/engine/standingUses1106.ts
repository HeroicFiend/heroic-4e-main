/**
 * 0.8.353 — lane O-LEADERS2: the per-encounter counts a feature changes, applied once a hero is built (setup.ts). Kept apart
 * from engine/leaderUses1106.ts so setup.ts stays free of runtime imports.
 */
import type { Combatant } from '../types.js';

const CD_POOL = 'channel divinity';

/**
 * The standing per-encounter counts a feature changes, applied once the hero is built (setup.ts):
 *   - `manifestTheDivine` ("You can use each of your Channel Divinity powers once per encounter"): every Channel Divinity card
 *     is its own encounter use; the shared pool is gone.
 *   - `channelDivinityTwice` (Glorious Channeler: "Twice per encounter, you can use a Channel Divinity power, but not the
 *     same power twice"): the pool holds 2; `channelDivinityDistinct` shuts a card once used.
 *   - `healingInfusionTwicePerRound` (Artificer's Belt: "You can use your Healing Infusion class feature twice in the same
 *     round"): the pool's once-per-round limit is lifted.
 *   - `secondWindTwice` (Epic Recovery) is read where second wind is used (`markSecondWindUsed`).
 */
export function applyStandingUses1106(c: Combatant): void {
  const f = c.passives.features;
  if (!f.length) return;
  if (f.includes('manifestTheDivine')) {
    let n = 0;
    for (const inst of c.powers) {
      const u = inst.def.usage;
      if (u.kind !== 'encounter' || u.pool !== CD_POOL) continue;
      inst.def = { ...inst.def, usage: { kind: 'encounter' } };
      n += 1;
    }
    if (n && c.usage.pools) { delete c.usage.pools[CD_POOL]; if (c.usage.poolMax) delete c.usage.poolMax[CD_POOL]; }
  } else if (f.includes('channelDivinityTwice') && c.usage.pools?.[CD_POOL] != null) {
    c.usage.pools[CD_POOL] = Math.max(2, c.usage.pools[CD_POOL]);
    c.usage.poolMax = { ...(c.usage.poolMax ?? {}), [CD_POOL]: Math.max(2, c.usage.poolMax?.[CD_POOL] ?? 0) };
  }
  if (f.includes('healingInfusionTwicePerRound')) {
    for (const inst of c.powers) {
      const u = inst.def.usage;
      if (u.kind === 'encounter' && u.pool && /healing\s*infusion/i.test(u.pool) && inst.def.oncePerRound) inst.def = { ...inst.def, oncePerRound: false };
    }
  }
}
