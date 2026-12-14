/**
 * Builder routes — read-only queries for the character builder.
 */

import type { FastifyInstance } from 'fastify';
import {
  getRaceOptions, getClassOptions, getThemeOptions,
  getBackgroundOptions, getDeityOptions, getAvailableRituals,
  getAvailablePowers, getAvailableFeats, getAvailableEquipment,
  getClassFeatures, getRacialTraits, getGrantedEntries,
  getParagonPathOptions, getEpicDestinyOptions, getPathFeatures,
  type BuildContext, type PowerPickerParams, type FeatPickerParams, type EquipmentPickerParams,
} from '../services/builder.js';
import {
  getClassBuildInfo, getRaceBuildInfo,
} from '../services/build-info.js';
import { getStandardBaseArmors } from '../services/armor.js';
import { checkWeaponProficiency, checkArmorProficiency, getBaseWeaponData, type WeaponProficiencyContext } from '../services/proficiency.js';
import { getPool } from '../db.js';
import { attachSubPowerFields } from '../services/subPowers.js';
import { generateNames } from '../services/nameGenerator.js';
import { validateBuild } from '../services/buildValidator.js';
import { setStaticCache } from '../util/cache.js';

function safeInt(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = parseInt(v, 10);
  return isNaN(n) ? undefined : n;
}

