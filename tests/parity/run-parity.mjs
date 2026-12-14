#!/usr/bin/env node
/**
 * .dnd4e parity harness — replay a Character Builder save file through our
 * interpreter and diff our computed stats against the file's OWN <StatBlock>
 * (WotC's rules engine output = ground truth).
 *
 * This is the observability HALF of the parity plan: it reports deltas, it
 * does not fail. As fidelity grows (feats, equipment, class features), stats
 * graduate into hard assertions and this becomes a regression net built on
 * real community characters.
 *
 * Usage:
 *   node tests/parity/run-parity.mjs                      # all files in tests/parity/files/
 *   node tests/parity/run-parity.mjs path/to/char.dnd4e   # one file
 *   API_URL=https://<site> node tests/parity/run-parity.mjs        # data from that API
 *
 * The compendium read: API_URL when set, else SITE_ORIGIN from the site settings (scripts/lib/site-settings.mjs),
 * else the local API of `npm run local` / `npm run start` (it says so in one line). The release battery
 * (scripts/verify-all.mjs) skips this run instead when no site is configured.
 *
 * Drop real .dnd4e files into tests/parity/files/ (they are gitignored by
 * default if marked private — commit only files whose owners said yes).
 *
 * Phase 2 scope: race + class/hybrid + level scaffolding + FINAL ability
 * scores, PLUS the tally's class features / racial traits / theme /
 * background / paragon path / epic destiny / feats, PLUS equipped items from
 * LootTally (armor, shield, neck, weapon — composite base+enchantment loot
 * merged) run through the same equipment pipeline the builder uses.
 * Not yet replayed: item sets, powers, tally ability-increase elements
 * (final scores already carry them).
 */
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname, join, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { compendiumApiBase } from '../../scripts/lib/site-settings.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const FILES_DIR = join(__dirname, 'files');
const BASE = compendiumApiBase({ envNames: ['API_URL'], label: 'parity' });

const interpreterPath = resolve(REPO_ROOT, 'packages/shared/dist/interpreter/index.js');
if (!existsSync(interpreterPath)) {
  console.error('[parity] shared dist missing — run `npx tsc -b packages/shared` first.');
  process.exit(1);
}
const {
  createContext, evaluateEntry, getStackedStat, computeDefenses,
  applyAbilityBonuses, resolveWeapliments, applyEquipmentBonuses,
  evaluateAllEquippedItems, synthesizeDoubleWeaponGrants,
  revalidateWearingConditions, resolveDeferredStatRefs, restackSkillMisc, restackResistances, refreshAbilityModBonuses, pushTypedStatBonus,
  syncAbilityModifierStats, getSkillAbilityMod, gateItemRulesByProperty, backgroundBenefitRules,
} = await import(pathToFileURL(interpreterPath).href);
const { armorSpeedPenaltyWithOverride, skillTakesArmorPenalty } = await import(
  pathToFileURL(resolve(REPO_ROOT, 'packages/shared/dist/rules/skills.js')).href);
const { SKILL_ABILITY_MAP } = await import(
  pathToFileURL(resolve(REPO_ROOT, 'packages/shared/dist/rules/constants.js')).href);
const { buildPropertyEffects, isNumericEffectStat, isTypedEffectStat } = await import(
  pathToFileURL(resolve(REPO_ROOT, 'packages/shared/dist/rules/itemProperties.js')).href);
const { applyHybridArmorIntersection } = await import(
  pathToFileURL(resolve(REPO_ROOT, 'packages/shared/dist/rules/hybrid.js')).href);

async function fetchRetry(url, init, label) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise(r => setTimeout(r, 2000 * (attempt + 1) ** 2));
      continue;
    }
    throw new Error(`${label} → ${res.status}`);
  }
}

// GETs are memoized for the whole run — scaffolding/name-map/bundles repeat
// across corpus files and were tripping the API rate limit.
const getCache = new Map();
function getJson(path) {
  if (!getCache.has(path)) {
    getCache.set(path, fetchRetry(`${BASE}${path}`, undefined, `GET ${path}`)
      .catch(err => { getCache.delete(path); throw err; }));
  }
  return getCache.get(path);
}

function postJson(path, body) {
  return fetchRetry(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, `POST ${path}`);
}

// ── .dnd4e parsing (node-side; mirrors the client importer) ────────────────

function parseDnd4e(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const byTag = (tag) => Array.from(doc.getElementsByTagName(tag));

  const details = byTag('Details')[0];
  const text = (parent, tag) => parent?.getElementsByTagName(tag)?.[0]?.textContent?.trim() ?? null;
  const name = text(details, 'name') ?? 'Unknown';
  const level = parseInt(text(details, 'Level') ?? '1', 10) || 1;

  // CB's computed stats — the ground truth we diff against.
  const cb = {};
  for (const stat of byTag('Stat')) {
    const value = parseInt(stat.getAttribute('value') ?? '', 10);
    if (isNaN(value)) continue;
    for (const alias of Array.from(stat.getElementsByTagName('alias'))) {
      cb[alias.getAttribute('name')] = value;
    }
  }

  const elements = byTag('RulesElement')
    .filter(el => el.parentNode?.nodeName === 'RulesElementTally')
    .map(el => ({
      name: el.getAttribute('name') ?? '',
      type: el.getAttribute('type') ?? '',
      internalId: el.getAttribute('internal-id'),
    }));

  // Equipped loot. A composite <loot> holds the base item AND its
  // enchantment ("Fullblade [Weapon] + Master's Blade +6 [Magic Item]").
  const loot = byTag('loot')
    .filter(el => (parseInt(el.getAttribute('equip-count') ?? '0', 10) || 0) > 0)
    .map(el => ({
      elements: Array.from(el.getElementsByTagName('RulesElement')).map(re => ({
        name: re.getAttribute('name') ?? '',
        type: re.getAttribute('type') ?? '',
        internalId: re.getAttribute('internal-id'),
      })),
    }))
    .filter(l => l.elements.length > 0);

  return { name, level, cb, elements, loot };
}

