/**
 * Survey "dead parent" feats: entries with NO rules whose parameterized
 * "(X)" variants exist as separate feats. Taking the parent does nothing
 * (Discord report: Superior Implement Training) — candidates for exclusion
 * from the builder's feat picker.
 *
 * Usage: node scripts/survey-dead-parent-feats.mjs
 * Reads the LOCAL dev DB (structural survey — base rules, not curation).
 */
import pg from 'pg';

const client = new pg.Client(process.env.DATABASE_URL
  ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e');
await client.connect();

const { rows } = await client.query(`
  SELECT e.internal_id, e.name,
    (SELECT COUNT(*)::int FROM entries v
      WHERE v.category = 'feat' AND v.name LIKE e.name || ' (%') AS variants
  FROM entries e
  LEFT JOIN raw_elements re ON re.internal_id = e.internal_id
  WHERE e.category = 'feat'
    AND (re.rules IS NULL OR re.rules::text IN ('[]', 'null'))
    AND EXISTS (SELECT 1 FROM entries v
      WHERE v.category = 'feat' AND v.name LIKE e.name || ' (%')
  ORDER BY e.name`);

console.log(`${rows.length} rules-less parent feat(s) with "(X)" variants:`);
for (const r of rows) {
  console.log(`  ${r.internal_id} | ${r.name} | ${r.variants} variant(s)`);
}
await client.end();
