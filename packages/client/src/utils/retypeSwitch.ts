/**
 * 0.8.351 (O-WEAPONS — the gear drawer's damage-type switch): an item whose power switches its damage type (Lightning /
 * Frost Weapon, the elemental ki focuses, Hellfire Staff …) gets a switch on its Gear row in the delve. The switch is the
 * item's own card (the engine's `ViewPower.retype`): pressing it uses the card — a free action for these items — and the
 * table's view says whether it is on. Nothing here decides the rule; it only finds the card for a row.
 */
export interface RetypeSwitch { cardId: string; item: string; to: string[]; on: boolean; /** 0.8.353 (O-GEAR2): while on, the switch's own end (Hellfire Staff: free; Sun Shield: minor) on this effect. */ endAs?: 'free' | 'minor'; effectId?: string }

interface ViewPowerLike { id: string; retype?: { item: string; to: string[]; on: boolean; endAs?: 'free' | 'minor'; effectId?: string } }
interface GearRowLike { name: string; enchantment?: { name?: string } }

/** The switches among the seat's powers (the engine view's `retype`). */
export function retypeSwitches(powers: readonly ViewPowerLike[] | null | undefined): RetypeSwitch[] {
  return (powers ?? []).filter(p => !!p.retype).map(p => ({ cardId: p.id, item: p.retype!.item, to: [...p.retype!.to], on: p.retype!.on,
    ...(p.retype!.on && p.retype!.endAs && p.retype!.effectId ? { endAs: p.retype!.endAs, effectId: p.retype!.effectId } : {}) }));
}

/** The switch that belongs to a Gear row: its item is the row's own name or its enchantment's ("Longsword" carrying
 *  "Lightning Weapon +1"). */
export function switchForRow(row: GearRowLike, switches: readonly RetypeSwitch[]): RetypeSwitch | null {
  const names = [row.name, row.enchantment?.name].filter((n): n is string => !!n).map(n => n.trim().toLowerCase());
  return switches.find(s => names.includes(s.item.trim().toLowerCase())) ?? null;
}

/** 0.8.353 (O-GEAR2): what pressing the switch does — the card (switching on, or off where the card is the off switch), or
 *  the item's own end at its printed price. */
export function switchAction(s: RetypeSwitch): { kind: 'card'; cardId: string } | { kind: 'end'; effectId: string; cost: 'free' | 'minor' } {
  return s.on && s.effectId && s.endAs ? { kind: 'end', effectId: s.effectId, cost: s.endAs } : { kind: 'card', cardId: s.cardId };
}

/** The switch's tooltip. */
export function switchTitle(s: RetypeSwitch): string {
  if (s.on && s.endAs) return `End ${s.item}'s ${s.to.join(' and ')} damage (a ${s.endAs} action)`;
  return s.on ? `Return ${s.item}'s damage to normal (uses its power)` : `Switch ${s.item}'s damage to ${s.to.join(' and ')} (uses its power)`;
}

/** The switch's words: "Fire damage: on" / "Fire damage: off". */
export function switchLabel(s: RetypeSwitch): string {
  const type = s.to.map(t => t[0].toUpperCase() + t.slice(1)).join(' + ');
  return `${type} damage: ${s.on ? 'on' : 'off'}`;
}
