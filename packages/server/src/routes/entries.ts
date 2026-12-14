/**
 * Entry routes: list, detail.
 */

import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { listEntries, getEntryDetail, facetCounts, monsterMatrix } from '../services/entries.js';
import { getPool } from '../db.js';
import type { ListEntriesParams, FacetKey } from '@heroic4e/shared';
import { setStaticCache } from '../util/cache.js';
import { normalizeSearchQuotes } from '../services/search.js';

// ── IWS link compat ──────────────────────────────────────────
// iws.mx/dnd/?view=<cat><n> ids: for most categories <n> IS the FMP number
// (power2634 = ID_FMP_POWER_2634 — verified against Lightning Rush, feats,
// rituals, paths, destinies); sheepy-imported categories embed the same
// token as an internal-id suffix. Items/armor/weapons/implements number
// differently, so those resolve by NAME via a table generated from the
// IWS listing mirror (scripts: data/raw/iws-mirror).
const IWS_FMP_TYPE: Record<string, string> = {
  power: 'POWER', feat: 'FEAT', ritual: 'RITUAL',
  paragonpath: 'PARAGON_PATH', epicdestiny: 'EPIC_DESTINY',
  class: 'CLASS', race: 'RACE', theme: 'THEME', background: 'BACKGROUND',
  deity: 'DEITY', companion: 'COMPANION', disease: 'DISEASE', poison: 'POISON',
  item: 'MAGIC_ITEM',
};
let iwsNames: Record<string, string> | null = null;
function iwsNameFor(view: string): string | undefined {
  if (!iwsNames) {
    try {
      iwsNames = JSON.parse(readFileSync(new URL('../data/iws-name-map.json', import.meta.url), 'utf8'));
    } catch { iwsNames = {}; }
  }
  return iwsNames![view];
}

// KEEP IN SYNC with FACET_COLUMNS in services/entries.ts — this route
// whitelist silently drops unknown keys, which is how the 'hands' facet
// shipped with a working UI but a no-op filter (caught adding
// creatureType/Size: the live probe returned ALL monsters).
const FACET_KEYS: FacetKey[] = [
  'className', 'powerUsage', 'powerType', 'actionType', 'attackType',
  'magicItemType', 'rarity', 'itemSlot', 'tier', 'combatRole', 'groupRole',
  'featType', 'hands', 'creatureType', 'creatureSize', 'creatureOrigin',
  // Ritual dimensions (two users, #resources-discussion)
  'ritualCategory', 'ritualType', 'keySkill',
  'keyword', 'source',
];

/** Sanitize an include/exclude facet map from an untrusted body: keep only
 *  known facet keys and short string values, cap list sizes. */
function parseFacetMap(raw: unknown): Partial<Record<FacetKey, string[]>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Partial<Record<FacetKey, string[]>> = {};
  for (const key of FACET_KEYS) {
    const vals = (raw as Record<string, unknown>)[key];
    if (!Array.isArray(vals)) continue;
    const clean = vals
      .filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 120)
      .slice(0, 50);
    if (clean.length > 0) out[key] = clean;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function safeInt(val: string | number | undefined): number | undefined {
  if (val === undefined || val === null) return undefined;
  const n = typeof val === 'number' ? val : parseInt(val, 10);
  return isNaN(n) ? undefined : n;
}

