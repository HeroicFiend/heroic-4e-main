/**
 * 0.8.353 (P-PRINT3; seen in P-PRINT2's live Mark of the Vigilante run, rVbW4vGDYo5ojsYDCW32): ONE display
 * name for a condition, wherever the client shows one.
 *
 * Before this, two places printed the engine's own words:
 *  - the initiative list (the encounter doc's `conditions`, written by useEngineMirrors) carried the engine's condition
 *    KINDS for anything that was not a stance — the hero in the stance read
 *    "MARK OF THE VIGILANTE STANCE · CUSTOM · DEFENSEBONUS", and a revenant read "CONSCIOUSDYING";
 *  - the hero panel's chip for the stance's hit trigger read "Effect (Mark of the Vigilante: Mark of the Vigilante)" —
 *    the engine's generic "Effect (<source>)" with a source that names the card twice (card: trigger label).
 *
 * Three readers, one module:
 *  - `conditionIdName(id)`   a table id or an engine kind ("dazed", "consciousDying", "defenseBonus") → its label;
 *                            any other string (an already-readable name) comes back as it is.
 *  - `conditionDisplayName(c, { short })` an engine view condition (kind, label, data) → the words for a chip. `short`
 *                            drops a scope ("against opportunity attacks provoked by moving") for a narrow list.
 *  - `trackerConditionNames(conditions, stanceOwned)` the initiative list's strings: 4e condition ids stay ids (the DM's
 *                            quick toggles and the token badges key on them), everything else is its display name, and a
 *                            stance's own benefits (they last exactly as long as the stance) fold into the stance's chip.
 * Display only: nothing here reaches the engine, a replay, copy-as-text or an export.
 */
import { CONDITION_LABELS } from '@heroic4e/shared/combat/conditions.js';
import { CONDITIONS_4E } from '../data/conditions4e.js';

/** What a view condition carries that the name is read from (ViewCombatant['conditions'][number] fits). */
export interface ConditionLike {
  kind: string;
  label?: string | null;
  data?: { label?: string; text?: string; sourcePower?: string; tableCarry?: string; form?: string } | null;
}

/** "consciousDying" → "Conscious dying"; "second-wind-defense" → "Second wind defense". */
function humanize(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

/** A table condition id or an engine kind → its label. A string that is neither (a name already) is returned as is. */
export function conditionIdName(id: string): string {
  const s = String(id ?? '').trim();
  if (!s) return s;
  const table = (CONDITIONS_4E as Record<string, { label?: string } | undefined>)[s];
  if (table?.label) return table.label;
  const engine = (CONDITION_LABELS as Record<string, string | undefined>)[s];
  if (engine) return engine;
  // An id-shaped string (one word, camelCase or kebab-case): words. Anything with a space is a name already.
  if (/^[a-z][a-zA-Z0-9]*(?:[-_][a-zA-Z0-9]+)*$/.test(s) && /[A-Z_-]/.test(s)) return humanize(s);
  return s;
}

/** "Mark of the Vigilante: Mark of the Vigilante" → "Mark of the Vigilante" (a source that names the card twice). */
export function collapseRepeatedName(s: string): string {
  const m = /^(.+?):\s*(.+)$/.exec(s.trim());
  if (m && m[1].trim().toLowerCase() === m[2].trim().toLowerCase()) return m[1].trim();
  return s.trim();
}

/** The trailing "(…)" of a chip label and what comes before it. */
function splitSource(label: string): { head: string; source: string | null } {
  const s = label.trim();
  if (!s.endsWith(')')) return { head: s, source: null };
  // The "(" that opens the final group, nesting counted ("Effect (Foo (bar))" → head "Effect", source "Foo (bar)").
  let depth = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    if (s[i] === ')') depth++;
    else if (s[i] === '(' && --depth === 0) {
      const head = s.slice(0, i).trim();
      return head ? { head, source: s.slice(i + 1, -1).trim() } : { head: s, source: null };
    }
  }
  return { head: s, source: null };
}

/** The words for one condition chip. */
export function conditionDisplayName(c: ConditionLike, opts: { short?: boolean } = {}): string {
  const kind = String(c.kind ?? '');
  const label = String(c.label ?? '').trim();
  const data = c.data ?? null;
  // A table condition carried into the engine as a NOTED chip: the table's own name.
  if (kind === 'custom' && data?.tableCarry) return conditionIdName(data.tableCarry);
  if (!label) return conditionIdName(kind);
  if (kind === 'stance') {
    // The stance's name comes from its card text ("you assume a stance, the mark of the vigilante") in lower case; the
    // card's own name carries the casing.
    const power = data?.sourcePower?.trim();
    if (power && label.toLowerCase().startsWith(power.toLowerCase())) return power + label.slice(power.length);
    return label[0].toUpperCase() + label.slice(1);
  }
  const { head, source } = splitSource(label);
  const src = source != null ? collapseRepeatedName(source) : null;
  // The engine's generic "Effect (<source>)": the source IS the name.
  if (kind === 'custom' && !data?.label && head === CONDITION_LABELS.custom && src) return src;
  if (src == null) return collapseRepeatedName(label);
  if (opts.short) {
    // "Defense bonus against opportunity attacks provoked by moving (Mark of the Vigilante)" → "Defense bonus (Mark of
    // the Vigilante)": the kind's own label and where it came from.
    const base = (CONDITION_LABELS as Record<string, string | undefined>)[kind];
    if (base && head.startsWith(base) && head !== base) return `${base} (${src})`;
  }
  return `${head} (${src})`;
}

/**
 * The initiative list's strings for one creature (the encounter doc's `conditions`). `stanceOwned(c)` says whether a
 * condition is one of a stance's own benefits (its clock is the stance): those fold into the stance's chip, which names
 * the stance; the hero panel still lists each one.
 */
export function trackerConditionNames<T extends ConditionLike>(conditions: readonly T[], stanceOwned: (c: T) => boolean = () => false): string[] {
  const out: string[] = [];
  const hasStance = conditions.some(c => c.kind === 'stance');
  for (const c of conditions) {
    if (hasStance && c.kind !== 'stance' && stanceOwned(c)) continue;
    // A 4e condition stays its id: the DM's quick toggles, the token badges and the Legend key on it.
    const id = c.kind === 'custom' && c.data?.tableCarry ? c.data.tableCarry : c.kind;
    const name = (CONDITIONS_4E as Record<string, unknown>)[id] ? id : conditionDisplayName(c, { short: true });
    if (!out.includes(name)) out.push(name);
  }
  return out;
}
