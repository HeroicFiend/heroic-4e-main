#!/usr/bin/env node
/**
 * Integrity sweep — builds a large matrix of race/class/level/hybrid combos
 * through the real V3 interpreter (same pipeline as tests/run-golden.mjs)
 * and checks invariants users would trip over:
 *
 *   1. evaluation throws
 *   2. broken vitals (hpBase < 6, hpPerLevel < 2, surges < 1, speed < 4 with a race)
 *   3. defenses below 10 at flat-10 abilities
 *   4. malformed pending selections (missing type / count < 1)
 *   5. EMPTY PICKERS: a pending selection whose category-options endpoint
 *      returns zero options (user is stuck — the classic "hit a wall")
 *   6. zero power slots for a standard class, or an empty at-will power list
 *   7. suspiciously thin feat list
 *
 * Requires the local stack (db:start + dev API on :3000), or API_URL.
 * Diagnostic tool — run ad hoc, not part of CI.
 *
 *   node scripts/integrity-sweep.mjs             # full matrix
 *   node scripts/integrity-sweep.mjs --quick     # classes-only
 */
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const BASE = process.env.API_URL || 'http://localhost:3000';
const QUICK = process.argv.includes('--quick');

const interpreterPath = resolve(REPO, 'packages/shared/dist/interpreter/index.js');
if (!existsSync(interpreterPath)) {
  console.error('[sweep] build the interpreter first: npx tsc -b packages/shared');
  process.exit(1);
}
const {
  createContext, evaluateEntry, getStat, getStackedStat,
  applyAbilityBonuses, resolveWeapliments, getPowerSelectionsFromContext,
} = await import(pathToFileURL(interpreterPath).href);

// ── API helpers ──────────────────────────────────────────────
async function getJson(path) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`GET ${path} -> ${res.status}`);
  return res.json();
}
const bundleCache = new Map();
async function fetchBundle(id) {
  if (!bundleCache.has(id)) {
    const data = await getJson(`/api/interpreter/entry-bundle/${encodeURIComponent(id)}`);
    bundleCache.set(id, data.entries || []);
  }
  return bundleCache.get(id);
}

// ── Character build (mirrors tests/run-golden.mjs) ───────────
function walkGrantChain(ctx, available, resolver, evaluated) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...ctx.grantedIds]) {
      if (evaluated.has(id)) continue;
      evaluated.add(id);
      const entry = available.find(e => e.internalId === id);
      if (entry) { evaluateEntry(entry, ctx, resolver); changed = true; }
    }
  }
}

function buildCharacter({ raceBundle, classBundle, choiceBundles, scaffolding, nameMap, level, raceId, classId }) {
  const ctx = createContext(level);
  const allAvailable = [...scaffolding, ...raceBundle, ...classBundle, ...(choiceBundles || [])];
  const entryMap = new Map(allAvailable.map(e => [e.internalId, e]));
  const resolver = (id) => entryMap.get(id) ?? (nameMap[id] ? { internalId: id, name: nameMap[id], rules: [] } : null);
  const evaluated = new Set();

  const raceEntry = raceBundle.find(e => e.internalId === raceId);
  if (raceEntry) {
    ctx.raceName = raceEntry.name;
    evaluated.add(raceEntry.internalId);
    evaluateEntry(raceEntry, ctx, resolver);
    walkGrantChain(ctx, allAvailable, resolver, evaluated);
  }
  const classEntry = classBundle.find(e => e.internalId === classId);
  if (classEntry) {
    ctx.className = classEntry.name;
    evaluated.add(classEntry.internalId);
    evaluateEntry(classEntry, ctx, resolver);
    walkGrantChain(ctx, allAvailable, resolver, evaluated);
  }
  for (const bundle of choiceBundles || []) {
    if (evaluated.has(bundle.internalId)) continue;
    evaluated.add(bundle.internalId);
    evaluateEntry(bundle, ctx, resolver);
    walkGrantChain(ctx, allAvailable, resolver, evaluated);
  }
  applyAbilityBonuses(ctx);
  const levelEntries = scaffolding.filter(e => e.elementType === 'Level')
    .sort((a, b) => parseInt(a.name) - parseInt(b.name));
  for (const le of levelEntries) {
    const lvl = parseInt(le.name);
    if (isNaN(lvl) || lvl > level) continue;
    evaluated.add(le.internalId);
    evaluateEntry(le, ctx, resolver);
    walkGrantChain(ctx, allAvailable, resolver, evaluated);
  }
  resolveWeapliments(ctx);
  applyAbilityBonuses(ctx);
  return ctx;
}

// ── Invariant checks ─────────────────────────────────────────
const violations = [];
function violation(combo, kind, detail) {
  violations.push({ combo, kind, detail });
}

