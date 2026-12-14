/**
 * Which tables a data pack carries, which it never carries, and which are internal.
 *
 * Every table in the source database must be on exactly one of the three lists. A table on
 * none of them stops the dump: a new table that holds user data must not slip into a pack,
 * and a new compendium table must not be left out of one without anyone noticing.
 */

/** Compendium tables, in load order: a table comes after every table it points at. */
export const PACK_TABLES = Object.freeze([
  'import_runs',
  'source_books',
  'curation_patterns',
  'entries',
  'raw_elements',
  'entry_relationships',
  'enrichments',
  'curation_patches',
  'builder_recommendations',
  // 0.8.369: public site content by key (monster themes and templates, character templates; migration 106).
  'site_content',
]);

/** Tables that hold user accounts or user content. Never in a pack. */
export const NEVER_TABLES = Object.freeze([
  'users',
  'saved_characters',
  'saved_filters',
  'user_preferences',
  'user_source_settings',
  'homebrew_packs',
  'homebrew_pack_entries',
]);

/**
 * Internal tables, not in a pack either. The names in `_migrations` go into the pack's
 * header instead; `parse_issues` is the importer's own log.
 */
export const INTERNAL_TABLES = Object.freeze([
  '_migrations',
  'parse_issues',
]);

/**
 * Tables outside the `public` schema are named `schema.table`; public ones by their bare name,
 * which is how the lists above name them.
 */
export function qualifiedName(schema, table) {
  return schema === 'public' ? table : `${schema}.${table}`;
}

/**
 * Sorts the tables found in a database onto the three lists.
 * @param {string[]} found table names as `qualifiedName` gives them
 */
export function classifyTables(found, lists = { pack: PACK_TABLES, never: NEVER_TABLES, internal: INTERNAL_TABLES }) {
  const pack = new Set(lists.pack);
  const never = new Set(lists.never);
  const internal = new Set(lists.internal);
  const seen = new Set(found);
  const result = { pack: [], never: [], internal: [], unknown: [], missingPack: [] };
  for (const name of [...seen].sort()) {
    if (pack.has(name)) result.pack.push(name);
    else if (never.has(name)) result.never.push(name);
    else if (internal.has(name)) result.internal.push(name);
    else result.unknown.push(name);
  }
  result.missingPack = lists.pack.filter(name => !seen.has(name));
  return result;
}

/**
 * Throws unless every table found is on a list and every pack table is present.
 * The message asks for a decision rather than guessing one.
 */
export function assertKnownTables(found, lists) {
  const c = classifyTables(found, lists);
  const problems = [];
  if (c.unknown.length) {
    problems.push(
      `The database has table(s) that are on none of the lists in scripts/data-pack/tables.mjs: ${c.unknown.join(', ')}.\n` +
      'Decide for each one before making a pack: add it to PACK_TABLES if it is compendium data anyone may have,\n' +
      'to NEVER_TABLES if it holds users or anything they wrote, or to INTERNAL_TABLES if it is bookkeeping.',
    );
  }
  if (c.missingPack.length) {
    problems.push(
      `Pack table(s) missing from the database: ${c.missingPack.join(', ')}.\n` +
      'The database is older than this checkout: run the migrations on it first (npm run db:migrate), then make the pack.\n' +
      'If a table was removed on purpose, take it off PACK_TABLES instead.',
    );
  }
  if (problems.length) throw new Error(problems.join('\n\n'));
  return c;
}

/**
 * Checks that the pack's load order respects its foreign keys, and finds the tables outside
 * the pack that point into it (a restore must not empty compendium rows they still use).
 * @param {readonly string[]} order PACK_TABLES
 * @param {{ table: string, references: string }[]} foreignKeys every foreign key in the database
 * @returns {{ referencingOutside: string[] }}
 */
export function checkForeignKeys(order, foreignKeys) {
  const position = new Map(order.map((name, i) => [name, i]));
  const problems = [];
  const outside = new Set();
  for (const fk of foreignKeys) {
    const from = position.get(fk.table);
    const to = position.get(fk.references);
    if (from === undefined) {
      if (to !== undefined) outside.add(fk.table);
      continue;
    }
    if (to === undefined) {
      problems.push(`${fk.table} points at ${fk.references}, which is not a pack table: a pack could not be loaded on its own.`);
    } else if (to === from) {
      problems.push(`${fk.table} points at itself: rows would have to load parents first, which primary-key order does not promise.`);
    } else if (to > from) {
      problems.push(`${fk.table} points at ${fk.references}, which loads after it: move ${fk.references} earlier in PACK_TABLES.`);
    }
  }
  if (problems.length) throw new Error(`Foreign keys and PACK_TABLES disagree:\n  ${problems.join('\n  ')}`);
  return { referencingOutside: [...outside].sort() };
}
