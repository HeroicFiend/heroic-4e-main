/**
 * Import pipeline: XML file -> raw_elements -> entries -> relationships
 *
 * Three-phase design:
 *   Phase 1 (Raw): Stream-parse XML, batch insert into raw_elements.
 *   Phase 2 (Normalize): Normalize into entries, seed source books.
 *   Phase 3 (Relationships): Resolve cross-references into entry_relationships.
 *
 * This separation means we can re-run any phase independently.
 * Raw data is always preserved for re-processing.
 */

import type { RulesElementRaw } from '@heroic4e/shared';
import { parseXmlFile } from './parsers/xml-parser.js';
import { normalize, shouldCreateEntry } from './normalizer.js';
import { resolveRelationships } from './relationships.js';
import { abbreviateSource, classifyBook } from './enrichment/source-books.js';
import * as db from './db.js';
import * as log from './utils/logger.js';
import { hashFile } from './utils/hash.js';
import { stat } from 'node:fs/promises';

export interface PipelineOptions {
  xmlPath: string;
  dbUrl: string;
  dryRun: boolean;
  verbose: boolean;
  batchSize: number;
}

export interface PipelineResult {
  runId: string | null;
  rawElementsParsed: number;
  rawElementsInserted: number;
  entriesCreated: number;
  relationshipsResolved: number;
  sourceBooksSeeded: number;
  errors: number;
  durationMs: number;
}