export async function builderRoutes(app: FastifyInstance): Promise<void> {

  // ── Option lists ─────────────────────────────────────────

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/races', async (req, reply) => {
      setStaticCache(reply);
      const q = req.query;
      return getRaceOptions(q.includeHomebrew === 'true', parseSourceList(q.excludeSources));
    });
  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/races', async (req, reply) => {
      setStaticCache(reply);
      const q = req.body as Record<string, any>;
      return getRaceOptions(q.includeHomebrew === true || q.includeHomebrew === 'true', parseSourceList(q.excludeSources));
    });
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/classes', async (req, reply) => {
      setStaticCache(reply);
      const q = req.query;
      return getClassOptions(q.includeHomebrew === 'true', parseSourceList(q.excludeSources));
    });
  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/classes', async (req, reply) => {
      setStaticCache(reply);
      const q = req.body as Record<string, any>;
      return getClassOptions(q.includeHomebrew === true || q.includeHomebrew === 'true', parseSourceList(q.excludeSources));
    });
  // 0.8.353 (B-RULES4): a request carrying the build context (level + the path steps' eligibility params, plus classId)
  // gets each theme's prerequisite verdict; a bare request lists them unjudged, as before.
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/themes', async (req, reply) => { setStaticCache(reply); return getThemeOptions(parseSourceList(req.query.excludeSources), themeContext(req.query as PathQuery)); });
  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/themes', async (req, reply) => { setStaticCache(reply); return getThemeOptions(parseSourceList((req.body as any).excludeSources), themeContext((req.body ?? {}) as PathQuery)); });
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/backgrounds', async (req, reply) => { setStaticCache(reply); return getBackgroundOptions(parseSourceList(req.query.excludeSources)); });
  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/backgrounds', async (req, reply) => { setStaticCache(reply); return getBackgroundOptions(parseSourceList((req.body as any).excludeSources)); });
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/deities', async (req, reply) => { setStaticCache(reply); return getDeityOptions(parseSourceList(req.query.excludeSources)); });
  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/deities', async (req, reply) => { setStaticCache(reply); return getDeityOptions(parseSourceList((req.body as any).excludeSources)); });

  // Ritual picker — rituals / alchemical formulas / martial practices.
  function parseRitualParams(q: Record<string, any>): import('../services/builder.js').RitualPickerParams {
    return {
      search: q.search || undefined,
      maxLevel: safeInt(q.maxLevel),
      ritualType: q.ritualType || undefined,
      excludeSources: parseSourceList(q.excludeSources),
      includeHomebrew: q.includeHomebrew === 'true' || q.includeHomebrew === true,
      limit: safeInt(q.limit),
      offset: safeInt(q.offset),
    };
  }
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/rituals', async (req, reply) => { setStaticCache(reply); return getAvailableRituals(parseRitualParams(req.query)); });
  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/rituals', async (req, reply) => { setStaticCache(reply); return getAvailableRituals(parseRitualParams(req.body as Record<string, any>)); });

  // ── Build info (parsed class/race data for derived stats) ───

  app.get<{ Params: { id: string } }>(
    '/api/builder/class-info/:id',
    async (req, reply) => { setStaticCache(reply); return getClassBuildInfo(req.params.id); },
  );

  app.get<{ Params: { id: string } }>(
    '/api/builder/race-info/:id',
    async (req, reply) => { setStaticCache(reply); return getRaceBuildInfo(req.params.id); },
  );

  // /api/builder/slots removed 2026-07-23 with the V2 builder — its only
  // caller. V3 derives power slots from Level-entry selection data (which,
  // unlike the deleted static schedule, is correct for daily-less Essentials
  // martial classes: Slayer/Knight/Thief have no Daily attack slots).

  app.get('/api/builder/base-armors', async (_req, reply) => { setStaticCache(reply); return getStandardBaseArmors(); });

  // ── Relationship-driven queries ────────────────────────────

  app.get<{ Params: { id: string } }>(
    '/api/builder/class-features/:id',
    async (req, reply) => { setStaticCache(reply); return getClassFeatures(req.params.id); },
  );

  app.get<{ Params: { id: string } }>(
    '/api/builder/racial-traits/:id',
    async (req, reply) => { setStaticCache(reply); return getRacialTraits(req.params.id); },
  );

  app.get<{ Params: { id: string } }>(
    '/api/builder/grants/:id',
    async (req, reply) => { setStaticCache(reply); return getGrantedEntries(req.params.id); },
  );

  // ── Paragon Paths & Epic Destinies ────────────────────────

  // 0.8.323 (Discord — "I removed dragon magazine sources, but I'm getting dragon magazine paragon
  // options"): both lists take a POST twin, like the equipment picker. The client's GET carried the eligibility
  // context AND the whole exclusion list in the query string; past the URL cap the request failed and the step kept
  // whatever list it had, filter and all. The same parsing serves the query string and a JSON body; a body may also
  // carry excludeSources as an array (parseSourceList reads both).
  type PathQuery = Record<string, string | string[] | undefined>;
  const str = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v.join(',') : v);
  const list = (v: string | string[] | undefined, trim = false): string[] | undefined => {
    const s = str(v);
    if (!s) return undefined;
    const parts = s.split(',');
    return trim ? parts.map(n => n.trim()).filter(Boolean) : parts;
  };
  function pathContext(q: PathQuery, extra: { hybridClassNames?: string[]; multiclassTargets?: string[]; racialTraits?: boolean } = {}): BuildContext | undefined {
    const level = str(q.level);
    if (!level) return undefined;
    const abilities = str(q.abilities);
    return {
      level: parseInt(level, 10),
      className: str(q.className),
      // 0.8.353 (B-RULES4): a positive raw class id ("ID_FMP_CLASS_907" — Master Skald and four other paths, Renegade
      // Red Wizard's theme) is judged against it; absent, it stays unchecked as before.
      ...(str(q.classId) ? { classId: str(q.classId) } : {}),
      ...(list(q.hybridClassIds, true)?.length ? { hybridClassIds: list(q.hybridClassIds, true) } : {}),
      raceName: str(q.raceName),
      abilities: abilities ? JSON.parse(abilities) : undefined,
      trainedSkills: list(q.trainedSkills),
      classFeatureNames: list(q.classFeatureNames),
      hybridClassNames: extra.hybridClassNames !== undefined ? (extra.hybridClassNames.length ? extra.hybridClassNames : undefined) : list(q.hybridClassNames),
      hybridClassFeatureNames: list(q.hybridClassFeatureNames),
      selectedFeatNames: list(q.selectedFeatNames)?.filter(Boolean) ?? [],
      // 0.8.342: feats a race or class grants count for "X feat" prerequisites here as on the Feats step.
      grantedFeatNames: list(q.grantedFeatNames, true) ?? [],
      // The client has always sent the role; the path context dropped it, so "Defender role" (Bloodknight) read as an
      // unknown and greyed the path out for a defender.
      classRole: str(q.classRole),
      classPowerSource: str(q.classPowerSource),
      multiclassTargets: extra.multiclassTargets ?? list(q.multiclassTargets) ?? [],
      // 0.8.362 (zkYg1hhH): Paragon Multiclassing's "Any multiclass encounter/daily/utility feat". Sent by
      // the client whenever it sends a context; an empty value means none (an empty list), absent means unchecked.
      ...(q.multiclassSwapUsages !== undefined ? { multiclassSwapUsages: list(q.multiclassSwapUsages, true) ?? [] } : {}),
      countsAsClasses: list(q.countsAsClasses, true),
      // 0.8.365: "paragon multiclassing in a martial class" (Martial Archetype) — '' = none; absent = unchecked.
      ...(q.paragonMulticlass !== undefined ? { paragonMulticlass: (str(q.paragonMulticlass) ?? '').trim() } : {}),
      countsAsRaces: list(q.countsAsRaces, true),
      grantedPowerNames: list(q.grantedPowerNames),
      deityName: str(q.deityName),
      armorProficiencies: list(q.armorProficiencies),
      // Origin prereqs ("elemental origin" — Emergent Primordial) check
      // racial traits; the destinies ctx dropped them (a user's Genasi).
      ...(extra.racialTraits ? { racialTraitNames: list(q.racialTraitNames, true) } : {}),
    };
  }
  function themeContext(q: PathQuery): BuildContext | undefined {
    return pathContext(q, { racialTraits: true });
  }
  async function paragonPaths(q: PathQuery) {
    // classNames: primary class name (for matchesClass text search) + hybrid/MC class names
    const primaryName = str(q.className)?.replace(/^Hybrid /i, '').trim();
    const extraNames = list(q.hybridClassNames, true) ?? [];
    const mcNames = list(q.multiclassTargets, true) ?? [];
    const allNames = [...(primaryName ? [primaryName] : []), ...extraNames, ...mcNames].filter(Boolean);
    const ctx = pathContext(q, { hybridClassNames: extraNames, multiclassTargets: mcNames });
    return getParagonPathOptions(allNames.length ? allNames : undefined, ctx, parseSourceList(q.excludeSources));
  }
  async function epicDestinies(q: PathQuery) {
    return getEpicDestinyOptions(pathContext(q, { racialTraits: true }), parseSourceList(q.excludeSources));
  }

  app.get<{ Querystring: PathQuery }>(
    '/api/builder/paragon-paths',
    async (req, reply) => { setStaticCache(reply); return paragonPaths(req.query); },
  );
  app.post<{ Body: PathQuery }>(
    '/api/builder/paragon-paths',
    async (req, reply) => { setStaticCache(reply); return paragonPaths((req.body ?? {}) as PathQuery); },
  );

  app.get<{ Querystring: PathQuery }>(
    '/api/builder/epic-destinies',
    async (req, reply) => { setStaticCache(reply); return epicDestinies(req.query); },
  );
  app.post<{ Body: PathQuery }>(
    '/api/builder/epic-destinies',
    async (req, reply) => { setStaticCache(reply); return epicDestinies((req.body ?? {}) as PathQuery); },
  );

  app.get<{ Params: { id: string } }>(
    '/api/builder/path-features/:id',
    async (req, reply) => { setStaticCache(reply); return getPathFeatures(req.params.id); },
  );

  // ── Pickers ────────────────────────────────────────────────

  // Source list helper: accepts comma-separated string (GET) or array (POST)
  function parseSourceList(val: unknown): string[] | undefined {
    if (Array.isArray(val)) return val.filter(Boolean);
    if (typeof val === 'string') return val.split(',').filter(Boolean);
    return undefined;
  }

  function parsePowerParams(q: Record<string, any>): PowerPickerParams | null {
    if (!q.level) return null;
    return {
      className: q.className || undefined,
      level: parseInt(String(q.level), 10),
      powerUsage: q.powerUsage,
      powerType: q.powerType,
      attackType: q.attackType,
      keyword: q.keyword,
      excludeSources: parseSourceList(q.excludeSources),
      includeSources: parseSourceList(q.includeSources),
      includeUnleveled: q.includeUnleveled === 'true',
      exactLevel: q.exactLevel === 'true',
      excludeSubvariants: q.excludeSubvariants === 'true',
      limit: safeInt(q.limit),
    };
  }

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/powers',
    async (req, reply) => {
      setStaticCache(reply);
      const q = req.query as Record<string, any>;
      const params = parsePowerParams(q);
      if (!params) return { items: [], total: 0 };
      // Character context is optional — sent by the builder's picker so
      // prereq'd powers (racial, "!Sentinel", trained-skill) resolve.
      const ctx = q.raceName || q.classFeatureNames ? parseCtx(q, params.level) : undefined;
      return getAvailablePowers(params, ctx);
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/powers',
    async (req, reply) => {
      setStaticCache(reply);
      const q = req.body as Record<string, any>;
      const params = parsePowerParams(q);
      if (!params) return { items: [], total: 0 };
      const ctx = q.raceName || q.classFeatureNames ? parseCtx(q, params.level) : undefined;
      return getAvailablePowers(params, ctx);
    },
  );

  function parseFeatParams(q: Record<string, any>): { params: FeatPickerParams; ctx: BuildContext } {
    const level = parseInt(String(q.level || '1'), 10);
    const splitStr = (val: unknown): string[] | undefined => {
      if (Array.isArray(val)) return val;
      if (typeof val === 'string') return val.split(',');
      return undefined;
    };
    const splitStrFilter = (val: unknown): string[] => {
      if (Array.isArray(val)) return val.filter(Boolean);
      if (typeof val === 'string') return val.split(',').filter(Boolean);
      return [];
    };
    const params: FeatPickerParams = {
      level,
      slotLevel: safeInt(q.slotLevel),
      tier: q.tier,
      keyword: q.keyword,
      source: q.source,
      excludeSources: parseSourceList(q.excludeSources),
      includeSources: parseSourceList(q.includeSources),
      search: q.search,
      prefix: q.prefix,
      limit: safeInt(q.limit),
      offset: safeInt(q.offset),
      // entries.id is uuid-typed — a malformed id would 500 on the cast
      ids: splitStrFilter(q.ids).filter(id =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)),
    };
    return { params, ctx: parseCtx(q, level) };
  }

  /** Character context from query/body params — shared by the feats and
   *  powers endpoints so both run the same eligibility machinery. */
  function parseCtx(q: Record<string, any>, level: number): BuildContext {
    const splitStr = (val: unknown): string[] | undefined => {
      if (Array.isArray(val)) return val;
      if (typeof val === 'string') return val.split(',');
      return undefined;
    };
    const splitStrFilter = (val: unknown): string[] => {
      if (Array.isArray(val)) return val.filter(Boolean);
      if (typeof val === 'string') return val.split(',').filter(Boolean);
      return [];
    };
    return {
      level,
      raceName: q.raceName,
      // ctxClassName is the character's true class (subclass name for
      // Essentials); q.className doubles as the picker's LIST filter, which
      // for subclasses holds the parent class — never use it for identity
      // when the dedicated key is present (blank-picker bug, YKg2U5I4).
      className: q.ctxClassName ?? q.className,
      deityName: q.deityName,
      classPowerSource: q.classPowerSource,
      abilities: typeof q.abilities === 'string' ? JSON.parse(q.abilities) : q.abilities,
      trainedSkills: splitStr(q.trainedSkills),
      selectedFeatNames: splitStrFilter(q.selectedFeatNames),
      grantedFeatNames: splitStrFilter(q.grantedFeatNames),
      classFeatureNames: splitStr(q.classFeatureNames),
      racialPowerNames: splitStr(q.racialPowerNames),
      grantedPowerNames: splitStr(q.grantedPowerNames),
      selectedPowerNames: splitStr(q.selectedPowerNames),
      selectedPowerIds: splitStrFilter(q.selectedPowerIds),
      classId: q.classId,
      hybridClassIds: splitStrFilter(q.hybridClassIds),
      armorProficiencies: splitStr(q.armorProficiencies),
      weaponProficiencies: splitStr(q.weaponProficiencies),
      multiclassTargets: splitStrFilter(q.multiclassTargets),
      // 0.8.365: the class the character paragon multiclasses as ('' = none; absent = not said, left unchecked).
      ...(typeof q.paragonMulticlass === 'string' ? { paragonMulticlass: q.paragonMulticlass.trim() } : {}),
      countsAsClasses: splitStrFilter(q.countsAsClasses),
      countsAsRaces: splitStrFilter(q.countsAsRaces),
      hybridClassNames: splitStr(q.hybridClassNames),
      hybridClassFeatureNames: splitStr(q.hybridClassFeatureNames),
      backgroundName: q.backgroundName,
      themeName: q.themeName,
      racialTraitNames: splitStr(q.racialTraitNames),
      implementProficiencies: splitStr(q.implementProficiencies),
      classChoice: q.classChoice,
      classRole: q.classRole,
      alignment: q.alignment,
    };
  }

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/feats',
    async (req, reply) => {
      setStaticCache(reply);
      const { params, ctx } = parseFeatParams(req.query);
      return getAvailableFeats(params, ctx);
    },
  );

  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/feats',
    async (req, reply) => {
      setStaticCache(reply);
      const { params, ctx } = parseFeatParams(req.body as Record<string, any>);
      return getAvailableFeats(params, ctx);
    },
  );

  function parseEquipmentParams(q: Record<string, any>): EquipmentPickerParams {
    return {
      level: parseInt(String(q.level || '1'), 10),
      minLevel: safeInt(q.minLevel),
      maxLevel: safeInt(q.maxLevel),
      magicItemType: q.magicItemType,
      itemSlot: q.itemSlot,
      rarity: q.rarity,
      goldMax: safeInt(q.goldMax),
      search: q.search,
      nameExact: q.nameExact,
      raceName: q.raceName,
      baseWeaponGroup: q.baseWeaponGroup,
      baseArmorType: q.baseArmorType,
      armorType: q.armorType,
      weaponGroup: q.weaponGroup,
      templatesOnly: String(q.templatesOnly) === 'true',
      shieldEnchantments: String(q.shieldEnchantments) === 'true',
      excludeSources: parseSourceList(q.excludeSources),
      includeSources: parseSourceList(q.includeSources),
      limit: safeInt(q.limit),
      offset: safeInt(q.offset),
    };
  }

  async function handleEquipment(q: Record<string, any>) {
    const params = parseEquipmentParams(q);
    const result = await getAvailableEquipment(params);

    const classWeaponProf = q.classWeaponProf;
    const classArmorProf = q.classArmorProf;
    if (!classWeaponProf && !classArmorProf) return result;

    const weaponData = await getBaseWeaponData();
    const weaponCtx: WeaponProficiencyContext = {
      classWeaponProf: classWeaponProf || '',
      racialWeaponGrants: q.racialWeaponGrants
        ? (Array.isArray(q.racialWeaponGrants) ? q.racialWeaponGrants : q.racialWeaponGrants.split(','))
        : [],
    };
    const armorProfList = classArmorProf
      ? (Array.isArray(classArmorProf) ? classArmorProf : classArmorProf.split(','))
      : [];

    const itemIds = result.items.map(i => i.id);
    const { rows: fieldRows } = await getPool().query(
      `SELECT id, fields->>'Armor' as armor_field, fields->>'Weapon' as weapon_field
       FROM entries WHERE id = ANY($1)`, [itemIds],
    );
    const fieldMap = new Map(fieldRows.map(r => [r.id, { armor: r.armor_field, weapon: r.weapon_field }]));

    const annotated = result.items.map(item => {
      let profStatus: { proficient: boolean; reason: string; confidence: 'full' | 'partial' } = { proficient: true, reason: '', confidence: 'partial' };
      const itemFields = fieldMap.get(item.id);

      if (item.magicItemType === 'Weapon' && classWeaponProf) {
        const weaponTypes = itemFields?.weapon || '';
        // 0.8.323 (Discord — Weapon of Speed): the data prints "Any ranged" (lower-case r) and this compared
        // against "Any Ranged", so every any-ranged template read "Requires Any ranged proficiency". Case does not decide.
        const anyWeapon = /^any(?:\s+(?:melee|ranged|thrown))?$/i.test(weaponTypes.trim());
        if (anyWeapon || !weaponTypes) {
          profStatus = { proficient: true, reason: 'Compatible with class', confidence: 'partial' };
        } else {
          const groups = weaponTypes.split(/,\s*/).map((s: string) => s.trim().toLowerCase());
          let found = false;
          for (const [baseName, data] of weaponData) {
            if (groups.some((g: string) => data.group.toLowerCase().includes(g) || g.includes(data.group.toLowerCase()))) {
              const check = checkWeaponProficiency(baseName, data.category, weaponCtx);
              if (check.proficient) { profStatus = check; found = true; break; }
            }
          }
          if (!found) {
            profStatus = { proficient: false, reason: `Requires ${weaponTypes} proficiency`, confidence: 'full' };
          }
        }
      } else if (item.magicItemType === 'Armor' && armorProfList.length > 0) {
        const armorTypes = itemFields?.armor || '';
        if (armorTypes === 'Any' || !armorTypes) {
          profStatus = { proficient: true, reason: 'Any armor', confidence: 'full' };
        } else {
          const types = armorTypes.split(/,\s*/).map((s: string) => s.trim().toLowerCase());
          const profLower = armorProfList.map((p: string) => p.trim().toLowerCase());
          const compatible = types.some((t: string) => profLower.some((p: string) => p.includes(t) || t.includes(p)));
          profStatus = compatible
            ? { proficient: true, reason: 'Class proficiency', confidence: 'full' }
            : { proficient: false, reason: `Requires ${armorTypes} proficiency`, confidence: 'full' };
        }
      }

      return { ...item, proficient: profStatus.proficient, proficiencyReason: profStatus.reason, proficiencyConfidence: profStatus.confidence };
    });

    return { items: annotated, total: result.total };
  }

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/equipment',
    async (req, reply) => { setStaticCache(reply); return handleEquipment(req.query); },
  );

  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/equipment',
    async (req, reply) => { setStaticCache(reply); return handleEquipment(req.body as Record<string, any>); },
  );

  // ── Batch power details (Phase 1: session mode power cards) ──

  // Everything EXCEPT header metadata ships to the sheet cards. The old
  // include-list dropped multi-attack sections ('Primary Attack', ' Secondary
  // Target'), augment folds, sustains, aftereffects — the card renderers
  // route unknown keys through extraLines, so sending all is safe and
  // complete (a user's Shrieking Wind Spirits report).
  const POWER_FIELDS_META = new Set([
    'Display', 'Keywords', 'Class', 'Level', 'Power Type', 'Action Type',
    'Attack Type', 'Power Usage', '_Associated Feats', '_ChildPower',
  ]);

  app.post<{ Body: { ids: string[] } }>(
    '/api/builder/power-details',
    async (req, reply) => {
      setStaticCache(reply);
      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 50) : [];
      if (ids.length === 0) return { powers: [] };

      const pool = getPool();
      const { rows } = await pool.query<{
        id: string; internal_id?: string; name: string; level: number | null;
        power_usage: string | null; power_type: string | null;
        attack_type_base: string | null; attack_type: string | null;
        action_type: string | null;
        class_name: string | null; source_book: string | null;
        display_text: string | null; keywords: string[]; fields: Record<string, string>;
        description: string;
      }>(
        // Accept uuid primary keys AND internal ids — granted powers on the
        // sheet only know their internal id. id::text avoids uuid-cast
        // errors when internal ids are in the array.
        `SELECT entries.id, entries.internal_id, entries.name, entries.level, entries.power_usage,
                entries.power_type, entries.attack_type_base, entries.attack_type, entries.action_type,
                entries.class_name, entries.source_book, entries.display_text, entries.keywords,
                entries.fields, entries.description,
                -- 0.8.367 (RITQlUX3): migration 105's stored line order; NULL before the column exists.
                to_jsonb(entries)->'field_order' AS field_order,
                raw.rules AS raw_rules,
                COALESCE((
                  SELECT array_agg(DISTINCT r.to_entry_id::text)
                  FROM entry_relationships r
                  JOIN entries c ON c.id = r.to_entry_id
                  WHERE r.from_entry_id = entries.id AND (
                    r.relationship = 'companion_power'
                    -- Daily-form pattern (warden forms): a Daily
                    -- granting an Encounter attack sub-power surfaces it as
                    -- its own trackable card, like the old CB did. Same-usage
                    -- grants (Full Discipline techniques, stance attacks)
                    -- keep folding inline via attachSubPowerFields.
                    OR (r.relationship = 'grants' AND c.category = 'power'
                        AND c.power_usage = 'Encounter' AND entries.power_usage = 'Daily')
                  )
                ), '{}') AS companion_ids
         FROM entries
         LEFT JOIN raw_elements raw ON raw.internal_id = entries.internal_id
         WHERE (entries.id::text = ANY($1) OR entries.internal_id = ANY($1)) AND entries.category = 'power'`,
        [ids],
      );

      // Granted sub-powers (Full Discipline techniques, stance attacks)
      // fold into fields via the shared helper — same behavior as the
      // builder picker list (techniques/stance attacks missing).
      await attachSubPowerFields(pool, rows as unknown as Array<{ id: string; name: string; keywords: string[] | null; fields: Record<string, string> | null }>);

      const powers = rows.map(r => {
        // Distilled modify-node semantics the cards surface (quality-sweep
        // W5): powers usable as basic attacks (Eldritch Bolt — drives the
        // "can be used as a basic attack" note) and Divine Sanction rider
        // text (Castigating Strike et al.).
        let basicAttack: string | null = null;
        let sanctionText: string | null = null;
        const rawRules = (r as unknown as { raw_rules?: Array<{ tag?: string; attrs?: Record<string, string> }> }).raw_rules;
        for (const n of Array.isArray(rawRules) ? rawRules : []) {
          if (n?.tag !== 'modify' || (n.attrs?.name ?? 'this') !== 'this') continue;
          const field = n.attrs?.Field ?? n.attrs?.field;
          if (field === '_BasicAttack' && n.attrs?.value) basicAttack = n.attrs.value;
          if (field === 'Divine Sanction' && n.attrs?.value) sanctionText = n.attrs.value;
        }
        return {
        id: r.id,
        internalId: r.internal_id,
        name: r.name,
        level: r.level,
        basicAttack,
        sanctionText,
        powerUsage: r.power_usage,
        powerType: r.power_type,
        attackType: r.attack_type_base,
        // Full range string ("Ranged 10", "Close burst 3") — the sheet cards
        // show this; the bare base type loses the range (a user's report).
        attackTypeDetail: r.attack_type,
        actionType: r.action_type,
        className: r.class_name,
        sourceBook: r.source_book,
        displayText: r.display_text,
        keywords: r.keywords ?? [],
        fields: Object.fromEntries(
          Object.entries(r.fields ?? {})
            .filter(([k, v]) => v && !POWER_FIELDS_META.has(k.trim())),
        ),
        ...(Array.isArray((r as any).field_order) && (r as any).field_order.length ? { fieldOrder: (r as any).field_order as string[] } : {}),
        // Companion sub-powers (Shrieking Wind Attack et al., migration
        // 026) — the sheet grants these cards when the parent is owned.
        companionIds: (r as any).companion_ids ?? [],
        description: r.description,
        };
      });

      return { powers };
    },
  );

  // ── Batch entry summaries by internal_id (Bug #4b) ─────────
  // Returns name + short description for a set of internal IDs. Used by the
  // builder summary panel to surface mechanical descriptions as tooltips on
  // granted-feature chips (e.g., Sorcerer Spell Source sub-choices).

  app.post<{ Body: { internalIds: string[] } }>(
    '/api/builder/entry-summaries',
    async (req, reply) => {
      setStaticCache(reply);
      const ids: string[] = Array.isArray(req.body?.internalIds)
        ? req.body.internalIds.slice(0, 200)
        : [];
      if (ids.length === 0) return { entries: [] };

      const pool = getPool();
      const { rows } = await pool.query<{
        internal_id: string; name: string;
        short_description: string | null; description: string | null;
        print_prereqs: string | null;
      }>(
        `SELECT internal_id, name, short_description, description, print_prereqs
         FROM entries WHERE internal_id = ANY($1)`,
        [ids],
      );

      // Trim description to first sentence (for tooltip rendering).
      const firstSentence = (s: string | null): string | null => {
        if (!s) return null;
        const trimmed = s.trim().replace(/\s+/g, ' ');
        const m = trimmed.match(/^(.{20,300}?[.!?])(\s|$)/);
        return m ? m[1] : trimmed.slice(0, 200);
      };

      return {
        entries: rows.map(r => ({
          internalId: r.internal_id,
          name: r.name,
          shortDescription: r.short_description ?? firstSentence(r.description),
          // Printed prerequisite text — used by the retrain flow to build the
          // feat/skill dependency graph for the character's selected feats.
          printPrereqs: r.print_prereqs,
        })),
      };
    },
  );

  // ── Resolve entry IDs to internal IDs (V1→V3 migration) ────

  app.post<{ Body: { ids: string[] } }>(
    '/api/builder/resolve-ids',
    async (req, reply) => {
      setStaticCache(reply);
      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 200) : [];
      if (ids.length === 0) return { entries: [] };

      const pool = getPool();
      const { rows } = await pool.query<{
        id: string; internal_id: string; name: string; category: string;
      }>(
        `SELECT id, internal_id, name, category FROM entries WHERE id = ANY($1)`,
        [ids],
      );

      return { entries: rows.map(r => ({ id: r.id, internalId: r.internal_id, name: r.name, category: r.category })) };
    },
  );

  // ── Batch entry details (feats, equipment, etc.) ───────────

  app.post<{ Body: { ids: string[] } }>(
    '/api/builder/entry-details',
    async (req, reply) => {
      setStaticCache(reply);
      // Split id shapes up front: `id = ANY($1)` casts the whole array, so
      // one malformed id (homebrew:, garbage) 500'd the entire batch with
      // a raw Postgres 22P02. Internal ids (ID_FMP_*/ID_INTERNAL_*) resolve
      // via internal_id — granted class features are known only by
      // internal id client-side (a user's Frostbite Summoning riders).
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const rawIds: string[] = (Array.isArray(req.body?.ids) ? req.body.ids : [])
        .filter((id: unknown): id is string => typeof id === 'string');
      const uuids = rawIds.filter(id => UUID_RE.test(id)).slice(0, 150);
      const internalIds = rawIds.filter(id => /^ID_[A-Z0-9_]+/.test(id)).slice(0, 150);
      if (uuids.length === 0 && internalIds.length === 0) return { entries: [] };

      const pool = getPool();
      const { rows } = await pool.query<{
        id: string; internal_id: string | null; name: string; category: string; level: number | null;
        source_book: string | null; fields: Record<string, string>;
        description: string; keywords: string[];
        enhancement: number | null; gold_cost: number | null;
      }>(
        // Regex-guarded casts: some 4e source-book entries store non-numeric
        // values in fields->'Enhancement' / fields->'Gold' (em-dash literals,
        // "Artifact", etc.). A bare ::int crashes the whole query with Postgres
        // 22P02. Same pattern as the equipment-list query (Bug A fix).
        `SELECT id, internal_id, name, category, level, source_book, fields, description, keywords,
                CASE WHEN fields->>'Enhancement' ~ '^[0-9]+$'
                     THEN (fields->>'Enhancement')::int
                END AS enhancement,
                CASE WHEN fields->>'Gold' ~ '^[0-9]+$'
                     THEN (fields->>'Gold')::int
                END AS gold_cost
         FROM entries
         WHERE id = ANY($1) OR internal_id = ANY($2)`,
        [uuids, internalIds],
      );

      const entries = rows.map(r => ({
        id: r.id,
        internalId: r.internal_id,
        name: r.name,
        category: r.category,
        level: r.level,
        sourceBook: r.source_book,
        keywords: r.keywords ?? [],
        fields: r.fields ?? {},
        description: r.description,
        enhancement: r.enhancement,
        goldCost: r.gold_cost,
      }));

      return { entries };
    },
  );

  // ── Name generator ─────────────────────────────────────────

  app.get<{ Querystring: { race?: string; count?: string } }>(
    '/api/builder/name-generator',
    async (req) => {
      const race = req.query.race ?? 'human';
      const count = Math.min(parseInt(req.query.count ?? '10', 10), 30);
      return { names: generateNames(race, count) };
    },
  );

  // ── Builder recommendations ─────────────────────────────────

  app.get<{ Querystring: { category?: string; className?: string; raceName?: string; level?: string; limit?: string } }>(
    '/api/builder/recommendations',
    async (req) => {
      const { category, className, raceName, level: levelStr, limit: limitStr } = req.query;
      const level = parseInt(levelStr ?? '1', 10);
      const limit = Math.min(parseInt(limitStr ?? '8', 10), 20);

      const pool = getPool();
      const { rows } = await pool.query<{
        entry_id: string; score: number; reason: string | null;
        name: string; category: string;
      }>(
        `SELECT r.entry_id, r.score, r.reason, e.name, e.category
         FROM builder_recommendations r
         JOIN entries e ON e.id = r.entry_id
         WHERE r.category = $1
           AND (r.context_class IS NULL OR lower(r.context_class) = lower($2))
           AND (r.context_race IS NULL OR lower(r.context_race) = lower($3))
           AND (r.context_level_min IS NULL OR r.context_level_min <= $4)
           AND (r.context_level_max IS NULL OR r.context_level_max >= $4)
         ORDER BY r.score DESC
         LIMIT $5`,
        [category ?? 'feat', className ?? '', raceName ?? '', level, limit],
      );

      return {
        items: rows.map(r => ({
          id: r.entry_id,
          name: r.name,
          category: r.category,
          score: r.score,
          reason: r.reason,
        })),
      };
    },
  );

  // ── Build validation ────────────────────────────────────────

  app.post<{ Body: Record<string, unknown> }>(
    '/api/builder/validate-build',
    async (req) => {
      const body = req.body as any;
      const issues = await validateBuild({
        level: parseInt(String(body.level ?? '1'), 10),
        raceName: body.raceName,
        className: body.className,
        hybridClassNames: Array.isArray(body.hybridClassNames) ? body.hybridClassNames : undefined,
        selectedFeatIds: Array.isArray(body.selectedFeatIds) ? body.selectedFeatIds : [],
        selectedFeatNames: Array.isArray(body.selectedFeatNames) ? body.selectedFeatNames : [],
        selectedPowerIds: Array.isArray(body.selectedPowerIds) ? body.selectedPowerIds : [],
        multiclassTargets: Array.isArray(body.multiclassTargets) ? body.multiclassTargets : [],
        abilities: body.abilities ?? {},
        armorProficiencies: Array.isArray(body.armorProficiencies) ? body.armorProficiencies : [],
        weaponProficiencies: Array.isArray(body.weaponProficiencies) ? body.weaponProficiencies : [],
      });
      return { issues };
    },
  );

  // ══════════════════════════════════════════════════════════
  //  Builder V2 endpoints
  // ══════════════════════════════════════════════════════════

  // ── Multiclass power swap picker ────────────────────────
  // Returns powers from a multiclass target class for power swaps
  // (Novice Power = encounter, Acolyte Power = utility, Adept Power = daily)

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/builder/multiclass-powers',
    async (req, reply) => {
      setStaticCache(reply);
      const q = req.query;
      const targetClassName = q.targetClassName;
      const level = parseInt(q.level || '1', 10);
      const swapType = q.swapType as 'encounter' | 'utility' | 'daily' | undefined;
      if (!targetClassName || !swapType) return { items: [], total: 0 };

      // Map swap type to power query filters
      const usageMap: Record<string, { powerUsage?: string; powerType: string }> = {
        encounter: { powerUsage: 'Encounter', powerType: 'Attack' },
        utility:   { powerType: 'Utility' },
        daily:     { powerUsage: 'Daily', powerType: 'Attack' },
      };
      const filter = usageMap[swapType];
      if (!filter) return { items: [], total: 0 };

      return getAvailablePowers({
        className: targetClassName,
        level,
        powerUsage: filter.powerUsage,
        powerType: filter.powerType,
        excludeSources: parseSourceList(q.excludeSources),
        includeSources: parseSourceList(q.includeSources),
        limit: safeInt(q.limit),
        // 0.8.330 (the found-bugs lane): the power-swap feats pick a POWER — never a psionic "(Augment N)" card variant
        // ("Aspect of Living Stone (Augment 1)" was a pickable daily here), the rule every other power picker follows.
        excludeSubvariants: true,
      });
    },
  );

  // ── Class sub-choices ───────────────────────────────────
  // Returns all sub-choices for a class (Warlock pacts, Warpriest domains, etc.)
  // Queries class features that have select-type rule nodes.

  app.get<{ Params: { id: string } }>(
    '/api/builder/class-subchoices/:id',
    async (req, reply) => {
      setStaticCache(reply);
      const pool = getPool();

      // Query class features WITH their raw_elements rules for deep parsing
      const { rows } = await pool.query<{
        feature_id: string;
        feature_name: string;
        feature_fields: Record<string, string>;
        feature_short_desc: string | null;
        feature_level: number | null;
        rules: Array<{ tag: string; attrs: Record<string, string> }>;
        description: string | null;
      }>(`
        SELECT e.id as feature_id, e.name as feature_name,
               e.fields as feature_fields, e.short_description as feature_short_desc,
               e.level as feature_level, e.description,
               COALESCE(re.rules, '[]'::jsonb) as rules
        FROM entries e
        JOIN entry_relationships r ON r.from_entry_id = e.id
        LEFT JOIN raw_elements re ON re.internal_id = e.internal_id
        WHERE r.to_entry_id = $1
          AND r.relationship = 'class_feature_of'
          AND e.category = 'class-feature'
        ORDER BY e.level NULLS FIRST, e.name
      `, [req.params.id]);

      // Identify choice features using BOTH _SubOf field AND select rule nodes
      const choiceFeatures = rows.filter(f => {
        // Has _SubOf metadata (explicit sub-choice grouping from XML)
        if (f.feature_fields?._SubOf) return true;
        // Has select rule nodes (grants a choice to the player)
        if (f.rules.some(r => r.tag === 'select')) return true;
        // Name-based fallback for common patterns
        const name = f.feature_name.toLowerCase();
        return name.includes('pact') || name.includes('domain') || name.includes('covenant')
          || name.includes('fighting style') || name.includes('spell source')
          || name.includes('aspect') || name.includes('tradition');
      });

      // Parse grant/select rules for each feature to determine what it provides
      const featuresWithRules = rows.map(r => {
        const grants = r.rules
          .filter(rule => rule.tag === 'grant')
          .map(rule => ({
            type: rule.attrs.type ?? 'unknown',
            name: rule.attrs.name ?? '',
            id: rule.attrs['internal-id'] ?? rule.attrs.name ?? '',
          }));

        const selects = r.rules
          .filter(rule => rule.tag === 'select')
          .map(rule => ({
            type: rule.attrs.type ?? 'unknown',
            category: rule.attrs.category ?? '',
            number: rule.attrs.number ?? '1',
            optional: rule.attrs.optional === 'true',
          }));

        const replacements = r.rules
          .filter(rule => rule.tag === 'replace')
          .map(rule => ({
            name: rule.attrs.name ?? '',
            type: rule.attrs.type ?? '',
          }));

        return {
          id: r.feature_id,
          name: r.feature_name,
          level: r.feature_level,
          shortDescription: r.feature_short_desc,
          description: r.description,
          isChoiceFeature: choiceFeatures.some(c => c.feature_id === r.feature_id),
          subOf: r.feature_fields?._SubOf ?? null,
          grants,
          selects,
          replacements,
        };
      });

      return {
        features: featuresWithRules,
        choiceGroups: groupChoiceFeaturesDeep(featuresWithRules),
      };
    },
  );

  // ── Companion/beast data ────────────────────────────────
  // Returns beast companion options and beast form constraints

  app.get<{ Params: { classId: string } }>(
    '/api/builder/companion-options/:classId',
    async (req, reply) => {
      setStaticCache(reply);
      const pool = getPool();
      const { rows } = await pool.query(`
        SELECT e.id, e.name, e.short_description, e.fields
        FROM entries e
        JOIN entry_relationships r ON r.from_entry_id = e.id
        WHERE r.to_entry_id = $1
          AND r.relationship = 'class_feature_of'
          AND (e.category = 'class-feature' OR e.category = 'companion')
          AND (lower(e.name) LIKE '%companion%' OR lower(e.name) LIKE '%beast%'
               OR lower(e.name) LIKE '%familiar%' OR lower(e.name) LIKE '%animal%')
        ORDER BY e.name
      `, [req.params.classId]);

      return {
        companions: rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          description: r.short_description,
          fields: r.fields,
        })),
      };
    },
  );

  // ── Source provenance / errata ───────────────────────────

  app.get<{ Querystring: { entryId?: string } }>(
    '/api/builder/source-provenance',
    async (req, reply) => {
      setStaticCache(reply);
      const id = req.query.entryId;
      if (!id) return { provenance: null };

      const pool = getPool();
      const { rows } = await pool.query(`
        SELECT e.source_book, e.source_system,
               re.revision_date,
               en.field as errata_field, en.value as errata_value, en.reason as errata_reason
        FROM entries e
        LEFT JOIN raw_elements re ON re.internal_id = e.internal_id
        LEFT JOIN enrichments en ON en.entry_id = e.id AND en.source = 'manual_override'
        WHERE e.id = $1
      `, [id]);

      if (rows.length === 0) return { provenance: null };

      const r = rows[0];
      const errata = rows
        .filter((row: any) => row.errata_field)
        .map((row: any) => ({
          field: row.errata_field,
          value: row.errata_value,
          reason: row.errata_reason,
        }));

      return {
        provenance: {
          originalSource: r.source_book,
          sourceSystem: r.source_system,
          revisionDate: r.revision_date,
          hasErrata: errata.length > 0,
          errata,
        },
      };
    },
  );
}

