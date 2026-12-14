#!/usr/bin/env node
/**
 * Community Compendium Errors — Curation Patch Runner
 *
 * Source: Community-maintained "Portable Compendium Error List"
 * Doc URL: https://docs.google.com/document/d/1yhKzsuMKoWlmvvVaVRXJatIrYNvA_nWwKBRso93qAks/edit
 * Audit: docs/community/compendium-errors-audit.json
 *
 * This script proposes and (with --apply) applies high-confidence
 * curation patches derived from the community error list.
 * All patches are attributed to the community source doc.
 *
 * Usage:
 *   node --import tsx packages/importer/src/curate-community.ts
 *   node --import tsx packages/importer/src/curate-community.ts --apply
 *   node --import tsx packages/importer/src/curate-community.ts --verbose
 */

import { parseArgs } from 'node:util';
import pg from 'pg';

const { Pool } = pg;

const SOURCE_ATTRIBUTION = 'community/compendium-errors-doc';
const SOURCE_URL = 'https://docs.google.com/document/d/1yhKzsuMKoWlmvvVaVRXJatIrYNvA_nWwKBRso93qAks/edit';

interface PatchProposal {
  internalId?: string;
  entryName: string;
  category: string;
  field: string;
  originalValue: string | null;
  patchedValue: string;
  reason: string;
  confidence: 'high' | 'medium' | 'low';
  patchType: 'pattern' | 'one_off';
  patternId?: string;
}

// ── PATTERN: feat_tier_to_paragon ─────────────────────────────────────────────
// 32 feats are incorrectly marked as Heroic tier. Documented in community
// error list as feats that should be Paragon tier.
// Includes Paragon Multiclass feats and general Paragon-level feats.

const PARAGON_FEAT_NAMES = [
  // General feats that should be Paragon
  'Aggressive Familiar', 'Alert Familiar', 'Burning Vapors', 'Elusive Hexer',
  'Fiery Blood', 'Flitting Harrier', 'Free-Ranging Familiar',
  'Guardian of the Weeping Willow', 'Icy Heart', "Infernal Captain's Fury",
  'Powerful Lure', 'Lightning Soul', 'Secrets of Belial', "Thunder's Rumble",
  'Vigorous Familiar',
  // Paragon Multiclass feats
  'Agile Brawler', 'Arcane Aegis', 'Battle Acumen', 'Battle Instructor',
  'Channel of Faith', 'Channel of Invocation', 'Channel of Valor',
  'Channel of Vengeance', 'Courageous Shooter', 'First In', 'Healing Song',
  'Implement Master', 'Sorcerous Power', 'Walker in Gloom', 'Wild Savant',
  // Heroic tier feats with 11th-level prereqs (wrongly placed in Heroic)
  'Prophetic Preparation', "Sniper's Aim",
];

// ── PATTERN: feat_tier_to_epic ────────────────────────────────────────────────
const EPIC_FEAT_NAMES = ['Earthwalker', 'Fey Shift', 'Seastrider', 'Windfoot'];

// ── PATTERN: feat_source_dr402_to_dr400 ──────────────────────────────────────
// 17 Dragon Magazine 400 feats are incorrectly sourced as DR402.
const DR400_FEAT_NAMES = [
  'Shadow Master', 'Shadow Poisoner', 'Walker of the Dark Path', 'Arcane Vampire',
  'Thirst for Blood', 'Divine Vampire', 'Martial Vampire', 'Monastic Vampire',
  'Primal Vampire', 'Psionic Vampire', 'Vampirism', 'Knack for Survival',
  'Sentinel Initiate', 'Squire of Righteousness', 'Archery Mastery',
  'Disrupting Shot', "Ranger's Powerful Strike",
];

// ── PATTERN: power_type_to_utility ───────────────────────────────────────────
// Powers incorrectly marked as Attack type, should be Utility.
const UTILITY_POWER_NAMES = [
  'Prescient Knowledge', 'Sabotage Trap',
  'Blessing of the Storm Father', 'Life and Death Struggle',
];

