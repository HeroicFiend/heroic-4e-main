/**
 * API contract: typed endpoint definitions for the Heroic 4e API.
 *
 * This file defines the shapes of every API request and response.
 * The server implements these; the frontend consumes them.
 * Neither side should deviate from these contracts.
 *
 * Design principles:
 * - List endpoints return CompendiumListItem (lightweight, no full content)
 * - Detail endpoints return CompendiumEntry (full content + relationships)
 * - All list endpoints support cursor-based pagination (stable under inserts)
 * - Filters are explicit query params, not JSONB deep queries
 * - Search is a dedicated endpoint, not a filter on list
 *
 * Optimized for:
 * - Compendium UX: fast filtered lists with instant typeahead
 * - Character builder: class+level power picker, item slot browser
 * - Mobile: small list payloads, lazy-load detail
 * - Read-heavy: all list queries hit indexed columns only
 */

import type {
  CompendiumListItem, CompendiumEntry,
  SourceBook, Enrichment,
} from './types.js';

// ══════════════════════════════════════════════════════════════
// COMPENDIUM ENDPOINTS
// ══════════════════════════════════════════════════════════════

// ── GET /api/entries ─────────────────────────────────────────
// Paginated, filtered list of compendium entries.
// Returns CompendiumListItem[] (no full description/fields).
//
// This is the workhorse endpoint for compendium browsing.
// Every filter maps to an indexed column — no JSONB extraction.
//
// Examples:
//   GET /api/entries?category=power&className=Ranger&level_max=6&powerUsage=Encounter
//   GET /api/entries?category=item&magicItemType=Armor&rarity=Uncommon&level_min=5&level_max=10
//   GET /api/entries?category=feat&tier=heroic&source=Player's Handbook

/** Facet dimensions the compendium can filter/count on. Each maps to an
 *  indexed column (or the keywords array / composite source_book). */
export type FacetKey =
  | 'className' | 'powerUsage' | 'powerType' | 'actionType' | 'attackType'
  | 'magicItemType' | 'rarity' | 'itemSlot'
  | 'tier' | 'combatRole' | 'groupRole'
  | 'featType' | 'hands' | 'creatureType' | 'creatureSize' | 'creatureOrigin'
  // Ritual dimensions (two users, 4e Discord #resources-discussion):
  // "much easier to figure out which divination ritual you might be
  // remembering if you can filter that way". All three live in the JSONB
  // `fields` blob, not in dedicated columns — see FACET_COLUMNS.
  | 'ritualCategory' | 'ritualType' | 'keySkill'
  | 'keyword' | 'source';

export interface ListEntriesParams {
  category?: string;
  // Power filters
  className?: string;
  powerUsage?: string;     // 'At-Will' | 'Encounter' | 'Daily'
  powerType?: string;      // 'Attack' | 'Utility'
  attackType?: string;     // 'Melee' | 'Ranged' | 'Close' | 'Area'
  // Item filters
  magicItemType?: string;  // 'Armor' | 'Weapon' | 'Implement' | etc.
  rarity?: string;         // 'Common' | 'Uncommon' | 'Rare'
  itemSlot?: string;
  goldMax?: number;
  // Monster filters
  combatRole?: string;     // 'Brute' | 'Soldier' | 'Artillery' | ...
  /** Base-role match: 'Controller' also matches 'Controller, Leader' and
   *  'Leader, Controller' composites — the monster matrix filters with
   *  this so cell counts always equal the list they open. */
  combatRoleBase?: string;
  groupRole?: string;      // 'Standard' | 'Minion' | 'Elite' | 'Solo'
  // Cross-category filters
  level_min?: number;
  level_max?: number;
  tier?: string;
  source?: string;         // Source book name
  excludeSources?: string[]; // Source book names to exclude (blacklist)
  includeSources?: string[]; // Source book names to include (whitelist — used when exclude list is huge)
  keyword?: string;        // Single keyword to match
  /** Substring match against prerequisites (print + parsed) — powers the
   *  class hub's "paragon paths / feats for this class" lists. */
  prereq?: string;
  includeHomebrew?: boolean; // Include homebrew entries (default false)
  /** Tri-state facets, multi-value: include = OR within the facet
   *  ("Wizard or Cleric"), exclude = drop matches ("not Dragon Magazine").
   *  Composes with (and supersedes) the single-value params above. */
  include?: Partial<Record<FacetKey, string[]>>;
  exclude?: Partial<Record<FacetKey, string[]>>;
  /** Return ONE uniformly-random entry matching the filters ("roll on the
   *  filtered table" — random level-7 trap, random Cold power). Ignores
   *  cursor/sort. */
  random?: boolean;
  // Pagination (cursor-based)
  cursor?: string;         // Opaque cursor from previous response
  limit?: number;          // Default 50, max 200
  // Sorting
  sort?: 'name' | 'level' | 'source';
  order?: 'asc' | 'desc';
}

