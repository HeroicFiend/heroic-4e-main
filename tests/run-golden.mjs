#!/usr/bin/env node
/**
 * Golden snapshot harness for the V3 character-builder interpreter.
 *
 * For each fixture under tests/fixtures/*.json:
 *   1. Load the named race + class + hybrid/choice + feat bundles from the
 *      local API (http://localhost:3000 by default; override with API_URL).
 *   2. Mirror the V3 store's recompute() ordering: race → class → choice
 *      bundles → ability bonuses → level entries → feat bundles → weapliments
 *      → ability bonuses (pass 2).
 *   3. Project a small, deterministic snapshot of the resulting context (HP,
 *      defenses, granted features, pending selections, trained skills) and
 *      diff it against tests/snapshots/<fixture>.json.
 *
 * The snapshot is intentionally small and ordered so meaningful regressions
 * are loud and noise is rare. To accept a deliberate change, rerun with
 * --update.
 *
 * Usage:
 *   node tests/run-golden.mjs                # diff mode (CI)
 *   node tests/run-golden.mjs --update       # write/refresh snapshots
 *   API_URL=https://<a deployed site> node tests/run-golden.mjs   # remote API
 *
 * Exit code 0 on full pass, 1 on any diverged fixture or load error.
 *
 * Requires: the shared interpreter dist exists. Build it first with
 *   npm -w @heroic4e/shared run build
 */
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pruneNameMapFile } from './prune-name-map.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const FIXTURE_DIR = join(__dirname, 'fixtures');
const SNAPSHOT_DIR = join(__dirname, 'snapshots');
const BASE = process.env.API_URL || 'http://localhost:3000';
const UPDATE = process.argv.includes('--update');
const RECORD = process.argv.includes('--record');
const OFFLINE = process.argv.includes('--offline');
const DATA_DIR = join(__dirname, 'data');

// Import the interpreter from the built dist. The shared package is ESM, so a
// dynamic import keeps this runner self-contained without a build step of its
// own (run `npm -w @heroic4e/shared run build` first).
const interpreterPath = resolve(REPO_ROOT, 'packages/shared/dist/interpreter/index.js');
if (!existsSync(interpreterPath)) {
  console.error(`[golden] interpreter dist not found at ${interpreterPath}`);
  console.error('[golden] run `npm -w @heroic4e/shared run build` first.');
  process.exit(1);
}
// pathToFileURL is required on Windows — dynamic import() of a bare path
// like "c:\\...\\index.js" throws ERR_UNSUPPORTED_ESM_URL_SCHEME.
const {
  createContext,
  evaluateEntry,
  getStat,
  getStackedStat,
  getPowerSelectionsFromContext,
  getPowerReplacementsFromContext,
  applyAbilityBonuses,
  resolveWeapliments,
  resolveDeferredStatRefs,
  restackSkillMisc,
  restackResistances,
  refreshAbilityModBonuses,
} = await import(pathToFileURL(interpreterPath).href);
const { applyHybridArmorIntersection } = await import(
  pathToFileURL(resolve(REPO_ROOT, 'packages/shared/dist/rules/hybrid.js')).href);

// ── Data source: live API, recording, or offline replay ─────
//
// --record : fetch from the API and ALSO write every response into
//            tests/data/ (scaffolding.json, name-map.json, bundles/<id>.json)
//            Then the name map is pruned to the ids the tests can ask for
//            (tests/prune-name-map.mjs) so the 2 MB full map does not come back.
// --offline: read exclusively from tests/data/ — no network, no DB. This is
//            what CI runs. A missing file is a hard error telling you to
//            re-record with the local stack up.
// (neither): live API, exactly the pre-record behavior.

async function readData(rel) {
  return JSON.parse(await readFile(join(DATA_DIR, rel), 'utf8'));
}

async function writeData(rel, obj) {
  const p = join(DATA_DIR, rel);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, JSON.stringify(obj) + '\n', 'utf8');
}

function bundleFile(internalId) {
  return `bundles/${internalId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
}

async function getJson(path) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return res.json();
}

async function fetchBundle(internalId) {
  if (OFFLINE) {
    try {
      return (await readData(bundleFile(internalId))).entries || [];
    } catch {
      throw new Error(`offline data missing for bundle ${internalId} — run \`npm run test:golden:record\` with the local stack up`);
    }
  }
  const data = await getJson(`/api/interpreter/entry-bundle/${encodeURIComponent(internalId)}`);
  if (RECORD) await writeData(bundleFile(internalId), { entries: data.entries || [] });
  return data.entries || [];
}

