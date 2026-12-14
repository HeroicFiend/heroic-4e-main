/**
 * Reference data service: sources, categories, filter options.
 *
 * These queries return small, highly cacheable datasets.
 * The API layer should set Cache-Control headers on these responses
 * since the data only changes when a new import is run.
 *
 * Filter options use DISTINCT queries on indexed columns, which
 * Postgres handles efficiently via index-only scans.
 */

import { getPool } from '../db.js';
import type {
  ListSourcesResponse,
  ListCategoriesResponse,
  CategoryInfo,
  FilterOptionsResponse,
} from '@heroic4e/shared';
import { BROWSABLE_CATEGORIES } from '@heroic4e/shared';

// ── Sources ──────────────────────────────────────────────────

export async function listSources(): Promise<ListSourcesResponse> {
  // Return only non-composite source books (no commas in name).
  // Entries with composite source_book values like "Arcane Power,Player's Handbook 3"
  // mean the content appeared in multiple books. The filter logic handles composites
  // by splitting on commas and checking each part individually.
  const { rows } = await getPool().query(
    `SELECT sb.id, sb.name, sb.abbreviation, sb.book_type,
       NOT EXISTS(
         SELECT 1 FROM entries e
         WHERE e.source_book = sb.name
         AND (e.is_homebrew = false OR e.is_homebrew IS NULL)
       ) as is_homebrew
     FROM source_books sb
     WHERE sb.name NOT LIKE '%,%'
     ORDER BY sb.name`,
  );
  return {
    sources: rows.map(r => ({
      id: r.id,
      name: r.name,
      abbreviation: r.abbreviation,
      bookType: magazineByName(r.name) ?? r.book_type,
      isHomebrew: r.is_homebrew ?? false,
    })),
  };
}

/**
 * 0.8.323 (Discord): a source that IS a Dragon or Dungeon issue by its name — "Dragon 427", "Thingamajigs of
 * the Barrier Peaks (Dragon Magazine 410)" — was filed as a supplement, so the Sources modal's magazine group toggle
 * (and the "no magazines" preset) left it on, and a Dragon paragon path (Soul Binder) survived "I removed dragon
 * magazine sources". The name decides the group; the stored type stands for everything else.
 */
export function magazineByName(name: string): 'magazine' | null {
  const n = String(name ?? '');
  return /^(?:dragon|dungeon)(?:\s+magazine)?\s+\d+\b/i.test(n) || /\((?:dragon|dungeon)\s+magazine\s+\d+\)/i.test(n) ? 'magazine' : null;
}

// ── Categories ───────────────────────────────────────────────

export async function listCategories(opts?: {
  excludeSources?: string[];
  includeHomebrew?: boolean;
}): Promise<ListCategoriesResponse> {
  const conds = ['category = ANY($1)'];
  const vals: unknown[] = [BROWSABLE_CATEGORIES as unknown as string[]];
  let idx = 2;

  if (opts?.excludeSources && opts.excludeSources.length > 0) {
    conds.push(`EXISTS (SELECT 1 FROM unnest(string_to_array(source_book, ',')) AS src WHERE NOT (trim(src) = ANY($${idx})))`);
    vals.push(opts.excludeSources);
    idx++;
  }

  if (!opts?.includeHomebrew) {
    conds.push(`(is_homebrew = false OR is_homebrew IS NULL)`);
  }

  const { rows } = await getPool().query(
    `SELECT category, COUNT(*)::int as count
     FROM entries
     WHERE ${conds.join(' AND ')}
     GROUP BY category`,
    vals,
  );

  const countMap = new Map(rows.map(r => [r.category, r.count]));

  const categories: CategoryInfo[] = BROWSABLE_CATEGORIES.map((slug: string) => ({
    slug,
    label: categoryLabel(slug),
    count: countMap.get(slug) ?? 0,
  }));

  return { categories };
}

function categoryLabel(slug: string): string {
  const labels: Record<string, string> = {
    // Player categories
    'race': 'Races',
    'background': 'Backgrounds',
    'theme': 'Themes',
    'class': 'Classes',
    'paragon-path': 'Paragon Paths',
    'epic-destiny': 'Epic Destinies',
    'feat': 'Feats',
    'power': 'Powers',
    'ritual': 'Rituals',
    'item': 'Magic Items',
    'gear': 'Gear',
    'weapon': 'Weapons',
    'armor': 'Armor',
    'companion': 'Companions',
    'familiar': 'Familiars',
    'deity': 'Deities',
    // DM categories (populated from sheepy_export)
    'monster': 'Monsters',
    'monster-template': 'Monster Templates',
    'monster-theme': 'Monster Themes',
    'trap': 'Traps & Hazards',
    'poison': 'Poisons',
    'disease': 'Diseases',
    'glossary': 'Glossary',
  };
  return labels[slug] ?? slug;
}