async function runFeatTierToParagon(pool: pg.Pool): Promise<PatchProposal[]> {
  const names = PARAGON_FEAT_NAMES.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await pool.query(
    `SELECT id, internal_id, name, tier FROM entries
     WHERE category = 'feat' AND name = ANY($1) AND tier != 'paragon'`,
    [PARAGON_FEAT_NAMES],
  );
  return rows.map(row => ({
    internalId: row.internal_id,
    entryName: row.name,
    category: 'feat',
    field: 'tier',
    originalValue: row.tier,
    patchedValue: 'paragon',
    reason: `Feat should be Paragon tier per community error list (${SOURCE_URL})`,
    confidence: 'high',
    patchType: 'pattern',
    patternId: 'feat_tier_to_paragon',
  }));
}

async function runFeatTierToEpic(pool: pg.Pool): Promise<PatchProposal[]> {
  const { rows } = await pool.query(
    `SELECT id, internal_id, name, tier FROM entries
     WHERE category = 'feat' AND name = ANY($1) AND tier != 'epic'`,
    [EPIC_FEAT_NAMES],
  );
  return rows.map(row => ({
    internalId: row.internal_id,
    entryName: row.name,
    category: 'feat',
    field: 'tier',
    originalValue: row.tier,
    patchedValue: 'epic',
    reason: `Feat should be Epic tier per community error list (${SOURCE_URL})`,
    confidence: 'high',
    patchType: 'pattern',
    patternId: 'feat_tier_to_epic',
  }));
}

async function runFeatSourceDr402ToDr400(pool: pg.Pool): Promise<PatchProposal[]> {
  const { rows } = await pool.query(
    `SELECT id, internal_id, name, source_book FROM entries
     WHERE category = 'feat' AND name = ANY($1)
     AND source_book ILIKE '%Dragon%402%'`,
    [DR400_FEAT_NAMES],
  );
  return rows.map(row => ({
    internalId: row.internal_id,
    entryName: row.name,
    category: 'feat',
    field: 'source_book',
    originalValue: row.source_book,
    patchedValue: 'Dragon Magazine 400',
    reason: `Feat published in Dragon Magazine 400, not 402, per community error list (${SOURCE_URL})`,
    confidence: 'high',
    patchType: 'pattern',
    patternId: 'feat_source_dr402_to_dr400',
  }));
}

async function runPowerTypeToUtility(pool: pg.Pool): Promise<PatchProposal[]> {
  const { rows } = await pool.query(
    `SELECT id, internal_id, name, power_type FROM entries
     WHERE category = 'power' AND name = ANY($1) AND power_type = 'Attack'`,
    [UTILITY_POWER_NAMES],
  );
  return rows.map(row => ({
    internalId: row.internal_id,
    entryName: row.name,
    category: 'power',
    field: 'power_type',
    originalValue: row.power_type,
    patchedValue: 'Utility',
    reason: `Power is incorrectly listed as Attack type; should be Utility per community error list (${SOURCE_URL})`,
    confidence: 'high',
    patchType: 'pattern',
    patternId: 'power_type_to_utility',
  }));
}

