#!/usr/bin/env node
/**
 * Enrichment CLI: applies post-import normalization and enrichment.
 *
 * Usage:
 *   node --import tsx packages/importer/src/enrich.ts
 *   node --import tsx packages/importer/src/enrich.ts --verbose
 */

import { parseArgs } from 'node:util';
import pg from 'pg';
import { runFieldNormalization } from './enrichment/normalize-fields.js';

const { Pool } = pg;

async function main() {
  const { values } = parseArgs({
    options: {
      db: { type: 'string', short: 'd' },
      verbose: { type: 'boolean', short: 'v', default: false },
    },
    strict: true,
  });

  const dbUrl = values.db ?? process.env.DATABASE_URL ?? 'postgresql://localhost:5433/heroic4e';
  const verbose = values.verbose ?? false;

  console.log('=== Heroic 4e Enrichment Pipeline ===\n');
  const pool = new Pool({ connectionString: dbUrl });

  try {
    // Verify connection
    const { rows } = await pool.query('SELECT COUNT(*)::int as count FROM entries');
    console.log(`Connected. ${rows[0].count} entries in database.\n`);

    const result = await runFieldNormalization(pool, verbose);

    console.log(`\n=== Enrichment complete ===`);
    console.log(`  Rows updated: ${result.updated}`);
    console.log(`  Enrichments logged: ${result.enrichmentsLogged}`);
  } finally {
    await pool.end();
  }
}

main().catch(err => {
  console.error('Enrichment failed:', err);
  process.exit(1);
});
