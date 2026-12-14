#!/usr/bin/env node
/**
 * .dnd4e ROUND-TRIP NET — permanent regression harness.
 *
 * Builds real characters through the live builder store, exports each to
 * .dnd4e XML (exportDnd4eXml), re-imports the XML (parseDnd4eFile +
 * buildImportPayload), and asserts the identity survives: race, class,
 * level, feats, powers, rituals, abilities.
 *
 * Catches: export elements dropped/renamed, import resolution regressions,
 * id-scheme drift — the class of bug that silently corrupts CB portability.
 *
 * Usage: node scripts/net-dnd4e-roundtrip.mjs   (vite dev server on :5173)
 * Runs headless against the tester account; no artifacts are persisted.
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { compendiumApiBase } from './lib/site-settings.mjs';
// The compendium the page's lookups read: SITE_ORIGIN from the site settings, else the local API (said in one line).
const COMPENDIUM = compendiumApiBase({ label: 'net-dnd4e-roundtrip' });
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = testerAccount();

const checks = [];
function check(name, ok, detail = '') {
  checks.push(ok);
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

// Each case: payload seeds for the store + what must survive the trip.
const CASES = [
  {
    label: 'L1 Human Wizard (rituals + book)',
    classId: 'ID_FMP_CLASS_9', raceId: 'ID_FMP_RACE_7', level: 1,
    abilities: { Str: 10, Con: 14, Dex: 13, Int: 16, Wis: 12, Cha: 8 },
    powers: [{ slot: 'At-Will:0', name: 'Magic Missile' }],
    feats: ['Ritual Caster'],
  },
  {
    label: 'L8 Dwarf Fighter (feats + powers)',
    classId: 'ID_FMP_CLASS_3', raceId: 'ID_FMP_RACE_2', level: 8,
    abilities: { Str: 18, Con: 16, Dex: 13, Int: 10, Wis: 12, Cha: 8 },
    powers: [{ slot: 'At-Will:0', name: 'Cleave' }, { slot: 'At-Will:1', name: 'Sure Strike' }],
    feats: ['Toughness', 'Weapon Focus'],
  },
];

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));

await p.goto(BASE + '/builder', { waitUntil: 'load' });
await p.waitForTimeout(2500);
await p.evaluate(async ({ email, password }) => {
  const { signInWithEmail } = await import('/src/firebase.ts');
  await signInWithEmail(email, password);
  await new Promise(r => setTimeout(r, 1500));
}, DM);
await p.waitForTimeout(4000);

for (const c of CASES) {
  const result = await p.evaluate(async ({ classId, raceId, level, abilities, powers, feats, API }) => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
    // API: the compendium chosen above (COMPENDIUM).

    // Resolve a named entry via the live search API (exact-name match).
    async function byName(name, category) {
      const res = await fetch(`${API}/api/search?q=${encodeURIComponent(name)}&category=${category}&limit=5`);
      if (!res.ok) return null;
      const items = (await res.json()).items ?? [];
      const hit = items.map(r => r.entry).find(e => e?.name?.toLowerCase() === name.toLowerCase());
      return hit ? { id: hit.id, internalId: hit.internalId, name: hit.name } : null;
    }

    // Build through the real store: class, race, level, abilities, then
    // named powers into their slots and named feats into the list.
    await store.setClass(classId);
    await store.setRace(raceId);
    store.level = level;
    Object.assign(store.baseAbilities, abilities);
    store.recompute();
    await new Promise(r => setTimeout(r, 3000));

    for (const pw of powers) {
      const entry = await byName(pw.name, 'power');
      if (entry) store.setSelectedPower(pw.slot, entry);
    }
    for (const fname of feats) {
      const entry = await byName(fname, 'feat');
      if (entry) store.selectedFeatList.push(entry);
    }
    store.recompute();
    await new Promise(r => setTimeout(r, 1500));

    const { useSheetData } = await import('/src/composables/useSheetData.ts');
    const sheet = useSheetData();
    const { exportDnd4eXml } = await import('/src/export/exportDnd4eXml.ts');
    const xml = exportDnd4eXml(sheet);

    const { parseDnd4eFile, buildImportPayload } = await import('/src/utils/importDnd4e.ts');
    const parsed = parseDnd4eFile(xml);
    const { payload, report } = await buildImportPayload(parsed);

    // What the store holds now (source of truth)
    const src = {
      classId: store.classInternalId,
      raceId: store.raceInternalId,
      level: store.level,
      abilities: { ...store.baseAbilities },
      feats: (store.selectedFeatList ?? []).map(f => f.internalId).sort(),
      rituals: (store.acquiredRituals ?? []).map(r => r.internalId ?? r).sort(),
      powers: Object.values(store.activePowerSelections ?? store.selectedPowerMap ?? {})
        .map(sel => sel?.internalId).filter(Boolean).sort(),
    };
    const dst = {
      classId: payload.classInternalId,
      raceId: payload.raceInternalId,
      level: payload.level,
      abilities: payload.baseAbilities,
      feats: (payload.selectedFeats ?? []).map(f => f.internalId).sort(),
      rituals: (payload.acquiredRituals ?? []).map(r => r.internalId ?? r).sort(),
      powers: Object.values(payload.selectedPowers ?? {})
        .map(sel => sel?.internalId).filter(Boolean).sort(),
    };
    return { src, dst, xmlBytes: xml.length, unmapped: report.unmapped.map(u => `${u.type}:${u.name}`) };
  }, { ...c, API: COMPENDIUM });

  const { src, dst } = result;
  check(`${c.label}: class survives`, src.classId === dst.classId, `${src.classId} → ${dst.classId}`);
  check(`${c.label}: race survives`, src.raceId === dst.raceId, `${src.raceId} → ${dst.raceId}`);
  check(`${c.label}: level survives`, src.level === dst.level, `${src.level} → ${dst.level}`);
  check(`${c.label}: abilities survive`, JSON.stringify(src.abilities) === JSON.stringify(dst.abilities),
    JSON.stringify(src.abilities) + ' → ' + JSON.stringify(dst.abilities));
  check(`${c.label}: feats survive`, JSON.stringify(src.feats) === JSON.stringify(dst.feats),
    `${src.feats.length} → ${dst.feats.length}`);
  check(`${c.label}: rituals survive`, JSON.stringify(src.rituals) === JSON.stringify(dst.rituals),
    `${src.rituals.length} → ${dst.rituals.length}`);
  const powersSurvive = src.powers.every(pid => dst.powers.includes(pid));
  check(`${c.label}: chosen powers survive`, powersSurvive,
    `${src.powers.length} exported, ${dst.powers.length} back; missing: ${src.powers.filter(x => !dst.powers.includes(x)).join(',') || 'none'}`);
  if (result.unmapped.length) console.log(`    (unmapped on import: ${result.unmapped.join(', ')})`);

  // Fresh store state between cases
  await p.evaluate(() => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
    store.resetAll?.();
  });
  await p.waitForTimeout(1000);
}

await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[dnd4e-roundtrip] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
