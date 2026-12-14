/**
 * The row text of a pack, and the columns whose values are replaced on the way out.
 *
 * Postgres writes every row as JSON (row_to_json), so the server does all type conversion and
 * the same row gives the same text on every machine once the session settings in db.mjs are
 * fixed. The pack stores that text; the hashes are taken from that text; and a restored copy is
 * checked by asking its server for the same text again.
 *
 * Scrubbing happens in the same query: a scrubbed column is selected as a constant. Because the
 * constant replaces the value, running the query on a restored copy gives the same text as on
 * the source, so source, pack and copy all hash alike.
 */

/**
 * Columns replaced in every pack, with the neutral value each one gets and why.
 * `import_runs` records how the compendium was first imported; these three columns describe the
 * machine it ran on (a file path, the importer's options, free notes), not the game data.
 */
export const SCRUB_RULES = Object.freeze({
  import_runs: Object.freeze({
    source_file: Object.freeze({ value: null, reason: 'a file path on the machine that ran the import' }),
    options: Object.freeze({ value: {}, reason: "the importer's command-line options on that machine" }),
    notes: Object.freeze({ value: null, reason: 'free-text notes written at import time' }),
  }),
});

export function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/** A SQL constant of the given type for a neutral value (null, a string, a number, a boolean, or JSON). */
export function sqlLiteral(value, type) {
  const cast = `::${type}`;
  if (value === null || value === undefined) return `NULL${cast}`;
  const isJson = /^jsonb?$/.test(type);
  const text = isJson || typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `'${text.replace(/'/g, "''")}'${cast}`;
}

/**
 * Checks the scrub rules against a table's real columns. A rule that names a column the table
 * does not have stops the dump, so renaming a column cannot quietly end its scrubbing; a rule on
 * a primary-key column is refused because rows are ordered by it.
 */
export function scrubFor(table, columns, primaryKey = [], rules = SCRUB_RULES) {
  const tableRules = rules[table];
  if (!tableRules) return {};
  const names = new Set(columns.map(c => c.name));
  for (const col of Object.keys(tableRules)) {
    if (!names.has(col)) {
      throw new Error(`Scrub rule for ${table}.${col}, but ${table} has no column ${col}. Update SCRUB_RULES in scripts/data-pack/scrub.mjs.`);
    }
    if (primaryKey.includes(col)) {
      throw new Error(`Scrub rule for ${table}.${col}, which is part of the primary key. Rows are ordered by it; it cannot be replaced.`);
    }
  }
  return tableRules;
}

/** The select list for a table: plain columns, or the neutral constant where a rule applies. */
export function selectList(table, columns, { scrub = true, primaryKey = [], rules = SCRUB_RULES } = {}) {
  const tableRules = scrub ? scrubFor(table, columns, primaryKey, rules) : {};
  return columns
    .map(c => (Object.hasOwn(tableRules, c.name)
      ? `${sqlLiteral(tableRules[c.name].value, c.type)} AS ${quoteIdent(c.name)}`
      : quoteIdent(c.name)))
    .join(', ');
}

/**
 * The query that gives one line of row text per row, in primary-key order. Text keys are
 * ordered with the "C" collation, so the order (and with it the hash) does not depend on the
 * machine's locale.
 * @param {{ name: string, columns: { name: string, type: string }[], primaryKey: string[], collatable?: string[] }} table
 */
export function rowTextSql(table, { scrub = true, rules = SCRUB_RULES } = {}) {
  if (!table.primaryKey?.length) throw new Error(`${table.name} has no primary key; a pack needs one to order its rows.`);
  const collatable = new Set(table.collatable ?? []);
  const order = table.primaryKey
    .map(k => `t.${quoteIdent(k)}${collatable.has(k) ? ' COLLATE "C"' : ''}`)
    .join(', ');
  const list = selectList(table.name, table.columns, { scrub, primaryKey: table.primaryKey, rules });
  return `SELECT row_to_json(t)::text AS line FROM (SELECT ${list} FROM public.${quoteIdent(table.name)}) t ORDER BY ${order}`;
}

/** After the query, checks a parsed row really holds the neutral values (a second line of defence). */
export function assertScrubbed(table, row, rules = SCRUB_RULES) {
  const tableRules = rules[table];
  if (!tableRules) return;
  for (const [col, rule] of Object.entries(tableRules)) {
    if (JSON.stringify(row[col] ?? null) !== JSON.stringify(rule.value ?? null)) {
      throw new Error(`${table}.${col} was not scrubbed in the row text; refusing to write the pack.`);
    }
  }
}

/** The list the pack's header carries, so a reader can see what was replaced. */
export function scrubSummary(rules = SCRUB_RULES) {
  return Object.entries(rules).flatMap(([table, cols]) =>
    Object.entries(cols).map(([column, rule]) => ({ table, column, value: rule.value, reason: rule.reason })));
}
