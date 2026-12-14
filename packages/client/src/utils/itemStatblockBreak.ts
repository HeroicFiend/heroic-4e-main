/**
 * Item 'Full Text' fields store the whole statblock as ONE run-on string
 * ("…melee weaponCost: 15 gpDamage: 1d8Proficient: +3…" — a user's Drow
 * Long Knife). Give each statblock label its own line; dd renders
 * pre-line, so the breaks show. Conservative: known labels only, plus the
 * weapon/armor category phrase fused to the item name.
 *
 * 0.8.351 (O-OPS-B): moved out of EntryDetailModal.vue, and the two
 * lookbehinds — `(?!^)(?<=[^\n])` before a label, `(?<=\w)` before the
 * category phrase — are tests now: Safari 16.0–16.3 cannot parse a
 * lookbehind, so the modal's whole chunk failed to load there.
 */
import { behind, both, guarded, notAtStart } from '@heroic4e/shared/rules/lookbehindFree.js';

export const STATBLOCK_LABELS = [
  'Cost', 'Damage', 'Proficient', 'Proficiency Bonus', 'Range', 'Weight',
  'Properties', 'Property', 'Group', 'Armor Bonus', 'AC Bonus', 'Check',
  'Check Penalty', 'Speed', 'Special', 'Minimum Enhancement Value',
  'Item Slot', 'Requirement', 'Critical', 'Enhancement', 'Power',
];
/** A known label, not at the start of the text or of a line. */
export const LABEL_BREAK_RE = guarded(new RegExp(`((?:${STATBLOCK_LABELS.join('|')}):\\s)`, 'g'), both(notAtStart, behind(/[^\n]$/, 1)));
/** The category phrase fused to the name before it. */
export const CATEGORY_PHRASE_RE = guarded(/((?:Superior|Simple|Military|Improvised)\s+(?:one|two)-handed\s+(?:melee|ranged)\s+weapon)/g, behind(/\w$/, 1));

export function breakItemStatblock(key: string, value: string): string {
  if (key.trim() !== 'Full Text' || !value) return value;
  return value
    .replace(CATEGORY_PHRASE_RE, '\n$1')
    .replace(LABEL_BREAK_RE, '\n$1');
}