async function runOneOffPatches(pool: pg.Pool): Promise<PatchProposal[]> {
  const patches: PatchProposal[] = [];

  // Beast Stalker's Target: level 16 → 20
  {
    const { rows } = await pool.query(
      `SELECT id, internal_id, name, level FROM entries
       WHERE category = 'power' AND name = $1 AND level = 16`,
      ["Beast Stalker's Target"],
    );
    for (const row of rows) {
      patches.push({
        internalId: row.internal_id,
        entryName: row.name,
        category: 'power',
        field: 'level',
        originalValue: String(row.level),
        patchedValue: '20',
        reason: `Level should be 20 (PHB1:114), not 16, per community error list (${SOURCE_URL})`,
        confidence: 'high',
        patchType: 'one_off',
        patternId: 'beast_stalker_level_fix',
      });
    }
  }

  // Implacable Enmity: Utility → Attack
  {
    const { rows } = await pool.query(
      `SELECT id, internal_id, name, power_type FROM entries
       WHERE category = 'power' AND name = $1 AND power_type = 'Utility'`,
      ['Implacable Enmity'],
    );
    for (const row of rows) {
      patches.push({
        internalId: row.internal_id,
        entryName: row.name,
        category: 'power',
        field: 'power_type',
        originalValue: row.power_type,
        patchedValue: 'Attack',
        reason: `Devout Warpriest Attack 20 incorrectly marked as Utility; should be Attack (NCS:56) per community error list (${SOURCE_URL})`,
        confidence: 'high',
        patchType: 'one_off',
        patternId: 'implacable_enmity_type_fix',
      });
    }
  }

  // Favor of Tymora (power): action_type Minor Action → Immediate Reaction
  {
    const { rows } = await pool.query(
      `SELECT id, internal_id, name, action_type FROM entries
       WHERE category = 'power' AND name = $1 AND action_type = 'Minor Action'
       AND source_book ILIKE '%Dragon%365%'`,
      ['Favor of Tymora'],
    );
    for (const row of rows) {
      patches.push({
        internalId: row.internal_id,
        entryName: row.name,
        category: 'power',
        field: 'action_type',
        originalValue: row.action_type,
        patchedValue: 'Immediate Reaction',
        reason: `Channel Divinity power should be Immediate Reaction not Minor Action (DR365:24) per community error list (${SOURCE_URL})`,
        confidence: 'high',
        patchType: 'one_off',
        patternId: 'favor_of_tymora_action_fix',
      });
    }
  }

  // Immortal Prowess: prereq "11th level" → "21st level"
  {
    const { rows } = await pool.query(
      `SELECT id, internal_id, name, prereqs, print_prereqs FROM entries
       WHERE category = 'feat' AND name = $1 AND prereqs ILIKE '%11th level%'`,
      ['Immortal Prowess'],
    );
    for (const row of rows) {
      patches.push({
        internalId: row.internal_id,
        entryName: row.name,
        category: 'feat',
        field: 'prereqs',
        originalValue: row.prereqs,
        patchedValue: (row.prereqs || '').replace(/11th level/gi, '21st level'),
        reason: `Epic feat prereq incorrectly says '11th level'; should be '21st level' (DR374:50) per community error list (${SOURCE_URL})`,
        confidence: 'high',
        patchType: 'one_off',
        patternId: 'immortal_prowess_prereq_fix',
      });
    }
  }

  // Winged Revival: prereq "11th level" → "21st level"
  {
    const { rows } = await pool.query(
      `SELECT id, internal_id, name, prereqs FROM entries
       WHERE category = 'feat' AND name = $1 AND prereqs ILIKE '%11th level%'`,
      ['Winged Revival'],
    );
    for (const row of rows) {
      patches.push({
        internalId: row.internal_id,
        entryName: row.name,
        category: 'feat',
        field: 'prereqs',
        originalValue: row.prereqs,
        patchedValue: (row.prereqs || '').replace(/11th level/gi, '21st level'),
        reason: `Epic feat prereq incorrectly says '11th level'; should be '21st level' (DR374:50) per community error list (${SOURCE_URL})`,
        confidence: 'high',
        patchType: 'one_off',
        patternId: 'winged_revival_prereq_fix',
      });
    }
  }

  return patches;
}

async function runKeywordPatches(pool: pg.Pool): Promise<PatchProposal[]> {
  const patches: PatchProposal[] = [];

  // Powers missing specific keywords (add to keywords array)
  const kwFixes: Array<{ name: string; addKw: string; reason: string; source: string }> = [
    {
      name: 'Agile Recovery',
      addKw: 'Personal',
      reason: 'Missing Personal keyword (PHB3:164)',
      source: 'PHB3:164',
    },
    {
      name: 'Incredible Stride',
      addKw: 'Stance',
      reason: 'Missing Stance keyword (PHB3:166)',
      source: 'PHB3:166',
    },
    {
      name: 'Hypnotic Pattern',
      addKw: 'Conjuration',
      reason: 'Primary power should have Conjuration keyword (AP:104)',
      source: 'AP:104',
    },
    {
      name: 'Dream Blade',
      addKw: 'Augmentable',
      reason: 'Power has augments but missing Augmentable keyword (PHB3:95)',
      source: 'PHB3:95',
    },
    {
      name: 'Direct Order',
      addKw: 'Augmentable',
      reason: 'Power has augments but missing Augmentable keyword (DSCS:56)',
      source: 'DSCS:56',
    },
    {
      name: 'Irruption of the Living Gate',
      addKw: 'Augmentable',
      reason: 'Power has augments but missing Augmentable keyword (PHB3:19)',
      source: 'PHB3:19',
    },
    {
      name: 'Impose Your Will',
      addKw: 'Augmentable',
      reason: 'Power has augments but missing Augmentable keyword (DSCS:77)',
      source: 'DSCS:77',
    },
  ];

  for (const fix of kwFixes) {
    const { rows } = await pool.query(
      `SELECT id, internal_id, name, keywords FROM entries
       WHERE category = 'power' AND name = $1
       AND NOT ($2 = ANY(keywords))`,
      [fix.name, fix.addKw],
    );
    for (const row of rows) {
      const currentKws = row.keywords || [];
      const newKws = [...currentKws, fix.addKw];
      patches.push({
        internalId: row.internal_id,
        entryName: row.name,
        category: 'power',
        field: 'keywords',
        originalValue: JSON.stringify(currentKws),
        patchedValue: JSON.stringify(newKws),
        reason: `${fix.reason} per community error list (${SOURCE_URL})`,
        confidence: 'high',
        patchType: 'one_off',
        patternId: `add_keyword_${fix.addKw.toLowerCase()}`,
      });
    }
  }

  return patches;
}

