/**
 * 0.8.351 (lane O-TRAITS — owed from 0.8.348 D-TRAITS: "the sheet prints no reach"). A melee weapon's reach on the sheet:
 * 2 when the weapon carries the Reach property (PHB p.217) or when one of the character's features or feats gives the
 * weapon reach by name or group (the same sentence readers the delve uses — `weaponPropertyGrantSentence`,
 * `oTraitSentence`). The delve seat reads the same two sources (heroSetup `applyWeaponPropertyGrants`), so the sheet's
 * "Melee weapon, reach 2" and the delve's legal distance agree.
 */
import { weaponPropertyGrantSentence, grantMatchesWeapon, grantHandsHold, type WeaponPropertyGrant } from '@heroic4e/shared/combat/traitSentences.js';
import { oTraitSentence } from '@heroic4e/shared/combat/oTraitSentences.js';
import type { WeaponInfo } from '@heroic4e/shared/combat/types.js';

/** What the sheet knows about a held weapon: its name, groups, and Properties (the row's string, or a list). */
export interface ReachWeapon {
  name: string;
  groups?: string[] | null;
  weaponGroup?: string | null;
  properties?: string | string[] | null;
}

export interface WeaponReach {
  reach: number;
  /** "Glaive's Reach property" / "Polearm Reach (feat)". */
  why: string;
  /** True when the weapon's own Properties say Reach (the loadout row already prints it then). */
  fromProperty: boolean;
}

function propertyList(p: ReachWeapon['properties']): string[] {
  if (!p) return [];
  return (Array.isArray(p) ? p : p.split(/\s*,\s*/)).map(x => x.trim().toLowerCase()).filter(Boolean);
}

function groupsOf(w: ReachWeapon): string[] {
  const g = w.groups?.length ? w.groups : (w.weaponGroup ? w.weaponGroup.split(/\s*,\s*/) : []);
  return g.map(x => x.trim().toLowerCase()).filter(Boolean);
}

/** The weapon-property grants a feature's printed text makes (the delve's readers, sentence by sentence). */
export function weaponGrantsFromText(source: string, text: string | null | undefined): WeaponPropertyGrant[] {
  if (!text) return [];
  const out: WeaponPropertyGrant[] = [];
  // No lookbehind: Safari 16.0–16.3 refuses it (decision 18).
  const sentences = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/([.!])\s+(?=[A-Z(])/g, '$1\n').split('\n');
  for (const s of sentences) {
    const a = weaponPropertyGrantSentence(s, source);
    if (a) { out.push(...a.grants); continue; }
    const b = oTraitSentence(s, source, { hasBuilderRules: false, afterGrant: false });
    if (b?.grants?.length) out.push(...b.grants);
  }
  return out;
}

function asInfo(w: ReachWeapon): Pick<WeaponInfo, 'name' | 'groups'> & WeaponInfo {
  return { name: w.name, groups: groupsOf(w), dieExpr: '', properties: propertyList(w.properties), enhancement: 0 } as WeaponInfo;
}

/** The reach a melee weapon attack has with `weapon` in hand (null: the ordinary 1). `offHand` answers a grant gated on
 *  both hands (Bladestorm Technique-style). */
export function weaponReach(weapon: ReachWeapon | null | undefined, grants: readonly WeaponPropertyGrant[] = [], offHand?: ReachWeapon | null): WeaponReach | null {
  if (!weapon) return null;
  if (propertyList(weapon.properties).includes('reach')) return { reach: 2, why: `${weapon.name}'s Reach property`, fromProperty: true };
  const info = asInfo(weapon);
  const hands = { weapon: info, offHand: offHand ? asInfo(offHand) : null };
  const g = grants.find(x => x.property === 'reach' && grantMatchesWeapon(x, info) && grantHandsHold(x, hands));
  return g ? { reach: 2, why: g.source, fromProperty: false } : null;
}

/** "Melee weapon" → "Melee weapon, reach 2" when the weapon in hand reaches; any other range line is returned as it is. */
export function withReach(rangeLine: string | null | undefined, reach: WeaponReach | null): string | null {
  if (!rangeLine) return rangeLine ?? null;
  if (!reach || reach.reach <= 1) return rangeLine;
  if (!/^melee weapon\b/i.test(rangeLine.trim()) || /\breach\b/i.test(rangeLine)) return rangeLine;
  return `${rangeLine.trim()}, reach ${reach.reach}`;
}