function parseEntryParams(q: Record<string, any>): ListEntriesParams {
  const level_min = safeInt(q.level_min);
  const level_max = safeInt(q.level_max);
  const goldMax = safeInt(q.goldMax);
  const limit = safeInt(q.limit);

  const sort = (['name', 'level', 'source'] as const).includes(q.sort as any)
    ? q.sort as ListEntriesParams['sort'] : 'name';
  const order = q.order === 'desc' ? 'desc' as const : 'asc' as const;

  // Source arrays: accept either comma-separated strings (GET) or arrays (POST)
  const parseSourceList = (val: unknown): string[] | undefined => {
    if (Array.isArray(val)) return val.filter(Boolean);
    if (typeof val === 'string') return val.split(',').filter(Boolean);
    return undefined;
  };

  return {
    category: q.category,
    className: q.className,
    powerUsage: q.powerUsage,
    powerType: q.powerType,
    attackType: q.attackType,
    magicItemType: q.magicItemType,
    rarity: q.rarity,
    itemSlot: q.itemSlot,
    tier: q.tier,
    combatRole: q.combatRole,
    combatRoleBase: typeof q.combatRoleBase === 'string' && q.combatRoleBase.length <= 40 ? q.combatRoleBase : undefined,
    groupRole: q.groupRole,
    source: q.source,
    excludeSources: parseSourceList(q.excludeSources),
    includeSources: parseSourceList(q.includeSources),
    keyword: q.keyword,
    prereq: typeof q.prereq === 'string' && q.prereq.length <= 60 ? q.prereq : undefined,
    includeHomebrew: q.includeHomebrew === true || q.includeHomebrew === 'true',
    include: parseFacetMap(q.include),
    exclude: parseFacetMap(q.exclude),
    random: q.random === true || q.random === 'true',
    level_min,
    level_max,
    goldMax,
    cursor: q.cursor,
    limit,
    sort,
    order,
  };
}

