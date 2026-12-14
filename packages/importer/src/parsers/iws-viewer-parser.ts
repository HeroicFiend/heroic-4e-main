/**
 * Parser for iws.mx / Sheep-y offline viewer JSONP data files.
 *
 * This is the format served by iws.mx and produced by ExporterMain.java.
 * Structure:
 *   catalog.js                  — category names + entry counts
 *   {category}/_listing.js      — column defs + listing rows (ID, Name, fields...)
 *   {category}/data{0-19}.js    — entry HTML content, sharded by ID % 20
 *
 * All files are JSONP: od.reader.jsonp_xxx(version, ...args)
 * Data may be plain JSON or LZMA+Base85 compressed strings.
 *
 * We only import DM categories (monster, trap, glossary, disease, poison)
 * plus any supplementary entries in shared categories where iws has entries
 * the XML does not.
 */

import { readFile, readdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import * as log from '../utils/logger.js';

/** Strip JSONP wrapper and return parsed args array */
export function parseJsonp(content: string): unknown[] {
  const match = content.match(/^[\w.]+\((.+)\)\s*;?\s*$/s);
  if (!match) throw new Error('Not a valid JSONP file');
  return JSON.parse(`[${match[1]}]`);
}

export interface IwsCatalog {
  categories: Record<string, number>;
}

export interface IwsListingEntry {
  id: string;
  name: string;
  fields: Record<string, string>;
}

export interface IwsListing {
  categoryId: string;
  columns: string[];
  entries: IwsListingEntry[];
}

export interface IwsDataEntry {
  id: string;
  contentHtml: string;
}

/** Categories that are DM-only (not in the CB XML) */
const DM_CATEGORIES = new Set(['monster', 'trap', 'glossary', 'disease', 'poison']);

/** Map iws category ID to our slug */
const CATEGORY_MAP: Record<string, string> = {
  'monster': 'monster',
  'trap': 'trap',
  'glossary': 'glossary',
  'disease': 'disease',
  'poison': 'poison',
  // Player categories — only used for supplementary entries
  'race': 'race',
  'class': 'class',
  'power': 'power',
  'feat': 'feat',
  'item': 'item',
  'implement': 'item',
  'weapon': 'weapon',
  'armor': 'armor',
  'background': 'background',
  'paragonpath': 'paragon-path',
  'epicdestiny': 'epic-destiny',
  'ritual': 'ritual',
  'companion': 'companion',
  'deity': 'deity',
  'theme': 'theme',
};

export function isDmCategory(categoryId: string): boolean {
  return DM_CATEGORIES.has(categoryId);
}

export function mapCategory(iwsCategoryId: string): string | null {
  return CATEGORY_MAP[iwsCategoryId] ?? null;
}

/** Parse the catalog.js file */
export async function parseCatalog(rootDir: string): Promise<IwsCatalog> {
  const content = await readFile(join(rootDir, 'catalog.js'), 'utf-8');
  const args = parseJsonp(content);
  return { categories: args[1] as Record<string, number> };
}

/** Parse a category's _listing.js file */
export async function parseListing(rootDir: string, categoryId: string): Promise<IwsListing | null> {
  const path = join(rootDir, categoryId, '_listing.js');
  try {
    await access(path);
  } catch {
    return null;
  }

  const content = await readFile(path, 'utf-8');
  const args = parseJsonp(content);
  // args: [version, categoryId, columns, data]
  const columns = args[2] as string[];
  const rawData = args[3];

  if (typeof rawData === 'string') {
    log.warn(`${categoryId} listing is LZMA compressed — skipping`);
    return null;
  }

  const rows = rawData as unknown[][];
  const entries: IwsListingEntry[] = rows.map(row => {
    const fields: Record<string, string> = {};
    for (let i = 0; i < columns.length; i++) {
      const val = row[i];
      if (val === null || val === undefined) continue;
      if (Array.isArray(val)) {
        fields[columns[i]] = String(val[0]);
      } else {
        fields[columns[i]] = String(val);
      }
    }
    return {
      id: fields.ID ?? String(row[0]),
      name: fields.Name ?? '',
      fields,
    };
  });

  return { categoryId, columns, entries };
}

/** Parse data files for a category, returning all entry HTML content */
export async function parseDataFiles(rootDir: string, categoryId: string): Promise<Map<string, string>> {
  const contentMap = new Map<string, string>();
  const catDir = join(rootDir, categoryId);

  for (let i = 0; i < 20; i++) {
    const path = join(catDir, `data${i}.js`);
    try {
      await access(path);
    } catch {
      continue;
    }

    const content = await readFile(path, 'utf-8');
    const args = parseJsonp(content);
    // args: [version, categoryId, { id: htmlContent, ... }]
    const data = args[2];
    if (typeof data === 'string') {
      log.warn(`${categoryId}/data${i}.js is LZMA compressed — skipping`);
      continue;
    }

    const entries = data as Record<string, string>;
    for (const [id, html] of Object.entries(entries)) {
      contentMap.set(id, html);
    }
  }

  return contentMap;
}
