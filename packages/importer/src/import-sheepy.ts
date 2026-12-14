#!/usr/bin/env node
/**
 * Sheep-y DM data importer.
 *
 * Imports DM-only categories (Monster, Trap, Disease, Poison, Glossary)
 * from a Sheep-y raw JSON export file.
 *
 * Player categories are SKIPPED — our XML pipeline is authoritative for those.
 * All imported entries get source_system = 'sheepy_export' for clear provenance.
 *
 * Usage:
 *   node --import tsx packages/importer/src/import-sheepy.ts --file data/raw/sheepy-export.json
 *   node --import tsx packages/importer/src/import-sheepy.ts --file data/raw/sheepy-export.json --dry-run
 */

import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import pg from 'pg';
import { parseSheepyJson } from './parsers/sheepy-json-parser.js';
import { hashFile, hashString } from './utils/hash.js';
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
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: 'string', short: 'f' },
      db: { type: 'string', short: 'd' },
      'dry-run': { type: 'boolean', default: false },
      verbose: { type: 'boolean', short: 'v', default: false },
    },
    strict: true,
  });

  if (!values.file) {
    console.error('Usage: import-sheepy --file <path-to-sheepy-export.json> [--dry-run] [--verbose]');
    process.exit(1);
  }

  const dryRun = values['dry-run'] ?? false;
  const verbose = values.verbose ?? false;
  if (verbose) setLogLevel('debug');

  const filePath = resolve(values.file);
  const dbUrl = values.db ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';

  log.info('=== Sheep-y DM Data Import ===');
  log.info(`File: ${filePath}`);
  log.info(`Dry run: ${dryRun}`);

  // Parse the JSON
  const result = await parseSheepyJson(filePath);
  log.info(`Export date: ${result.exportDate ?? 'unknown'}`);

  if (dryRun) {
    log.info('DRY RUN — would import:');
    for (const [cat, count] of Object.entries(result.categoryCounts)) {
      log.info(`  ${cat}: ${count}`);
    }
    log.info(`Total: ${result.entries.length} DM entries`);
    log.info('Skipped player categories:');
    for (const s of result.skippedCategories) {
      log.info(`  ${s}`);
    }
    process.exit(0);
  }

  // Connect to DB
  const pool = new Pool({ connectionString: dbUrl });
  const fileHash = await hashFile(filePath);

  // Create import run
  const { rows: [run] } = await pool.query(
    `INSERT INTO import_runs (source_system, source_file, source_hash, status, options)
     VALUES ('sheepy_export', $1, $2, 'running', $3) RETURNING id`,
    [filePath, fileHash, JSON.stringify({ dryRun, verbose, exportDate: result.exportDate })],
  );
  const runId = run.id;
  log.info(`Import run: ${runId}`);

  // Seed source books from entries
  const sourceBooks = new Set<string>();
  for (const entry of result.entries) {
    if (entry.sourceBook) sourceBooks.add(entry.sourceBook);
  }
  for (const book of sourceBooks) {
    await pool.query(
      `INSERT INTO source_books (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`,
      [book],
    );
  }
  log.info(`Source books checked: ${sourceBooks.size}`);

  // Import entries
  let imported = 0;
  let errors = 0;

  for (const entry of result.entries) {
    try {
      // Keys AND values — see import-dm.ts note; must match migration 053.
      const searchText = [
        entry.name,
        entry.sourceBook ?? '',
        Object.entries(entry.fields)
          .filter(([k]) => !k.startsWith('_'))
          .map(([k, v]) => `${k} ${v}`).join(' '),
        stripHtml(entry.contentHtml),
      ].join(' ');

      // Resolve source_book_id
      let sourceBookId: string | null = null;
      if (entry.sourceBook) {
        const { rows } = await pool.query('SELECT id FROM source_books WHERE name = $1', [entry.sourceBook]);
        if (rows[0]) sourceBookId = rows[0].id;
      }

      await pool.query(
        `INSERT INTO entries (
           internal_id, category, name, level, tier,
           source_book, source_book_id, keywords,
           fields, flavor, description, rules_text, search_text,
           source_system, first_import_id, last_import_id
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8,
           $9, $10, $11, $12, $13,
           'sheepy_export', $14, $14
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
          entry.url,                                    // internal_id (Sheep-y URL as unique ID)
          entry.category,
          entry.name,
          entry.level,
          entry.level !== null ? (entry.level <= 10 ? 'heroic' : entry.level <= 20 ? 'paragon' : 'epic') : null,
          entry.sourceBook,
          sourceBookId,
          '{}',                                         // keywords (not in Sheep-y export metadata)
          JSON.stringify(entry.fields),
          null,                                         // flavor (embedded in Content HTML)
          entry.contentHtml,                            // description = full HTML content
          null,                                         // rules_text (not structured in Sheep-y)
          searchText,
          runId,
        ],
      );
      imported++;

      if (verbose && imported % 500 === 0) {
        log.debug(`  ${imported} imported...`);
      }
    } catch (err) {
      errors++;
      if (verbose) log.warn(`Failed to import ${entry.name}: ${err}`);
    }
  }

  // Finish import run
  await pool.query(
    `UPDATE import_runs SET finished_at = now(), status = 'completed', element_count = $2, error_count = $3
     WHERE id = $1`,
    [runId, imported, errors],
  );

  log.info('');
  log.info('=== Sheep-y DM Import Summary ===');
  log.info(`Imported: ${imported}`);
  log.info(`Errors:   ${errors}`);
  for (const [cat, count] of Object.entries(result.categoryCounts)) {
    log.info(`  ${cat}: ${count}`);
  }

  await pool.end();
  process.exit(errors > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(2);
});
