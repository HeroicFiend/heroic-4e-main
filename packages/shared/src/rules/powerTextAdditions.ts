/**
 * "Add text to power" — a rule that appends one reminder line to a power's
 * card, labelled with the rule's own source.
 *
 * CBLoader spells this as a `modify` on the power, and that is what the visual
 * rules editor writes:
 *
 *   <modify type="Power" name="ID_FMP_POWER_2104" Field="Added Text"
 *           value="You may shift 1 square before the attack." />
 *
 * `name` is the power's CBLoader internal id, a homebrew id
 * (`homebrew:<pack>:<entry>` — the grant-by-name search stores that form), or
 * the power's printed name. All three resolve here, because a homebrew author
 * picking a target from the search gets an id while one hand-writing a .part
 * may well type the name.
 *
 * The line is NOT a mechanic. It is text the card shows under a
 * "<feat name>:" label, exactly like the feat reminders the sheet already
 * draws. In the delve it is handed to the compiler the way the build's other
 * rider fields are, so the grammar compiles it if it can read it and reports
 * it as not automated if it cannot — the honest outcome either way.
 */

import type { RuleNode } from '../types.js';

/** `Field` values that mean "append this text to the power's card".
 *  'Added Text' is what the editor writes; 'Reminder' is accepted because
 *  hand-written .part files use it. Both are matched case-insensitively. */
export const POWER_TEXT_FIELDS: readonly string[] = ['added text', 'reminder'];

/** The canonical `Field` the editor writes. */
export const POWER_TEXT_FIELD = 'Added Text';

export interface PowerTextAddition {
  /** The power this line belongs to, as the rule names it (id or name). */
  target: string;
  /** Lowercased target, for matching. */
  targetKey: string;
  /** The label the card prints before the text — the source entry's name. */
  label: string;
  /** The line itself. */
  text: string;
}

/** Is this node an "add text to power" rule? */
export function isPowerTextAddition(node: RuleNode | null | undefined): boolean {
  if (node?.tag !== 'modify') return false;
  const a = node.attrs ?? {};
  const type = String(a.type ?? a.Type ?? '').trim().toLowerCase();
  if (type && type !== 'power') return false;
  const field = String(a.Field ?? a.field ?? '').trim().toLowerCase();
  if (!POWER_TEXT_FIELDS.includes(field)) return false;
  const value = String(a.value ?? a.Value ?? a['list-addition'] ?? '').trim();
  return !!String(a.name ?? a.Name ?? '').trim() && !!value;
}

/**
 * Collect every "add text to power" line the character's entries carry.
 *
 * `sources` is any list of entries with a display name and rule nodes — the
 * builder's feat/class/race bundles, or the delve's feature sources. The
 * entry's NAME becomes the card label, which is why the source list matters
 * more than where the rules came from.
 */
export function collectPowerTextAdditions(
  sources: ReadonlyArray<{ name?: string | null; rules?: readonly RuleNode[] | null }>,
): PowerTextAddition[] {
  const out: PowerTextAddition[] = [];
  for (const src of sources ?? []) {
    const label = (src?.name ?? '').trim();
    for (const node of src?.rules ?? []) {
      if (!isPowerTextAddition(node)) continue;
      const a = node.attrs ?? {};
      const target = String(a.name ?? a.Name ?? '').trim();
      const text = String(a.value ?? a.Value ?? a['list-addition'] ?? '').trim();
      if (!label || !target || !text) continue;
      out.push({ target, targetKey: target.toLowerCase(), label, text });
    }
  }
  return out;
}

/**
 * The lines that belong to ONE power. A rule matches by internal id, by
 * homebrew id, or by printed name — whichever the author wrote.
 */
export function powerTextAdditionsFor(
  additions: readonly PowerTextAddition[],
  power: { name?: string | null; id?: string | null; internalId?: string | null },
): PowerTextAddition[] {
  const keys = new Set([power.name, power.id, power.internalId]
    .map(k => (k ?? '').trim().toLowerCase()).filter(Boolean));
  if (keys.size === 0) return [];
  return (additions ?? []).filter(a => keys.has(a.targetKey));
}
