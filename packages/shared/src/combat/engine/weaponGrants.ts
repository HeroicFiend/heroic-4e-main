/**
 * 0.8.353 (O-GEAR2 — the O-TRAITS leftover): the feature grants that give a wielded weapon a property, read again on
 * every hands change.
 *
 * Bladestorm Technique (Dragon 378): "While wielding a rapier and an off-hand light blade, you gain a +1 bonus to attack
 * rolls and damage rolls with your rapier, and any rapier you use gains the high crit property." The +1/+1 were always
 * standing modifiers gated on the hands at each attack; the high crit is a property STAMPED on the weapon
 * (traitSentences.ts `applyWeaponPropertyGrants`), and 0.8.351 stamped it only where the hero setup is built — at Start
 * and on the drawer's gear change, which rebuilds the setup. A swap that reached the engine any other way (a SwapWeapon
 * whose weapons were not stamped by a fresh setup, or a swap the engine itself narrowed — `handsAfterSwap` putting the
 * off hand away beside a two-handed weapon) kept whatever the weapons arrived with: the rapier kept its high crit after
 * the dagger was put away, or never got it.
 *
 * Now the setup hands its grants to the engine (`PcSetup.weaponGrants` → `Combatant.weaponGrants`) and SwapWeapon's
 * tail (`afterHandsChange`) calls `restampWeaponGrants`: every held weapon is put back as it was before any hands-gated
 * grant (`WeaponInfo.handsGrantBase`), then every grant is applied again against what the two hands hold now. An
 * ungated grant ("When you use a short bow, it gains the brutal 2 property") applies to the weapon it names as before —
 * idempotent on a weapon already stamped, and it now also reaches a weapon that arrived unstamped.
 *
 * A combatant without `weaponGrants` (every earlier setup) is never touched; a hands change that changes nothing leaves
 * the very same objects in the hands (no event, no note).
 */
import type { Ctx } from './ctx.js';
import type { Combatant, WeaponInfo } from '../types.js';
import { applyWeaponPropertyGrants } from '../traitSentences.js';

/** The weapon as it was before any hands-gated grant (a fresh copy; the input is never mutated). */
export function withoutHandsGrants(w: WeaponInfo | null): WeaponInfo | null {
  if (!w) return null;
  const { handsGrantBase: b, ...rest } = w;
  const out: WeaponInfo = { ...rest, properties: [...(b?.properties ?? w.properties)] };
  if (!b) return out;
  const put = <K extends 'highCrit' | 'brutal' | 'reach' | 'defensive' | 'versatile'>(k: K, v: WeaponInfo[K] | null): void => {
    if (v == null) delete out[k]; else out[k] = v;
  };
  put('highCrit', b.highCrit);
  put('brutal', b.brutal);
  put('reach', b.reach);
  put('defensive', b.defensive);
  put('versatile', b.versatile);
  if (b.ranged) out.ranged = { ...b.ranged };
  else if ('ranged' in out) out.ranged = null;
  return out;
}

const gatedProps = (w: WeaponInfo | null): string => JSON.stringify(w ? [!!w.highCrit, w.brutal ?? 0, w.reach ?? 1, !!w.defensive, !!w.versatile, w.ranged ?? null] : null);

/**
 * Read the creature's weapon grants again against its hands now. Returns the sources whose grant changed what a hand
 * holds (for the log line); empty when nothing changed (the hands keep their very objects).
 */
export function restampWeaponGrants(ctx: Ctx | null, c: Combatant): string[] {
  const grants = c.weaponGrants;
  if (!grants?.length) return [];
  const main0 = c.weapon && !c.weapon.shield ? c.weapon : null;
  const off0 = c.offHand && !c.offHand.shield ? c.offHand : null;
  if (!main0 && !off0) return [];
  const main = withoutHandsGrants(main0);
  const off = withoutHandsGrants(off0);
  const hands = { weapon: main, offHand: off };
  applyWeaponPropertyGrants(main, grants, hands);
  applyWeaponPropertyGrants(off, grants, hands);
  const changed: string[] = [];
  const swapIn = (before: WeaponInfo | null, after: WeaponInfo | null, slot: 'weapon' | 'offHand'): void => {
    if (!before || !after) return;
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    if (gatedProps(before) !== gatedProps(after)) {
      const lost = before.highCrit && !after.highCrit ? 'loses high crit' : !before.highCrit && after.highCrit ? 'has high crit' : 'is read again';
      changed.push(`${after.name} ${lost}`);
    }
    // The implement may be the very object in the hand (a staff wielded as weapon and implement): it follows.
    if (c.implement === before) c.implement = after;
    c[slot] = after;
  };
  swapIn(main0, main, 'weapon');
  swapIn(off0, off, 'offHand');
  if (changed.length && ctx) {
    const sources = [...new Set(grants.filter(g => g.whileWielding).map(g => g.source))];
    ctx.note(`${c.name}'s hands changed: ${changed.join('; ')}${sources.length ? ` (${sources.join(', ')})` : ''}`, 'info');
  }
  return changed;
}