export async function entriesRoutes(app: FastifyInstance): Promise<void> {

  // GET /api/entries — paginated, filtered list (small filter sets)
  app.get<{
    Querystring: Record<string, string | undefined>;
  }>('/api/entries', async (request, reply) => {
    const params = parseEntryParams(request.query);
    // A CDN-cached "random" pick returns the same entry for an hour.
    if (!params.random) setStaticCache(reply);
    return listEntries(params);
  });

  // POST /api/entries — same as GET but accepts JSON body for large filter sets
  // (avoids 414 URI Too Long when source filter lists are large)
  app.post<{
    Body: Record<string, unknown>;
  }>('/api/entries', async (request, reply) => {
    const params = parseEntryParams(request.body as Record<string, any>);
    if (!params.random) setStaticCache(reply);
    return listEntries(params);
  });

  // POST /api/entries/facets — option counts for facet chip groups.
  // Body: ListEntriesParams-shaped filters + { facets: FacetKey[] }.
  // Each facet's counts ignore that facet's own selections (standard
  // faceted search), so picking one chip never blanks its siblings.
  app.post<{
    Body: Record<string, unknown>;
  }>('/api/entries/facets', async (request, reply) => {
    const body = request.body ?? {};
    const rawFacets = Array.isArray(body.facets) ? body.facets : [];
    const facets = rawFacets.filter((f): f is FacetKey => FACET_KEYS.includes(f as FacetKey)).slice(0, FACET_KEYS.length);
    if (facets.length === 0) {
      return reply.code(400).send({ error: 'facets array required' });
    }
    setStaticCache(reply);
    const q = typeof body.q === 'string' && body.q.trim().length >= 2 && body.q.length <= 200
      ? normalizeSearchQuotes(body.q.trim()) : undefined;
    const searchMode = body.searchMode === 'full' ? 'full' as const : 'typeahead' as const;
    return facetCounts({ ...parseEntryParams(body as Record<string, any>), facets, q, searchMode });
  });

  // POST /api/entries/matrix — level × combat-role pivot for monsters.
  // Body: same filter shape as /api/entries (sources/homebrew respected).
  app.post<{
    Body: Record<string, unknown>;
  }>('/api/entries/matrix', async (request, reply) => {
    setStaticCache(reply);
    return monsterMatrix(parseEntryParams((request.body ?? {}) as Record<string, any>));
  });

  // GET /api/iws-resolve?view=power6965 — map an IWS-style compendium id
  // to our entry uuid, so a decade of shared community links keep working
  // with a domain swap.
  app.get<{
    Querystring: { view?: string };
  }>('/api/iws-resolve', async (request, reply) => {
    const view = String(request.query.view ?? '').trim().toLowerCase();
    const m = view.match(/^([a-z]+?)(\d{1,6})$/);
    if (!m) return reply.code(400).send({ error: 'Unrecognized view id' });
    const [, cat, num] = m;
    const pool = getPool();

    const fmpType = IWS_FMP_TYPE[cat];
    if (fmpType) {
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM entries WHERE internal_id = $1 LIMIT 1`,
        [`ID_FMP_${fmpType}_${num}`],
      );
      if (rows[0]) { setStaticCache(reply); return { id: rows[0].id }; }
    }
    // sheepy_* and friends: the iws token survives as an internal-id suffix
    // (sheepy_monster_monster5729). The [^0-9] guard stops monster1234
    // matching monster51234.
    const { rows: sfx } = await pool.query<{ id: string }>(
      `SELECT id FROM entries WHERE internal_id ~ $1 LIMIT 1`,
      [`[^0-9]${cat}${num}$`],
    );
    if (sfx[0]) { setStaticCache(reply); return { id: sfx[0].id }; }
    // Name-table fallback (item/armor/weapon/implement number spaces differ).
    const name = iwsNameFor(view);
    if (name) {
      const { rows: byName } = await pool.query<{ id: string }>(
        `SELECT id FROM entries
         WHERE name ILIKE $1 || '%' AND (is_homebrew = false OR is_homebrew IS NULL)
         ORDER BY (lower(name) = lower($1))::int DESC, length(name) ASC
         LIMIT 1`,
        [name],
      );
      if (byName[0]) { setStaticCache(reply); return { id: byName[0].id }; }
    }
    return reply.code(404).send({ error: 'No matching entry' });
  });

  // POST /api/entries/detect — find compendium entry names mentioned as
  // PLAIN TEXT in a note (campaign wiki save-time detection). Precision
  // over recall: exact-case matching; multi-word phrases must start
  // capitalized; single words must be capitalized MID-phrase (a
  // sentence-initial "Sleep" is grammar, not a spell reference) and ≥4
  // chars. The client stores the result on the note, so readers render
  // links with zero lookups.
  app.post<{
    Body: { text?: unknown };
  }>('/api/entries/detect', async (request, reply) => {
    const text = typeof request.body?.text === 'string' ? request.body.text : '';
    if (!text.trim()) return { links: [] };
    if (text.length > 20000) return reply.code(400).send({ error: 'text too long' });

    // Phrases: never let a candidate cross punctuation or a [[link]].
    // Word tokens include "+2"-style tiers so item names like
    // "Deathcut Armor +1" form candidates.
    const phrases = text.split(/\[\[[^\]]*\]\]|[.;:!?\n()"]/);
    const candidates = new Map<string, number>(); // name → first offset
    const singleWord = new Set<string>();
    let offset = 0;
    for (const phrase of phrases) {
      const words = [...phrase.matchAll(/[A-Za-z][A-Za-z''\-]*|\+\d+/g)];
      for (let i = 0; i < words.length; i++) {
        if (!/^[A-Z]/.test(words[i][0])) continue;
        for (let n = 1; n <= 5 && i + n <= words.length; n++) {
          if (n === 1 && (words[i][0].length < 4 || i === 0)) continue;
          const cand = phrase.slice(words[i].index!, words[i + n - 1].index! + words[i + n - 1][0].length);
          if (cand.length > 80) break;
          if (!candidates.has(cand)) candidates.set(cand, offset + words[i].index!);
          if (n === 1) singleWord.add(cand);
          if (candidates.size >= 800) break;
        }
      }
      offset += phrase.length + 1;
    }
    // Explicit [[targets]] are author intent — they match case-insensitively
    // (a typed [[deathcut armor +1]] still deserves its stat block), and the
    // stored resolution also keeps them off the "wanted pages" list.
    const bracketed = [...text.matchAll(/\[\[([^\[\]|]{1,120})(?:\|[^\[\]]{1,120})?\]\]/g)]
      .map(m => m[1].trim()).filter(Boolean).slice(0, 60);
    if (candidates.size === 0 && bracketed.length === 0) return { links: [] };

    const [plain, explicit] = await Promise.all([
      candidates.size > 0
        ? getPool().query<{ id: string; name: string; category: string }>(
          `SELECT DISTINCT ON (name) id, name, category FROM entries
           WHERE name = ANY($1) AND (is_homebrew = false OR is_homebrew IS NULL)
           ORDER BY name, category`,
          [[...candidates.keys()]])
        : Promise.resolve({ rows: [] as Array<{ id: string; name: string; category: string }> }),
      bracketed.length > 0
        ? getPool().query<{ id: string; name: string; category: string; matched: string }>(
          `SELECT DISTINCT ON (lower(e.name)) e.id, e.name, e.category, c.cand AS matched
           FROM entries e JOIN unnest($1::text[]) AS c(cand) ON lower(e.name) = lower(c.cand)
           WHERE (e.is_homebrew = false OR e.is_homebrew IS NULL)
           ORDER BY lower(e.name), e.category`,
          [bracketed])
        : Promise.resolve({ rows: [] as Array<{ id: string; name: string; category: string; matched: string }> }),
    ]);
    const byName = new Map<string, { name: string; id: string; category: string }>();
    // Explicit targets store under the AUTHOR'S casing so the renderer's
    // per-entry lookup matches what's in the text.
    for (const r of explicit.rows) byName.set(r.matched.toLowerCase(), { name: r.matched, id: r.id, category: r.category });
    // Single-word plain mentions only count for powers/rituals/items —
    // 'Winter' the domain and 'Wolf' the companion are prose noise;
    // 'Fireball' the power is the point.
    const SINGLE_WORD_CATS = new Set(['power', 'ritual', 'item']);
    for (const r of plain.rows) {
      if (byName.has(r.name.toLowerCase())) continue;
      if (singleWord.has(r.name) && !SINGLE_WORD_CATS.has(r.category)) continue;
      byName.set(r.name.toLowerCase(), r);
    }
    // A match wholly contained in a longer match is the shorter echo of
    // the same mention ('Winter' inside 'Winter Wolf') — drop it.
    const names = [...byName.values()];
    const links = names
      .filter(a => !names.some(b => b !== a && b.name.length > a.name.length
        && new RegExp(`(^|[^A-Za-z])${a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z]|$)`, 'i').test(b.name)))
      .sort((a, b) => (candidates.get(a.name) ?? 0) - (candidates.get(b.name) ?? 0))
      .slice(0, 60)
      .map(r => ({ name: r.name, id: r.id, category: r.category }));
    return { links };
  });

  // POST /api/entries/exists — bulk internal-id existence check. Used by the
  // homebrew .part importer's conflict report ("this element shadows official
  // content"). Returns only the ids that exist; capped to keep it cheap.
  app.post<{
    Body: { internalIds?: unknown };
  }>('/api/entries/exists', async (request, reply) => {
    const raw = request.body?.internalIds;
    if (!Array.isArray(raw)) return reply.code(400).send({ error: 'internalIds array required' });
    const ids = raw
      .filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_().'\- ]{1,120}$/.test(x))
      .slice(0, 2000);
    if (ids.length === 0) return { existing: [] };
    const { rows } = await getPool().query<{ internal_id: string }>(
      `SELECT internal_id FROM entries WHERE internal_id = ANY($1)`,
      [ids],
    );
    setStaticCache(reply);
    return { existing: rows.map(r => r.internal_id) };
  });

  // GET /api/entries/:id — full detail + relationships.
  // Accepts the UUID primary key or an internal id (ID_FMP_…, ID_INTERNAL_…) —
  // the sheet and builder modals navigate by internal id for granted
  // features/traits, and rejecting those broke every feature click.
  app.get<{
    Params: { id: string };
  }>('/api/entries/:id', async (request, reply) => {
    let { id } = request.params;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (!isUuid) {
      // Internal ids span several lineages (ID_FMP_…, ID_INTERNAL_…,
      // sheepy_monster_…) — accept any safe token, the lookup is parameterized.
      if (!/^[A-Za-z0-9_().'\- ]{1,120}$/.test(id)) {
        return reply.code(400).send({ error: 'Invalid entry ID format' });
      }
      const pool = getPool();
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM entries WHERE internal_id = $1 LIMIT 1`,
        [id],
      );
      if (!rows[0]) {
        return reply.code(404).send({ error: 'Entry not found' });
      }
      id = rows[0].id;
    }

    const result = await getEntryDetail(id);
    if (!result) {
      return reply.code(404).send({ error: 'Entry not found' });
    }

    setStaticCache(reply);
    return result;
  });
}