// ── Register community patterns ───────────────────────────────────────────────

const COMMUNITY_PATTERNS = [
  {
    id: 'feat_tier_to_paragon',
    description: 'Fix feat tier from Heroic to Paragon for feats documented in community error list',
    affectedField: 'tier',
    matchRule: 'feat.name IN (list of 32 incorrectly-tiered feats)',
    transformRule: "Set tier = 'paragon'",
    confidence: 'high',
  },
  {
    id: 'feat_tier_to_epic',
    description: 'Fix feat tier from Heroic to Epic for feats documented in community error list',
    affectedField: 'tier',
    matchRule: 'feat.name IN (Earthwalker, Fey Shift, Seastrider, Windfoot)',
    transformRule: "Set tier = 'epic'",
    confidence: 'high',
  },
  {
    id: 'feat_source_dr402_to_dr400',
    description: 'Fix source_book from Dragon Magazine 402 to Dragon Magazine 400 for DR400 feats',
    affectedField: 'source_book',
    matchRule: "feat.name IN (17 DR400 feats) AND source_book = 'Dragon Magazine 402'",
    transformRule: "Set source_book = 'Dragon Magazine 400'",
    confidence: 'high',
  },
  {
    id: 'power_type_to_utility',
    description: 'Fix power_type from Attack to Utility for powers incorrectly listed as attack',
    affectedField: 'power_type',
    matchRule: "power.name IN (Prescient Knowledge, Sabotage Trap, Blessing of the Storm Father, Life and Death Struggle)",
    transformRule: "Set power_type = 'Utility'",
    confidence: 'high',
  },
];

