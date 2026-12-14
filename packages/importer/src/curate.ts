#!/usr/bin/env node
/**
 * Curation pipeline: identifies data quality issues and proposes patches.
 *
 * Runs pattern-based analysis against imported entries and writes
 * proposed patches to the curation_patches table. Does NOT modify
 * the entries table directly.
 *
 * Usage:
 *   node --import tsx packages/importer/src/curate.ts
 *   node --import tsx packages/importer/src/curate.ts --apply   (apply approved patches)
 *   node --import tsx packages/importer/src/curate.ts --verbose
 */

import { parseArgs } from 'node:util';
import pg from 'pg';

const { Pool } = pg;

// ── Pattern definitions ──────────────────────────────────────
// Each pattern identifies a recurring data quality issue and
// proposes a fix. Patterns are registered and their patches
// are traceable back to the pattern ID.

interface CurationPattern {
  id: string;
  description: string;
  affectedField: string;
  matchRule: string;
  transformRule: string;
  confidence: 'high' | 'medium' | 'low';
  run: (pool: pg.Pool) => Promise<PatchProposal[]>;
}

interface PatchProposal {
  entryId: string;
  internalId: string;
  category: string;
  field: string;
  originalValue: string | null;
  patchedValue: string;
  reason: string;
  sourceSystem: string;
}

// ── Pattern: long-form ability score prereqs ─────────────────
// "Strength 13" should match our checker which expects "Str 13"
// These are prereqs written as full words instead of abbreviations.

const PATTERN_LONG_ABILITY: CurationPattern = {
  id: 'prereq_long_ability',
  description: 'Normalize long-form ability prereqs (Strength 13 -> Str 13)',
  affectedField: 'prereqs',
  matchRule: 'prereqs contains full ability name + number (e.g. "strength 13")',
  transformRule: 'Replace full name with standard abbreviation',
  confidence: 'high',
  async run(pool) {
    const { rows } = await pool.query(`
      SELECT id, internal_id, category, prereqs, source_system
      FROM entries WHERE category = 'feat' AND prereqs IS NOT NULL
      AND prereqs ~* '(strength|constitution|dexterity|intelligence|wisdom|charisma) \\d'
    `);

    const abbrevMap: Record<string, string> = {
      strength: 'Str', constitution: 'Con', dexterity: 'Dex',
      intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
    };

    return rows.map(row => {
      let fixed = row.prereqs;
      for (const [full, abbr] of Object.entries(abbrevMap)) {
        fixed = fixed.replace(new RegExp(`${full} (\\d+)`, 'gi'), `${abbr} $1`);
      }
      return {
        entryId: row.id,
        internalId: row.internal_id,
        category: row.category,
        field: 'prereqs',
        originalValue: row.prereqs,
        patchedValue: fixed,
        reason: 'Normalize long-form ability names to standard abbreviations for prereq checking',
        sourceSystem: row.source_system,
      };
    }).filter(p => p.originalValue !== p.patchedValue);
  },
};

// ── Pattern: any X class prereqs ─────────────────────────────
// "Any martial class" — recognized 4e power source groupings.
// We can't fully resolve this without knowing all class power sources,
// but we can tag these prereqs as a known pattern for the builder.

const PATTERN_ANY_CLASS: CurationPattern = {
  id: 'prereq_any_class_source',
  description: 'Tag "any X class" prereqs with power source requirement',
  affectedField: 'prereqs',
  matchRule: 'prereqs contains "any martial/arcane/divine/primal/psionic/shadow class"',
  transformRule: 'No data change — register pattern for builder awareness',
  confidence: 'high',
  async run(pool) {
    const { rows } = await pool.query(`
      SELECT id, internal_id, category, prereqs, source_system
      FROM entries WHERE category = 'feat'
      AND prereqs ~* 'any (martial|arcane|divine|primal|psionic|shadow) class'
    `);
    // These are not patches to the prereqs field — they are metadata annotations.
    // For now, we just register the count. The builder can handle "any X class"
    // by checking the selected class's power source.
    return []; // No patches — just count registration
  },
};

// ── Pattern: X racial power prereqs ──────────────────────────
// "fey step racial power" — these reference specific racial powers.
// We can normalize them to a consistent format for builder matching.

