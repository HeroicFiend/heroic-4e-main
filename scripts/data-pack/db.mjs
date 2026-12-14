/**
 * Database helpers shared by dump, restore and verify. Uses only the `pg` package.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createTableHasher } from './format.mjs';
import { qualifiedName } from './tables.mjs';
import { quoteIdent, rowTextSql } from './scrub.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MIGRATIONS_DIR = path.join(REPO_ROOT, 'packages', 'db', 'migrations');
export const MIGRATE_SCRIPT = path.join(REPO_ROOT, 'packages', 'db', 'migrate.js');

/** The local development server's stock values (scripts/dev-db.js). */
export const LOCAL_DATABASE_URL = 'postgresql://postgres:postgres@localhost:5433/heroic4e';

/**
 * Settings that change how values print. Fixed on every connection so the row text, and so the
 * hashes, are the same on every machine whatever the server's own defaults are.
 */
export const SESSION_SETTINGS = Object.freeze([
  ['TimeZone', 'UTC'],
  ['DateStyle', 'ISO, YMD'],
  ['IntervalStyle', 'postgres'],
  ['extra_float_digits', '1'],
  ['bytea_output', 'hex'],
  ['client_encoding', 'UTF8'],
  ['standard_conforming_strings', 'on'],
  ['lc_monetary', 'C'],
  ['lc_numeric', 'C'],
  ['search_path', 'public'],
]);

export function maskUrl(url) {
  return String(url).replace(/(\/\/[^:/@]+):[^@/]*@/, '$1:****@');
}

/** Small argument reader: --name value, --name=value, and bare --flag. */
export function parseArgs(argv, { flags = [], values = [] } = {}) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (flags.includes(name)) {
      if (eq !== -1) throw new Error(`--${name} takes no value`);
      out[name] = true;
    } else if (values.includes(name)) {
      const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      if (value === undefined || value === '') throw new Error(`--${name} needs a value`);
      out[name] = value;
    } else {
      throw new Error(`Unknown option: --${name}`);
    }
  }
  return out;
}

export async function connect(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  for (const [name, value] of SESSION_SETTINGS) {
    await client.query(`SELECT set_config($1, $2, false)`, [name, value]);
  }
  const { rows } = await client.query(`SELECT current_setting('server_encoding') AS enc, current_setting('server_version') AS version`);
  if (rows[0].enc !== 'UTF8') {
    await client.end();
    throw new Error(`The database uses ${rows[0].enc}; a pack needs a UTF8 database so text is stored unchanged.`);
  }
  client.serverVersion = rows[0].version;
  return client;
}

/** Every table that can hold rows, outside the system schemas, as qualifiedName gives them. */
export async function listTables(client) {
  const { rows } = await client.query(`
    SELECT n.nspname AS schema, c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'm', 'f')
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg\\_toast%' AND n.nspname NOT LIKE 'pg\\_temp%'
    ORDER BY 1, 2`);
  return rows.map(r => qualifiedName(r.schema, r.name));
}

/** Every foreign key between tables, as { table, references }. */
export async function listForeignKeys(client) {
  const { rows } = await client.query(`
    SELECT cn.nspname AS schema, c.relname AS table, rn.nspname AS ref_schema, r.relname AS references
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace cn ON cn.oid = c.relnamespace
    JOIN pg_class r ON r.oid = k.confrelid JOIN pg_namespace rn ON rn.oid = r.relnamespace
    WHERE k.contype = 'f'`);
  return rows.map(r => ({ table: qualifiedName(r.schema, r.table), references: qualifiedName(r.ref_schema, r.references) }));
}

/**
 * A public table's columns as a pack sees them. Generated columns are left out: Postgres
 * computes them again on load. Identity columns and sequence defaults are reported so the
 * caller can refuse them (a restore does not set sequences).
 */