const optionsCache = new Map();
async function categoryOptionCount(sel) {
  // Mirrors InlineChoices.vue's picker resolution:
  //  - pipe categories are split client-side into name-map lookups (never empty)
  //  - Skill Training goes through the Skills step, not category-options
  //  - $$-prefixed categories have dedicated client fetchers
  let cat = sel.category;
  if (!cat) return null;
  // $$Class macro resolves like the client: parent class ID or class ID.
  if (cat.startsWith('$$Class,') && sel.__classQueryId) {
    cat = sel.__classQueryId + cat.slice('$$Class'.length);
  }
  if (!/^ID_/.test(cat)) return null;
  if (cat.includes('|')) return null;
  if (sel.selectionType === 'Skill Training') return null;
  const key = `${cat}|${sel.selectionType}`;
  if (!optionsCache.has(key)) {
    try {
      const d = await getJson(`/api/interpreter/category-options/${encodeURIComponent(cat)}?type=${encodeURIComponent(sel.selectionType)}`);
      optionsCache.set(key, (d.options || d.entries || d.items || []).length);
    } catch {
      optionsCache.set(key, -1); // endpoint error
    }
  }
  return optionsCache.get(key);
}

async function checkCombo(label, ctx, opts = {}) {
  const hpBase = getStat(ctx, '_LEVEL-ONE-HPS');
  const hpPer = getStat(ctx, '_PER-LEVEL-HPS');
  const surges = getStat(ctx, 'Healing Surges');
  const speed = getStat(ctx, 'Speed');

  if (opts.hasClass) {
    if (hpBase < 6) violation(label, 'vitals', `hpBase=${hpBase}`);
    if (hpPer < 2) violation(label, 'vitals', `hpPerLevel=${hpPer}`);
    if (surges < 1) violation(label, 'vitals', `surges=${surges}`);
  }
  if (opts.hasRace && (speed < 4 || speed > 12)) violation(label, 'speed', `speed=${speed}`);

  for (const d of ['Fortitude Defense', 'Reflex Defense', 'Will Defense']) {
    const v = 10 + getStackedStat(ctx, d);
    if (v < 10) violation(label, 'defense', `${d}=${v}`);
  }

  for (const sel of ctx.pendingSelections || []) {
    if (!sel.selectionType) violation(label, 'pending-malformed', JSON.stringify(sel).slice(0, 80));
    // count=0 selects exist in WotC data (e.g., Thri-Kreen Language) and
    // render as no-ops in the UI — only negative counts are malformed.
    if ((sel.count ?? 1) < 0) violation(label, 'pending-malformed', `count=${sel.count} for ${sel.selectionType}`);
    if (opts.checkOptions) {
      const n = await categoryOptionCount(sel);
      if (n === 0) violation(label, 'EMPTY-PICKER', `${sel.selectionType} / ${sel.category} has 0 options`);
      if (n === -1) violation(label, 'options-endpoint-error', `${sel.selectionType} / ${sel.category}`);
    }
  }

  if (opts.hasClass && !opts.essentials) {
    const slots = getPowerSelectionsFromContext(ctx);
    if (slots.length === 0) violation(label, 'no-power-slots', 'interpreter emitted zero power selections');
  }
}

// Essentials-style classes grant fixed powers/stances via class features
// instead of generic power slots — zero slots is correct for them.
const ESSENTIALS = new Set([
  'Blackguard', 'Cavalier', 'Elementalist', 'Executioner', 'Hunter',
  'Knight', 'Scout', 'Slayer', 'Thief', 'Vampire', 'Binder', 'Berserker',
  'Bladesinger', 'Mage', 'Protector', 'Sentinel', "Sha'ir", 'Skald',
  'Warpriest', 'Witch', 'Hexblade',
]);
// Pseudo-entries the classes endpoint returns that aren't buildable classes.
const PSEUDO_CLASSES = new Set(['Any Class', 'Controller', 'Defender', 'Leader', 'Striker', 'Hybrid']);

