/**
 * API client — typed fetch wrapper for the Heroic 4e API.
 * All compendium reads go through here.
 */

import { fetchWithRetry } from './fetch-retry';

// In production: VITE_API_URL is empty → use relative paths (Firebase Hosting rewrites to Cloud Run)
// In dev: VITE_API_URL is empty → use relative paths (Vite proxy handles /api/*)
// Fallback only if truly undefined
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : 'http://localhost:3000';

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const url = BASE ? new URL(path, BASE) : new URL(path, window.location.origin);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const res = await fetchWithRetry(url.toString());
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, body.error || res.statusText);
  }
  return res.json();
}

/** POST variant — sends params as JSON body instead of query string.
 *  Used when source filter lists would make the URL too long. */
async function requestPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const url = BASE ? new URL(path, BASE) : new URL(path, window.location.origin);
  // Strip undefined/null/empty values from body
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (v !== undefined && v !== null && v !== '') clean[k] = v;
  }

  const res = await fetchWithRetry(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(clean),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, data.error || res.statusText);
  }
  return res.json();
}

/** Returns true if the params contain source filter lists that would make a GET URL too long. */
function needsPost(params: Record<string, unknown>): boolean {
  const ex = params.excludeSources;
  const inc = params.includeSources;
  return (typeof ex === 'string' && ex.length > 1000) || (typeof inc === 'string' && inc.length > 1000);
}

// ── Types (match server API contract) ────────────────────────

export interface ListItem {
  id: string;
  internalId: string;
  category: string;
  name: string;
  level: number | null;
  tier: string | null;
  /** Monsters only: 'Brute', 'Artillery', … (may carry ', Leader'). */
  combatRole?: string | null;
  /** Monsters only: 'Standard' | 'Minion' | 'Elite' | 'Solo'. */
  groupRole?: string | null;
  sourceBook: string;
  keywords: string[];
  actionType: string | null;
  powerUsage: string | null;
  powerType: string | null;
  attackType: string | null;
  className: string | null;
  displayText: string | null;
  magicItemType: string | null;
  rarity: string | null;
  itemSlot: string | null;
  goldCost: number | null;
  shortDescription: string | null;
  printPrereqs: string | null;
  flavor: string | null;
  isHomebrew?: boolean;
  homebrewSource?: string | null;
  attackAbility?: string | null;
  damageDice?: string | null;
  /** Races only: the row's summary columns. The races endpoint projects
   *  these from the entry's fields; the homebrew bridge fills them from the
   *  pack entry's own fields so a homebrew race's ability chips, size and
   *  speed render in the Race step like a compendium race's (they were
   *  blank — a user's races pack). */
  size?: string | null;
  speed?: string | null;
  abilityScores?: string | null;
  /** Full card body (Target/Attack/Hit/…) — official powers get this from
   *  the powers API; homebrew entries carry their own via the bridge. */
  fields?: Record<string, string> | null;
}

export interface EntryDetail extends ListItem {
  attackTypeDetail: string | null;
  prereqs: string | null;
  fields: Record<string, string>;
  /** 0.8.367 (migration 105): a power's attack-line labels in printed order, where the wording cannot say it. */
  fieldOrder?: string[] | null;
  description: string;
  rulesText: string | null;
}

export interface RelatedEntry {
  relationship: string;
  direction: 'from' | 'to';
  entry: ListItem;
}

export interface Enrichment {
  id: string;
  field: string;
  value: string;
  source: string;
  confidence: string;
  reason: string | null;
}

export interface CategoryInfo {
  slug: string;
  label: string;
  count: number;
}

export interface SourceBook {
  id: string;
  name: string;
  abbreviation: string | null;
  bookType: string | null;
  isHomebrew: boolean;
}

export interface SearchResult {
  entry: ListItem;
  score: number;
  highlight: string | null;
}

export interface FacetCounts {
  counts: Partial<Record<string, Record<string, number>>>;
  filteredTotal: number;
  categoryTotal: number;
}

export interface FilterOptions {
  sources?: string[];
  tiers?: string[];
  levelRange?: [number, number];
  classNames?: string[];
  powerUsages?: string[];
  powerTypes?: string[];
  attackTypes?: string[];
  magicItemTypes?: string[];
  rarities?: string[];
  itemSlots?: string[];
  keywords?: string[];
  combatRoles?: string[];
  groupRoles?: string[];
}