// ── Equipment replay ───────────────────────────────────────────────────────

/** internal-id → entries UUID, with a name-based fallback for ids our DB
 *  doesn't carry (CB's "(Large)" weapon variants use ID_INTERNAL_* ids). */
async function resolveElementUuid(el, level) {
  try {
    const data = await getJson(`/api/entries/${encodeURIComponent(el.internalId)}`);
    if (data.entry?.id) return data.entry.id;
  } catch { /* fall through to name lookup */ }
  const cleanName = el.name.replace(/\s*\((Large|Small|Huge)\)\s*$/i, '').replace(/&apos;/g, "'");
  try {
    const data = await getJson(`/api/builder/equipment?nameExact=${encodeURIComponent(cleanName)}&level=${level}&limit=1`);
    return data.items?.[0]?.id ?? null;
  } catch { return null; }
}

const IMPLEMENT_TYPES = new Set(['implement', 'orb', 'wand', 'tome', 'holy symbol', 'staff', 'rod', 'totem', 'symbol', 'ki focus']);
const WORN_SLOTS = ['neck', 'head', 'arms', 'hands', 'waist', 'feet', 'ring'];

/** Which equipment slot a merged item occupies — mirrors the builder's
 *  buildEquipmentState branching (shield before armor, etc.). */
function slotForDetail(d, enh) {
  const t = (d.magicItemType ?? '').toLowerCase();
  const islot = (d.itemSlot ?? enh?.itemSlot ?? '').toLowerCase();
  const at = (d.armorType ?? '').toLowerCase();
  const ac = (d.armorCategory ?? '').toLowerCase();
  if (at === 'shield' || ac.includes('shield') || islot.includes('shield') || d.shieldBonus != null) return 'shield';
  if (d.category === 'armor' || t === 'armor' || d.armorBonus != null) return 'armor';
  if (d.category === 'weapon' || t === 'weapon' || d.weaponGroup) return 'weapon';
  if (t === 'ki focus') return 'ki focus';
  if (IMPLEMENT_TYPES.has(t) || d.implementGroup) return 'implement';
  for (const s of WORN_SLOTS) {
    if (t.startsWith(s) || islot.startsWith(s)) return s;
  }
  return null; // ammo, tattoos, wondrous, gear — no stat surface yet
}

/**
 * Build ctx.equipment from the file's equipped loot and run the same
 * equipment pipeline the builder's recompute() uses.
 */