// ── Matrix ───────────────────────────────────────────────────
async function main() {
  console.log(`[sweep] API ${BASE}${QUICK ? ' (--quick)' : ''}`);
  const [scaffoldingData, nameMapData, classesData, racesData] = await Promise.all([
    getJson('/api/interpreter/scaffolding'),
    getJson('/api/interpreter/name-map'),
    getJson('/api/builder/classes'),
    getJson('/api/entries?category=race&limit=100'),
  ]);
  const scaffolding = scaffoldingData.entries;
  const nameMap = nameMapData.map;
  const classes = (classesData.items || classesData).filter(c =>
    c.internalId && !/^Hybrid/.test(c.name) && !PSEUDO_CLASSES.has(c.name));
  const races = (racesData.items || racesData).filter(r => r.internalId);
  const human = races.find(r => r.name === 'Human');
  const fighter = classes.find(c => c.name === 'Fighter');
  console.log(`[sweep] ${classes.length} classes, ${races.length} races`);

  const humanBundle = await fetchBundle(human.internalId);

  // A) Human x every class @ L1 (with empty-picker checks)
  let done = 0;
  for (const cls of classes) {
    const label = `L1 Human ${cls.name}`;
    try {
      const classBundle = await fetchBundle(cls.internalId);
      const ctx = buildCharacter({ raceBundle: humanBundle, classBundle, scaffolding, nameMap, level: 1, raceId: human.internalId, classId: cls.internalId });
      // Give each pending the class-query id so $$Class categories resolve.
      const classEntry = classBundle.find(e => e.internalId === cls.internalId);
      const classQueryId = classEntry?.specifics?.['_ParentClass'] || cls.internalId;
      for (const sel of ctx.pendingSelections || []) sel.__classQueryId = classQueryId;
      await checkCombo(label, ctx, { hasClass: true, hasRace: true, checkOptions: true, essentials: ESSENTIALS.has(cls.name) });
    } catch (e) {
      violation(label, 'EVAL-THROW', e.message.slice(0, 100));
    }
    if (++done % 10 === 0) console.log(`  ...classes ${done}/${classes.length}`);
  }

  if (!QUICK) {
    // B) Every race x Fighter @ L1
    const fighterBundle = await fetchBundle(fighter.internalId);
    done = 0;
    for (const race of races) {
      const label = `L1 ${race.name} Fighter`;
      try {
        const raceBundle = await fetchBundle(race.internalId);
        const ctx = buildCharacter({ raceBundle, classBundle: fighterBundle, scaffolding, nameMap, level: 1, raceId: race.internalId, classId: cls_id(fighter) });
        await checkCombo(label, ctx, { hasClass: true, hasRace: true, checkOptions: false });
      } catch (e) {
        violation(label, 'EVAL-THROW', e.message.slice(0, 100));
      }
      if (++done % 10 === 0) console.log(`  ...races ${done}/${races.length}`);
    }

    // C) Human Fighter across levels
    for (const level of [3, 5, 11, 13, 17, 21, 27, 30]) {
      const label = `L${level} Human Fighter`;
      try {
        const fighterB = await fetchBundle(fighter.internalId);
        const ctx = buildCharacter({ raceBundle: humanBundle, classBundle: fighterB, scaffolding, nameMap, level, raceId: human.internalId, classId: fighter.internalId });
        await checkCombo(label, ctx, { hasClass: true, hasRace: true, checkOptions: false });
      } catch (e) {
        violation(label, 'EVAL-THROW', e.message.slice(0, 100));
      }
    }
  }

  // D) Per-class API sanity: at-will powers + feats non-empty @ L1.
  // Power queries use the PARENT class name when the class is a subclass
  // variant (Mage→Wizard etc.) — same mapping as the store's
  // powerQueryClassName. Essentials classes without power picks are skipped.
  console.log('[sweep] API sanity per class...');
  for (const cls of classes) {
    try {
      const bundle = await fetchBundle(cls.internalId);
      const entry = bundle.find(e => e.internalId === cls.internalId);
      const parentId = entry?.specifics?.['_ParentClass'];
      const queryName = (parentId && nameMap[parentId]) || cls.name;
      if (!ESSENTIALS.has(cls.name)) {
        const p = await getJson(`/api/builder/powers?className=${encodeURIComponent(queryName)}&level=1&powerUsage=At-Will&powerType=Attack&excludeSubvariants=true&limit=1`);
        const total = p.total ?? (p.items || p).length;
        if (total === 0) violation(`L1 ${cls.name}`, 'no-at-wills', `powers API returned 0 at-will attacks (queried as ${queryName})`);
      }
    } catch (e) {
      violation(`L1 ${cls.name}`, 'powers-api-error', e.message.slice(0, 80));
    }
    try {
      const f = await getJson(`/api/builder/feats?className=${encodeURIComponent(cls.name)}&level=1&tier=heroic&slotLevel=1&limit=1`);
      const items = f.items || f;
      const total = f.total ?? items.length;
      if (total < 50) violation(`L1 ${cls.name}`, 'thin-feat-list', `feats total=${total}`);
    } catch (e) {
      violation(`L1 ${cls.name}`, 'feats-api-error', e.message.slice(0, 80));
    }
  }

  // ── Report ─────────────────────────────────────────────────
  console.log(`\n[sweep] ${violations.length} violation(s)\n`);
  const byKind = {};
  for (const v of violations) (byKind[v.kind] ||= []).push(v);
  for (const [kind, list] of Object.entries(byKind)) {
    console.log(`── ${kind} (${list.length}) ────────────────`);
    for (const v of list.slice(0, 25)) console.log(`  ${v.combo}: ${v.detail}`);
    if (list.length > 25) console.log(`  ...and ${list.length - 25} more`);
  }
  process.exit(violations.length > 0 ? 1 : 0);
}

function cls_id(c) { return c.internalId; }

main().catch(e => { console.error(e); process.exit(1); });
