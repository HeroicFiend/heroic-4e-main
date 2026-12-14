/**
 * Relationship resolver: builds the cross-reference graph from XML rules.
 *
 * This runs as Phase 3 after entries exist in the database.
 * It reads raw_elements and resolves internal ID references
 * into entry_relationships rows.
 *
 * Sources of relationships:
 *
 * 1. <rules><grant name="ID_FMP_POWER_1448" type="Power" />
 *    → "racial_trait grants power" (e.g. Dragon Breath grants the power)
 *
 * 2. <rules><select type="Power" Category="$$CLASS,encounter,7" />
 *    → "paragon_path selects powers from class" (structural, not stored as direct link)
 *
 * 3. <Category> ID_FMP_CLASS_5,ID_INTERNAL_CATEGORY_ENCOUNTER_USAGE,6 </Category>
 *    → "power belongs_to class Ranger" (the class ID ref)
 *
 * 4. <specific name="Class">ID_FMP_CLASS_8</specific>
 *    → "power belongs_to class Warlord" (explicit class field)
 *
 * 5. <specific name="Racial Traits">ID_FMP_RACIAL_TRAIT_379, ...</specific>
 *    → "race has racial_trait" links
 *
 * 6. <specific name="_ParentFeature">ID_FMP_RACIAL_TRAIT_1523</specific>
 *    → "power is child of racial trait"
 *
 * Design: This is optimized for the compendium UX ("related entries" panel)
 * and the character builder ("what powers does this class grant?").
 * We resolve only relationships where both sides are entries we've imported.
 * Unresolvable IDs (to system scaffolding) are logged but not errors.
 *
 * Scalability: ~38k elements with ~52k rules nodes. We batch the lookups
 * and inserts to keep DB round-trips reasonable.
 */

import type { RulesElementRaw, RuleNode, RelationshipType } from '@heroic4e/shared';
import * as db from './db.js';
import * as log from './utils/logger.js';

interface PendingRelationship {
  fromInternalId: string;
  toInternalId: string;
  relationship: RelationshipType;
  metadata: Record<string, unknown>;
}

/**
 * Resolve relationships from raw elements already in the database.
 * Call this after Phase 2 (normalization) has populated the entries table.
 */