async function fetchScaffolding() {
  if (OFFLINE) return (await readData('scaffolding.json')).entries || [];
  const data = await getJson('/api/interpreter/scaffolding');
  if (RECORD) await writeData('scaffolding.json', { entries: data.entries || [] });
  return data.entries || [];
}

async function fetchNameMap() {
  if (OFFLINE) return (await readData('name-map.json')).map || {};
  const data = await getJson('/api/interpreter/name-map');
  if (RECORD) await writeData('name-map.json', { map: data.map || {} });
  return data.map || {};
}

// ── Character build (mirrors scripts/test-golden-characters.js) ────

function walkGrantChain(ctx, available, rootId, resolver, evaluated) {
  evaluated.add(rootId);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...ctx.grantedIds]) {
      if (evaluated.has(id)) continue;
      evaluated.add(id);
      const entry = available.find(e => e.internalId === id);
      if (entry) {
        evaluateEntry(entry, ctx, resolver);
        changed = true;
      }
    }
  }
}

function buildCharacter({
  raceBundle, classBundle, scaffolding, nameMap, level,
  raceId, classId, choiceBundles = [], featBundles = [],
  abilityOverrides = {},
}) {
  const ctx = createContext(level);

  // Apply ability overrides from the fixture so racial / point-buy / rolled
  // scores are honoured. Store the originals as a base; bonuses stack later.
  for (const [name, value] of Object.entries(abilityOverrides)) {
    if (ctx.abilities && name in ctx.abilities) {
      ctx.abilities[name] = value;
    }
  }

  const allAvailable = [
    ...scaffolding,
    ...raceBundle,
    ...classBundle,
    ...choiceBundles,
    ...featBundles,
  ];
  const entryMap = new Map();
  for (const e of allAvailable) entryMap.set(e.internalId, e);
  const resolver = (id) => {
    const entry = entryMap.get(id);
    if (entry) return entry;
    const name = nameMap[id];
    if (name) return { internalId: id, name, rules: [] };
    return null;
  };

  const evaluated = new Set();

  // Race
  const raceEntry = raceBundle.find(e => e.internalId === raceId);
  if (raceEntry) {
    ctx.raceName = raceEntry.name;
    evaluated.add(raceEntry.internalId);
    evaluateEntry(raceEntry, ctx, resolver);
    walkGrantChain(ctx, allAvailable, raceEntry.internalId, resolver, evaluated);
  }

  // Class
  const classEntry = classBundle.find(e => e.internalId === classId);
  if (classEntry) {
    ctx.className = classEntry.name;
    evaluated.add(classEntry.internalId);
    evaluateEntry(classEntry, ctx, resolver);
    walkGrantChain(ctx, allAvailable, classEntry.internalId, resolver, evaluated);
  }

  // Choice bundles (hybrid halves, build packages, racial sub-options, etc.)
  for (const bundle of choiceBundles) {
    if (evaluated.has(bundle.internalId)) continue;
    evaluated.add(bundle.internalId);
    evaluateEntry(bundle, ctx, resolver);
    walkGrantChain(ctx, allAvailable, bundle.internalId, resolver, evaluated);
  }

  // PHB3 p.135: hybrid armor proficiencies = intersection of the two
  // classes. Mirrors the builder recompute (finalize-order rule).
  if (classId === 'ID_INTERNAL_CLASS_HYBRID') {
    const hybridIds = choiceBundles
      .filter(b => /^ID_FMP_HYBRID_CLASS_/.test(b.internalId))
      .map(b => b.internalId);
    applyHybridArmorIntersection(
      ctx, hybridIds,
      (id) => allAvailable.find(e => e.internalId === id),
      (id) => resolver(id)?.name,
    );
  }

  // Ability bonuses BEFORE level entries so defense ABILITYMOD() formulas
  // see the right scores.
  applyAbilityBonuses(ctx);

  const levelEntries = scaffolding
    .filter(e => e.elementType === 'Level')
    .sort((a, b) => parseInt(a.name) - parseInt(b.name));
  for (const le of levelEntries) {
    const lvl = parseInt(le.name);
    if (isNaN(lvl) || lvl > level) continue;
    evaluated.add(le.internalId);
    evaluateEntry(le, ctx, resolver);
    walkGrantChain(ctx, allAvailable, le.internalId, resolver, evaluated);
  }

  for (const feat of featBundles) {
    if (evaluated.has(feat.internalId)) continue;
    evaluated.add(feat.internalId);
    evaluateEntry(feat, ctx, resolver);
    walkGrantChain(ctx, allAvailable, feat.internalId, resolver, evaluated);
  }

  resolveWeapliments(ctx);
  resolveDeferredStatRefs(ctx); // stale stat-ref fixup (tier-scaling defense feats)
  restackSkillMisc(ctx); // skill Misc raw slots ← stacked pool (same-type takes highest)
  restackResistances(ctx); // resist:<kind> raw slots ← the highest source + the printed increases
  applyAbilityBonuses(ctx);
  refreshAbilityModBonuses(ctx); // defense/init ability comps ← FINAL scores (11/21 +1-alls)

  return ctx;
}

