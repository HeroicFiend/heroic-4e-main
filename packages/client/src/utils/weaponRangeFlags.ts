/**
 * 0.8.351 (O-WEAPONS — owed since 0.8.348): Crossbow Savant's range on the SHEET. Prod ID_FMP_CLASS_FEATURE_947: "You add
 * 5 squares to the normal range of any crossbow you wield and 10 squares to the long range. Treat a hand crossbow as an
 * off-hand weapon, and treat any crossbow that has the load minor property as having the load free property instead."
 *
 * The delve has applied the range since 0.8.348 (the seat's `applyWeaponFeatureFlags` on the `WeaponInfo`); the sheet's
 * weapon rows printed the crossbow's own "15/30". The sheet now reads the same flags from the build's feature texts (the
 * one reader, combat/weaponFeatureRules.ts `weaponFeatureFlags`) and applies them to the printed range with the same
 * function the seat uses — so the sheet and the delve cannot disagree.
 */
import { splitSentences } from '@heroic4e/shared/combat/compileFeature.js';
import { applyWeaponFeatureFlags, weaponFeatureFlags } from '@heroic4e/shared/combat/weaponFeatureRules.js';
import type { WeaponInfo } from '@heroic4e/shared/combat/types.js';

/** The weapon flags a set of feature texts carries (each sentence read whole, as the delve reads it). */
export function weaponFlagsFromTexts(texts: ReadonlyArray<string | null | undefined>): string[] {
  const out: string[] = [];
  for (const t of texts) {
    for (const s of splitSentences(t ?? '')) {
      for (const f of weaponFeatureFlags(s) ?? []) if (!out.includes(f)) out.push(f);
    }
  }
  return out;
}

/** "15/30" for a weapon of these groups, under the flags ("20/40" under Crossbow Savant). Null/unparsed text is returned
 *  as it came. */
export function rangeWithWeaponFlags(range: string | null, groups: readonly string[], flags: readonly string[]): string | null {
  if (!range || !flags.length) return range;
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(range);
  if (!m) return range;
  const w: WeaponInfo = { name: 'weapon', dieExpr: '1d4', groups: groups.map(g => g.trim().toLowerCase()).filter(Boolean), properties: [], ranged: { normal: parseInt(m[1], 10), long: parseInt(m[2], 10) } };
  const out = applyWeaponFeatureFlags(w, flags);
  return out === w || !out.ranged ? range : `${out.ranged.normal}/${out.ranged.long}`;
}

/**
 * 0.8.353 (O-GEAR2 — the O-WEAPONS leftover "no other sheet view re-reads the range"): a ranged weapon card's range line
 * on every sheet view (the power cards are one composable: Classic, Dense, Responsive, the print pages, the stat block).
 * "Ranged weapon" → "Ranged weapon, range 20/40 (Crossbow Savant)" when a feature or feat the character has changes the
 * main-hand weapon's printed range — the same readers the delve seat and the custom print's weapon rows use
 * (`weaponFeatureFlags` for "You add 5 squares to the normal range of any crossbow you wield …", and a property grant's
 * "its range increases to 20/40 squares" — Halfling Short Bow Hunter). A weapon whose range nothing changes prints as
 * before (the card's own line); so does any line that is not "Ranged weapon".
 */
export function rangeLineWithFeatures(
  rangeLine: string | null | undefined,
  weapon: { name: string; range: string | null; groups: readonly string[] } | null,
  features: ReadonlyArray<{ name: string; text: string | null | undefined }>,
  grants: ReadonlyArray<{ source: string; weapons: string[]; range?: { normal: number; long: number } }> = [],
): string | null {
  if (!rangeLine) return rangeLine ?? null;
  if (!weapon?.range || !/^ranged weapon\b/i.test(rangeLine.trim()) || /\brange \d+\/\d+/i.test(rangeLine)) return rangeLine;
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(weapon.range);
  if (!m) return rangeLine;
  let normal = parseInt(m[1], 10);
  let long = parseInt(m[2], 10);
  const why: string[] = [];
  for (const f of features) {
    const flags = weaponFlagsFromTexts([f.text]);
    if (!flags.length) continue;
    const next = rangeWithWeaponFlags(`${normal}/${long}`, weapon.groups, flags);
    const n = next ? /^(\d+)\/(\d+)$/.exec(next) : null;
    if (n && (parseInt(n[1], 10) !== normal || parseInt(n[2], 10) !== long)) { normal = parseInt(n[1], 10); long = parseInt(n[2], 10); why.push(f.name); }
  }
  const lower = weapon.name.toLowerCase().replace(/\s+/g, '');
  const groups = weapon.groups.map(g => g.trim().toLowerCase());
  for (const g of grants) {
    if (!g.range) continue;
    if (!g.weapons.some(w => groups.includes(w) || lower.includes(w.replace(/\s+/g, '')))) continue;
    if (g.range.normal > normal || g.range.long > long) { normal = Math.max(normal, g.range.normal); long = Math.max(long, g.range.long); why.push(g.source); }
  }
  if (!why.length) return rangeLine;
  return `${rangeLine.trim()}, range ${normal}/${long} (${[...new Set(why)].join(', ')})`;
}