// ── API methods ──────────────────────────────────────────────

export const api = {
  async getCategories(opts?: { excludeSources?: string; includeHomebrew?: boolean }): Promise<CategoryInfo[]> {
    if (opts?.excludeSources && opts.excludeSources.length > 1000) {
      // Large source filter — use POST to avoid 414
      const data = await requestPost<{ categories: CategoryInfo[] }>('/api/categories', {
        excludeSources: opts.excludeSources.split(','),
        includeHomebrew: opts.includeHomebrew,
      });
      return data.categories;
    }
    const params: Record<string, string | number | undefined> = {};
    if (opts?.excludeSources) params.excludeSources = opts.excludeSources;
    if (opts?.includeHomebrew) params.includeHomebrew = 'true';
    const data = await request<{ categories: CategoryInfo[] }>('/api/categories', params);
    return data.categories;
  },

  async getSources(): Promise<SourceBook[]> {
    const data = await request<{ sources: SourceBook[] }>('/api/sources');
    return data.sources;
  },

  async getFilterOptions(category: string): Promise<FilterOptions> {
    return request<FilterOptions>(`/api/filters/${category}`);
  },

  async getEntries(params: Record<string, unknown>): Promise<{
    items: ListItem[];
    total: number;
    cursor: string | null;
  }> {
    // Multi-value facet maps (include/exclude) only travel as JSON bodies.
    if (params.include || params.exclude || needsPost(params as Record<string, string | number | undefined>)) {
      return requestPost('/api/entries', params);
    }
    return request('/api/entries', params as Record<string, string | number | undefined>);
  },

  /** Facet chip option counts. Same filter shape as getEntries plus the
   *  facet list; each facet's counts ignore its own selections. */
  async getFacetCounts(body: Record<string, unknown>): Promise<FacetCounts> {
    return requestPost('/api/entries/facets', body);
  },

  async getEntry(id: string): Promise<{
    entry: EntryDetail;
    relationships: RelatedEntry[];
    enrichments: Enrichment[];
  }> {
    // Homebrew ids resolve from Firestore/snapshot, never the server.
    if (id.startsWith('homebrew:')) {
      const { getHomebrewEntryDetail } = await import('../utils/homebrewResolve.js');
      return await getHomebrewEntryDetail(id) as unknown as {
        entry: EntryDetail; relationships: RelatedEntry[]; enrichments: Enrichment[];
      };
    }
    return request(`/api/entries/${id}`);
  },

  async search(q: string, opts?: {
    category?: string; mode?: string; limit?: number; offset?: number;
    include?: Record<string, string[]>; exclude?: Record<string, string[]>;
    level_min?: number; level_max?: number; goldMax?: number;
    excludeSources?: string; sort?: 'level' | 'source' | 'name';
  }): Promise<{
    items: SearchResult[];
    total: number;
    /** Hits per category, unscoped — powers the "also in X" tiles/chips. */
    categoryCounts?: Record<string, number>;
  }> {
    const { include, exclude, ...rest } = opts ?? {};
    // Facet maps travel JSON-encoded on the GET (the server parses + sanitizes).
    return request('/api/search', {
      q, ...rest,
      ...(include && Object.keys(include).length > 0 ? { include: JSON.stringify(include) } : {}),
      ...(exclude && Object.keys(exclude).length > 0 ? { exclude: JSON.stringify(exclude) } : {}),
    });
  },

  /** Monster level × combat-role pivot; same filter shape as getEntries. */
  async getMonsterMatrix(body: Record<string, unknown>): Promise<{
    cells: Array<{ level: number; role: string; groupRole: string | null; count: number; leaders: number }>;
  }> {
    return requestPost('/api/entries/matrix', body);
  },

  /** IWS-style compendium link id → our entry uuid. */
  async iwsResolve(view: string): Promise<{ id: string }> {
    return request('/api/iws-resolve', { view });
  },

  /** Compendium names mentioned as plain text in a note (campaign wiki
   *  save-time detection) — stored on the note so readers render links
   *  with zero lookups. */
  async detectEntryMentions(text: string): Promise<{ links: Array<{ name: string; id: string; category: string }> }> {
    return requestPost('/api/entries/detect', { text });
  },
};