/** POST /api/entries/facets — option counts for facet chip groups.
 *  Counts for each facet are computed with every OTHER filter applied but
 *  that facet's own include/exclude ignored (standard faceted search:
 *  picking "Wizard" must not make the other class chips vanish). */
export interface FacetCountsRequest extends Omit<ListEntriesParams, 'cursor' | 'limit' | 'sort' | 'order'> {
  facets: FacetKey[];
  /** Text-search scoping: counts computed over the search result set.
   *  MUST use the same mode the result list used, or counts disagree with
   *  results (the set_limit lesson from v0.6.099). */
  q?: string;
  searchMode?: 'typeahead' | 'full';
}

/** Monster pivot: level × combat role (+ group role) cell counts. */
export interface MonsterMatrixCell {
  level: number;
  /** Base role — composites fold onto it ('Controller, Leader' → Controller). */
  role: string;
  groupRole: string | null;
  count: number;
  /** How many of `count` are Leader variants. */
  leaders: number;
}
export interface MonsterMatrixResponse {
  cells: MonsterMatrixCell[];
}

export interface FacetCountsResponse {
  /** facet → value → count of matching entries. Values with zero matches
   *  are simply absent. Source values are individual book names (composite
   *  "A,B" source_book rows count toward both A and B). */
  counts: Partial<Record<FacetKey, Record<string, number>>>;
  /** Total under ALL current filters (the "X of Y" receipt's X). */
  filteredTotal: number;
  /** Total with only category + homebrew scoping (the receipt's Y). */
  categoryTotal: number;
}

export interface ListEntriesResponse {
  items: CompendiumListItem[];
  total: number;           // Total matching count (for "showing X of Y")
  cursor: string | null;   // Null if no more pages
  filters: ActiveFilters;  // Echo back active filters for UI state
}

// Echoed back so the frontend can display "Filtered by: Ranger, Encounter, Level 1-6"
export interface ActiveFilters {
  category: string | null;
  className: string | null;
  powerUsage: string | null;
  attackType: string | null;
  magicItemType: string | null;
  rarity: string | null;
  itemSlot: string | null;
  tier: string | null;
  source: string | null;
  levelRange: [number | null, number | null];
  keyword: string | null;
}

// ── GET /api/entries/:id ─────────────────────────────────────
// Full detail for one entry. Returns CompendiumEntry + relationships.
//
// The detail view is the "entry page" in the compendium.
// Includes full content, all specifics, related entries, and enrichments.
//
// Optimized for: single-row fetch by UUID. The related entries are
// fetched via a JOIN on entry_relationships. Enrichments are merged
// inline so the frontend doesn't need a second request.

export interface EntryDetailResponse {
  entry: CompendiumEntry;
  relationships: RelatedEntry[];
  enrichments: Enrichment[];
  /**
   * Only present when entry.category === 'class'. The "real" class features
   * for this class — ones explicitly granted by its `ID_INTERNAL_GRANTS_<CLASS>`
   * entry. Excludes variant-class features (Bladesinger, Mage, Witch, etc.)
   * that share `belongs_to=parentClass` in the relationships table.
   */
  coreClassFeatures?: Array<{
    internalId: string;
    name: string;
    level: number | null;
    shortDescription: string | null;
  }>;
}