export async function runPipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const start = Date.now();
  let runId: string | null = null;
  let rawElementsParsed = 0;
  let rawElementsInserted = 0;
  let entriesCreated = 0;
  let relationshipsResolved = 0;
  let sourceBooksSeeded = 0;
  let errors = 0;

  // File info
  const fileStats = await stat(opts.xmlPath);
  const fileSizeMb = (fileStats.size / 1024 / 1024).toFixed(1);
  log.info(`Source file: ${opts.xmlPath} (${fileSizeMb} MB)`);

  // Hash for provenance
  log.info('Computing file hash...');
  const fileHash = await hashFile(opts.xmlPath);
  log.info(`File hash: ${fileHash.substring(0, 16)}...`);

  // Connect to DB
  if (!opts.dryRun) {
    db.connect(opts.dbUrl);
    runId = await db.createImportRun('cb_xml', opts.xmlPath, fileHash, {
      dryRun: opts.dryRun,
      verbose: opts.verbose,
      batchSize: opts.batchSize,
    }, false);
    log.info(`Import run: ${runId}`);
  } else {
    log.info('DRY RUN — parsing only, no database writes');
  }

  // ── Phase 1: Parse XML → raw_elements ────────────────────

  log.info('Phase 1: Parsing XML...');
  const elementBuffer: RulesElementRaw[] = [];
  const sourceBooks = new Set<string>();
  const typeCounts: Record<string, number> = {};

  const { totalElements, totalBytes } = await parseXmlFile(opts.xmlPath, {
    onElement(el) {
      rawElementsParsed++;
      typeCounts[el.type] = (typeCounts[el.type] || 0) + 1;

      if (el.source) sourceBooks.add(el.source);

      if (!opts.dryRun) {
        elementBuffer.push(el);

        // Flush batch
        if (elementBuffer.length >= opts.batchSize) {
          // We'll flush synchronously later — collect now
        }
      }

      if (opts.verbose && rawElementsParsed % 5000 === 0) {
        log.debug(`  parsed ${rawElementsParsed} elements...`);
      }
    },

    onError(err) {
      errors++;
      log.warn(`XML parse error: ${err.message}`);
    },

    onProgress(bytes) {
      // Progress updates are handled by element count instead
    },
  });

  log.info(`Phase 1 complete: ${rawElementsParsed} elements parsed from ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);

  // Log type distribution
  const sorted = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]);
  if (opts.verbose) {
    for (const [type, count] of sorted) {
      log.debug(`  ${type}: ${count}`);
    }
  } else {
    log.info(`Top types: ${sorted.slice(0, 8).map(([t, c]) => `${t}(${c})`).join(', ')}`);
  }

  // Batch insert raw elements
  if (!opts.dryRun && elementBuffer.length > 0) {
    log.info(`Inserting ${elementBuffer.length} raw elements in batches of ${opts.batchSize}...`);

    for (let i = 0; i < elementBuffer.length; i += opts.batchSize) {
      const batch = elementBuffer.slice(i, i + opts.batchSize);
      try {
        const inserted = await db.insertRawElementsBatch(runId!, batch);
        rawElementsInserted += inserted;
        if (opts.verbose) {
          log.debug(`  batch ${Math.floor(i / opts.batchSize) + 1}: ${inserted} inserted`);
        }
      } catch (err) {
        errors++;
        log.error(`Batch insert failed at offset ${i}: ${err}`);
      }
    }

    log.info(`Raw elements inserted: ${rawElementsInserted}`);
  }

  // ── Phase 1.5: Seed source books ─────────────────────────

  if (!opts.dryRun) {
    log.info(`Seeding ${sourceBooks.size} source books...`);
    const bookIdMap = new Map<string, string>();

    for (const bookName of sourceBooks) {
      try {
        const abbrev = abbreviateSource(bookName);
        const bookType = classifyBook(bookName);
        const bookId = await db.upsertSourceBook(bookName, abbrev, bookType);
        bookIdMap.set(bookName, bookId);
        sourceBooksSeeded++;
      } catch (err) {
        log.warn(`Failed to seed source book "${bookName}": ${err}`);
      }
    }

    log.info(`Source books seeded: ${sourceBooksSeeded}`);

    // ── Phase 2: Normalize → entries ─────────────────────────

    log.info('Phase 2: Normalizing into entries...');
    let processed = 0;

    for (const el of elementBuffer) {
      if (!shouldCreateEntry(el)) continue;

      try {
        const entry = normalize(el);
        // Resolve source book ID
        if (entry.sourceBook && bookIdMap.has(entry.sourceBook)) {
          entry.sourceBookId = bookIdMap.get(entry.sourceBook)!;
        }
        await db.upsertEntry(entry, runId!);
        entriesCreated++;
      } catch (err) {
        errors++;
        if (opts.verbose) {
          log.warn(`Failed to normalize ${el.type}/${el.name}: ${err}`);
        }
        await db.insertParseIssue(runId!, el.internalId, 'error', 'normalize_error',
          `Failed to normalize: ${err}`, { type: el.type, name: el.name });
      }

      processed++;
      if (opts.verbose && processed % 2000 === 0) {
        log.debug(`  normalized ${processed} / ${entriesCreated} created...`);
      }
    }

    log.info(`Phase 2 complete: ${entriesCreated} entries created from ${processed} normalizable elements`);

    // ── Phase 3: Resolve relationships ─────────────────────

    const relResult = await resolveRelationships(elementBuffer, opts.verbose);
    relationshipsResolved = relResult.resolved;

  } else {
    // Dry run summary
    let wouldCreate = 0;
    for (const el of []) { /* no buffer in dry run */ }
    // Count from type distribution instead
    const importableTypes = new Set([
      'Race', 'Background', 'Theme', 'Class', 'Hybrid Class',
      'Paragon Path', 'Epic Destiny', 'Feat', 'Power', 'Ritual',
      'Deity', 'Magic Item', 'Gear', 'Weapon', 'Armor',
      'Companion', 'Associate', 'Familiar',
      'Class Feature', 'Racial Trait', 'Proficiency', 'Ritual Scroll',
      'Item Set', 'Item Set Benefit', 'Superior Implement',
      'Weapon Property', 'Weapon Group', 'Domain', 'Skill', 'Language',
    ]);
    for (const [type, count] of sorted) {
      if (importableTypes.has(type)) wouldCreate += count;
    }
    log.info(`Dry run: would create ~${wouldCreate} entries from ${rawElementsParsed} elements`);
  }

  // ── Finalize ─────────────────────────────────────────────

  if (!opts.dryRun && runId) {
    await db.finishImportRun(runId, errors > 0 ? 'completed' : 'completed', rawElementsParsed, errors);
  }

  const durationMs = Date.now() - start;
  return {
    runId,
    rawElementsParsed,
    rawElementsInserted,
    entriesCreated,
    relationshipsResolved,
    sourceBooksSeeded,
    errors,
    durationMs,
  };
}