async function replayEquipment(ctx, parsed) {
  // Resolve every equipped element to a UUID, then batch equipment-details.
  const resolved = []; // { loot, el, uuid }
  for (const l of parsed.loot) {
    for (const el of l.elements) {
      if (el.type === 'Ritual' || el.type === 'Gear') continue;
      const uuid = await resolveElementUuid(el, parsed.level);
      if (uuid) resolved.push({ loot: l, el, uuid });
      else console.log(`  [equip] unresolved: ${el.name} (${el.internalId})`);
    }
  }
  const detailByUuid = new Map();
  for (let i = 0; i < resolved.length; i += 30) {
    const chunk = resolved.slice(i, i + 30);
    const data = await postJson('/api/interpreter/equipment-details', { ids: chunk.map(r => r.uuid) });
    for (const item of data.items ?? []) detailByUuid.set(item.id, item);
  }

  const eq = ctx.equipment;
  let weaponCount = 0;
  const propertyBonusQueue = [];
  for (const l of parsed.loot) {
    const rows = resolved.filter(r => r.loot === l).map(r => ({ el: r.el, d: detailByUuid.get(r.uuid) })).filter(r => r.d);
    if (rows.length === 0) continue;
    // Base = the physical item; enchantment = the Magic Item overlay.
    const base = rows.find(r => r.el.type !== 'Magic Item')?.d ?? rows[0].d;
    const ench = rows.find(r => r.el.type === 'Magic Item' && r.d !== base)?.d ?? null;
    const enhancement = ench?.enhancement ?? base.enhancement ?? undefined;
    // The builder's own Property effects: parsed with the rules in view, so a sentence the item's rules already
    // code starts OFF (alreadyCoded) — the harness used to apply those twins too, and Rhythm Blade's Reflex +1
    // counted twice here while the builder counted it once.
    const baseFx = buildPropertyEffects(base.property, { rawRules: base.rawRules, enhancement: base.enhancement });
    const enchFx = ench ? buildPropertyEffects(ench.property, { rawRules: ench.rawRules, enhancement: ench.enhancement }) : [];

    const item = {
      internalId: base.internalId,
      name: rows.map(r => r.d.name).join(' + '),
      itemSlot: base.itemSlot || ench?.itemSlot || base.magicItemType || 'Unknown',
      enhancementBonus: enhancement ?? undefined,
      armorType: (base.armorCategory || base.armorType || '').toLowerCase() || undefined,
      armorBonus: base.armorBonus ?? undefined,
      shieldBonus: base.shieldBonus ?? undefined,
      weaponGroups: base.weaponGroup ? base.weaponGroup.split(',').map(s => s.trim().toLowerCase()) : undefined,
      weaponProperties: base.weaponProperties ? base.weaponProperties.split(',').map(s => s.trim().toLowerCase()) : undefined,
      implementType: base.implementGroup?.toLowerCase(),
      isTwoHanded: (base.handsRequired ?? '').toLowerCase() === 'two-handed',
      // Same composition as the builder's buildEquipmentState: each half's rules gated by its own printed wield
      // condition, and the enchantment's id kept so an `offhand-magic item:<id>` gate finds it.
      rawRules: [
        ...(gateItemRulesByProperty(base.rawRules ?? [], baseFx, base.internalId) ?? []),
        ...(ench ? gateItemRulesByProperty(ench.rawRules ?? [], enchFx, ench.internalId) ?? [] : []),
      ],
      ...(ench?.internalId ? { enchantmentInternalId: ench.internalId } : {}),
      // 0.8.349: what a weapon proficiency names (the Defensive property needs proficiency) — as buildEquipmentState.
      baseName: base.name,
      ...(base.weaponCategory ? { weaponCategory: base.weaponCategory } : {}),
      isDoubleWeapon: base.isDoubleWeapon,
    };

    const slot = slotForDetail(base, ench);
    if (slot === 'shield') eq.shield = eq.shield ?? item;
    else if (slot === 'armor') eq.armor = eq.armor ?? item;
    else if (slot === 'weapon') {
      if (weaponCount === 0) eq.mainHand = item;
      else if (!eq.offHand) { item.isOffHand = true; eq.offHand = item; }
      weaponCount++;
    } else if (slot === 'implement') eq.implement = eq.implement ?? item;
    else if (slot === 'ki focus') {
      item.implementType = 'ki focus';
      item.weaponGroups = ['ki focus'];
      if (!eq.implement) eq.implement = item;
    } else if (slot === 'ring') {
      if (!eq.ring1) eq.ring1 = item;
      else eq.ring2 = eq.ring2 ?? item;
    } else if (slot) eq[slot] = eq[slot] ?? item;

    // Armor speed penalty for the Speed comparison (sheet-side math).
    if (slot === 'armor' && base.speedPenalty) {
      ctx._armorSpeedPenalty = base.speedPenalty;
    }

    // Armor/shield check penalty carried on the item for the post-loop ACP
    // computation (can't accumulate here: corpus files list each loot twice,
    // and only the first item actually takes the slot).
    if (base.checkPenalty) item.checkPenalty = base.checkPenalty;

    // Enhancement side-stats, mirroring the builder's buildEquipmentState.
    if (enhancement && enhancement > 0) {
      if (slot === 'armor') {
        ctx.stats.set('Armor Enhancement Bonus', Math.max(ctx.stats.get('Armor Enhancement Bonus') ?? 0, enhancement));
      }
      if (slot === 'shield') {
        ctx.stats.set('Shield Bonus', Math.max(ctx.stats.get('Shield Bonus') ?? 0, enhancement));
      }
      if (slot === 'ki focus') {
        ctx.stats.set('Ki Focus Enhancement', Math.max(ctx.stats.get('Ki Focus Enhancement') ?? 0, enhancement));
      }
    }

    // Queue the item's always-on / satisfied-equip-condition Property bonuses
    // (the builder's default toggles, alreadyCoded twins OFF). Applied AFTER
    // applyEquipmentBonuses below, same order as recompute(). We model OUR
    // rules — situational (duration/trigger) bonuses stay OFF, so CB's
    // optimistic banking of triggered bonuses remains a documented delta.
    for (const b of baseFx.concat(enchFx)) {
      if (!b.enabled || !isNumericEffectStat(b.stat)) continue;
      const equipOk = !b.equipCondition
        || (b.equipCondition === 'offHand' ? slot === 'weapon' && item.isOffHand
          : b.equipCondition === 'mainHand' ? slot === 'weapon' && !item.isOffHand
          : b.equipCondition === 'shield' ? !!eq.shield
          : b.equipCondition === 'dual-wielding' ? !!eq.mainHand && !!eq.offHand : false);
      if (!equipOk) continue;
      propertyBonusQueue.push({ stat: b.stat, value: b.value, type: b.type, source: item.name });
    }
  }

  // Armor check penalty from what actually occupies the slots (PHB 212:
  // hits Str/Dex/Con-based checks; armor and shield penalties stack).
  ctx._armorCheckPenalty = Math.min(0,
    (eq.armor?.checkPenalty ?? 0) + (eq.shield?.checkPenalty ?? 0));

  applyEquipmentBonuses(ctx);
  // Property-effect bonuses land after equipment bonuses (recompute order).
  for (const b of propertyBonusQueue) {
    if (isTypedEffectStat(b.stat)) pushTypedStatBonus(ctx, b.stat, { value: b.value, type: b.type, source: b.source });
    else ctx.stats.set(b.stat, (ctx.stats.get(b.stat) ?? 0) + b.value);
  }
  evaluateAllEquippedItems(ctx);
  if (eq.mainHand?.isDoubleWeapon) synthesizeDoubleWeaponGrants(ctx, eq.mainHand);
}