// ── Filter options ───────────────────────────────────────────

export async function getFilterOptions(category: string): Promise<FilterOptionsResponse> {
  const pool = getPool();
  const result: FilterOptionsResponse = {};

  // Run all distinct queries in parallel for speed
  const queries: Promise<void>[] = [];

  // Common filters for all categories
  queries.push(
    pool.query(
      `SELECT DISTINCT source_book FROM entries WHERE category = $1 AND source_book IS NOT NULL ORDER BY source_book`,
      [category],
    ).then(r => { result.sources = r.rows.map(x => x.source_book); }),
  );

  queries.push(
    pool.query(
      `SELECT tier FROM (SELECT DISTINCT tier FROM entries WHERE category = $1 AND tier IS NOT NULL) sub ORDER BY CASE tier WHEN 'heroic' THEN 1 WHEN 'paragon' THEN 2 WHEN 'epic' THEN 3 ELSE 4 END`,
      [category],
    ).then(r => { result.tiers = r.rows.map(x => x.tier); }),
  );

  queries.push(
    pool.query(
      `SELECT MIN(level) as min_level, MAX(level) as max_level FROM entries WHERE category = $1 AND level IS NOT NULL`,
      [category],
    ).then(r => {
      if (r.rows[0].min_level !== null) {
        result.levelRange = [r.rows[0].min_level, r.rows[0].max_level];
      }
    }),
  );

  // Power-specific filters
  if (category === 'power') {
    queries.push(
      pool.query(
        `SELECT DISTINCT class_name FROM entries WHERE category = 'power' AND class_name IS NOT NULL ORDER BY class_name`,
        [],
      ).then(r => { result.classNames = r.rows.map(x => x.class_name); }),
    );
    queries.push(
      pool.query(
        `SELECT DISTINCT power_usage FROM entries WHERE category = 'power' AND power_usage IS NOT NULL ORDER BY power_usage`,
        [],
      ).then(r => { result.powerUsages = r.rows.map(x => x.power_usage); }),
    );
    queries.push(
      pool.query(
        `SELECT DISTINCT power_type FROM entries WHERE category = 'power' AND power_type IS NOT NULL ORDER BY power_type`,
        [],
      ).then(r => { result.powerTypes = r.rows.map(x => x.power_type); }),
    );
    queries.push(
      pool.query(
        `SELECT DISTINCT attack_type_base FROM entries WHERE category = 'power' AND attack_type_base IS NOT NULL ORDER BY attack_type_base`,
        [],
      ).then(r => { result.attackTypes = r.rows.map(x => x.attack_type_base); }),
    );
  }

  // Item-specific filters
  if (category === 'item') {
    queries.push(
      pool.query(
        `SELECT DISTINCT magic_item_type FROM entries WHERE category = 'item' AND magic_item_type IS NOT NULL ORDER BY magic_item_type`,
        [],
      ).then(r => { result.magicItemTypes = r.rows.map(x => x.magic_item_type); }),
    );
    queries.push(
      pool.query(
        `SELECT DISTINCT rarity FROM entries WHERE category = 'item' AND rarity IS NOT NULL ORDER BY rarity`,
        [],
      ).then(r => { result.rarities = r.rows.map(x => x.rarity); }),
    );
    queries.push(
      pool.query(
        `SELECT DISTINCT item_slot FROM entries WHERE category = 'item' AND item_slot IS NOT NULL ORDER BY item_slot`,
        [],
      ).then(r => { result.itemSlots = r.rows.map(x => x.item_slot); }),
    );
  }

  // Monster-specific filters
  if (category === 'monster') {
    queries.push(
      pool.query(
        `SELECT DISTINCT combat_role FROM entries WHERE category = 'monster' AND combat_role IS NOT NULL ORDER BY combat_role`,
        [],
      ).then(r => { (result as any).combatRoles = r.rows.map(x => x.combat_role); }),
    );
    queries.push(
      pool.query(
        `SELECT DISTINCT group_role FROM entries WHERE category = 'monster' AND group_role IS NOT NULL ORDER BY group_role`,
        [],
      ).then(r => { (result as any).groupRoles = r.rows.map(x => x.group_role); }),
    );
  }

  // Keywords (for any category that has them)
  if (['power', 'item', 'feat', 'weapon', 'armor', 'gear'].includes(category)) {
    queries.push(
      pool.query(
        `SELECT DISTINCT kw FROM (SELECT unnest(keywords) as kw FROM entries WHERE category = $1 AND keywords != '{}') sub ORDER BY kw`,
        [category],
      ).then(r => { result.keywords = r.rows.map(x => x.kw); }),
    );
  }

  await Promise.all(queries);
  return result;
}