// ── Snapshot projection ──────────────────────────────────────

function sortedFromSet(setLike) {
  return [...(setLike || [])].filter(x => typeof x === 'string').sort();
}

function snapshotPendingSelections(ctx) {
  // Pending selections are how unresolved picks (skills, defenses, powers,
  // languages, etc.) surface in the UI. Locking these in catches "picker
  // silently disappeared" or "extra skill pick appeared" regressions.
  const list = (ctx.pendingSelections || []).map(s => ({
    type: s.selectionType ?? null,
    category: s.category ?? null,
    count: s.count ?? 1,
    source: s.sourceEntryId ?? null,
  }));
  list.sort((a, b) =>
    (a.type ?? '').localeCompare(b.type ?? '') ||
    (a.source ?? '').localeCompare(b.source ?? '') ||
    (a.category ?? '').localeCompare(b.category ?? ''),
  );
  return list;
}

function projectSnapshot(ctx) {
  // Keep this projection narrow and ordered so a meaningful change is loud
  // while harmless evaluator reorders don't churn snapshots.
  return {
    identity: {
      race: ctx.raceName ?? null,
      class: ctx.className ?? null,
      hybridClassName: ctx.hybridClassName ?? null,
      level: ctx.level ?? null,
    },
    abilities: ctx.abilities ?? null,
    vitals: {
      hpBase: getStat(ctx, '_LEVEL-ONE-HPS') ?? null,
      hpPerLevel: getStat(ctx, '_PER-LEVEL-HPS') ?? null,
      surges: getStat(ctx, 'Healing Surges') ?? null,
      speed: getStat(ctx, 'Speed') ?? null,
    },
    defenses: {
      ac: getStackedStat(ctx, 'AC'),
      fortitude: getStackedStat(ctx, 'Fortitude Defense'),
      reflex: getStackedStat(ctx, 'Reflex Defense'),
      will: getStackedStat(ctx, 'Will Defense'),
    },
    pendingSelectionCount: (ctx.pendingSelections || []).length,
    pendingSelections: snapshotPendingSelections(ctx),
    // Derived power slots — locks getPowerSelectionsFromContext's parse of
    // select categories (usage, level, keyword filters). Added after the
    // Druid three-at-will bug: the raw selects were in pendingSelections all
    // along, but the derived slots silently dropped two of them.
    powerSlots: snapshotPowerSlots(ctx),
    // Update 1 S11 (E5): the replacement schedule the class's own replace
    // nodes carry (Encounter 13/17/23/27, Daily 15/19/25/29 for a standard
    // class; At-Will 7/13/17/23/27 for the psionic classes' Augment Powers).
    // Locks getPowerReplacementsFromContext's read — the psionic swaps were in
    // ctx.replacements all along and the picker never offered them.
    powerReplacements: snapshotPowerReplacements(ctx),
    grantedIdsCount: (ctx.grantedIds?.size ?? 0),
    grantedNames: sortedFromSet(ctx.grantedNames),
  };
}

function snapshotPowerSlots(ctx) {
  const slots = (getPowerSelectionsFromContext(ctx) || []).map(s => ({
    usage: s.usage,
    slotLevel: s.slotLevel,
    source: s.source ?? null,
    filters: (s.keywordFilters ?? []).map(f => `${f.negate ? '!' : ''}${f.keyword}`),
  }));
  slots.sort((a, b) =>
    a.usage.localeCompare(b.usage) ||
    (a.slotLevel - b.slotLevel) ||
    (a.source ?? '').localeCompare(b.source ?? '') ||
    a.filters.join(',').localeCompare(b.filters.join(',')),
  );
  return slots;
}