// ── Name-based bundle fallback ─────────────────────────────────────────────
// CB files carry FMP/CB-internal ids; our DB spans several lineages (FMP,
// CDJ community data, our own INTERNAL ids). When an id doesn't resolve,
// find the same element by exact name in a category matching its tally type
// (e.g. Hybrid Executioner: file says ID_FMP_HYBRID_CLASS_891, our DB has
// ID_CDJ_HYBRID_CLASS_40001).

const TYPE_CATEGORIES = {
  'Race': ['race'], 'Class': ['class'], 'Hybrid Class': ['class'],
  'Class Feature': ['class-feature'], 'Racial Trait': ['racial-trait'],
  'Feat': ['feat'], 'Paragon Path': ['paragon-path'], 'Epic Destiny': ['epic-destiny'],
  'Theme': ['theme'], 'Background': ['background'], 'Domain': ['domain'],
};

async function resolveIdByName(el) {
  const cats = TYPE_CATEGORIES[el.type];
  if (!cats) return null;
  try {
    const data = await getJson(`/api/search?q=${encodeURIComponent(el.name)}&limit=10`);
    const hit = (data.items ?? [])
      .map(i => i.entry ?? i)
      .find(e => e.name?.toLowerCase() === el.name.toLowerCase() && cats.includes(e.category));
    return hit?.internalId ?? null;
  } catch { return null; }
}

// ── Character build (golden-runner machinery) ──────────────────────────────

