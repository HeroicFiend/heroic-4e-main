#!/usr/bin/env node
/**
 * Heroic 4e Import CLI
 *
 * Usage:
 *   node --import tsx packages/importer/src/cli.ts --file combined.dnd40.xml
 *   node --import tsx packages/importer/src/cli.ts --file combined.dnd40.xml --dry-run
 *   node --import tsx packages/importer/src/cli.ts --file combined.dnd40.xml --verbose
 */

import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { runPipeline } from './pipeline.js';
import { setLogLevel } from './utils/logger.js';
import * as db from './db.js';

function printUsage() {
  console.log(`
Heroic 4e XML Import Pipeline

Usage:
  npm run import -- --file <path> [options]

Options:
  --file, -f <path>     Path to combined.dnd40.xml
  --db <url>            PostgreSQL connection string (default: env DATABASE_URL)
  --dry-run             Parse and validate without database writes
  --verbose, -v         Debug-level logging
  --batch-size <n>      Batch insert size (default: 2000)
  --help, -h            Show this help
`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: 'string', short: 'f' },
      db: { type: 'string', short: 'd' },
      'dry-run': { type: 'boolean', default: false },
      verbose: { type: 'boolean', short: 'v', default: false },
      'batch-size': { type: 'string', default: '2000' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  if (values.help) {
    printUsage();
    process.exit(0);
  }

  if (!values.file) {
    console.error('Error: --file is required.\n');
    printUsage();
    process.exit(1);
  }

  const dryRun = values['dry-run'] ?? false;
  const verbose = values.verbose ?? false;
  if (verbose) setLogLevel('debug');

  const result = await runPipeline({
    xmlPath: resolve(values.file),
    dbUrl: values.db ?? process.env.DATABASE_URL ?? 'postgresql://localhost:5432/heroic4e',
    dryRun,
    verbose,
    batchSize: parseInt(values['batch-size'] ?? '2000', 10),
  });

  // Summary
  console.log('\n╔══════════════════════════════════╗');
  console.log('║     IMPORT SUMMARY               ║');
  console.log('╠══════════════════════════════════╣');
  console.log(`║ Run ID:      ${(result.runId ?? 'dry-run').substring(0, 18).padEnd(18)} ║`);
  console.log(`║ Elements:    ${String(result.rawElementsParsed).padEnd(18)} ║`);
  console.log(`║ Inserted:    ${String(result.rawElementsInserted).padEnd(18)} ║`);
  console.log(`║ Entries:     ${String(result.entriesCreated).padEnd(18)} ║`);
  console.log(`║ Relations:   ${String(result.relationshipsResolved).padEnd(18)} ║`);
  console.log(`║ Sources:     ${String(result.sourceBooksSeeded).padEnd(18)} ║`);
  console.log(`║ Errors:      ${String(result.errors).padEnd(18)} ║`);
  console.log(`║ Duration:    ${(result.durationMs / 1000).toFixed(1).padEnd(14)}sec ║`);
  console.log('╚══════════════════════════════════╝');

  await db.disconnect();
  process.exit(result.errors > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(2);
});