function snapshotPowerReplacements(ctx) {
  const rows = (getPowerReplacementsFromContext(ctx) || []).map(r => {
    const parts = String(r.powerswap).split(',').map(s => s.trim());
    return { usage: parts[1] ?? '', offered: parseInt(parts[2], 10) || null, level: r.level ?? null, name: r.name ?? null };
  });
  rows.sort((a, b) =>
    a.usage.localeCompare(b.usage) ||
    ((a.offered ?? 0) - (b.offered ?? 0)) ||
    (a.name ?? '').localeCompare(b.name ?? ''),
  );
  return rows;
}

// ── Fixture runner ────────────────────────────────────────────

async function loadBundles(ids) {
  const all = [];
  for (const id of ids || []) {
    const entries = await fetchBundle(id);
    all.push(...entries);
  }
  return all;
}

async function runFixture(fixturePath, scaffolding, nameMap) {
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  // Update 1 S11 (E10): a fixture may carry HOMEBREW bundles inline — the
  // entries a pack's race / class feature / feat / power resolve to on the
  // client (homebrew:pack:entry ids, the same rule-node shape as official
  // data). An id the inline set knows is served from it; anything else goes
  // through the recorded bundles as before. Homebrew rides the official path.
  const inline = Array.isArray(fixture.inlineBundles) ? fixture.inlineBundles : [];
  const inlineIds = new Set(inline.map(e => e.internalId));
  const bundleFor = async (id) => (inlineIds.has(id) ? inline : fetchBundle(id));
  const loadWithInline = async (ids) => {
    const all = [];
    for (const id of ids || []) all.push(...(await bundleFor(id)));
    return all;
  };
  const [raceBundle, classBundle, choiceBundles, featBundles] = await Promise.all([
    fixture.raceId ? bundleFor(fixture.raceId) : Promise.resolve([]),
    fixture.classId ? bundleFor(fixture.classId) : Promise.resolve([]),
    loadWithInline(fixture.choiceBundleIds),
    loadWithInline(fixture.featIds),
  ]);
  const ctx = buildCharacter({
    raceBundle, classBundle, scaffolding, nameMap,
    level: fixture.level,
    raceId: fixture.raceId,
    classId: fixture.classId,
    choiceBundles,
    featBundles,
    abilityOverrides: fixture.abilities || {},
  });
  return projectSnapshot(ctx);
}

// ── Feat eligibility checks ──────────────────────────────────
//
// Optional fixture field `featEligibility`: assertions against the server's
// /api/builder/feats prereq matcher — the layer where "feat not selectable"
// bugs live (Grasping Ensnarement, parametric shells). Shape:
//   { "search": "Grasping Ensnarement",
//     "params": { "className": "Swordmage", "grantedPowerNames": "…" },
//     "feat": "Grasping Ensnarement",
//     "expectEligible": true }        // or "expectAbsent": true
// Responses are recorded/replayed like bundles (tests/data/feat-checks/).

import { createHash } from 'node:crypto';

function featCheckFile(fixture, check) {
  const key = JSON.stringify({ level: fixture.level, search: check.search, params: check.params || {} });
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 12);
  return `feat-checks/${hash}.json`;
}

async function fetchFeatCheck(fixture, check) {
  const rel = featCheckFile(fixture, check);
  if (OFFLINE) {
    try {
      return await readData(rel);
    } catch {
      throw new Error(`offline data missing for feat check "${check.search}" — run \`npm run test:golden:record\``);
    }
  }
  const tier = fixture.level >= 21 ? 'epic' : fixture.level >= 11 ? 'paragon' : 'heroic';
  const params = new URLSearchParams({
    level: String(fixture.level), tier, slotLevel: String(fixture.level),
    limit: '100', search: check.search,
    ...(check.params || {}),
  });
  const data = await getJson(`/api/builder/feats?${params}`);
  const slim = { items: (data.items || data).map(f => ({ name: f.name, eligible: f.eligible, eligibilityNote: f.eligibilityNote })) };
  if (RECORD) await writeData(rel, slim);
  return slim;
}

async function runFeatChecks(fixture) {
  const failures = [];
  for (const check of fixture.featEligibility || []) {
    const data = await fetchFeatCheck(fixture, check);
    const found = data.items.find(f => f.name === check.feat);
    if (check.expectAbsent) {
      if (found) failures.push(`"${check.feat}" should be ABSENT but was returned (eligible=${found.eligible})`);
      continue;
    }
    if (!found) {
      failures.push(`"${check.feat}" not in results for search "${check.search}"`);
      continue;
    }
    const got = found.eligible !== false;
    if (got !== check.expectEligible) {
      failures.push(`"${check.feat}" eligible=${got}, expected ${check.expectEligible} (note: ${found.eligibilityNote || 'none'})`);
    }
  }
  return failures;
}

