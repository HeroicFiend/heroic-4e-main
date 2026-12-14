/**
 * Database access layer for the import pipeline.
 *
 * Design notes:
 * - Uses batch inserts for raw_elements (38k rows)
 * - Upserts for entries (idempotent re-import)
 * - Connection pooling via pg.Pool
 */

import pg from 'pg';
import type { RulesElementRaw, RuleNode, SourceSystem } from '@heroic4e/shared';
import * as log from './utils/logger.js';

const { Pool } = pg;
let pool: pg.Pool | null = null;

export function connect(connectionString: string): pg.Pool {
  pool = new Pool({ connectionString, max: 4 });
  return pool;
}

export function getPool(): pg.Pool {
  if (!pool) throw new Error('Database not connected');
  return pool;
}

export async function disconnect(): Promise<void> {
  if (pool) { await pool.end(); pool = null; }
}

// ── Import Runs ──────────────────────────────────────────────

export async function createImportRun(
  sourceSystem: SourceSystem,
  sourceFile: string | null,
  sourceHash: string | null,
  options: Record<string, unknown>,
  dryRun: boolean,
): Promise<string> {
  const status = dryRun ? 'dry_run' : 'running';
  const { rows } = await getPool().query(
    `INSERT INTO import_runs (source_system, source_file, source_hash, status, options)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [sourceSystem, sourceFile, sourceHash, status, JSON.stringify(options)],
  );
  return rows[0].id;
}

export async function finishImportRun(
  runId: string, status: string, elementCount: number, errorCount: number,
): Promise<void> {
  await getPool().query(
    `UPDATE import_runs SET finished_at = now(), status = $2, element_count = $3, error_count = $4
     WHERE id = $1`,
    [runId, status, elementCount, errorCount],
  );
}

// ── Raw Elements (batch insert) ──────────────────────────────

/**
 * Batch insert raw elements for performance.
 * Uses multi-row VALUES with parameterized placeholders.
 * Each row has 15 columns. Batches of ~500 rows at a time to stay
 * under the 65535 parameter limit.
 */
export async function insertRawElementsBatch(
  importRunId: string,
  elements: RulesElementRaw[],
): Promise<number> {
  if (elements.length === 0) return 0;

  const COLS = 14; // columns per row (import_run_id is shared)
  const MAX_PER_BATCH = 400; // ~5600 params per batch, well under 65535
  let totalInserted = 0;

  for (let offset = 0; offset < elements.length; offset += MAX_PER_BATCH) {
    const batch = elements.slice(offset, offset + MAX_PER_BATCH);
    const values: unknown[] = [importRunId];
    const placeholders: string[] = [];
    let idx = 2; // $1 is importRunId

    for (const el of batch) {
      const refs = el.categoryRefs.length > 0 ? el.categoryRefs : null;
      placeholders.push(
        `($1, $${idx}, $${idx+1}, $${idx+2}, $${idx+3}, $${idx+4}, $${idx+5}, $${idx+6}, $${idx+7}, $${idx+8}, $${idx+9}, $${idx+10}, $${idx+11}::text[], $${idx+12}, $${idx+13})`
      );
      values.push(
        el.internalId,              // idx
        el.name,                    // idx+1
        el.type,                    // idx+2
        el.category,                // idx+3
        el.source || null,          // idx+4
        el.revisionDate,            // idx+5
        el.prereqs,                 // idx+6
        el.printPrereqs,            // idx+7
        el.flavor,                  // idx+8
        JSON.stringify(el.specifics), // idx+9
        JSON.stringify(el.rules),   // idx+10
        refs,                       // idx+11 (text[] via node-pg array handling)
        el.narrativeText,           // idx+12
        el.rawXml,                  // idx+13
      );
      idx += COLS;
    }

    const sql = `INSERT INTO raw_elements (
      import_run_id, internal_id, name, element_type, category,
      source_book, revision_date, prereqs, print_prereqs, flavor,
      specifics, rules, category_refs, narrative_text, raw_xml
    ) VALUES ${placeholders.join(',\n')}
    ON CONFLICT (import_run_id, internal_id) DO NOTHING`;

    const { rowCount } = await getPool().query(sql, values);
    totalInserted += rowCount ?? 0;
  }

  return totalInserted;
}

// ── Entries (upsert) ─────────────────────────────────────────

export interface EntryRow {
  internalId: string;
  category: string;
  name: string;
  level: number | null;
  tier: string | null;
  sourceBook: string | null;
  sourceBookId: string | null;
  keywords: string[];
  actionType: string | null;
  powerUsage: string | null;
  powerType: string | null;
  // Promoted power columns
  className: string | null;
  attackType: string | null;
  displayText: string | null;
  shortDescription: string | null;
  // Promoted item columns
  magicItemType: string | null;
  rarity: string | null;
  itemSlot: string | null;
  goldCost: number | null;
  // Prereqs
  prereqs: string | null;
  printPrereqs: string | null;
  // Content
  fields: Record<string, string>;
  flavor: string | null;
  description: string | null;
  rulesText: string | null;
  searchText: string;
  sourceSystem: SourceSystem;
}

export async function upsertEntry(entry: EntryRow, importRunId: string): Promise<string> {
  const { rows } = await getPool().query(
    `INSERT INTO entries (
       internal_id, category, name, level, tier,
       source_book, source_book_id, keywords, action_type, power_usage, power_type,
       class_name, attack_type, display_text, short_description,
       magic_item_type, rarity, item_slot, gold_cost,
       prereqs, print_prereqs,
       fields, flavor, description, rules_text, search_text,
       source_system, first_import_id, last_import_id
     ) VALUES (
       $1, $2, $3, $4, $5,
       $6, $7, $8, $9, $10, $11,
       $12, $13, $14, $15,
       $16, $17, $18, $19,
       $20, $21,
       $22, $23, $24, $25, $26,
       $27, $28, $28
     )
     ON CONFLICT (internal_id) DO UPDATE SET
       category = EXCLUDED.category,
       name = EXCLUDED.name,
       level = EXCLUDED.level,
       tier = EXCLUDED.tier,
       source_book = EXCLUDED.source_book,
       keywords = EXCLUDED.keywords,
       action_type = EXCLUDED.action_type,
       power_usage = EXCLUDED.power_usage,
       power_type = EXCLUDED.power_type,
       class_name = EXCLUDED.class_name,
       attack_type = EXCLUDED.attack_type,
       display_text = EXCLUDED.display_text,
       short_description = EXCLUDED.short_description,
       magic_item_type = EXCLUDED.magic_item_type,
       rarity = EXCLUDED.rarity,
       item_slot = EXCLUDED.item_slot,
       gold_cost = EXCLUDED.gold_cost,
       prereqs = EXCLUDED.prereqs,
       print_prereqs = EXCLUDED.print_prereqs,
       fields = EXCLUDED.fields,
       flavor = EXCLUDED.flavor,
       description = EXCLUDED.description,
       rules_text = EXCLUDED.rules_text,
       search_text = EXCLUDED.search_text,
       last_import_id = EXCLUDED.last_import_id
     RETURNING id`,
    [
      entry.internalId, entry.category, entry.name, entry.level, entry.tier,
      entry.sourceBook, entry.sourceBookId, entry.keywords,
      entry.actionType, entry.powerUsage, entry.powerType,
      entry.className, entry.attackType, entry.displayText, entry.shortDescription,
      entry.magicItemType, entry.rarity, entry.itemSlot, entry.goldCost,
      entry.prereqs, entry.printPrereqs,
      JSON.stringify(entry.fields), entry.flavor, entry.description,
      entry.rulesText, entry.searchText,
      entry.sourceSystem, importRunId,
    ],
  );
  return rows[0].id;
}

// ── Source Books ──────────────────────────────────────────────

export async function upsertSourceBook(
  name: string, abbreviation?: string | null, bookType?: string | null,
): Promise<string> {
  const { rows } = await getPool().query(
    `INSERT INTO source_books (name, abbreviation, book_type)
     VALUES ($1, $2, $3)
     ON CONFLICT (name) DO UPDATE SET
       abbreviation = COALESCE(EXCLUDED.abbreviation, source_books.abbreviation),
       book_type = COALESCE(EXCLUDED.book_type, source_books.book_type)
     RETURNING id`,
    [name, abbreviation ?? null, bookType ?? null],
  );
  return rows[0].id;
}

// ── Parse Issues ─────────────────────────────────────────────

export async function insertParseIssue(
  importRunId: string,
  internalId: string | null,
  severity: string,
  issueType: string,
  message: string,
  context: Record<string, unknown> = {},
): Promise<void> {
  await getPool().query(
    `INSERT INTO parse_issues (import_run_id, internal_id, severity, issue_type, message, context)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [importRunId, internalId, severity, issueType, message, JSON.stringify(context)],
  );
}

// ── Relationships ────────────────────────────────────────────

export async function insertRelationship(
  fromEntryId: string, toEntryId: string, relationship: string, metadata: Record<string, unknown> = {},
): Promise<void> {
  await getPool().query(
    `INSERT INTO entry_relationships (from_entry_id, to_entry_id, relationship, metadata)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (from_entry_id, to_entry_id, relationship) DO NOTHING`,
    [fromEntryId, toEntryId, relationship, JSON.stringify(metadata)],
  );
}

/** Lookup entry UUID by internal_id */
export async function getEntryIdByInternalId(internalId: string): Promise<string | null> {
  const { rows } = await getPool().query(
    'SELECT id FROM entries WHERE internal_id = $1',
    [internalId],
  );
  return rows[0]?.id ?? null;
}