async function buildFromFile(parsed) {
  const [scaff, nameMapData] = await Promise.all([
    getJson('/api/interpreter/scaffolding'),
    getJson('/api/interpreter/name-map'),
  ]);
  const scaffolding = scaff.entries || [];
  const nameMap = nameMapData.map || {};

  const byType = (t) => parsed.elements.filter(e => e.type === t);
  const raceEl = byType('Race')[0] ?? null;
  // Hybrid characters carry a marker Class named "Hybrid" — skip it, the
  // real halves are the Hybrid Class elements.
  const classEl = byType('Class').find(e => e.name !== 'Hybrid') ?? byType('Hybrid Class')[0] ?? null;
  const hybridEls = byType('Hybrid Class');
  const raceId = raceEl?.internalId ?? null;
  const classId = classEl?.internalId ?? null;
  const hybridIds = hybridEls.map(e => e.internalId).filter(Boolean);

  // File id → our id, when the bundle only resolves by name (lineage mismatch).
  const aliasOf = new Map();
  const realId = (id) => aliasOf.get(id) ?? id;

  async function loadBundleFor(el) {
    if (el.internalId) {
      try {
        const data = await getJson(`/api/interpreter/entry-bundle/${encodeURIComponent(el.internalId)}`);
        if ((data.entries ?? []).length > 0) return data.entries;
      } catch { /* fall through to name */ }
    }
    const rid = await resolveIdByName(el);
    if (rid && rid !== el.internalId) {
      aliasOf.set(el.internalId, rid);
      console.log(`  [alias] ${el.name}: ${el.internalId} → ${rid}`);
      try {
        const data = await getJson(`/api/interpreter/entry-bundle/${encodeURIComponent(rid)}`);
        return data.entries ?? [];
      } catch { return []; }
    }
    return [];
  }

  const bundleEls = [raceEl, classEl, ...hybridEls].filter(Boolean);
  const bundles = new Map();
  for (const el of bundleEls) {
    if (bundles.has(el.internalId)) continue;
    bundles.set(el.internalId, await loadBundleFor(el));
  }

  const ctx = createContext(parsed.level);
  // Final ability scores from the file (racial + level bonuses already baked
  // in). Race/epic entries queue their OWN ability statadds during replay,
  // and applyAbilityBonuses would re-add them on top of the final scores —
  // so instead of base+bonus math we PIN the file's finals at each point
  // the builder would call applyAbilityBonuses.
  const ABILITY_KEYS = { Strength: 'Str', Constitution: 'Con', Dexterity: 'Dex', Intelligence: 'Int', Wisdom: 'Wis', Charisma: 'Cha' };
  const pinAbilities = () => {
    for (const [long, short] of Object.entries(ABILITY_KEYS)) {
      if (typeof parsed.cb[long] === 'number') ctx.abilities[short] = parsed.cb[long];
    }
    // Refresh "<Ability> modifier" stats — data references them by name
    // (Strong-Arm Tactics' "+Strength modifier" skill substitution).
    syncAbilityModifierStats(ctx);
  };
  pinAbilities();

  const allAvailable = [...scaffolding, ...[...bundles.values()].flat()];
  const entryMap = new Map(allAvailable.map(e => [e.internalId, e]));
  const resolver = (id) => entryMap.get(id)
    ?? (nameMap[id] ? { internalId: id, name: nameMap[id], rules: [] } : null);

  const evaluated = new Set();
  const walk = () => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of [...ctx.grantedIds]) {
        if (evaluated.has(id)) continue;
        evaluated.add(id);
        const e = entryMap.get(id);
        if (e) { evaluateEntry(e, ctx, resolver); changed = true; }
      }
    }
  };

  if (raceId && bundles.get(raceId)) {
    const rid = realId(raceId);
    const raceEntry = bundles.get(raceId).find(e => e.internalId === rid);
    if (raceEntry) { ctx.raceName = raceEntry.name; evaluated.add(rid); evaluateEntry(raceEntry, ctx, resolver); walk(); }
  }
  if (classId && bundles.get(classId)) {
    const rid = realId(classId);
    const classEntry = bundles.get(classId).find(e => e.internalId === rid);
    if (classEntry) { ctx.className = classEntry.name; evaluated.add(rid); evaluateEntry(classEntry, ctx, resolver); walk(); }
  }
  for (const hid of hybridIds) {
    const rid = realId(hid);
    if (evaluated.has(rid)) continue;
    const b = (bundles.get(hid) ?? []).find(e => e.internalId === rid) ?? entryMap.get(rid);
    if (b) { evaluated.add(rid); evaluateEntry(b, ctx, resolver); walk(); }
  }

  // ── Tally replay: the file's chosen/granted elements ─────────────────────
  // Batch-load rule bundles for everything we replay, keyed by internal id.
  // Skipped: Ability Increase (final scores already carry them), Skill
  // Training / Language / Proficiency (no compared-stat surface), Power.
  // 'Background Choice' = the background's picked benefit (e.g. "+2 to
  // Intimidate", "Silent Hunter Benefit") — carries the skill statadds CB
  // applies; skipping it left Frakk30 Intimidate −2 / FA21 Stealth+Perception −1.
  // 'Familiar' / 'Companion' (0.8.316): the chosen creature's own statadds — a Shadow Raven's +2 Perception —
  // are what CB applies; skipping them left the auto-built L25 witch 2 short on Perception.
  const PRE_LEVEL_TYPES = ['Class Feature', 'Racial Trait', 'Background', 'Background Choice', 'Domain', 'Theme', 'Familiar', 'Companion'];
  const POST_LEVEL_TYPES = ['Paragon Path', 'Epic Destiny'];
  const replayEls = (types) => parsed.elements
    .filter(e => types.includes(e.type) && e.internalId);

  const wantedEls = [...replayEls(PRE_LEVEL_TYPES), ...replayEls(POST_LEVEL_TYPES), ...replayEls(['Feat'])];
  const wantedIds = wantedEls.map(e => e.internalId);
  for (let i = 0; i < wantedIds.length; i += 20) { // endpoint caps at 20 ids/batch
    try {
      const data = await postJson('/api/interpreter/entry-bundles', { ids: wantedIds.slice(i, i + 20) });
      for (const e of data.entries ?? []) if (!entryMap.has(e.internalId)) entryMap.set(e.internalId, e);
    } catch (err) { console.log(`  [bundles] batch failed: ${err.message}`); }
  }
  // Lineage-mismatch fallback: anything the batch didn't resolve, try by name.
  for (const el of wantedEls) {
    if (entryMap.has(el.internalId)) continue;
    for (const e of await loadBundleFor(el)) {
      if (!entryMap.has(e.internalId)) entryMap.set(e.internalId, e);
    }
  }

  // The background's own element: a benefit pick adds only what it does not already carry (the builder's
  // resolved-choice loop does the same — backgroundBenefitRules).
  const backgroundEntry = (() => {
    const el = byType('Background')[0];
    return el?.internalId ? entryMap.get(realId(el.internalId)) : undefined;
  })();
  const evalTally = (els, { grant = false } = {}) => {
    for (const el of els) {
      const id = realId(el.internalId);
      if (evaluated.has(id)) continue;
      const entry = entryMap.get(id);
      if (!entry) continue;
      evaluated.add(id);
      if (grant) ctx.grantedIds.add(id); // mirrors the builder's feat handling
      const rules = el.type === 'Background Choice' && backgroundEntry
        ? backgroundBenefitRules(entry.rules ?? [], backgroundEntry.rules) : entry.rules;
      evaluateEntry(rules === entry.rules ? entry : { ...entry, rules }, ctx, resolver);
      walk();
    }
  };

  // Class features / traits / background / theme — the "resolved choices"
  // of a real build (builder evaluates choices before level entries).
  evalTally(replayEls(PRE_LEVEL_TYPES));

  // PHB3 p.135: hybrid armor proficiencies = intersection of the two
  // classes. Mirrors the builder recompute (finalize-order rule). Runs
  // before feats — Hybrid Talent armor options re-grant the better armor.
  {
    const hybridIds = [...evaluated].filter(id => /^ID_FMP_HYBRID_CLASS_/.test(id));
    if (hybridIds.length === 2) {
      applyHybridArmorIntersection(
        ctx, hybridIds,
        (id) => entryMap.get(id),
        (id) => resolver(id)?.name,
      );
    }
  }

  pinAbilities();

  const levelEntries = scaffolding
    .filter(e => e.elementType === 'Level')
    .sort((a, b) => parseInt(a.name) - parseInt(b.name));
  for (const le of levelEntries) {
    const lvl = parseInt(le.name);
    if (isNaN(lvl) || lvl > parsed.level) continue;
    evaluated.add(le.internalId);
    evaluateEntry(le, ctx, resolver);
    walk();
  }

  // Paragon path / epic destiny, then feats — builder order (steps 6/7/8).
  evalTally(replayEls(POST_LEVEL_TYPES));
  evalTally(replayEls(['Feat']), { grant: true });

  // Equipment, then the same post-equipment passes recompute() runs.
  await replayEquipment(ctx, parsed);
  resolveWeapliments(ctx);
  revalidateWearingConditions(ctx);
  resolveDeferredStatRefs(ctx); // stale stat-ref fixup (tier-scaling defense feats)
  restackSkillMisc(ctx); // skill Misc raw slots ← stacked pool (same-type takes highest)
  restackResistances(ctx); // resist:<kind> raw slots ← the highest source + the printed increases
  pinAbilities();
  // Defense/init ability comps ← FINAL (pinned) scores. With pins this makes
  // parity actually VERIFY the reconciled values against CB's hard-asserted
  // defenses — the eager-capture bug class was invisible to parity before
  // (pins made the Level-1 reads correct-by-construction).
  refreshAbilityModBonuses(ctx);

  // Trained skills, mirroring the sheet: the file's chosen Skill Training
  // elements plus class-feature auto-training grants (ID_INTERNAL_SKILL_
  // TRAINING_* ids resolved through the name map).
  ctx._trainedSkills = new Set(
    parsed.elements.filter(e => e.type === 'Skill Training').map(e => e.name));
  for (const id of ctx.grantedIds) {
    if (String(id).startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
      const skillName = nameMap[id];
      if (skillName) ctx._trainedSkills.add(skillName);
    }
  }

  return ctx;
}