// ── Diff + main ──────────────────────────────────────────────

function diffJson(expected, got) {
  const expLines = expected.split('\n');
  const gotLines = got.split('\n');
  const max = Math.max(expLines.length, gotLines.length);
  const out = [];
  let count = 0;
  for (let i = 0; i < max && count < 50; i++) {
    if (expLines[i] !== gotLines[i]) {
      out.push(`    L${i + 1} - ${expLines[i] ?? ''}`);
      out.push(`    L${i + 1} + ${gotLines[i] ?? ''}`);
      count++;
    }
  }
  if (count >= 50) out.push('    ...diff truncated. Run with --update to accept.');
  return out.join('\n');
}

async function main() {
  if (!existsSync(FIXTURE_DIR)) {
    console.error(`[golden] no fixtures directory at ${FIXTURE_DIR}`);
    process.exit(1);
  }
  await mkdir(SNAPSHOT_DIR, { recursive: true });

  console.log(`[golden] ${OFFLINE ? 'offline replay (tests/data)' : `API ${BASE}`}${UPDATE ? ' (--update)' : ''}${RECORD ? ' (--record)' : ''}`);

  let scaffolding, nameMap;
  try {
    [scaffolding, nameMap] = await Promise.all([fetchScaffolding(), fetchNameMap()]);
  } catch (e) {
    if (OFFLINE) {
      console.error(`[golden] offline data missing/corrupt under tests/data: ${e.message}`);
      console.error('[golden] re-record with the local stack up: `npm run test:golden:record`');
    } else {
      console.error(`[golden] failed to load scaffolding/name-map from ${BASE}: ${e.message}`);
      console.error('[golden] is the API server running? `npm run dev` in another shell, or set API_URL to a deployed site\'s address');
    }
    process.exit(1);
  }

  const files = (await readdir(FIXTURE_DIR)).filter(f => f.endsWith('.json')).sort();
  if (files.length === 0) {
    console.error(`[golden] no fixture files in ${FIXTURE_DIR}`);
    process.exit(1);
  }

  let pass = 0, fail = 0;
  for (const file of files) {
    const name = file.replace(/\.json$/, '');
    process.stdout.write(`  ${name} ... `);
    let snapshot, fixture;
    try {
      fixture = JSON.parse(await readFile(join(FIXTURE_DIR, file), 'utf8'));
      snapshot = await runFixture(join(FIXTURE_DIR, file), scaffolding, nameMap);
    } catch (e) {
      console.log(`ERROR: ${e.message}`);
      fail++;
      continue;
    }

    // Feat eligibility assertions (fixture-declared, not snapshot-diffed —
    // the expectation lives in the fixture and fails loudly on regression).
    let featFailures = [];
    try {
      featFailures = await runFeatChecks(fixture);
    } catch (e) {
      console.log(`ERROR: ${e.message}`);
      fail++;
      continue;
    }

    const snapshotPath = join(SNAPSHOT_DIR, `${name}.json`);
    const serialized = JSON.stringify(snapshot, null, 2) + '\n';
    const exists = existsSync(snapshotPath);
    const featSuffix = (fixture.featEligibility || []).length
      ? ` [${(fixture.featEligibility || []).length - featFailures.length}/${(fixture.featEligibility || []).length} feat checks]`
      : '';

    if (featFailures.length > 0) {
      console.log(`FEAT CHECK FAILED${featSuffix}`);
      for (const f of featFailures) console.log(`    ${f}`);
      fail++;
      continue;
    }

    if (UPDATE || !exists) {
      await writeFile(snapshotPath, serialized, 'utf8');
      console.log((exists ? 'updated' : 'created') + featSuffix);
      pass++;
      continue;
    }
    // EOL-normalize: git's autocrlf can materialize snapshots with CRLF on
    // Windows, which made byte comparison "diverge" on identical content.
    const expected = (await readFile(snapshotPath, 'utf8')).replace(/\r\n/g, '\n');
    if (expected === serialized) {
      console.log('OK' + featSuffix);
      pass++;
    } else {
      console.log('DIVERGED');
      console.log(diffJson(expected, serialized));
      fail++;
    }
  }
  console.log(`\n[golden] ${pass} passed, ${fail} failed`);
  if (RECORD) {
    const { before, after } = await pruneNameMapFile();
    console.log(`[golden] name-map.json pruned ${before} -> ${after} pairs (tests/prune-name-map.mjs)`);
  }
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
