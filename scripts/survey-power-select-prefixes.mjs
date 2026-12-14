/**
 * Survey: distinct first-token prefixes of 3-part Power select categories
 * ("$$CLASS,at-will,1" → "$$CLASS"). Grounds the slot-vs-feature-pick
 * predicate in getPowerSelectionsFromContext (Half-Elf Dilettante bug).
 *
 * Usage: node scripts/survey-power-select-prefixes.mjs   (local dev DB)
 */
import pg from 'pg';

const client = new pg.Client(process.env.DATABASE_URL
  ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e');
await client.connect();

const { rows } = await client.query(`
  SELECT re.internal_id, re.name, rule
  FROM raw_elements re, jsonb_array_elements(re.rules) AS rule
  WHERE rule->>'tag' = 'select'
    AND rule->'attrs'->>'type' = 'Power'
    AND rule->'attrs'->>'Category' LIKE '%,%,%'`);

const byPrefix = new Map();
for (const r of rows) {
  const prefix = String(r.rule.attrs.Category).split(',')[0].trim();
  if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
  byPrefix.get(prefix).push(`${r.name} (${r.internal_id})`);
}
for (const [prefix, sources] of [...byPrefix.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${String(sources.length).padStart(4)}  ${prefix}`);
  if (sources.length <= 6) for (const s of sources) console.log(`        ${s}`);
}
await client.end();
