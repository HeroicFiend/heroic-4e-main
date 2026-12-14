/**
 * 0.8.318 review: a Property sentence whose defense bonus the item's OWN rules already stamp is the stamp's.
 *
 * The builder counts an item's defense rule under its own gates, settled when the sheet is built — Staff of
 * Defense's +1 AC on a Defensive Staff, the Elven Chain Shirt's +1 AC without heavy armor, the Shield of Prator's
 * +1 AC and Reflex with the shield, the Hyrsam Fiddle's shield bonus with the fiddlestick in the other hand — and
 * the seat's defenses ARE that stamp. The same sentences compile in the delve to a defense modifier behind a manual
 * switch ("you have the Staff of Defense class feature", "while using the shield"), so a player who switched one on
 * counted the +1 twice. Here a defense the item's rules stamp with the SAME number comes off such a modifier (a
 * modifier left with none is dropped) and its sentence reads as the builder's, as an unconditional sentence with
 * builder rules already does. A situational rule (a `condition`) is a reminder the stamp never counts, and the
 * item's armor or enhancement bonus is no Property bonus: neither takes a switch away.
 */
import type { RuleNode } from '@heroic4e/shared';
import type { DefenseKey, Modifier, Predicate } from '@heroic4e/shared/combat/types.js';
import type { SheetLine } from '@heroic4e/shared/combat/compileFeature.js';
import { itemRuleStampedDefense } from '@heroic4e/shared/interpreter/equipment-rules.js';

const ALL_DEFENSES: readonly DefenseKey[] = ['ac', 'fort', 'ref', 'will'];

/** Every manual label in a predicate (the switch a modifier offers the seat). */
function manualLabels(p: Predicate | null | undefined, out: string[] = []): string[] {
  if (!p) return out;
  if (p.kind === 'manual') out.push(p.label);
  else if (p.kind === 'and') for (const q of p.all) manualLabels(q, out);
  else if (p.kind === 'or') for (const q of p.any) manualLabels(q, out);
  else if (p.kind === 'not') manualLabels(p.p, out);
  return out;
}

/** The defense bonuses an item's rules stamp at build time, as "defense value" keys ("ac 1"). */
export function stampedDefensesOf(rules: readonly RuleNode[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const n of rules ?? []) {
    const s = itemRuleStampedDefense(n);
    if (s) out.add(`${s.defense} ${s.value}`);
  }
  return out;
}

/**
 * `mods` without the defense bonuses `rules` already stamp, on modifiers behind a manual switch. `lines` (the card's
 * compiled lines) are updated in place: a sentence whose switch is gone reads as the builder's.
 */
export function withoutStampedDefenses(
  mods: readonly Modifier[],
  rules: readonly RuleNode[] | null | undefined,
  lines?: SheetLine[],
  source?: string,
): Modifier[] {
  const stamped = stampedDefensesOf(rules);
  if (stamped.size === 0) return [...mods];
  const out: Modifier[] = [];
  const gone: string[] = [];
  for (const m of mods) {
    const labels = m.applies === 'defense' ? manualLabels(m.predicate) : [];
    if (labels.length === 0) { out.push(m); continue; }
    const had = m.defenses ?? ALL_DEFENSES;
    const left = had.filter(d => !stamped.has(`${d} ${m.value}`));
    if (left.length === had.length) { out.push(m); continue; }
    if (left.length > 0) { out.push({ ...m, defenses: [...left] }); continue; }
    gone.push(...labels);
  }
  if (lines && gone.length) {
    for (const l of lines) {
      if (l.verdict !== 'manual' || (source && l.source !== source)) continue;
      if (!gone.some(label => (l.note ?? '').includes(label))) continue;
      l.verdict = 'automated';
      l.via = 'builder';
      delete l.note;
      delete l.family;
    }
  }
  return out;
}
