/**
 * 0.8.349 (owed since 0.8.347): homebrew `modify` rules the sheet does NOT apply, as reminder lines.
 *
 * A `modify` row — written in the homebrew rules editor, or carried in from a .part file — changes a field of another
 * element ("Magic Missile's Damage becomes 2d4", "Speed 8", "Special: …"). The builder applies a handful of shapes
 * by itself (below); every other one was silently ignored, so a homebrew author saw the rule saved and nothing on the
 * character. Those now print on the sheet as a line to apply by hand, named by the entry that carries the rule.
 *
 * Only rules the character actually HAS reach here: the input is the interpreter's evaluated `modifications` (level
 * gates and `requires` already settled), narrowed to homebrew sources by the caller.
 */

// 0.8.351 (B-HBW2): the classifier is the registry of modify readers (utils/modifyReaders.ts) — one row per place the
// code reads a rule, pinned by a test that fails when a reader is added without a row.
import { isAppliedModify, type ModifyLike } from './modifyReaders.js';
export { isAppliedModify, type ModifyLike };

export interface ModifyReminder { text: string; source: string }

/**
 * Reminder lines for the homebrew modifications the builder does not apply. `isHomebrewSource` says which source
 * entries are homebrew; `nameOf` turns an id (the source, or a target written as an internal id) into a name.
 */
export function homebrewModifyReminders(
  modifications: Iterable<ModifyLike>,
  isHomebrewSource: (entryId: string) => boolean,
  nameOf: (id: string) => string | null,
): ModifyReminder[] {
  const out: ModifyReminder[] = [];
  const seen = new Set<string>();
  for (const m of modifications) {
    if (!isHomebrewSource(m.sourceEntryId) || isAppliedModify(m)) continue;
    const field = String(m.field ?? '').trim();
    if (!field) continue;
    const rawTarget = String(m.selectTarget ?? m.targetName ?? '').trim();
    const target = !rawTarget || rawTarget === 'this' ? '' : (/^ID_/i.test(rawTarget) ? nameOf(rawTarget) ?? rawTarget : rawTarget);
    const change = m.listAddition ? `add ${String(m.listAddition).trim()}` : String(m.value ?? '').trim() || '(cleared)';
    const text = `${target ? `${target}: ` : ''}${field} → ${change}`;
    const source = nameOf(m.sourceEntryId) ?? 'Homebrew';
    const key = `${source}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text, source });
  }
  return out;
}
