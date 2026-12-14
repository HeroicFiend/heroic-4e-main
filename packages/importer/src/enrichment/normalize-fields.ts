/**
 * Field normalization enrichment.
 *
 * Applies conservative, provenance-tracked normalizations to imported data.
 * Every change is logged to the enrichments table with method, original value,
 * and confidence level.
 *
 * Rules:
 * 1. Never overwrite raw XML-sourced values without provenance
 * 2. Casing fixes are high-confidence, automatic
 * 3. Derived fields (attack_type_base) are additive, never replace originals
 * 4. Uncertain mappings are logged at lower confidence
 */

import pg from 'pg';

interface EnrichmentLog {
  entryId: string;
  field: string;
  originalValue: string | null;
  newValue: string;
  method: string;
  confidence: 'high' | 'medium' | 'inferred';
}

export async function runFieldNormalization(
  pool: pg.Pool,
  verbose: boolean,
): Promise<{ updated: number; enrichmentsLogged: number }> {
  let updated = 0;
  let enrichmentsLogged = 0;

  // ── 1. powerUsage casing normalization ─────────────────────
  // "At-will" (12 rows) -> "At-Will" to match the dominant convention.
  // This is a pure casing fix — no semantic change.

  console.log('Enrichment: powerUsage casing normalization...');
  const puResult = await pool.query(`
    UPDATE entries SET power_usage = 'At-Will'
    WHERE power_usage = 'At-will'
    RETURNING id, power_usage
  `);
  const puFixed = puResult.rowCount ?? 0;
  updated += puFixed;
  console.log(`  Fixed ${puFixed} "At-will" -> "At-Will"`);

  // Log each to enrichments table
  for (const row of puResult.rows) {
    await logEnrichment(pool, {
      entryId: row.id,
      field: 'power_usage',
      originalValue: 'At-will',
      newValue: 'At-Will',
      method: 'casing_normalization',
      confidence: 'high',
    });
    enrichmentsLogged++;
  }

  // ── 2. attack_type_base derivation ─────────────────────────
  // Extract base attack delivery type from the full attack_type string.
  // Pattern: first word(s) before any number or detail.
  // "Melee weapon" -> "Melee"
  // "Close burst 3" -> "Close"
  // "Area burst 1 within 10 squares" -> "Area"
  // "Ranged 10" -> "Ranged"
  // "Personal" -> "Personal"
  // "Special" -> "Special"
  //
  // This is deterministic prefix extraction — high confidence.

  console.log('Enrichment: attack_type_base derivation...');

  // Map of prefix -> base type. Order matters (check longest prefixes first).
  const BASE_TYPE_MAP: Array<[RegExp, string]> = [
    [/^Melee/i, 'Melee'],
    [/^Ranged/i, 'Ranged'],
    [/^Close/i, 'Close'],
    [/^Area/i, 'Area'],
    [/^Aura/i, 'Area'],       // "Aura burst" is functionally an area effect
    [/^Personal/i, 'Personal'],
    [/^Special/i, 'Special'],
    [/^Varies/i, 'Special'],
    [/^Burst/i, 'Area'],      // Rare: "Burst 2 w/in 10..."
    [/^Range/i, 'Ranged'],    // Rare: "Range 5"
  ];

  // Fetch all entries with attack_type but no attack_type_base yet
  const atRows = await pool.query(`
    SELECT id, attack_type FROM entries
    WHERE attack_type IS NOT NULL AND attack_type != ''
    AND attack_type_base IS NULL
  `);

  let atResolved = 0;
  let atUnresolved = 0;

  for (const row of atRows.rows) {
    const original = row.attack_type.trim();
    let baseType: string | null = null;

    for (const [pattern, base] of BASE_TYPE_MAP) {
      if (pattern.test(original)) {
        baseType = base;
        break;
      }
    }

    if (baseType) {
      await pool.query(
        'UPDATE entries SET attack_type_base = $1 WHERE id = $2',
        [baseType, row.id],
      );
      atResolved++;
    } else {
      atUnresolved++;
      if (verbose) {
        console.log(`  Unresolved attack_type: "${original}"`);
      }
    }
  }

  updated += atResolved;
  console.log(`  Derived ${atResolved} attack_type_base values (${atUnresolved} unresolved)`);

  // Note: attack_type_base is derived deterministically from attack_type via prefix extraction.
  // Provenance is implicit — the method is documented here and in the column COMMENT.
  // We don't log 10k+ individual enrichment rows for a deterministic derivation.
  // The enrichments table is reserved for corrections and overrides, not computed columns.

  // ── 3. Verify class_name against relationships ─────────────
  // Don't change class_name (it serves as display-text-derived "power source").
  // Instead, log how many powers have confirmed class membership via relationships.

  console.log('Enrichment: className relationship audit...');
  const classAudit = await pool.query(`
    SELECT
      COUNT(*)::int as total_powers,
      COUNT(CASE WHEN class_name IS NOT NULL THEN 1 END)::int as has_class_name,
      (SELECT COUNT(DISTINCT from_entry_id)::int
       FROM entry_relationships r
       JOIN entries t ON t.id = r.to_entry_id
       WHERE r.relationship = 'belongs_to' AND t.category = 'class') as has_class_rel
    FROM entries WHERE category = 'power'
  `);
  const audit = classAudit.rows[0];
  console.log(`  Total powers: ${audit.total_powers}`);
  console.log(`  With class_name (display-derived): ${audit.has_class_name}`);
  console.log(`  With belongs_to class relationship: ${audit.has_class_rel}`);
  console.log(`  class_name is preserved as-is (display text extraction)`);
  console.log(`  Use entry_relationships for authoritative class membership queries`);

  // ── Summary ────────────────────────────────────────────────
  return { updated, enrichmentsLogged };
}

async function logEnrichment(
  pool: pg.Pool,
  log: EnrichmentLog,
): Promise<void> {
  await pool.query(
    `INSERT INTO enrichments (entry_id, field, value, source, confidence, reason)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (entry_id, field, source) DO UPDATE SET
       value = EXCLUDED.value,
       confidence = EXCLUDED.confidence,
       reason = EXCLUDED.reason`,
    [
      log.entryId,
      log.field,
      log.newValue,
      'computed',
      log.confidence,
      `Method: ${log.method}. Original: ${log.originalValue ?? 'null'}`,
    ],
  );
}
