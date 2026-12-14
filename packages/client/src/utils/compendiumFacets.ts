/**
 * Which facet chip groups the compendium browse page offers per category,
 * and which query-string keys carry them.
 *
 * Extracted from CompendiumPage.vue so the mapping is unit-testable: the
 * 'hands' facet once shipped with a working UI and a no-op filter because
 * the chip key wasn't in the server's whitelist, and nothing caught it.
 * KEEP `FACETABLE` IN SYNC with FACET_KEYS in packages/server/src/routes/
 * entries.ts and FACET_COLUMNS in packages/server/src/services/entries.ts —
 * a key missing from either side silently filters nothing.
 */

/** Facet keys the URL round-trips: `?keyword=a,b&not_source=c`. */
export const FACETABLE = [
  'className', 'powerUsage', 'powerType', 'actionType', 'attackType',
  'magicItemType', 'rarity', 'itemSlot', 'tier', 'combatRole', 'groupRole',
  'featType', 'hands', 'creatureType', 'creatureSize', 'creatureOrigin',
  // Ritual dimensions (two users, 4e Discord #resources-discussion):
  // rituals were keyword + source only, so "which divination ritual was
  // that?" had no filter to hang on. All three read the JSONB fields blob.
  'ritualCategory', 'ritualType', 'keySkill',
  'keyword', 'source',
] as const;

export type FacetableKey = typeof FACETABLE[number];

export interface FacetGroupDef { key: string; label: string }

/** Human labels for active-filter pills (numeric keys live alongside). */
export const FACET_LABELS: Record<string, string> = {
  tier: 'Tier', className: 'Class', powerUsage: 'Usage', powerType: 'Type',
  actionType: 'Action', attackType: 'Attack', magicItemType: 'Item Type',
  rarity: 'Rarity', itemSlot: 'Slot', level_min: 'Min Level',
  level_max: 'Max Level', source: 'Source', keyword: 'Keyword',
  goldMax: 'Max Gold', combatRole: 'Role', groupRole: 'Group',
  featType: 'Feat Type', hands: 'Hands',
  creatureType: 'Type', creatureSize: 'Size', creatureOrigin: 'Origin',
  ritualCategory: 'Category', ritualType: 'Kind', keySkill: 'Key Skill',
};

export const CATEGORY_FACETS: Record<string, FacetGroupDef[]> = {
  power: [
    { key: 'className', label: 'Class' }, { key: 'powerUsage', label: 'Usage' },
    { key: 'actionType', label: 'Action' }, { key: 'keyword', label: 'Keywords' },
    { key: 'source', label: 'Sources' },
  ],
  feat: [
    { key: 'tier', label: 'Tier' }, { key: 'featType', label: 'Feat Type' },
    { key: 'source', label: 'Sources' },
  ],
  // (Discord, 2026-09-12): filter classes by role. combat_role is filled for classes from the
  // printed Role line by migration 071 (Controller / Defender / Leader / Striker).
  class: [
    { key: 'combatRole', label: 'Role' }, { key: 'source', label: 'Sources' },
  ],
  item: [
    { key: 'magicItemType', label: 'Item Type' }, { key: 'rarity', label: 'Rarity' },
    { key: 'itemSlot', label: 'Slot' }, { key: 'source', label: 'Sources' },
  ],
  weapon: [
    { key: 'hands', label: 'Hands' }, { key: 'rarity', label: 'Rarity' },
    { key: 'source', label: 'Sources' },
  ],
  armor: [
    { key: 'rarity', label: 'Rarity' }, { key: 'source', label: 'Sources' },
  ],
  implement: [
    { key: 'rarity', label: 'Rarity' }, { key: 'source', label: 'Sources' },
  ],
  monster: [
    { key: 'combatRole', label: 'Role' }, { key: 'groupRole', label: 'Group' },
    // Kobold-Fight-Club-style narrowing: type + size alongside role/level
    // (PASS2 quick win — "monster lookup by type + level").
    // Origin + subtype keywords (undead/dragon/demon…) landed with
    // migration 062 (Reddit launch thread).
    { key: 'creatureOrigin', label: 'Origin' },
    { key: 'creatureType', label: 'Type' }, { key: 'creatureSize', label: 'Size' },
    { key: 'keyword', label: 'Keywords' }, { key: 'source', label: 'Sources' },
  ],
  // Rituals, alchemical formulas and martial practices are one category and
  // share the same three fields, so 'Kind' separates them and 'Category'
  // (Divination / Exploration / Warding / Oil / Poison …) narrows within.
  ritual: [
    { key: 'ritualCategory', label: 'Category' },
    { key: 'ritualType', label: 'Kind' },
    { key: 'keySkill', label: 'Key Skill' },
    { key: 'keyword', label: 'Keywords' }, { key: 'source', label: 'Sources' },
  ],
};

export const DEFAULT_FACETS: FacetGroupDef[] = [
  { key: 'keyword', label: 'Keywords' }, { key: 'source', label: 'Sources' },
];

export function facetsForCategory(category: string): FacetGroupDef[] {
  return CATEGORY_FACETS[category] ?? DEFAULT_FACETS;
}
