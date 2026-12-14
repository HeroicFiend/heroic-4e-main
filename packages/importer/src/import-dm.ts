#!/usr/bin/env node
/**
 * DM content importer from iws.mx / Sheep-y viewer data files.
 *
 * Imports DM-only categories from the offline viewer JSONP format.
 * Player categories are SKIPPED — XML pipeline is authoritative.
 * All entries get source_system = 'sheepy_export' for provenance.
 *
 * Usage:
 *   node --import tsx packages/importer/src/import-dm.ts --dir data/raw/iws-mirror
 *   node --import tsx packages/importer/src/import-dm.ts --dir data/raw/iws-mirror --dry-run
 */

import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import pg from 'pg';
import {
  parseCatalog, parseListing, parseDataFiles,
  isDmCategory, mapCategory,
} from './parsers/iws-viewer-parser.js';
import * as log from './utils/logger.js';
import { setLogLevel } from './utils/logger.js';

const { Pool } = pg;

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseLevel(val: string | undefined): number | null {
  if (!val) return null;
  const n = parseInt(val, 10);
  return isNaN(n) ? null : n;
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      db: { type: 'string', short: 'd' },
      'dry-run': { type: 'boolean', default: false },
      verbose: { type: 'boolean', short: 'v', default: false },
    },
    strict: true,
  });

  if (!values.dir) {
    console.error('Usage: import-dm --dir <path-to-iws-mirror> [--dry-run] [--verbose]');
    process.exit(1);
  }

  const dryRun = values['dry-run'] ?? false;
  const verbose = values.verbose ?? false;
  if (verbose) setLogLevel('debug');

  const rootDir = resolve(values.dir);
  const dbUrl = values.db ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';

  log.info('=== DM Content Import (iws viewer format) ===');
  log.info(`Source: ${rootDir}`);
  log.info(`Dry run: ${dryRun}`);

  // Parse catalog
  const catalog = await parseCatalog(rootDir);
  const dmCategories = Object.entries(catalog.categories)
    .filter(([id]) => isDmCategory(id));

  log.info(`Found ${dmCategories.length} DM categories:`);
  for (const [id, count] of dmCategories) {
    log.info(`  ${id}: ${count} entries`);
  }

  if (dryRun) {
    log.info('DRY RUN — parsing listings to verify format...');
    for (const [catId] of dmCategories) {
      const listing = await parseListing(rootDir, catId);
      if (listing) {
        log.info(`  ${catId}: ${listing.entries.length} listing rows, columns: ${listing.columns.join(', ')}`);
      } else {
        log.warn(`  ${catId}: listing parse failed`);
      }
    }
    process.exit(0);
  }

  // Connect to DB
  const pool = new Pool({ connectionString: dbUrl });

  // Create import run
  const { rows: [run] } = await pool.query(
    `INSERT INTO import_runs (source_system, source_file, status, options)
     VALUES ('sheepy_export', $1, 'running', $2) RETURNING id`,
    [rootDir, JSON.stringify({ dryRun, verbose, categories: dmCategories.map(c => c[0]) })],
  );
  const runId = run.id;
  log.info(`Import run: ${runId}`);

  let totalImported = 0;
  let totalErrors = 0;

  for (const [catId, expectedCount] of dmCategories) {
    const category = mapCategory(catId);
    if (!category) {
      log.warn(`No category mapping for ${catId}, skipping`);
      continue;
    }

    log.info(`Importing ${catId} -> ${category}...`);

    // Parse listing for metadata
    const listing = await parseListing(rootDir, catId);
    if (!listing) {
      log.error(`Failed to parse listing for ${catId}`);
      totalErrors++;
      continue;
    }

    // Build listing lookup: id -> fields
    const listingMap = new Map<string, Record<string, string>>();
    for (const entry of listing.entries) {
      listingMap.set(entry.id, entry.fields);
    }

    // Parse all data files for HTML content
    const contentMap = await parseDataFiles(rootDir, catId);
    log.info(`  ${listingMap.size} listing entries, ${contentMap.size} content entries`);

    // Seed source books
    const books = new Set<string>();
    for (const fields of listingMap.values()) {
      if (fields.SourceBook) books.add(fields.SourceBook);
    }
    for (const book of books) {
      await pool.query(
        'INSERT INTO source_books (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
        [book],
      );
    }

    // Import entries that have both listing and content
    let catImported = 0;
    let catErrors = 0;

    for (const [entryId, fields] of listingMap) {
      const html = contentMap.get(entryId);
      if (!html) {
        if (verbose) log.debug(`  ${entryId}: no content data file, skipping`);
        continue;
      }

      try {
        const name = fields.Name ?? entryId;
        const sourceBook = fields.SourceBook ?? null;
        const level = parseLevel(fields.Level);
        const tier = level !== null ? (level <= 10 ? 'heroic' : level <= 20 ? 'paragon' : 'epic') : null;

        // Keys AND values: field labels ("Sustain Minor", "Trigger") carry
        // rules semantics searches rely on. Underscore keys are builder
        // internals — skipped entirely. Must match migration 053's recipe.
        const searchText = [
          name, sourceBook ?? '',
          Object.entries(fields)
            .filter(([k]) => !k.startsWith('_'))
            .map(([k, v]) => `${k} ${v}`).join(' '),
          stripHtml(html),
        ].join(' ');

        // Resolve source_book_id
        let sourceBookId: string | null = null;
        if (sourceBook) {
          const { rows } = await pool.query('SELECT id FROM source_books WHERE name = $1', [sourceBook]);
          if (rows[0]) sourceBookId = rows[0].id;
        }

        // Use the Sheep-y URL as internal_id (e.g. "monster.aspx?id=123" -> "monster123")
        // Normalize to avoid conflicts with XML internal_ids
        const internalId = `sheepy_${catId}_${entryId}`;

        await pool.query(
          `INSERT INTO entries (
             internal_id, category, name, level, tier,
             source_book, source_book_id, keywords,
             fields, description, search_text,
             source_system, first_import_id, last_import_id
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8,
             $9, $10, $11,
             'sheepy_export', $12, $12
           )
           ON CONFLICT (internal_id) DO UPDATE SET
             name = EXCLUDED.name,
             level = EXCLUDED.level,
             source_book = EXCLUDED.source_book,
             fields = EXCLUDED.fields,
             description = EXCLUDED.description,
             search_text = EXCLUDED.search_text,
             last_import_id = EXCLUDED.last_import_id`,
          [
            internalId, category, name, level, tier,
            sourceBook, sourceBookId, '{}',
            JSON.stringify(fields), html, searchText,
            runId,
          ],
        );

        catImported++;
        if (verbose && catImported % 500 === 0) {
          log.debug(`  ${catImported} imported...`);
        }
      } catch (err) {
        catErrors++;
        if (verbose) log.warn(`  Failed ${entryId}: ${err}`);
      }
    }

    log.info(`  ${catId}: ${catImported} imported, ${catErrors} errors`);
    totalImported += catImported;
    totalErrors += catErrors;
  }

  // Finish import run
  await pool.query(
    `UPDATE import_runs SET finished_at = now(), status = 'completed', element_count = $2, error_count = $3
     WHERE id = $1`,
    [runId, totalImported, totalErrors],
  );

  log.info('');
  log.info('=== DM Import Summary ===');
  log.info(`Imported: ${totalImported}`);
  log.info(`Errors:   ${totalErrors}`);

  await pool.end();
  process.exit(totalErrors > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(2);
});
