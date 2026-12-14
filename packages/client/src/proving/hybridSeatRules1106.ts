/**
 * 0.8.353 (B-HYB3 — OWED-0.8.351-after B-HYB2 "Dread Smite twice: the delve does not enforce the hybrid rule beyond
 * offering"). What the prod texts say, applied as written:
 *
 *  - Dread Smite (Hybrid) ID_CDJ_CLASS_FEATURE_HYBRID_DREAD_SMITE (and Holy Smite (Hybrid), the same sentence): "If you
 *    already have dread smite, you gain an additional use of the power if you select it again." The compendium files
 *    the second pick as its own row ("Dread Smite (Second Use)", ID_CDJ_POWER_DREAD_SMITE_II), so the seat had TWO cards
 *    with the same trigger, each offered on the same at-will swing. It is one power with one more use: the second-use
 *    card is folded into the first (encounter uses + 1). The hybrid text names no once-per-turn limit (the full
 *    blackguard's Extra Dread Smite does: "but you can use it only once per turn"), so none is added.
 *  - Creating a Hybrid Character (PHB3 p.135 / RC p.87, prod glossary362): "if you have at least two powers in the same
 *    category (at-will attack, encounter attack, daily attack, or utility), at least one of those powers must come from
 *    each of your hybrid classes." That is a rule about which powers a character HAS, not how often it uses them — the
 *    builder applies it when the powers are picked. The seat plays the build as saved and says so on the Start summary
 *    when a saved hybrid's encounter attack picks break it (an imported or hand-edited save, or one made before the
 *    builder checked it); it does not refuse the seat or a use.
 */
import type { PowerDef } from '@heroic4e/shared/combat/types.js';
import type { SheetLine } from '@heroic4e/shared/combat/compileFeature.js';

const SECOND_USE = /^(.+?)\s*\(Second Use\)$/i;

/** Fold each "<Power> (Second Use)" card into the "<Power>" card the seat also holds. Returns the cards kept. */
export function foldSecondUseCards(powers: PowerDef[], lines: SheetLine[]): PowerDef[] {
  const out: PowerDef[] = [];
  const folded: PowerDef[] = [];
  for (const p of powers) {
    const m = SECOND_USE.exec(p.name.trim());
    if (!m) { out.push(p); continue; }
    const base = powers.find(x => x !== p && x.name.trim().toLowerCase() === m[1].trim().toLowerCase() && x.usage.kind === 'encounter' && !x.usage.pool);
    if (!base || p.usage.kind !== 'encounter') { out.push(p); continue; }
    folded.push(p);
  }
  for (const p of folded) {
    const baseName = SECOND_USE.exec(p.name.trim())![1].trim().toLowerCase();
    const base = out.find(x => x.name.trim().toLowerCase() === baseName && x.usage.kind === 'encounter')!;
    const uses = (base.usage.kind === 'encounter' ? base.usage.uses ?? 1 : 1) + 1;
    base.usage = { ...base.usage, kind: 'encounter', uses };
    lines.push({
      source: p.name, kind: 'power', text: p.name, verdict: 'automated', via: 'override',
      note: `${p.name}: selected again, it is an additional use of ${base.name} ("you gain an additional use of the power if you select it again") — one card, ${uses} uses per encounter`,
    } as SheetLine);
  }
  return out;
}

/** The selected-power records of a save, as the builder writes them (`selectedPowers["Encounter:0"]` …). */
type SelectedRecord = { id?: unknown; internalId?: unknown; name?: unknown; className?: unknown } | null | undefined;

/**
 * The Start summary's word when a hybrid's encounter attack picks break PHB3's hybrid rule (two or more, all from one
 * class), or null. `className` = the character's class line ("Hybrid Blackguard|Warlord"); a pick whose class is
 * unknown is not judged. A "(Second Use)" pick counts as the power it is a use of.
 */
export function hybridEncounterRuleLine(selectedPowers: Record<string, SelectedRecord> | null | undefined, className: string | null | undefined): SheetLine | null {
  if (!/^hybrid\b/i.test(String(className ?? '').trim())) return null;
  const picks = Object.entries(selectedPowers ?? {}).filter(([k, v]) => /^Encounter:/i.test(k) && v && typeof v.name === 'string');
  if (picks.length < 2) return null;
  const classes = picks.map(([, v]) => (typeof v!.className === 'string' ? v!.className.trim().toLowerCase() : ''));
  if (classes.some(c => !c)) return null;
  if (new Set(classes).size > 1) return null;
  const names = picks.map(([, v]) => String(v!.name));
  const text = `Hybrid rule: your ${picks.length} encounter attack powers (${names.join(', ')}) are all ${classes[0]} powers — a hybrid with two or more must have at least one from each class (PHB3 p.135). The delve plays the build as saved; fix it in the builder.`;
  return { source: 'Hybrid rules', kind: 'classFeature', text, verdict: 'noted', via: 'grammar', family: 'build', note: text } as SheetLine;
}