// ── Comparison ─────────────────────────────────────────────────────────────

const ALL_SKILL_NAMES = ['Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering',
  'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature',
  'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery'];

const COMPARED = [
  { label: 'AC',            cb: 'AC',                ours: (ctx) => computeDefenses(ctx).ac },
  { label: 'Fortitude',     cb: 'Fortitude Defense', ours: (ctx) => computeDefenses(ctx).fortitude },
  { label: 'Reflex',        cb: 'Reflex Defense',    ours: (ctx) => computeDefenses(ctx).reflex },
  { label: 'Will',          cb: 'Will Defense',      ours: (ctx) => computeDefenses(ctx).will },
  { label: 'Hit Points',    cb: 'Hit Points',        ours: (ctx) => getStackedStat(ctx, 'Hit Points') },
  { label: 'Surges',        cb: 'Healing Surges',    ours: (ctx) => getStackedStat(ctx, 'Healing Surges') },
  // Ability scores — the foundation everything derives from. Final values
  // (base + racial + level-up + item/feat), read straight off ctx.abilities
  // after applyAbilityBonuses. CB's StatBlock carries them under full names.
  { label: 'Strength',      cb: 'Strength',          ours: (ctx) => ctx.abilities?.Str ?? 0 },
  { label: 'Constitution',  cb: 'Constitution',      ours: (ctx) => ctx.abilities?.Con ?? 0 },
  { label: 'Dexterity',     cb: 'Dexterity',         ours: (ctx) => ctx.abilities?.Dex ?? 0 },
  { label: 'Intelligence',  cb: 'Intelligence',      ours: (ctx) => ctx.abilities?.Int ?? 0 },
  { label: 'Wisdom',        cb: 'Wisdom',            ours: (ctx) => ctx.abilities?.Wis ?? 0 },
  { label: 'Charisma',      cb: 'Charisma',          ours: (ctx) => ctx.abilities?.Cha ?? 0 },
  // Initiative composes like the sheet: best ability entry in the bucket
  // (Battle Intuition substitutions) vs Dex mod, + half level, + the
  // "Initiative Misc" bucket where feat bonuses (Thirst for Battle,
  // Improved Initiative) land. The plain Initiative stat misses those.
  { label: 'Initiative',    cb: 'Initiative',        ours: (ctx) => {
    const dexMod = Math.floor(((ctx.abilities?.Dex ?? 10) - 10) / 2);
    const abilityEntries = (ctx.statBonuses.get('Initiative') ?? []).filter(b => b.type === 'ability');
    const best = abilityEntries.reduce((m, b) => Math.max(m, b.value), dexMod);
    const misc = Math.floor(ctx.stats.get('Initiative Misc') ?? 0);
    return best + Math.floor(ctx.level / 2) + misc;
  } },
  // Speed applies the armor speed penalty like the sheet — unless the
  // character has the dwarf trait that ignores it, or an Armor-typed Speed
  // bonus (Heavy Armor Agility's 0) supersedes the penalty.
  { label: 'Speed',         cb: 'Speed',             ours: (ctx) => {
    const base = getStackedStat(ctx, 'Speed');
    if (ctx.grantedNames?.has?.('Encumbered Speed')) return base;
    return base + armorSpeedPenaltyWithOverride(ctx._armorSpeedPenalty ?? 0, ctx.statBonuses.get('Speed'));
  } },
  // Skill misc bonuses — the racial / feat / item / background "+N to <skill>"
  // effects that land in the "<Skill> Misc" bucket vs CB's "<Skill> Misc"
  // alias. Graduated 2026-07-23: the five documented divergences all
  // root-caused and fixed — 'Background Choice' tally replay (background
  // benefit picks like "+2 to Intimidate"), item skill statadds
  // (Sylvan Armor — evaluateEquippedItemRules now passes skill-Misc statadds),
  // and restackSkillMisc (duplicate same-type item bonuses take highest, not
  // sum). (Trained status + ability mods aren't tested here; this isolates
  // just the skill-BONUS accumulation.)
  ...['Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering',
      'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature',
      'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery'].map(s => ({
    label: `${s} Misc`, cb: `${s} Misc`,
    ours: (ctx) => Math.floor(ctx.stats.get(`${s} Misc`) ?? 0),
  })),
  // ── Wave 2 of the net (2026-07-23): everything else the StatBlock carries ──
  // Skill TRAINED (+5/0) — validates Skill Training tally + class auto-training.
  ...ALL_SKILL_NAMES.map(s => ({
    label: `${s} Trained`, cb: `${s} Trained`,
    ours: (ctx) => ctx._trainedSkills?.has(s) ? 5 : 0,
  })),
  // Skill TOTALS — the sheet's exact composition: ability mod + half level +
  // trained + Misc (restacked) + armor check penalty on Str/Dex/Con skills.
  ...ALL_SKILL_NAMES.map(s => ({
    label: s, cb: s,
    ours: (ctx) => skillTotalOf(ctx, s),
  })),
  { label: 'Passive Perception', cb: 'Passive Perception', ours: (ctx) => 10 + skillTotalOf(ctx, 'Perception') },
  { label: 'Passive Insight',    cb: 'Passive Insight',    ours: (ctx) => 10 + skillTotalOf(ctx, 'Insight') },
  // Ability modifiers — locks the derivation formula on top of the scores.
  ...[['Strength', 'Str'], ['Constitution', 'Con'], ['Dexterity', 'Dex'],
      ['Intelligence', 'Int'], ['Wisdom', 'Wis'], ['Charisma', 'Cha']].map(([long, short]) => ({
    label: `${long} modifier`, cb: `${long} modifier`,
    ours: (ctx) => Math.floor(((ctx.abilities?.[short] ?? 10) - 10) / 2),
  })),
  { label: 'HALF-LEVEL',    cb: 'HALF-LEVEL',    ours: (ctx) => Math.floor(ctx.level / 2) },
  { label: 'Armor Penalty', cb: 'Armor Penalty', ours: (ctx) => ctx._armorCheckPenalty ?? 0 },
  // Stacked read, not raw: condition-gated save bonuses ("+5 vs poison",
  // Cast-Iron Stomach) carry a conditional and must not count — CB's stat
  // is the unconditional total only.
  { label: 'Saving Throws', cb: 'Saving Throws', ours: (ctx) => getStackedStat(ctx, 'Saving Throws') },
  { label: 'Initiative Misc', cb: 'Initiative Misc', ours: (ctx) => Math.floor(ctx.stats.get('Initiative Misc') ?? 0) },
  { label: 'Armor Enh Bonus', cb: 'Armor Enhancement Bonus', ours: (ctx) => ctx.stats.get('Armor Enhancement Bonus') ?? 0 },
  // Class HP scaffolding — validates class data directly (HP total already
  // asserts, but a compensating-errors pair would hide there).
  { label: 'L1 HP',        cb: '_LEVEL-ONE-HPS', ours: (ctx) => Math.floor(ctx.stats.get('_LEVEL-ONE-HPS') ?? 0) },
  { label: 'Per-level HP', cb: '_PER-LEVEL-HPS', ours: (ctx) => Math.floor(ctx.stats.get('_PER-LEVEL-HPS') ?? 0) },
];