export async function describeTable(client, name) {
  const cols = await client.query(`
    SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
           a.attgenerated <> '' AS generated, a.attidentity <> '' AS identity,
           a.attcollation <> 0 AS collatable,
           pg_get_expr(d.adbin, d.adrelid) AS default_expr
    FROM pg_attribute a
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attnum`, [`public.${quoteIdent(name)}`]);
  if (!cols.rows.length) throw new Error(`Table ${name} was not found.`);
  const pk = await client.query(`
    SELECT a.attname AS name
    FROM pg_index i
    JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE i.indrelid = to_regclass($1) AND i.indisprimary
    ORDER BY k.ord`, [`public.${quoteIdent(name)}`]);
  const all = cols.rows;
  return {
    name,
    columns: all.filter(c => !c.generated).map(c => ({ name: c.name, type: c.type })),
    generated: all.filter(c => c.generated).map(c => c.name),
    identity: all.filter(c => c.identity).map(c => c.name),
    sequenceDefaults: all.filter(c => /nextval\(/i.test(c.default_expr ?? '')).map(c => c.name),
    collatable: all.filter(c => c.collatable).map(c => c.name),
    primaryKey: pk.rows.map(r => r.name),
  };
}

/**
 * Row text of a table, in batches, through a cursor so a large table is never held in memory.
 * Must run inside a transaction.
 * @param {(line: string) => (void|Promise<void>)} onLine
 */
export async function streamRowText(client, table, onLine, { scrub = true, batch = 1000 } = {}) {
  const cursor = 'h4e_pack_rows';
  await client.query(`DECLARE ${cursor} NO SCROLL CURSOR FOR ${rowTextSql(table, { scrub })}`);
  try {
    for (;;) {
      const { rows } = await client.query(`FETCH FORWARD ${batch} FROM ${cursor}`);
      for (const r of rows) await onLine(r.line);
      if (rows.length < batch) break;
    }
  } finally {
    await client.query(`CLOSE ${cursor}`);
  }
}

/** Count and hash of a table, computed by the server's row text. Must run inside a transaction. */
export async function tableDigest(client, table, { scrub = true } = {}) {
  const hasher = createTableHasher();
  await streamRowText(client, table, line => hasher.add(line), { scrub });
  return hasher.result();
}

/**
 * Values whose row text could not tell them apart from another value, so a copy could differ
 * without its hash showing it: a JSON `null` stored in a json/jsonb column reads back as SQL
 * NULL, and an array whose first index is not 1 loses that index in JSON.
 * Returns a list of "table.column: N row(s) ..." problems.
 */
export async function lossyValues(client, table) {
  const problems = [];
  for (const c of table.columns) {
    const col = quoteIdent(c.name);
    let sql = null;
    let what = '';
    if (/^jsonb?$/.test(c.type)) {
      sql = `SELECT count(*)::int AS n FROM public.${quoteIdent(table.name)} WHERE ${col} IS NOT NULL AND ${col}::text = 'null'`;
      what = 'hold a JSON null, which would load back as SQL NULL';
    } else if (c.type.endsWith('[]')) {
      sql = `SELECT count(*)::int AS n FROM public.${quoteIdent(table.name)} WHERE ${col} IS NOT NULL AND cardinality(${col}) > 0 AND array_lower(${col}, 1) <> 1`;
      what = 'hold an array that does not start at index 1, which JSON cannot keep';
    }
    if (!sql) continue;
    const { rows } = await client.query(sql);
    if (rows[0].n) problems.push(`${table.name}.${c.name}: ${rows[0].n} row(s) ${what}`);
  }
  return problems;
}

export async function migrationNames(client) {
  const exists = await client.query(`SELECT to_regclass('public._migrations') IS NOT NULL AS ok`);
  if (!exists.rows[0].ok) return null;
  const { rows } = await client.query(`SELECT name FROM public._migrations ORDER BY name COLLATE "C"`);
  return rows.map(r => r.name);
}

/** True when a public table of that name exists. */
export async function tableExists(client, name) {
  const { rows } = await client.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`public.${quoteIdent(name)}`]);
  return rows[0].ok;
}

/** True when a public table exists and holds at least one row. */
export async function hasRows(client, name) {
  if (!(await tableExists(client, name))) return false;
  const { rows } = await client.query(`SELECT EXISTS (SELECT 1 FROM public.${quoteIdent(name)}) AS any`);
  return rows[0].any;
}

/**
 * Is `child` the folder `parent` or inside it? Pass real paths (fs.realpathSync.native);
 * on Windows path.relative ignores letter case.
 */
export function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