const PATTERN_RACIAL_POWER_PREREQ: CurationPattern = {
  id: 'prereq_racial_power',
  description: 'Normalize "X racial power" prereqs to consistent format',
  affectedField: 'prereqs',
  matchRule: 'prereqs contains "X racial power" where X is a known racial power name',
  transformRule: 'No data change needed — register pattern so builder can match against granted racial powers',
  confidence: 'high',
  async run(pool) {
    const { rows } = await pool.query(`
      SELECT id, internal_id, category, prereqs, source_system
      FROM entries WHERE category = 'feat'
      AND prereqs ~* '\\w+ racial power'
    `);
    return []; // Register count only — builder already checks granted powers via relationships
  },
};

// ── Pattern: powers with no level ────────────────────────────
// 1,286 powers have no level. Many of these are racial/class feature powers
// that are granted rather than selected. For builder, level NULL means
// "available at any level" which is correct for granted powers.
// But some may genuinely have a derivable level from their display_text.

const PATTERN_POWER_MISSING_LEVEL: CurationPattern = {
  id: 'power_missing_level',
  description: 'Derive power level from display_text where possible',
  affectedField: 'level',
  matchRule: 'power has NULL level but display_text contains a level number',
  transformRule: 'Extract level from display_text pattern "ClassName Attack N" or "ClassName Utility N"',
  confidence: 'medium',
  async run(pool) {
    const { rows } = await pool.query(`
      SELECT id, internal_id, category, level, display_text, source_system
      FROM entries WHERE category = 'power' AND level IS NULL
      AND display_text IS NOT NULL AND display_text ~ '\\d+'
    `);

    return rows.map(row => {
      const match = row.display_text.match(/(?:Attack|Utility)\s+(\d+)/);
      if (!match) return null;
      const level = parseInt(match[1], 10);
      if (isNaN(level) || level < 1 || level > 30) return null;
      return {
        entryId: row.id,
        internalId: row.internal_id,
        category: row.category,
        field: 'level',
        originalValue: null,
        patchedValue: String(level),
        reason: `Level ${level} derived from display_text "${row.display_text}"`,
        sourceSystem: row.source_system,
      };
    }).filter(Boolean) as PatchProposal[];
  },
};

// ── Pattern: powers with no class_name ───────────────────────
// 658 powers have no class_name. Try to extract from display_text.

const PATTERN_POWER_MISSING_CLASS: CurationPattern = {
  id: 'power_missing_class_name',
  description: 'Derive class_name from display_text for powers missing it',
  affectedField: 'class_name',
  matchRule: 'power has NULL class_name but display_text starts with a word before Attack/Utility/Power',
  transformRule: 'Extract the word(s) before "Attack", "Utility", "Power", or "Racial" from display_text',
  confidence: 'medium',
  async run(pool) {
    const { rows } = await pool.query(`
      SELECT id, internal_id, category, class_name, display_text, source_system
      FROM entries WHERE category = 'power' AND class_name IS NULL
      AND display_text IS NOT NULL
    `);

    return rows.map(row => {
      const match = row.display_text.match(/^(.+?)\s+(?:Attack|Utility|Feature|Racial Power|Power)/);
      if (!match) return null;
      const className = match[1].trim();
      if (!className || className.length > 40) return null;
      return {
        entryId: row.id,
        internalId: row.internal_id,
        category: row.category,
        field: 'class_name',
        originalValue: null,
        patchedValue: className,
        reason: `class_name "${className}" derived from display_text "${row.display_text}"`,
        sourceSystem: row.source_system,
      };
    }).filter(Boolean) as PatchProposal[];
  },
};

// ── All patterns ─────────────────────────────────────────────

const ALL_PATTERNS: CurationPattern[] = [
  PATTERN_LONG_ABILITY,
  PATTERN_ANY_CLASS,
  PATTERN_RACIAL_POWER_PREREQ,
  PATTERN_POWER_MISSING_LEVEL,
  PATTERN_POWER_MISSING_CLASS,
];

// ── Main ─────────────────────────────────────────────────────