function skillTotalOf(ctx, skill) {
  // Substitution-aware ability mod: Ability-typed pool entries on the skill's
  // own stat (Strong-Arm Tactics' "+Strength modifier" on Intimidate) take
  // the highest against the base governing mod.
  const abilityMod = getSkillAbilityMod(ctx, skill, SKILL_ABILITY_MAP[skill]);
  const trained = ctx._trainedSkills?.has(skill) ? 5 : 0;
  const misc = Math.floor(ctx.stats.get(`${skill} Misc`) ?? 0);
  const acp = skillTakesArmorPenalty(skill) ? (ctx._armorCheckPenalty ?? 0) : 0;
  return abilityMod + Math.floor(ctx.level / 2) + trained + misc + acp;
}

// Graduated assertions: a stat joins HARD once it holds exact across the whole
// corpus — from then on a delta FAILS the run (exit 1) instead of just logging.
// Phase 2: ALL EIGHT stats hold across the corpus (any residual delta is a
// documented data gap in known-deltas.json) — everything is hard-asserted.
// (The old "replay-order divergence" was the synthetic smoke file carrying
// the Paladin's class id — ID_FMP_CLASS_4 — instead of Fighter's.)
const HARD = new Set([
  'AC', 'Fortitude', 'Reflex', 'Will', 'Hit Points', 'Surges', 'Initiative', 'Speed',
  // Graduated 2026-07-22: all 6 ability scores hold exact across the whole
  // corpus (L1→L30, every class incl. hybrid + Essentials) — 42/42.
  'Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma',
  // Graduated 2026-07-23: all 17 skill Misc buckets hold exact across the
  // corpus after the Background Choice replay + item skill statadds +
  // restackSkillMisc fixes.
  ...ALL_SKILL_NAMES.map(s => `${s} Misc`),
  // Graduated 2026-07-23 (wave 2 of the net): EVERYTHING the StatBlock
  // carries now holds exact corpus-wide — skill totals + trained, passives,
  // ability modifiers, ACP, saves, HP scaffolding, half-level, armor
  // enhancement. The last four defense deltas fell to the masterwork-armor
  // defense statadds, the Defensive weapon property, and the Strong-Arm
  // skill-substitution support.
  ...ALL_SKILL_NAMES,
  ...ALL_SKILL_NAMES.map(s => `${s} Trained`),
  'Passive Perception', 'Passive Insight',
  'Strength modifier', 'Constitution modifier', 'Dexterity modifier',
  'Intelligence modifier', 'Wisdom modifier', 'Charisma modifier',
  'HALF-LEVEL', 'Armor Penalty', 'Saving Throws', 'Initiative Misc',
  'Armor Enh Bonus', 'L1 HP', 'Per-level HP',
]);