export async function resolveRelationships(
  elements: RulesElementRaw[],
  verbose: boolean,
): Promise<{ resolved: number; unresolvable: number }> {
  log.info('Phase 3: Resolving relationships...');

  // Build a fast lookup: internal_id → true (exists in entries table)
  // We query the DB once to get all entry internal_ids.
  const pool = db.getPool();
  const { rows: entryRows } = await pool.query('SELECT internal_id FROM entries');
  const entryIds = new Set(entryRows.map(r => r.internal_id));

  log.info(`  ${entryIds.size} entries available for relationship resolution`);

  // Collect all pending relationships
  const pending: PendingRelationship[] = [];

  for (const el of elements) {
    // Skip elements that aren't entries themselves
    if (!entryIds.has(el.internalId)) continue;

    // 1. Grant rules: "this element grants another element"
    for (const rule of el.rules) {
      if (rule.tag === 'grant' && rule.attrs.name) {
        const targetId = rule.attrs.name;
        if (entryIds.has(targetId)) {
          pending.push({
            fromInternalId: el.internalId,
            toInternalId: targetId,
            relationship: 'grants',
            metadata: { type: rule.attrs.type || null, level: rule.attrs.Level || null },
          });
        }
      }
    }

    // 2. Category refs: extract class membership for powers
    // Power <Category> contains comma-separated IDs. Class IDs look like ID_FMP_CLASS_*
    if (el.category === 'power' && el.categoryRefs.length > 0) {
      for (const ref of el.categoryRefs) {
        if (ref.startsWith('ID_FMP_CLASS_') || ref.startsWith('ID_INTERNAL_CLASS_')) {
          if (entryIds.has(ref)) {
            pending.push({
              fromInternalId: el.internalId,
              toInternalId: ref,
              relationship: 'belongs_to',
              metadata: { via: 'category_ref' },
            });
          }
        }
      }
    }

    // 3. Explicit Class specific: powers reference their class
    const classRef = el.specifics.Class?.trim();
    if (classRef && classRef.startsWith('ID_') && entryIds.has(classRef)) {
      pending.push({
        fromInternalId: el.internalId,
        toInternalId: classRef,
        relationship: 'belongs_to',
        metadata: { via: 'class_specific' },
      });
    }

    // 4. Racial Traits → Race: traits list references
    const racialTraits = el.specifics['Racial Traits']?.trim();
    if (racialTraits && el.category === 'race') {
      const traitIds = racialTraits.split(/[,;]/).map(s => s.trim()).filter(s => s.startsWith('ID_'));
      for (const traitId of traitIds) {
        if (entryIds.has(traitId)) {
          pending.push({
            fromInternalId: traitId,
            toInternalId: el.internalId,
            relationship: 'racial_trait_of',
            metadata: {},
          });
        }
      }
    }

    // 5. _ParentFeature: power/trait parent relationship
    const parentFeature = el.specifics._ParentFeature?.trim();
    if (parentFeature && parentFeature.startsWith('ID_') && entryIds.has(parentFeature)) {
      pending.push({
        fromInternalId: el.internalId,
        toInternalId: parentFeature,
        relationship: 'belongs_to',
        metadata: { via: 'parent_feature' },
      });
    }

    // 6. _AugmentParent: augmented power variants
    const augmentParent = el.specifics._AugmentParent?.trim();
    if (augmentParent && augmentParent.startsWith('ID_') && entryIds.has(augmentParent)) {
      pending.push({
        fromInternalId: el.internalId,
        toInternalId: augmentParent,
        relationship: 'augments',
        metadata: {},
      });
    }

    // 7. Class features: if a Class Feature has a Category ref to a class
    if (el.category === 'class-feature' && el.categoryRefs.length > 0) {
      for (const ref of el.categoryRefs) {
        if (ref.startsWith('ID_FMP_CLASS_') && entryIds.has(ref)) {
          pending.push({
            fromInternalId: el.internalId,
            toInternalId: ref,
            relationship: 'class_feature_of',
            metadata: {},
          });
          break; // Only need the first class ref
        }
      }
    }

    // 8. Item Set membership
    const setId = el.specifics._Item_Set_ID?.trim();
    if (setId && setId.startsWith('ID_') && entryIds.has(setId)) {
      pending.push({
        fromInternalId: el.internalId,
        toInternalId: setId,
        relationship: 'part_of_set',
        metadata: {},
      });
    }
  }

  log.info(`  ${pending.length} candidate relationships found`);

  // Deduplicate (same from→to→relationship)
  const seen = new Set<string>();
  const unique = pending.filter(p => {
    const key = `${p.fromInternalId}→${p.toInternalId}→${p.relationship}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  log.info(`  ${unique.length} unique relationships after dedup`);

  // Resolve internal_ids to entry UUIDs and insert
  // Build a batch lookup for all referenced internal_ids
  const allIds = new Set<string>();
  for (const p of unique) {
    allIds.add(p.fromInternalId);
    allIds.add(p.toInternalId);
  }

  const { rows: uuidRows } = await pool.query(
    'SELECT internal_id, id FROM entries WHERE internal_id = ANY($1)',
    [[...allIds]],
  );
  const idToUuid = new Map<string, string>();
  for (const row of uuidRows) {
    idToUuid.set(row.internal_id, row.id);
  }

  let resolved = 0;
  let unresolvable = 0;

  for (const p of unique) {
    const fromUuid = idToUuid.get(p.fromInternalId);
    const toUuid = idToUuid.get(p.toInternalId);
    if (!fromUuid || !toUuid) {
      unresolvable++;
      continue;
    }

    try {
      await db.insertRelationship(fromUuid, toUuid, p.relationship, p.metadata);
      resolved++;
    } catch (err) {
      // Likely a duplicate constraint violation — fine
      if (verbose) {
        log.debug(`  Relationship insert skipped: ${p.fromInternalId} → ${p.toInternalId} (${p.relationship})`);
      }
    }
  }

  log.info(`Phase 3 complete: ${resolved} relationships resolved, ${unresolvable} unresolvable`);
  return { resolved, unresolvable };
}
