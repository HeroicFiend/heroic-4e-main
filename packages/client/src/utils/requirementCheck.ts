/**
 * requirementCheck — best-effort "does the loadout satisfy this power's
 * Requirement line?" (UX audit 2026-08-22: a Fighter with Two-handed
 * Weapon Talent, a longsword + light shield, and Ruinous Assault
 * — "wielding two melee weapons" — sailed through with zero warnings and
 * the mismatch would only surface at the table).
 *
 * Deliberately conservative: we only claim 'unmet' when a pattern we
 * genuinely understand fails against the equipped items. Anything we
 * can't parse returns 'unknown' and renders neutrally — no false alarms.
 */

import { requirementLoadoutVerdict, type RequirementLoadout } from '@heroic4e/shared/combat/requirementLoadout.js';

export interface LoadoutItem {
  name: string;
  equippedSlot?: string;
  weaponGroup?: string;
  weaponProperties?: string;
  handsRequired?: string;
  shieldBonus?: number;
  isDoubleWeapon?: boolean;
}

export type RequirementVerdict = 'met' | 'unmet' | 'unknown';

const RANGED_GROUPS = /bow|crossbow|sling/i;

function isWeapon(i: LoadoutItem): boolean {
  return !!i.weaponGroup;
}
function isMeleeWeapon(i: LoadoutItem): boolean {
  return isWeapon(i) && !RANGED_GROUPS.test(i.weaponGroup!);
}
function isTwoHanded(i: LoadoutItem): boolean {
  return /two/i.test(i.handsRequired ?? '');
}

/** The loadout the engine's predicate is judged against (shared combat/requirementLoadout). */
function toLoadout(items: LoadoutItem[]): RequirementLoadout {
  const hand = (i: LoadoutItem | undefined) => i ? {
    name: i.name,
    groups: (i.weaponGroup ?? '').split(',').map(g => g.trim().toLowerCase()).filter(Boolean),
    twoHanded: isTwoHanded(i),
    double: i.isDoubleWeapon === true,
    shield: (i.shieldBonus ?? 0) > 0 && !i.weaponGroup,
  } : null;
  return {
    main: hand(items.find(i => i.equippedSlot === 'mainHand')),
    off: hand(items.find(i => i.equippedSlot === 'offHand')),
    shield: items.some(i => i.equippedSlot === 'shield' || ((i.shieldBonus ?? 0) > 0 && !i.weaponGroup && !!i.equippedSlot)),
  };
}

export function checkRequirement(text: string | null | undefined, items: LoadoutItem[]): RequirementVerdict {
  if (!text?.trim()) return 'unknown';
  // 0.8.349 (PstQkdRzTJiZsDGhe4fF): the engine's own predicate first — the one the table and the delve
  // enforce — so the sheet's icon and the seat cannot disagree. Twin Strike's "two melee weapons or a ranged weapon"
  // stopped at the first half below and refused a ranger with a bow. The patterns below are kept for the lines the
  // predicate leaves to the player.
  const engine = requirementLoadoutVerdict(text, toLoadout(items));
  if (engine !== 'unknown') return engine;
  const req = text.toLowerCase();
  const mainHand = items.find(i => i.equippedSlot === 'mainHand');
  const offHand = items.find(i => i.equippedSlot === 'offHand');
  const hasShield = items.some(i => i.equippedSlot === 'shield' || (i.shieldBonus ?? 0) > 0);
  const weapons = items.filter(i =>
    isWeapon(i) && (i.equippedSlot === 'mainHand' || i.equippedSlot === 'offHand'));

  // Two melee weapons (Ranger dual-strikes, Ruinous Assault…). A double
  // weapon counts as both ends (4e RAW).
  if (/two melee weapons|melee weapon in each hand|wielding two weapons/.test(req)) {
    const dual = (mainHand && isMeleeWeapon(mainHand) && offHand && isMeleeWeapon(offHand))
      || (mainHand?.isDoubleWeapon === true);
    return dual ? 'met' : 'unmet';
  }

  // Shield requirements (many Fighter/Paladin exploits).
  if (/using a shield|wielding a shield|a shield in|you must have a shield|while carrying a shield/.test(req)) {
    return hasShield ? 'met' : 'unmet';
  }

  // Two-handed weapon.
  if (/two-handed (melee )?weapon/.test(req)) {
    return mainHand && isTwoHanded(mainHand) ? 'met' : 'unmet';
  }

  // Ranged weapon (not "ranged attack" — that's a power type, not gear).
  if (/wielding a ranged weapon|using a ranged weapon|with a ranged weapon/.test(req)) {
    return weapons.some(w => RANGED_GROUPS.test(w.weaponGroup ?? '')) ? 'met' : 'unmet';
  }

  // Free off-hand. S11 (E3, UL3DU2VJ): an Unarmed-group weapon in the off
  // hand (a spiked gauntlet) leaves the hand free — the official Character
  // Builder's reading, matched by the maintainer's decision 3. Same rule as the
  // interpreter's SLOT:off hand check (leavesHandFree).
  if (/free hand|off-hand must be free|nothing in your off/.test(req)) {
    const offHandFree = !offHand || /\bunarmed\b/i.test(offHand.weaponGroup ?? '');
    const free = offHandFree && !hasShield && !(mainHand && isTwoHanded(mainHand));
    return free ? 'met' : 'unmet';
  }

  // Specific weapon-group callouts ("wielding an axe, flail, halberd…" —
  // Fighter weapon-talent powers). Only when the line clearly talks
  // about wielding/using; a group word alone could be flavor text.
  const groupWords = req.match(/\b(axe|flail|hammer|heavy blade|light blade|mace|pick|polearm|spear|staff|bow|crossbow|sling|dagger|quarterstaff)\b/g);
  if (groupWords && /wield|using|armed with|attack with/.test(req)) {
    const hit = weapons.some(w => groupWords.some(g =>
      (w.weaponGroup ?? '').toLowerCase().includes(g) || w.name.toLowerCase().includes(g)));
    return hit ? 'met' : 'unmet';
  }

  return 'unknown';
}