const knownDeltasPath = join(__dirname, 'known-deltas.json');
const KNOWN = existsSync(knownDeltasPath)
  ? JSON.parse(await readFile(knownDeltasPath, 'utf8'))
  : {};

async function runFile(path) {
  const xml = await readFile(path, 'utf8');
  const parsed = parseDnd4e(xml);
  console.log(`\n=== ${parsed.name} (L${parsed.level}) — ${path}`);
  const ctx = await buildFromFile(parsed);

  // PARITY_DEBUG="Fortitude Defense,Initiative" — dump the typed-bonus pool
  // for those stats so a delta's missing/extra source is visible.
  if (process.env.PARITY_DEBUG) {
    for (const stat of process.env.PARITY_DEBUG.split(',')) {
      const s = stat.trim();
      console.log(`  [debug] ${s}: stats=${ctx.stats.get(s) ?? 0}`);
      for (const b of ctx.statBonuses.get(s) ?? []) {
        console.log(`    ${b.value >= 0 ? '+' : ''}${b.value} ${b.type} (${b.source})${b.conditional ? ` [cond: ${b.conditional}]` : ''}`);
      }
    }
  }

  const fileKnown = KNOWN[path.split(/[\\/]/).pop()] ?? {};
  let exact = 0;
  let known = 0;
  let hardFails = 0;
  for (const row of COMPARED) {
    const cbVal = parsed.cb[row.cb];
    if (typeof cbVal !== 'number') continue;
    const ours = row.ours(ctx);
    const delta = ours - cbVal;
    const expected = fileKnown[row.label];
    const isHard = HARD.has(row.label);
    let mark;
    if (delta === 0) { mark = 'OK  '; exact++; }
    else if (expected && expected.delta === delta) {
      mark = `Δ ${delta > 0 ? '+' : ''}${delta}  known: ${expected.reason.split('—')[0].trim()}`;
      known++;
    } else {
      mark = `Δ ${delta > 0 ? '+' : ''}${delta}${isHard ? '  ← FAIL (hard-asserted stat)' : ''}`;
      if (isHard) hardFails++;
    }
    console.log(`  ${row.label.padEnd(12)} ours ${String(ours).padStart(4)}  CB ${String(cbVal).padStart(4)}  ${mark}`);
  }
  const total = COMPARED.filter(r => typeof parsed.cb[r.cb] === 'number').length;
  console.log(`  → ${exact}/${total} exact${known ? ` + ${known} known data-gap delta(s)` : ''} (phase 2 replay)`);
  return hardFails;
}

const args = process.argv.slice(2).filter(a => !a.startsWith('-'));
let files = args;
if (files.length === 0) {
  if (!existsSync(FILES_DIR)) {
    console.log('[parity] no files given and tests/parity/files/ is empty.');
    console.log('[parity] drop .dnd4e files there (with the owner\'s permission) and rerun.');
    process.exit(0);
  }
  files = (await readdir(FILES_DIR))
    .filter(f => extname(f).toLowerCase() === '.dnd4e')
    .map(f => join(FILES_DIR, f));
  if (files.length === 0) {
    console.log('[parity] tests/parity/files/ has no .dnd4e files yet.');
    process.exit(0);
  }
}

let totalHardFails = 0;
let crashed = 0;
for (const f of files) {
  try { totalHardFails += await runFile(f); }
  catch (e) { console.error(`[parity] ${f} failed:`, e.message); crashed++; }
}
if (totalHardFails > 0 || crashed > 0) {
  console.error(`\n[parity] FAIL — ${totalHardFails} hard-stat divergence(s), ${crashed} crash(es)`);
  process.exit(1);
}
console.log('\n[parity] PASS — all hard-asserted stats exact');
