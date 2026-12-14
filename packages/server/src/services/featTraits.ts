/**
 * Proficiency-feat enrichment (2026-08-08): "include equipment
 * traits in the Proficiency feats … not having to look up what option
 * the feat is opening up."
 *
 * 'Weapon Proficiency (Bastard sword)' and 'Superior Implement Training
 * (Lancing dagger)' feats gain an 'Unlocks' line with the item's actual
 * stats — INCLUDING the item's own source book, which also answers the
 * source-accuracy report: the synthesized per-item feats all carry the
 * base feat's book (PHB3), while the item may hail from Dragon 385/MME.
 * The item's line names its true source.
 */
import type { Pool } from 'pg';

interface EnrichableFeat {
  id: string;
  name: string;
  fields: Record<string, string> | null;
}

const FEAT_RE = /^(Weapon Proficiency|Superior Implement Training|Implement Proficiency) \((.+)\)$/;

function profBonus(fullText: string | undefined): string | null {
  const m = /Proficient:\s*\+(\d+)/.exec(fullText ?? '');
  return m ? `+${m[1]} proficiency` : null;
}

export async function attachFeatItemTraits(pool: Pool, rows: EnrichableFeat[]): Promise<void> {
  const wanted = new Map<string, EnrichableFeat[]>(); // lowercased item name → feats
  for (const r of rows) {
    const m = FEAT_RE.exec(r.name);
    if (!m) continue;
    const key = m[2].trim().toLowerCase();
    const list = wanted.get(key) ?? [];
    list.push(r);
    wanted.set(key, list);
  }
  if (wanted.size === 0) return;

  const { rows: items } = await pool.query<{
    name: string; category: string; source_book: string | null;
    fields: Record<string, string> | null;
  }>(
    `SELECT name, category, source_book, fields FROM entries
     WHERE category IN ('weapon', 'superior-implement') AND lower(name) = ANY($1)`,
    [[...wanted.keys()]],
  );

  for (const item of items) {
    const feats = wanted.get(item.name.toLowerCase());
    if (!feats) continue;
    const f = item.fields ?? {};
    const parts = [
      item.category === 'weapon' && f['Damage'] ? `${f['Damage']} damage` : null,
      profBonus(f['Full Text']),
      f['Group'] ? `Group: ${f['Group']}` : null,
      f['Properties'] ? `Properties: ${f['Properties']}` : null,
    ].filter((p): p is string => !!p);
    if (parts.length === 0) continue;
    const src = item.source_book ? ` (${item.source_book})` : '';
    const line = `${item.name}${src} — ${parts.join(' · ')}`;
    for (const feat of feats) {
      feat.fields = { ...(feat.fields ?? {}), Unlocks: line };
    }
  }
}
