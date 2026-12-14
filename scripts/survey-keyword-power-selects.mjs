/**
 * Survey: Power select categories with keyword filters between the class
 * token and the usage token — "$$CLASS,beast form,at-will,1" (4+ parts).
 * These were silently dropped by getPowerSelectionsFromContext, which
 * assumed parts[1]=usage / parts[2]=level (Druid at-will bug,
 * Discord report 2026-07-23).
 *
 * Usage: node scripts/survey-keyword-power-selects.mjs        (local dev DB)
 *        DATABASE_URL=... node scripts/survey-keyword-power-selects.mjs (prod via proxy)
 *        PROD=1 node scripts/survey-keyword-power-selects.mjs   (prod via the proxy on 5433; the password secret and
 *                                                                project from scripts/lib/site-settings.mjs)
 */
import pg from 'pg';
import { execSync } from 'node:child_process';
import { dbPasswordCommand } from './lib/site-settings.mjs';

function connectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.PROD) {
    const pw = execSync(dbPasswordCommand('survey-keyword-power-selects'), { encoding: 'utf8' }).trim();
    return `postgresql://heroic4e_app:${encodeURIComponent(pw)}@127.0.0.1:5433/heroic4e`;
  }
  return 'postgresql://postgres:postgres@localhost:5433/heroic4e';
}

const KNOWN_USAGES = new Set([
  'at-will', 'encounter', 'daily', 'utility',
  'id_internal_category_at-will', 'id_internal_category_encounter',
  'id_internal_category_daily', 'id_internal_category_utility',
]);

const client = new pg.Client({ connectionString: connectionString() });
await client.connect();

const { rows } = await client.query(`
  SELECT re.internal_id, re.name, re.element_type, rule
  FROM raw_elements re, jsonb_array_elements(re.rules) AS rule
  WHERE rule->>'tag' = 'select'
    AND rule->'attrs'->>'type' = 'Power'
    AND rule->'attrs'->>'Category' LIKE '%,%,%,%'`);

console.log(`${rows.length} Power selects with 4+ category parts\n`);
const byShape = new Map();
for (const r of rows) {
  const cat = String(r.rule.attrs.Category);
  const parts = cat.split(',').map(s => s.trim());
  // Shape = category with the trailing level normalized away
  const shape = parts.slice(0, -1).join(',') + ',<lvl>';
  if (!byShape.has(shape)) byShape.set(shape, []);
  byShape.get(shape).push(`${r.name} [${r.element_type}] (${r.internal_id}) → ${cat}`);
}
for (const [shape, sources] of [...byShape.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const parts = shape.split(',');
  const usageOk = KNOWN_USAGES.has(parts[parts.length - 2].toLowerCase());
  console.log(`${String(sources.length).padStart(4)}  ${shape}  ${usageOk ? '' : '⚠ UNKNOWN USAGE TOKEN'}`);
  for (const s of sources.slice(0, 8)) console.log(`        ${s}`);
  if (sources.length > 8) console.log(`        … +${sources.length - 8} more`);
}
await client.end();
