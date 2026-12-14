/**
 * 0.8.349 (PstQkdRzTJiZsDGhe4fF — Twin Strike shows "requirements not met" with a bow): the sheet's
 * Requirement icon judged by the SAME predicate the engine enforces at the table and in the delve
 * (`requirementPredicate`), read against what the character holds instead of an attack in flight.
 *
 * Twin Strike prints "Requirement: You must be wielding two melee weapons or a ranged weapon." The engine's predicate
 * has read both halves since the seat learned it (melee AND a weapon in each hand, OR a ranged attack); the sheet's
 * own pattern list (client utils/requirementCheck) stopped at "two melee weapons" and called a ranger with a longbow
 * unmet. Now the sheet asks this first and keeps its pattern list only for lines the predicate leaves to the player.
 *
 * Three-valued: 'unknown' wherever the predicate needs a target, the battlefield or the player (a `manual` leaf) —
 * the icon only claims 'unmet' when a part it understands fails.
 */
import { requirementPredicate } from './compilePcPower.js';
import type { Predicate } from './types.js';

export type LoadoutVerdict = 'met' | 'unmet' | 'unknown';

export interface LoadoutHand {
  name?: string | null;
  /** Weapon groups, any case ("Bow", "light blade"). Empty for a shield or a non-weapon. */
  groups: string[];
  twoHanded?: boolean;
  /** 0.8.351 (O-WEAPONS): a versatile weapon, and whether the sheet holds it in two hands (the 1H/2H switch). */
  versatile?: boolean;
  twoHandGrip?: boolean;
  /** A double weapon fills both hands and counts as a weapon in each (AV "Double Weapons"). */
  double?: boolean;
  shield?: boolean;
}

export interface RequirementLoadout {
  main: LoadoutHand | null;
  off: LoadoutHand | null;
  /** A shield worn (the shield slot, or a shield in the off hand). */
  shield: boolean;
}

const RANGED_GROUP = /^(?:bow|crossbow|sling|blowgun)$/;
const isWeapon = (h: LoadoutHand | null): h is LoadoutHand => !!h && !h.shield && h.groups.length > 0;
const isRanged = (h: LoadoutHand | null) => isWeapon(h) && h.groups.some(g => RANGED_GROUP.test(g.trim().toLowerCase()));
const isMelee = (h: LoadoutHand | null) => isWeapon(h) && !isRanged(h);
const inEither = (l: RequirementLoadout, group: string) =>
  [l.main, l.off].some(h => isWeapon(h) && h.groups.some(g => g.trim().toLowerCase() === group));
const unarmedGroup = (h: LoadoutHand) => h.groups.some(g => g.trim().toLowerCase() === 'unarmed') || /\bspiked gauntlet\b/i.test(h.name ?? '');

/** The engine's hand model (combat/modifiers wieldingOf), on a loadout. */
function wielding(l: RequirementLoadout, what: Extract<Predicate, { kind: 'self.wielding' }>['what']): boolean {
  const w = isWeapon(l.main) ? l.main : null;
  const off = l.off;
  const shield = l.shield || !!off?.shield;
  switch (what) {
    case 'twoHanded': return !!w?.twoHanded;
    // 0.8.351 (O-WEAPONS): "in two hands" — a two-handed weapon, or a versatile one in the two-hand grip, nothing else held.
    case 'inTwoHands': return !!w && !w.double && (!!w.twoHanded || (!!w.versatile && !!w.twoHandGrip && !off && !shield));
    case 'versatileTwoHands': return !!w && !!w.versatile && !w.twoHanded && !!w.twoHandGrip && !off && !shield;
    case 'shield': return shield;
    case 'offhand': case 'twoWeapons': return isWeapon(off) || !!w?.double;
    case 'handFree': return !w?.twoHanded && !w?.double && !(isWeapon(off) && !unarmedGroup(off)) && !shield;
    case 'oneHanded': return !!w && !w.twoHanded;
    case 'unarmed': return !w && !isWeapon(off);
    case 'lightBlade': return inEither(l, 'light blade');
    case 'heavyBlade': return inEither(l, 'heavy blade');
    case 'bow': return inEither(l, 'bow');
    case 'crossbow': return inEither(l, 'crossbow');
    case 'sling': return inEither(l, 'sling');
    case 'shuriken': return [l.main, l.off].some(h => isWeapon(h) && (/shuriken/i.test(h.name ?? '') || h.groups.some(g => /shuriken/i.test(g))));
  }
}

function judge(p: Predicate, l: RequirementLoadout): LoadoutVerdict {
  switch (p.kind) {
    case 'or': {
      const vs = p.any.map(x => judge(x, l));
      return vs.includes('met') ? 'met' : vs.every(v => v === 'unmet') ? 'unmet' : 'unknown';
    }
    case 'and': {
      const vs = p.all.map(x => judge(x, l));
      return vs.includes('unmet') ? 'unmet' : vs.every(v => v === 'met') ? 'met' : 'unknown';
    }
    case 'not': {
      const v = judge(p.p, l);
      return v === 'met' ? 'unmet' : v === 'unmet' ? 'met' : 'unknown';
    }
    case 'self.wielding': return wielding(l, p.what) ? 'met' : 'unmet';
    // A weapon power's melee or ranged branch is open when a weapon of that kind is in hand; close and area say
    // nothing about the gear.
    case 'attackType': {
      const kinds = p.any.map(k => String(k).toLowerCase());
      if (kinds.some(k => k === 'melee') && (isMelee(l.main) || isMelee(l.off))) return 'met';
      if (kinds.some(k => k === 'ranged') && (isRanged(l.main) || isRanged(l.off))) return 'met';
      return kinds.every(k => k === 'melee' || k === 'ranged') ? 'unmet' : 'unknown';
    }
    default: return 'unknown';
  }
}

/** Does what the character holds satisfy this Requirement line, as the engine reads it? */
export function requirementLoadoutVerdict(text: string | null | undefined, loadout: RequirementLoadout): LoadoutVerdict {
  const p = requirementPredicate(text);
  if (!p) return 'unknown';
  return judge(p, loadout);
}