export interface RelatedEntry {
  relationship: string;     // 'grants', 'belongs_to', 'class_feature_of', etc.
  direction: 'from' | 'to'; // Whether this entry is the source or target
  entry: CompendiumListItem; // Lightweight summary of the related entry
}

// ── GET /api/search ──────────────────────────────────────────
// Full-text search across all entries.
// Uses PostgreSQL tsvector for relevance ranking.
// Also supports fuzzy name matching via trigram similarity.
//
// Optimized for: typeahead (fast partial matches) and
// deep search ("find all powers that mention 'prone'").
//
// The frontend should debounce this at ~200ms for typeahead.

export interface SearchParams {
  q: string;               // Search query
  category?: string;       // Optional category filter
  limit?: number;          // Default 20 for typeahead, 50 for full search
  offset?: number;         // Number of matching entries already loaded
  mode?: 'typeahead' | 'full';  // typeahead uses trigram; full uses tsvector
  /** Faceted filters applied WITHIN the search result set — search and
   *  browse share one filter language (P1's last seam, closed). */
  include?: Partial<Record<FacetKey, string[]>>;
  exclude?: Partial<Record<FacetKey, string[]>>;
  level_min?: number;
  level_max?: number;
  goldMax?: number;
  excludeSources?: string[];
  /** 'level' orders results by entry level (relevance stays the tiebreak);
   *  omitted = relevance/name as before ("or by level"). */
  sort?: 'level' | 'source' | 'name';
}

export interface SearchResponse {
  items: SearchResult[];
  total: number;
  /** Hits per category, computed WITHOUT the category scope — so a scoped
   *  search can still show "also 12 in Items" (category tiles as facets). */
  categoryCounts?: Record<string, number>;
}

export interface SearchResult {
  entry: CompendiumListItem;
  score: number;           // Relevance score for ranking
  highlight: string | null; // Highlighted match snippet (for full search)
}

// ══════════════════════════════════════════════════════════════
// REFERENCE DATA ENDPOINTS
// ══════════════════════════════════════════════════════════════

// ── GET /api/sources ─────────────────────────────────────────
// List all source books. Used to populate source filter dropdowns.
// Small response (~292 books), can be cached aggressively.

export interface ListSourcesResponse {
  sources: SourceBook[];
}

// ── GET /api/categories ──────────────────────────────────────
// List available categories with entry counts.
// Used for the compendium sidebar/navigation.

export interface CategoryInfo {
  slug: string;            // 'power', 'feat', 'item', etc.
  label: string;           // 'Powers', 'Feats', 'Magic Items', etc.
  count: number;           // Total entries in this category
}

export interface ListCategoriesResponse {
  categories: CategoryInfo[];
}

// ── GET /api/filters/:category ───────────────────────────────
// Returns available filter values for a category.
// Used to populate filter dropdowns dynamically.
// e.g., for 'power': { classNames: ["Ranger", "Cleric", ...], keywords: ["Fire", ...] }
//
// Optimized for: UI filter panels. This is a DISTINCT query per column,
// which Postgres handles efficiently with the existing indexes.
// Response is cacheable — filter options don't change between imports.

export interface FilterOptionsResponse {
  classNames?: string[];
  powerUsages?: string[];
  powerTypes?: string[];
  attackTypes?: string[];
  magicItemTypes?: string[];
  rarities?: string[];
  itemSlots?: string[];
  tiers?: string[];
  keywords?: string[];
  sources?: string[];
  levelRange?: [number, number];  // [min, max] for level slider
}

// ══════════════════════════════════════════════════════════════
// USER DATA
// ══════════════════════════════════════════════════════════════
// The API stores no user data. Characters, preferences, profiles, campaigns and homebrew live in Firestore,
// written by the client under firestore.rules. The few signed-in API routes (campaign join, Proving Grounds
// submit, Discord linking, the admin dashboards) take the Firebase ID token in the Authorization header and
// read the user from that verified token alone. The old Postgres user routes (/api/auth/sync,
// /api/me/preferences, /api/characters) were removed in 0.8.368.
