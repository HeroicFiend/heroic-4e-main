/**
 * "Granted by <feature>" for a compendium power card.
 *
 * A Binder's pact spell (Echoing Dirge) prints as a level-less "Warlock
 * Attack" and reads exactly like an at-will you pick at level 1 — it isn't:
 * the Gloom Pact Boon hands it to you. The card never said so.
 *
 * Nothing new is fetched for this. `GET /api/entries/:id` already returns the
 * relationship graph the importer built from the rule nodes, and the answer is
 * the INTERSECTION of two edges it already carries:
 *
 *   grants (direction 'to')  — an entry with a `<grant name="ID_FMP_POWER_…">`
 *                              rule node pointing at this power;
 *   belongs_to (direction 'from') — the power's own `_ParentFeature`, the
 *                              feature the compendium files it under.
 *
 * Either edge ALONE is wrong. `grants:to` on its own lists every Master's Wand
 * of Eldritch Blast and every paragon feature that happens to hand the power
 * out (Greater Study), and `belongs_to` on its own claims Magic Missile is
 * granted by Arcane Fundamentals when a PHB wizard picks it. Together they say
 * only what the data actually asserts: the feature this power hangs off ALSO
 * grants it. Checked against prod: Echoing Dirge → Gloom Pact Boon (Binder),
 * Second Chance → the Halfling's Second Chance trait, Shade Form → the
 * Assassin's Shade Form feature; Eldritch Blast, Magic Missile, Twin Strike,
 * Sly Flourish and Lance of Faith → nothing, which is right, they are picks.
 *
 * Conservative on purpose: a power the compendium files under no feature says
 * nothing rather than guessing. One narrow addition (0.8.317 round 2): a
 * granting feature whose name IS the power's name — the Paladin's Divine
 * Challenge feature grants the Divine Challenge power, but the power is filed
 * under the class alone, so the belongs_to half was missing. The same-name
 * grant is the same assertion; a differently named granter still needs both
 * edges (Greater Study still says nothing about Eldritch Blast).
 */

/** One row of `EntryDetail.relationships`. */
export interface RelatedEntryLike {
  relationship: string;
  direction: string;
  entry: {
    id?: string;
    internalId?: string | null;
    name?: string;
    category?: string | null;
  };
}

export interface GrantingFeature {
  /** The entries UUID, for the router link. */
  id: string;
  name: string;
  category: string;
}

export interface GrantedBy {
  features: GrantingFeature[];
  /** The class or race the power belongs to, when the graph names exactly one
   *  ("Warlock", "Halfling"); null when it names none or several. */
  owner: string | null;
  /** "class feature" / "racial trait" / … already pluralised for the count. */
  noun: string;
}

/** Case, curly apostrophes and spacing folded — "Hunter’s Quarry" is "Hunter's Quarry". */
function normalizeName(s: string | null | undefined): string {
  return String(s ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The categories that can grant a power and are worth naming on the card. */
const GRANTING_CATEGORIES = new Set([
  'class-feature', 'racial-trait', 'paragon-path', 'epic-destiny', 'theme', 'trait-package',
]);

const NOUNS: Record<string, string> = {
  'class-feature': 'class feature',
  'racial-trait': 'racial trait',
  'paragon-path': 'paragon path feature',
  'epic-destiny': 'epic destiny feature',
  'theme': 'theme feature',
  'trait-package': 'trait package',
};

/**
 * The feature(s) that grant this power, or null when the card should say
 * nothing. `category` is the entry's own category — only powers get the line.
 */
export function grantedByFor(
  category: string | null | undefined,
  relationships: readonly RelatedEntryLike[] | null | undefined,
  /** The power's own name — enables the same-name granter rule above. */
  powerName?: string | null,
): GrantedBy | null {
  if (category !== 'power' || !relationships?.length) return null;

  const granterIds = new Set<string>();
  for (const r of relationships) {
    if (r.relationship === 'grants' && r.direction === 'to' && r.entry?.internalId) {
      granterIds.add(r.entry.internalId);
    }
  }
  if (!granterIds.size) return null;

  const features: GrantingFeature[] = [];
  const seen = new Set<string>();
  const owners = new Set<string>();
  for (const r of relationships) {
    if (r.relationship !== 'belongs_to' || r.direction !== 'from') continue;
    const cat = r.entry?.category ?? '';
    if (cat === 'class' || cat === 'race') {
      if (r.entry?.name) owners.add(r.entry.name);
      continue;
    }
    if (!GRANTING_CATEGORIES.has(cat)) continue;
    const iid = r.entry?.internalId;
    if (!iid || !granterIds.has(iid) || seen.has(iid)) continue;
    if (!r.entry?.id || !r.entry?.name) continue;
    seen.add(iid);
    features.push({ id: r.entry.id, name: r.entry.name, category: cat });
  }
  const want = normalizeName(powerName);
  if (!features.length && want) {
    for (const r of relationships) {
      if (r.relationship !== 'grants' || r.direction !== 'to') continue;
      const cat = r.entry?.category ?? '';
      const iid = r.entry?.internalId;
      if (!GRANTING_CATEGORIES.has(cat) || !iid || seen.has(iid) || !r.entry?.id || !r.entry?.name) continue;
      if (normalizeName(r.entry.name) !== want) continue;
      seen.add(iid);
      features.push({ id: r.entry.id, name: r.entry.name, category: cat });
    }
  }
  if (!features.length) return null;

  const noun = NOUNS[features[0].category] ?? 'feature';
  return {
    features,
    owner: owners.size === 1 ? [...owners][0] : null,
    noun: features.length > 1 ? `${noun}s` : noun,
  };
}
