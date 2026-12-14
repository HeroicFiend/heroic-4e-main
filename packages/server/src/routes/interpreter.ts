/**
 * Interpreter routes — serve raw rule node data for the client-side interpreter.
 *
 * The server does NOT interpret rules. It serves three data payloads:
 * 1. /api/interpreter/scaffolding — Level + Internal + system entries (cached forever by client)
 * 2. /api/interpreter/name-map — 38k ID→name pairs (cached forever by client)
 * 3. /api/interpreter/entry-bundle/:id — an entry + its full grant chain
 * 4. /api/interpreter/entry-bundles — multiple entry bundles at once (POST)
 */

import type { FastifyInstance } from 'fastify';
import {
  getScaffolding,
  getNameMap,
  getEntryBundle,
  getEntryBundles,
  getCategoryOptions,
  getSkillTrainingOptions,
  getItemSetsForItems,
} from '../services/interpreter.js';
import { classIndex, hybridIndex, parseWeaplimentProperty, weaplimentRules } from '../services/weapliment.js';
import { withSourceBooks } from '../services/optionSources.js';

export async function interpreterRoutes(app: FastifyInstance): Promise<void> {

  /**
   * GET /api/interpreter/scaffolding
   *
   * Returns all structural entries the interpreter needs to evaluate
   * any character: Level progression, Internal flags, Grants bundles,
   * Proficiency entries, Size/Vision entries, etc.
   *
   * ~300 entries, ~200KB. Client caches in IndexedDB forever.
   */
  app.get('/api/interpreter/scaffolding', async (_req, reply) => {
    const entries = await getScaffolding();
    // Cache forever — this data never changes for official content
    reply.header('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    return { entries, count: entries.length };
  });

  /**
   * GET /api/interpreter/name-map
   *
   * Returns all 38k internal_id → entry name pairs.
   * The interpreter needs this because `requires` checks reference
   * entries by human-readable name, not internal ID.
   *
   * ~1.5MB. Client caches in IndexedDB forever.
   */
  app.get('/api/interpreter/name-map', async (_req, reply) => {
    const map = await getNameMap();
    reply.header('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    return { map, count: Object.keys(map).length };
  });

  /**
   * GET /api/interpreter/entry-bundle/:id
   *
   * Returns a single entry + all entries reachable through its grant chain.
   * Used when the user selects a race, class, paragon path, etc.
   *
   * Example: /api/interpreter/entry-bundle/ID_FMP_RACE_7
   * Returns Human race + grants bundle + all racial traits + size/vision/language
   */
  app.get<{ Params: { id: string } }>(
    '/api/interpreter/entry-bundle/:id',
    async (req, reply) => {
      const { id } = req.params;
      if (!id) return reply.code(400).send({ error: 'Missing entry ID' });

      const entries = await getEntryBundle(id);
      if (entries.length === 0) {
        return reply.code(404).send({ error: `Entry not found: ${id}` });
      }

      // Short cache — bundles are per-selection, not as stable as scaffolding
      reply.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      return { entries, count: entries.length };
    },
  );

  /**
   * GET /api/interpreter/category-options/:id
   *
   * Returns entries that belong to a category (via category_refs).
   * Used for selections like "Eldritch Pact" where the options are
   * entries that reference the parent feature in their category_refs.
   */
  app.get<{ Params: { id: string }; Querystring: { type?: string } }>(
    '/api/interpreter/category-options/:id',
    async (req, reply) => {
      const { id } = req.params;
      const { type } = req.query as { type?: string };
      if (!id) return reply.code(400).send({ error: 'Missing category ID' });

      // 0.8.351 (T-CORE): every option names its source book so the builder's Sources filter reaches feature choices.
      const options = await withSourceBooks((await import('../db.js')).getPool(), await getCategoryOptions(id, type || undefined));
      reply.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      return { options, count: options.length };
    },
  );

  /**
   * GET /api/interpreter/resolve-id/:internalId
   *
   * Resolves an internal ID (e.g., ID_FMP_CLASS_FEATURE_885) to the
   * entry's UUID in the entries table. Used by the detail drawer.
   */
  app.get<{ Params: { internalId: string } }>(
    '/api/interpreter/resolve-id/:internalId',
    async (req, reply) => {
      const { internalId } = req.params;
      const pool = (await import('../db.js')).getPool();
      // Try entries table first (has UUID for browsable/linkable entries)
      const { rows } = await pool.query(
        'SELECT id FROM entries WHERE internal_id = $1 LIMIT 1',
        [internalId],
      );
      if (rows.length > 0) {
        reply.header('Cache-Control', 'public, max-age=86400');
        return { id: rows[0].id };
      }
      // Not in entries (scaffolding type like Build) — return null ID
      // The client will handle this gracefully
      reply.header('Cache-Control', 'public, max-age=86400');
      return { id: null, reason: 'scaffolding-only' };
    },
  );

  /**
   * GET /api/interpreter/skill-options/:categoryId
   *
   * Returns skill training entries available for a class category.
   */
  app.get<{ Params: { categoryId: string } }>(
    '/api/interpreter/skill-options/:categoryId',
    async (req, reply) => {
      const { categoryId } = req.params;
      if (!categoryId) return reply.code(400).send({ error: 'Missing category ID' });
      const options = await getSkillTrainingOptions(categoryId);
      // Mandatory either-or pick from the class's Trained Skills prose
      // ("Dungeoneering or Nature (your choice). From the class skills…") —
      // Ranger/Hunter/Scout emit a data-less `<ID> Choice` select for it;
      // the client renders this pair as an advisory (quality-sweep W3).
      let mandatoryPair: [string, string] | null = null;
      try {
        const { rows } = await (await import('../db.js')).getPool().query(
          `SELECT fields->>'Trained Skills' AS ts FROM entries WHERE internal_id = $1`,
          [categoryId],
        );
        const m = (rows[0]?.ts ?? '').match(/^([A-Z][a-z]+) or ([A-Z][a-z]+)\s*\(your choice\)/);
        if (m) mandatoryPair = [m[1], m[2]];
      } catch { /* advisory only — omit on any failure */ }
      reply.header('Cache-Control', 'public, max-age=3600');
      return { options, count: options.length, ...(mandatoryPair ? { mandatoryPair } : {}) };
    },
  );

  /**
   * POST /api/interpreter/entry-bundles
   *
   * Returns entry bundles for multiple root IDs at once.
   * Used when loading race + class + paragon path simultaneously,
   * or when reconstructing a saved character.
   *
   * Body: { ids: string[] }
   */
  app.post<{ Body: { ids: string[] } }>(
    '/api/interpreter/entry-bundles',
    async (req, reply) => {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return reply.code(400).send({ error: 'Missing or empty ids array' });
      }
      if (ids.length > 20) {
        return reply.code(400).send({ error: 'Too many IDs (max 20)' });
      }

      const entries = await getEntryBundles(ids);
      reply.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      return { entries, count: entries.length };
    },
  );

  /**
   * POST /api/interpreter/equipment-details
   *
   * Returns equipment-relevant fields for a list of entry IDs.
   * Used to build EquipmentState from selected equipment items.
   *
   * Body: { ids: string[] }  (entries table UUIDs)
   * Returns: { items: Array<{ id, internalId, name, fields }> }
   */
  app.post<{ Body: { ids: string[] } }>(
    '/api/interpreter/equipment-details',
    async (req, reply) => {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return reply.code(400).send({ error: 'Missing or empty ids array' });
      }
      if (ids.length > 30) {
        return reply.code(400).send({ error: 'Too many IDs (max 30)' });
      }

      const pool = (await import('../db.js')).getPool();
      const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
      const { rows } = await pool.query(
        `SELECT e.id, e.internal_id, e.name, e.category, e.magic_item_type, e.item_slot, e.level,
                e.gold_cost,
                e.fields->>'Group' as weapon_group,
                e.fields->>'Properties' as weapon_properties,
                e.fields->>'Hands Required' as hands_required,
                e.fields->>'Weapon Category' as weapon_category,
                e.fields->>'Proficiency Bonus' as proficiency_bonus,
                e.fields->>'Armor Type' as armor_type,
                e.fields->>'Armor Category' as armor_category,
                e.fields->>'Armor' as armor_worn,
                e.fields->>'Armor Bonus' as armor_bonus,
                e.fields->>'Shield Bonus' as shield_bonus,
                e.fields->>'Check' as check_penalty,
                e.fields->>'Speed' as speed_penalty,
                e.fields->>'Enhancement' as enhancement,
                e.fields->>'Item Slot' as field_item_slot,
                e.fields->>'Implement' as implement_group,
                re.specifics->>'_ImplementEquiv' as implement_equiv,
                e.fields->>'Property' as property,
                -- Curation does not agree on where a weapliment sentence
                -- lives: most rows print it as Property, some print it in
                -- description. Read for the declaration only — never
                -- returned (descriptions run to kilobytes on artifacts).
                e.description as description,
                LOWER(COALESCE(e.fields->>'Full Text', '')) LIKE '%double melee weapon%' as is_double_weapon,
                re.rules as raw_rules
         FROM entries e
         LEFT JOIN raw_elements re ON re.internal_id = e.internal_id
         WHERE e.id::text IN (${placeholders})`,
        ids,
      );

      // Helper: extract _AlternateSlot value from item modify rules.
      // E.g., Dantrag's Bracers has <modify name="this" Field="_AlternateSlot" value="Feet"/>
      function extractAlternateSlot(rawRules: any): string | null {
        if (!Array.isArray(rawRules)) return null;
        for (const node of rawRules) {
          if (node?.tag !== 'modify') continue;
          const attrs = node.attrs || {};
          // The Field attr can be 'Field' (uppercase) or 'field' depending on import
          const fieldName = attrs.Field || attrs.field;
          if (fieldName === '_AlternateSlot' && (attrs.name === 'this' || !attrs.name)) {
            return attrs.value || null;
          }
        }
        return null;
      }

      // Helper: detect explicit _IsDoubleWeapon marker for homebrew compatibility.
      // Homebrewers can mark any weapon as a double without needing a companion
      // secondary-end entry by adding <modify name="this" Field="_IsDoubleWeapon" value="true"/>.
      function hasDoubleWeaponMarker(rawRules: any): boolean {
        if (!Array.isArray(rawRules)) return false;
        for (const node of rawRules) {
          if (node?.tag !== 'modify') continue;
          const attrs = node.attrs || {};
          const fieldName = attrs.Field || attrs.field;
          if (fieldName === '_IsDoubleWeapon' && (attrs.name === 'this' || !attrs.name)) {
            const value = (attrs.value || '').toLowerCase();
            if (value === 'true' || value === '1' || value === 'yes') return true;
          }
        }
        return false;
      }

      // Second pass: for items identified as double weapons, look up the companion
      // "{name} - Secondary end" entry so the client can auto-equip it in the off-hand.
      // Doing it in a single batch query avoids N+1 lookups.
      const doubleRows = rows.filter(r => r.is_double_weapon || hasDoubleWeaponMarker(r.raw_rules));
      const secondaryByPrimary = new Map<string, { id: string; internalId: string; name: string; rawRules: any; fields: Record<string, string> | null }>();
      if (doubleRows.length > 0) {
        const secondaryNames: string[] = [];
        for (const row of doubleRows) {
          // Try both casings seen in the data: "- Secondary end" and "- Secondary End"
          secondaryNames.push(`${row.name} - Secondary end`);
          secondaryNames.push(`${row.name} - Secondary End`);
        }
        const secRes = await pool.query(
          `SELECT e.id, e.internal_id, e.name, e.fields,
                  re.rules as raw_rules
           FROM entries e
           LEFT JOIN raw_elements re ON re.internal_id = e.internal_id
           WHERE e.category = 'weapon' AND e.name = ANY($1::text[])`,
          [secondaryNames],
        );
        for (const sec of secRes.rows) {
          // Normalize the key to the primary's name (strip the suffix)
          const primaryName = sec.name.replace(/\s*-\s*Secondary\s+[Ee]nd\s*$/, '');
          secondaryByPrimary.set(primaryName, {
            id: sec.id,
            internalId: sec.internal_id,
            name: sec.name,
            rawRules: sec.raw_rules || [],
            fields: sec.fields,
          });
        }
      }

      // Weapliment declarations that live only as free-text Property
      // ("Bards can use this blade as an implement for bard powers"). The
      // service normalises them into the corpus's own `_ImplementForPower`
      // marker so they ride `rawRules` — the ONE item field every client
      // persistence path keeps, base item and attached enchantment alike
      // (tracker JHhqTb2p83JS511SnInX).
      const classes = await classIndex(pool);
      const hybrids = await hybridIndex(pool);

      reply.header('Cache-Control', 'public, max-age=3600');
      return {
        items: rows.map(r => {
          const isDouble = !!r.is_double_weapon || hasDoubleWeaponMarker(r.raw_rules);
          const weapliment = parseWeaplimentProperty(
            { Property: r.property, Description: r.description }, classes);
          const secondary = isDouble ? secondaryByPrimary.get(r.name) : undefined;
          return {
            id: r.id,
            internalId: r.internal_id,
            name: r.name,
            category: r.category,
            magicItemType: r.magic_item_type,
            itemSlot: r.item_slot || r.field_item_slot,
            level: r.level,
            weaponGroup: r.weapon_group,
            weaponProperties: r.weapon_properties,
            handsRequired: r.hands_required,
            weaponCategory: r.weapon_category,
            proficiencyBonus: r.proficiency_bonus ? parseInt(r.proficiency_bonus) : null,
            armorType: r.armor_type,
            armorCategory: r.armor_category,
            // Magic armor entries carry which base armors they apply to
            // ("Any", "Cloth, Leather", "Chain, scale or plate") in the
            // Armor field — the client derives a light/heavy category from
            // it when Armor Type/Category are absent.
            armorWorn: r.armor_worn,
            armorBonus: r.armor_bonus ? parseInt(r.armor_bonus) : null,
            shieldBonus: r.shield_bonus ? parseInt(r.shield_bonus) : null,
            // Armor/shield check penalty and armor speed penalty (negative
            // ints, e.g. plate: Check -2, Speed -1) — apply to Str/Dex/Con
            // skills and Speed. Omitting these silently inflated armored
            // characters' skills and speed.
            checkPenalty: r.check_penalty ? parseInt(r.check_penalty) || null : null,
            speedPenalty: r.speed_penalty ? parseInt(r.speed_penalty) || null : null,
            enhancement: r.enhancement ? parseInt(r.enhancement) : null,
            implementGroup: r.implement_group,
            // Weapliment SPECIFIC (`_ImplementEquiv: Instrument` on the
            // Shrieking Songbow family — 170 items whose implement typing
            // exists nowhere in their rules nodes). The client folds this
            // into the equipped item's implement types (a user's Bard).
            implementEquiv: r.implement_equiv || weapliment?.implementEquiv || null,
            // The classes the row's own sentence names, for readers that want
            // the declaration without walking rawRules. Null when the row
            // declares nothing (the common case).
            implementFor: weapliment?.implementFor.length ? weapliment.implementFor : null,
            goldCost: r.gold_cost ? parseFloat(r.gold_cost) : null,
            // Free-text Property — the client parses always-on / conditional
            // stat bonuses out of this (itemProperties parser) and applies
            // them via toggles. Capped to keep the equip payload lean.
            property: r.property ? String(r.property).slice(0, 600) : null,
            // _AlternateSlot from modify rules — items like Dantrag's Bracers can
            // be equipped in either their primary slot or this alternate slot.
            alternateSlot: extractAlternateSlot(r.raw_rules),
            // Raw rule nodes — client-side interpreter evaluates grant/textstring
            // nodes so items' category grants (WearingOffHand*, etc.) fire.
            // Plus any node DERIVED from the row's own free text, tagged
            // `derivedFrom` with the field it was read from ("Property",
            // "Description", or both) so authored rules stay countable.
            rawRules: weaplimentRules(r.raw_rules || [], weapliment, classes, hybrids),
            // Double-weapon metadata. When isDoubleWeapon is true, the client
            // auto-equips the secondary end in the off-hand and blocks manual
            // off-hand equips. The secondary companion entry may not exist for
            // all doubles (FMP Double Flail / Double Scimitar have no secondary
            // and some homebrew may skip it) — in that case we return null and
            // the client synthesizes a virtual secondary from the primary.
            isDoubleWeapon: isDouble,
            doubleSecondary: secondary ? {
              id: secondary.id,
              internalId: secondary.internalId,
              name: secondary.name,
              weaponGroup: secondary.fields?.['Group'] || null,
              weaponProperties: secondary.fields?.['Properties'] || null,
              damage: secondary.fields?.['Damage'] || null,
              rawRules: secondary.rawRules,
            } : null,
          };
        }),
      };
    },
  );

  /**
   * POST /api/interpreter/item-sets
   *
   * Given a list of item internal IDs (e.g., ID_FMP_ITEM_456), returns
   * set membership for each item and the full benefit entries (with
   * RuleNode rules) for every set referenced. The client runs the
   * interpreter over the benefit entries when enough pieces are equipped.
   *
   * Body: { itemInternalIds: string[] }
   * Returns: { membership: Record<string, string>, sets: ItemSetBundle[] }
   */
  app.post<{ Body: { itemInternalIds: string[] } }>(
    '/api/interpreter/item-sets',
    async (req, reply) => {
      const { itemInternalIds } = req.body;
      if (!Array.isArray(itemInternalIds)) {
        return reply.code(400).send({ error: 'Missing or invalid itemInternalIds array' });
      }
      if (itemInternalIds.length === 0) {
        return { membership: {}, sets: [] };
      }
      if (itemInternalIds.length > 50) {
        return reply.code(400).send({ error: 'Too many IDs (max 50)' });
      }

      const result = await getItemSetsForItems(itemInternalIds);
      reply.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      return result;
    },
  );
}
