/**
 * Sub-power enrichment (a user's Monk reports, rounds 2-4, 2026-08-08).
 *
 * CB scatters half a power across separate granted entries under FOUR
 * naming conventions (each era invented its own):
 *   - '<Parent> [Movement Technique]'          (Full Discipline at-wills)
 *   - '<Parent> Attack'                        (Stunning Palm, HotEC-era)
 *   - '<Parent minus last word> Attack'        (Relentless Hound Technique
 *                                               → Relentless Hound Attack)
 *   - '<Parent> Secondary Power'               (Mirrored Pursuit)
 *
 * Candidates come from BOTH the grants graph AND pure name matching —
 * whole import batches (HotEC) are missing their graph edges, and no
 * keyword gate is reliable either (PHB3 stance powers aren't tagged
 * 'Stance'). Each sub folds into the parent's `fields` as one composed
 * line; every card surface renders extra fields generically, so this
 * fixes picker, sheet, VTT, studio, and detail panes at once.
 */
import type { Pool } from 'pg';

interface EnrichableRow {
  id: string;
  name: string;
  keywords: string[] | null;
  fields: Record<string, string> | null;
}

const join = (parts: Array<string | null | undefined>, sep: string) =>
  parts.filter((p): p is string => !!p && p.trim().length > 0).join(sep);

/** Sub-entry names derivable from the parent's FULL name — safe for pure
 *  name matching (unambiguous ownership). */
function exactCandidates(parent: string): string[] {
  return [
    `${parent} [Movement Technique]`,
    `${parent} Attack`,
    `${parent} Secondary Power`,
  ];
}

/** Truncated conventions ('Relentless Hound Technique' → 'Relentless
 *  Hound Attack') — AMBIGUOUS by name alone (another power could own
 *  that sub), so these fold only when a grants edge confirms them. */
function truncatedCandidates(parent: string): string[] {
  const words = parent.split(' ');
  if (words.length <= 2) return [];
  const stem = words.slice(0, -1).join(' ');
  return [`${stem} Attack`, `${stem} Secondary Power`];
}

function composeLine(tf: Record<string, string>): string | null {
  const head = join([
    tf['Action Type'],
    tf['Attack Type'] && tf['Attack Type'] !== 'Personal' ? tf['Attack Type'] : null,
  ], ' · ');
  const body = join([
    tf['Target'] ? `Target: ${tf['Target']}.` : null,
    tf['Attack'] ? `Attack: ${tf['Attack']}.` : null,
    tf['Hit'] ? `Hit: ${tf['Hit']}` : null,
    tf['Miss'] ? `Miss: ${tf['Miss']}` : null,
    tf['Effect'] ? `Effect: ${tf['Effect']}` : null,
  ], ' ');
  if (!body) return null;
  return head ? `${head} — ${body}` : body;
}

/** Mutates each row's `fields`, adding composed sub-power lines.
 *  `includeDailyFormPairs`: fold Daily→Encounter grants (warden forms) too.
 *  On the SHEET those ride companionIds as separate trackable cards, so
 *  folding would double-print — but the builder PICKER has no companion
 *  card at all, leaving nowhere to see the granted attack while choosing
 *  (Reddit). Pass true only from surfaces that don't
 *  render companions separately. */
export async function attachSubPowerFields(
  pool: Pool,
  rows: EnrichableRow[],
  opts?: { includeDailyFormPairs?: boolean },
): Promise<void> {
  if (rows.length === 0) return;
  const byId = new Map(rows.map(r => [r.id, r]));
  const byCandidateName = new Map<string, EnrichableRow[]>();
  for (const r of rows) {
    for (const n of exactCandidates(r.name)) {
      const list = byCandidateName.get(n) ?? [];
      list.push(r);
      byCandidateName.set(n, list);
    }
  }

  // One query per source: grants edges + name-pattern matches.
  const [graphSubs, nameSubs] = await Promise.all([
    pool.query<{ parent: string; name: string; fields: Record<string, string> | null }>(
      `SELECT rel.from_entry_id AS parent, e.name, e.fields
       FROM entry_relationships rel
       JOIN entries e ON e.id = rel.to_entry_id
       WHERE rel.from_entry_id = ANY($1) AND rel.relationship = 'grants'
         AND e.category = 'power'`,
      [[...byId.keys()]],
    ),
    pool.query<{ name: string; fields: Record<string, string> | null; level: number | null }>(
      `SELECT e.name, e.fields, e.level FROM entries e
       WHERE e.category = 'power' AND e.name = ANY($1)`,
      [[...byCandidateName.keys()]],
    ),
  ]);

  // parent id → sub rows (deduped by sub name; graph and name paths agree).
  const attached = new Set<string>(); // `${parentId}|${subName}`
  const fold = (parent: EnrichableRow, subName: string, tf: Record<string, string> | null, edgeConfirmed: boolean) => {
    // Only fold subs whose name matches a known convention for THIS parent
    // (graph edges also grant unrelated powers — companion powers stay
    // separate cards, never folded). Truncated conventions need the edge.
    const allowed = edgeConfirmed
      ? [...exactCandidates(parent.name), ...truncatedCandidates(parent.name)]
      : exactCandidates(parent.name);
    if (!allowed.includes(subName)) return;
    // Daily→Encounter subs ("Form of the Willow Sentinel" → "... Attack")
    // ride companion_ids as their own trackable card —
    // folding them here too would print the attack twice. The picker opts
    // in via includeDailyFormPairs (it renders no companion cards).
    if (!opts?.includeDailyFormPairs
      && (parent.fields?.['Power Usage'] ?? '') === 'Daily'
      && (tf?.['Power Usage'] ?? '') === 'Encounter') return;
    const key = `${parent.id}|${subName}`;
    if (attached.has(key)) return;
    const line = composeLine(tf ?? {});
    if (!line) return;
    attached.add(key);
    const label = /\[Movement Technique\]$/.test(subName)
      ? 'Movement Technique'
      : subName;
    parent.fields = { ...(parent.fields ?? {}), [label]: line };
  };

  for (const sub of graphSubs.rows) {
    const parent = byId.get(sub.parent);
    if (parent) fold(parent, sub.name, sub.fields, true);
  }
  for (const sub of nameSubs.rows) {
    // A name match is only a sub-power when the candidate is a FRAGMENT: every real sub-entry in the
    // compendium (290 pairs surveyed 2026-09-12) has no level of its own, while a standalone power that
    // merely shares the prefix does. "Bloodbath" (Rogue 5) is not the parent of "Bloodbath Attack"
    // (Rogue 19), yet the level-19 card was folded onto the level-5 one (compendium and
    // sheet alike). A grants edge still overrides this — an edge is ownership.
    if (sub.level != null) continue;
    for (const parent of byCandidateName.get(sub.name) ?? []) {
      fold(parent, sub.name, sub.fields, false);
    }
  }
}