// ── Main ──────────────────────────────────────────────────────────────────────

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

  console.log('=== Heroic 4e Community Curation Pipeline ===');
  console.log(`Source: ${SOURCE_URL}`);
  console.log(`Mode: ${shouldApply ? 'APPLY approved patches' : 'PROPOSE patches only'}\n`);

  // Register community patterns in curation_patterns table
  for (const p of COMMUNITY_PATTERNS) {
    await pool.query(
      `INSERT INTO curation_patterns
         (id, description, affected_field, match_rule, transform_rule, confidence)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description`,
      [p.id, p.description, p.affectedField, p.matchRule, p.transformRule, p.confidence],
    );
    console.log(`Registered pattern: ${p.id}`);
  }
  console.log();

  // Collect all patch proposals
  const allRunners = [
    { name: 'feat_tier_to_paragon', run: runFeatTierToParagon },
    { name: 'feat_tier_to_epic', run: runFeatTierToEpic },
    { name: 'feat_source_dr402_to_dr400', run: runFeatSourceDr402ToDr400 },
    { name: 'power_type_to_utility', run: runPowerTypeToUtility },
    { name: 'one_off_patches', run: runOneOffPatches },
    { name: 'keyword_patches', run: runKeywordPatches },
  ];

  let totalProposed = 0;

  for (const runner of allRunners) {
    const proposals = await runner.run(pool);
    console.log(`Pattern/Group: ${runner.name} → ${proposals.length} patches`);

    if (proposals.length === 0) {
      console.log('  (none needed or already applied)');
      console.log();
      continue;
    }

    if (verbose) {
      for (const p of proposals.slice(0, 5)) {
        console.log(`  [${p.patchType}] ${p.entryName}`);
        console.log(`    ${p.field}: ${p.originalValue!.slice?.(0, 80) ?? p.originalValue} → ${p.patchedValue.slice?.(0, 80) ?? p.patchedValue}`);
      }
      if (proposals.length > 5) console.log(`  ... and ${proposals.length - 5} more`);
    }

    for (const p of proposals) {
      // Look up entry_id
      const { rows: entryRows } = await pool.query(
        `SELECT id FROM entries WHERE internal_id = $1`,
        [p.internalId],
      );
      if (entryRows.length === 0) {
        if (verbose) console.log(`  WARNING: No entry found for internal_id=${p.internalId} (${p.entryName})`);
        continue;
      }
      const entryId = entryRows[0].id;

      await pool.query(
        `INSERT INTO curation_patches
           (entry_id, internal_id, category, field, original_value, patched_value,
            reason, confidence, patch_type, pattern_id, source_system, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'proposed')
         ON CONFLICT DO NOTHING`,
        [
          entryId, p.internalId, p.category, p.field,
          p.originalValue, p.patchedValue,
          p.reason, p.confidence, p.patchType,
          p.patternId ?? null, SOURCE_ATTRIBUTION,
        ],
      );
      totalProposed++;
    }

    // Update pattern count
    if (runner.name !== 'one_off_patches' && runner.name !== 'keyword_patches') {
      await pool.query(
        `UPDATE curation_patterns SET entry_count = $1 WHERE id = $2`,
        [proposals.length, runner.name],
      );
    }

    console.log();
  }

  console.log(`Total patches proposed: ${totalProposed}`);

  // Apply if requested
  if (shouldApply) {
    console.log('\nApplying approved patches...');

    const safeFields = [
      'prereqs', 'print_prereqs', 'level', 'tier', 'class_name',
      'attack_type_base', 'power_usage', 'power_type', 'action_type',
      'attack_type', 'source_book', 'keywords',
    ];

    const { rows: approved } = await pool.query(
      `SELECT * FROM curation_patches WHERE status = 'approved' AND source_system = $1`,
      [SOURCE_ATTRIBUTION],
    );

    let applied = 0;
    for (const patch of approved) {
      if (!safeFields.includes(patch.field)) {
        console.log(`  Skipping unsafe field: ${patch.field} (${patch.internal_id})`);
        continue;
      }

      try {
        let val: unknown = patch.patched_value;

        if (patch.field === 'level') {
          val = parseInt(patch.patched_value, 10);
        } else if (patch.field === 'keywords') {
          val = JSON.parse(patch.patched_value);
        }

        await pool.query(
          `UPDATE entries SET ${patch.field} = $1 WHERE id = $2`,
          [val, patch.entry_id],
        );
        await pool.query(
          `UPDATE curation_patches SET status = 'applied', applied_at = now() WHERE id = $1`,
          [patch.id],
        );
        applied++;

        if (verbose) {
          console.log(`  Applied: ${patch.internal_id} ${patch.field}: ${patch.original_value?.slice?.(0, 40)} → ${patch.patched_value.slice?.(0, 40)}`);
        }
      } catch (err) {
        console.log(`  Failed patch ${patch.id}: ${err}`);
      }
    }

    console.log(`Applied ${applied} of ${approved.length} approved patches`);
  } else {
    console.log('\nTo approve all proposed patches and then apply:');
    console.log(`  UPDATE curation_patches SET status = 'approved'`);
    console.log(`    WHERE status = 'proposed' AND source_system = '${SOURCE_ATTRIBUTION}';`);
    console.log('  node --import tsx packages/importer/src/curate-community.ts --apply');
  }

  // Summary
  const { rows: summary } = await pool.query(
    `SELECT status, COUNT(*)::int as cnt FROM curation_patches
     WHERE source_system = $1 GROUP BY status ORDER BY status`,
    [SOURCE_ATTRIBUTION],
  );
  console.log('\nCommunity patch status:');
  summary.forEach(r => console.log(`  ${r.status}: ${r.cnt}`));

  await pool.end();
}

main().catch(err => {
  console.error('Community curation failed:', err);
  process.exit(1);
});
