/**
 * Parser for Sheep-y raw JSON export format.
 *
 * Format (from ExporterRawJson.java):
 * {
 *   "CategoryId": [
 *     { "Url": "category.aspx?id=123", "Name": "Entry Name", "Field1": "...", ..., "Content": "<html>..." },
 *     ...
 *   ],
 *   ...
 *   "__date": "2024-01-01T00:00:00Z"
 * }
 *
 * Category IDs and their fields (from DbAbstraction.java):
 *   Monster:  Level, CombatRole, GroupRole, SourceBook
 *   Trap:     Type, GroupRole, Level, SourceBook
 *   Terrain:  Type, SourceBook                         (merged with Trap category in viewer)
 *   Poison:   Level, Cost, SourceBook
 *   Disease:  Level, SourceBook
 *   Glossary: Category, Type, SourceBook
 *   (Also contains player categories, which we skip since we have authoritative XML data)
 *
 * Entry structure:
 *   Url:      "monster.aspx?id=123" — serves as the source ID
 *   Name:     display name
 *   Content:  HTML string — the rendered compendium entry
 *   Fields:   category-specific columns listed above
 */

import { readFile } from 'node:fs/promises';
import * as log from '../utils/logger.js';

/** Categories we import from Sheep-y (DM content not in the CB XML) */
const DM_CATEGORIES = new Set([
  'Monster', 'Trap', 'Terrain', 'Poison', 'Disease', 'Glossary',
]);

/** Map Sheep-y category ID → our category slug */
const CATEGORY_MAP: Record<string, string> = {
  'Monster': 'monster',
  'Trap': 'trap',
  'Terrain': 'trap',     // Sheep-y merges Terrain with Trap; we follow
  'Poison': 'poison',
  'Disease': 'disease',
  'Glossary': 'glossary',
};

/** Known fields per Sheep-y category */
const CATEGORY_FIELDS: Record<string, string[]> = {
  'Monster': ['Level', 'CombatRole', 'GroupRole', 'SourceBook'],
  'Trap': ['Type', 'GroupRole', 'Level', 'SourceBook'],
  'Terrain': ['Type', 'SourceBook'],
  'Poison': ['Level', 'Cost', 'SourceBook'],
  'Disease': ['Level', 'SourceBook'],
  'Glossary': ['Category', 'Type', 'SourceBook'],
};

export interface SheepyEntry {
  url: string;         // e.g. "monster.aspx?id=123"
  name: string;
  category: string;    // Our normalized category slug
  sheepyCategory: string; // Original Sheep-y category ID
  fields: Record<string, string>;
  contentHtml: string;
  sourceBook: string | null;
  level: number | null;
}

export interface SheepyParseResult {
  entries: SheepyEntry[];
  exportDate: string | null;
  categoryCounts: Record<string, number>;
  skippedCategories: string[];
}

/**
 * Parse a Sheep-y raw JSON export file.
 * Only extracts DM categories — player categories are skipped since
 * we have authoritative XML-sourced data for those.
 */
export async function parseSheepyJson(filePath: string): Promise<SheepyParseResult> {
  log.info(`Reading Sheep-y JSON export: ${filePath}`);
  const raw = await readFile(filePath, 'utf-8');
  const data = JSON.parse(raw) as Record<string, unknown>;

  const entries: SheepyEntry[] = [];
  const categoryCounts: Record<string, number> = {};
  const skippedCategories: string[] = [];
  const exportDate = typeof data.__date === 'string' ? data.__date : null;

  for (const [categoryId, value] of Object.entries(data)) {
    if (categoryId === '__date') continue;
    if (!Array.isArray(value)) continue;

    if (!DM_CATEGORIES.has(categoryId)) {
      skippedCategories.push(`${categoryId} (${value.length} entries — player data, skipped)`);
      continue;
    }

    const category = CATEGORY_MAP[categoryId];
    const knownFields = CATEGORY_FIELDS[categoryId] ?? [];
    let count = 0;

    for (const raw of value) {
      const entry = raw as Record<string, string>;
      if (!entry.Name || !entry.Url) continue;

      const fields: Record<string, string> = {};
      for (const fieldName of knownFields) {
        if (entry[fieldName]) fields[fieldName] = entry[fieldName];
      }
      // Also capture any fields not in the known list
      for (const [key, val] of Object.entries(entry)) {
        if (key !== 'Url' && key !== 'Name' && key !== 'Content' && !(key in fields) && val) {
          fields[key] = val;
        }
      }

      const sourceBook = entry.SourceBook || fields.SourceBook || null;
      const levelStr = entry.Level || fields.Level;
      const level = levelStr ? parseInt(levelStr, 10) : null;

      entries.push({
        url: entry.Url,
        name: entry.Name,
        category,
        sheepyCategory: categoryId,
        fields,
        contentHtml: entry.Content || '',
        sourceBook,
        level: isNaN(level as number) ? null : level,
      });
      count++;
    }

    categoryCounts[categoryId] = count;
    log.info(`  ${categoryId}: ${count} entries`);
  }

  log.info(`Parsed ${entries.length} DM entries from ${Object.keys(categoryCounts).length} categories`);
  if (skippedCategories.length > 0) {
    log.info(`Skipped ${skippedCategories.length} player categories (already have XML data)`);
  }

  return { entries, exportDate, categoryCounts, skippedCategories };
}