// ── Helper: group choice features using _SubOf + rule node data ──

interface DeepFeature {
  id: string;
  name: string;
  level: number | null;
  shortDescription: string | null;
  description: string | null;
  isChoiceFeature: boolean;
  subOf: string | null;
  grants: Array<{ type: string; name: string; id: string }>;
  selects: Array<{ type: string; category: string; number: string; optional: boolean }>;
  replacements: Array<{ name: string; type: string }>;
}

function groupChoiceFeaturesDeep(features: DeepFeature[]): Array<{
  groupName: string;
  options: Array<{
    id: string;
    name: string;
    description: string | null;
    grants: Array<{ type: string; name: string; id: string }>;
    selects: Array<{ type: string; category: string; number: string; optional: boolean }>;
    replacements: Array<{ name: string; type: string }>;
  }>;
}> {
  const choiceOnly = features.filter(f => f.isChoiceFeature);
  const groups = new Map<string, DeepFeature[]>();

  for (const f of choiceOnly) {
    // Priority 1: use _SubOf field (e.g., "Warlock Pact" groups Infernal Pact, Fey Pact, etc.)
    let groupName = f.subOf;

    // Priority 2: derive group from feature name patterns
    if (!groupName) {
      const lowerName = f.name.toLowerCase();
      if (lowerName.includes('pact')) groupName = 'Pact';
      else if (lowerName.includes('domain')) groupName = 'Domain';
      else if (lowerName.includes('covenant')) groupName = 'Covenant';
      else if (lowerName.includes('fighting style')) groupName = 'Fighting Style';
      else if (lowerName.includes('spell source')) groupName = 'Spell Source';
      else if (lowerName.includes('aspect')) groupName = 'Aspect';
      else if (lowerName.includes('tradition')) groupName = 'Tradition';
      else if (lowerName.includes('discipline')) groupName = 'Discipline';
      else if (lowerName.includes('circle')) groupName = 'Circle';
      else if (lowerName.includes('school')) groupName = 'School';
      else if (lowerName.includes('order')) groupName = 'Order';
      else groupName = 'Build Options';
    }

    if (!groups.has(groupName)) groups.set(groupName, []);
    groups.get(groupName)!.push(f);
  }

  return Array.from(groups.entries())
    .filter(([, options]) => options.length > 1) // Only show groups with actual choices
    .map(([groupName, options]) => ({
      groupName,
      options: options.map(f => ({
        id: f.id,
        name: f.name,
        description: f.shortDescription ?? f.description,
        grants: f.grants,
        selects: f.selects,
        replacements: f.replacements,
      })),
    }));
}