async function main() {
  const { values } = parseArgs({
    options: {
      db: { type: 'string' },
      apply: { type: 'boolean', default: false },
      verbose: { type: 'boolean', short: 'v', default: false },
    },
    strict: true,
  });

  const dbUrl = values.db ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';
  const pool = new Pool({ connectionString: dbUrl });
  const verbose = values.verbose ?? false;
  const shouldApply = values.apply ?? false;

  console.log('=== Heroic 4e Curation Pipeline ===\n');

  // Register patterns
  for (const pattern of ALL_PATTERNS) {
    await pool.query(
      `INSERT INTO curation_patterns (id, description, affected_field, match_rule, transform_rule, confidence)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description`,
      [pattern.id, pattern.description, pattern.affectedField, pattern.matchRule, pattern.transformRule, pattern.confidence],
    );
  }

  // Run each pattern
  let totalProposed = 0;

  for (const pattern of ALL_PATTERNS) {
    console.log(`Pattern: ${pattern.id}`);
    console.log(`  ${pattern.description}`);

    const proposals = await pattern.run(pool);
    console.log(`  Found: ${proposals.length} patches`);

    if (proposals.length === 0) {
      // Update count
      await pool.query('UPDATE curation_patterns SET entry_count = 0 WHERE id = $1', [pattern.id]);

      // Count affected entries for pattern-only registrations (no patches)
      if (pattern.id === 'prereq_any_class_source') {
        const { rows } = await pool.query(`SELECT COUNT(*)::int FROM entries WHERE category = 'feat' AND prereqs ~* 'any (martial|arcane|divine|primal|psionic|shadow) class'`);
        await pool.query('UPDATE curation_patterns SET entry_count = $1 WHERE id = $2', [rows[0].count, pattern.id]);
        console.log(`  (${rows[0].count} entries match this pattern — builder awareness only)`);
      }
      if (pattern.id === 'prereq_racial_power') {
        const { rows } = await pool.query(`SELECT COUNT(*)::int FROM entries WHERE category = 'feat' AND prereqs ~* '\\w+ racial power'`);
        await pool.query('UPDATE curation_patterns SET entry_count = $1 WHERE id = $2', [rows[0].count, pattern.id]);
        console.log(`  (${rows[0].count} entries match this pattern — builder awareness only)`);
      }
      console.log('');
      continue;
    }

    // Insert patch proposals
    for (const p of proposals) {
      await pool.query(
        `INSERT INTO curation_patches
          (entry_id, internal_id, category, field, original_value, patched_value, reason, confidence, patch_type, pattern_id, source_system, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pattern', $9, $10, 'proposed')
         ON CONFLICT DO NOTHING`,
        [p.entryId, p.internalId, p.category, p.field, p.originalValue, p.patchedValue, p.reason,
         pattern.confidence, pattern.id, p.sourceSystem],
      );
    }
    totalProposed += proposals.length;

    await pool.query('UPDATE curation_patterns SET entry_count = $1 WHERE id = $2', [proposals.length, pattern.id]);

    if (verbose) {
      proposals.slice(0, 3).forEach(p => {
        console.log(`  Example: ${p.internalId}`);
        console.log(`    ${p.field}: "${p.originalValue}" -> "${p.patchedValue}"`);
        console.log(`    Reason: ${p.reason}`);
      });
    }
    console.log('');
  }

  console.log(`Total proposed patches: ${totalProposed}`);

  // Apply approved patches if --apply flag
  if (shouldApply) {
    console.log('\nApplying approved patches...');
    const { rows: approved } = await pool.query(
      `SELECT * FROM curation_patches WHERE status = 'approved'`,
    );

    let applied = 0;
    for (const patch of approved) {
      try {
        // Dynamic field update — only allow known safe fields
        const safeFields = ['prereqs', 'level', 'tier', 'class_name', 'attack_type_base', 'power_usage'];
        if (!safeFields.includes(patch.field)) {
          console.log(`  Skipping unsafe field: ${patch.field}`);
          continue;
        }

        const val = patch.field === 'level' ? parseInt(patch.patched_value, 10) : patch.patched_value;
        await pool.query(
          `UPDATE entries SET ${patch.field} = $1 WHERE id = $2`,
          [val, patch.entry_id],
        );
        await pool.query(
          `UPDATE curation_patches SET status = 'applied', applied_at = now() WHERE id = $1`,
          [patch.id],
        );
        applied++;
      } catch (err) {
        console.log(`  Failed to apply patch ${patch.id}: ${err}`);
      }
    }
    console.log(`Applied: ${applied} of ${approved.length}`);
  }

  // Summary
  const { rows: summary } = await pool.query(
    `SELECT status, COUNT(*)::int as cnt FROM curation_patches GROUP BY status ORDER BY status`,
  );
  console.log('\nPatch status:');
  summary.forEach(r => console.log(`  ${r.status}: ${r.cnt}`));

  const { rows: patterns } = await pool.query(
    `SELECT id, entry_count, confidence FROM curation_patterns ORDER BY entry_count DESC`,
  );
  console.log('\nRegistered patterns:');
  patterns.forEach(r => console.log(`  ${r.id}: ${r.entry_count} entries (${r.confidence})`));

  await pool.end();
}

main().catch(err => { console.error('Curation failed:', err); process.exit(1); });
