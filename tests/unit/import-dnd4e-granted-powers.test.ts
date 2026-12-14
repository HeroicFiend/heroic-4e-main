/**
 * .dnd4e import: powers the character HAS but never PICKED must not land in power slots.
 *
 * Tracker B4rmS8ppOOlYPmbL0QlL: after importing two Character Builder files, eleven powers showed
 * two cards each — Assassin's Shroud / Shadow Step / Shade Form (Assassin class features), Soul Shadow /
 * Final Ending / Stalking Phantom (Soul Thief paragon path), Cloud of Darkness (a Revenant's Drow past life),
 * Aegis of Shielding (Swordmage class feature), Countering Thunderclap / Dragon Scales (Coronal Guard path).
 * The importer slotted every tallied Power that was not the character's own race or theme; the builder's
 * replay of the class feature / path / race then granted the same power, so the sheet drew it twice — and
 * every real pick sat one slot further down.
 *
 * What tells a grant from a pick, in the compendium row: a class name that is the paragon path or epic
 * destiny; a class name that is the character's OWN race or theme with no level (or the theme's level-1
 * attack). A racial or theme UTILITY at level 2+ replaces a class utility and IS a pick — Levitation [Drow]
 * stays. Two kinds stay picks on purpose and are deduped on the SHEET instead (part 3): another race's
 * power (the Revenant's Drow Cloud of Darkness — the feat behind it decides whether the builder grants it;
 * Qalifar's Darkfire is one card in the report because nothing grants it) and class-feature powers
 * (0.8.278 skipped those and lost Shade Form on the reporter's Assassin, whose class entry does not grant
 * that feature yet — verified on the live site).
 *
 * Run: node --import tsx --test tests/unit/import-dnd4e-granted-powers.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { isGrantedPower, type GrantSources } from '../../packages/client/src/utils/importPowerSlots.ts';
import { grantedNotAlsoSelected } from '../../packages/client/src/utils/sheetPowerDedupe.ts';
import { parseDnd4eFile, buildImportPayload } from '../../packages/client/src/utils/importDnd4e.ts';

const req = createRequire(import.meta.url);
const { DOMParser } = req('@xmldom/xmldom');
(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

// ── 1. The rule, on the reporter's rows (as the compendium API returns them) ───────────────────────

const QALIFAR: GrantSources = {
  raceTheme: new Set(['revenant']),
  pathDestiny: new Set(['soul thief']),
};
const RAELANTHIR: GrantSources = {
  raceTheme: new Set(['human', 'guardian']),
  pathDestiny: new Set(['coronal guard']),
};

const ROWS = {
  shroud: { name: "Assassin's Shroud", className: 'Assassin', powerType: 'Feature', level: null },
  shadeForm: { name: 'Shade Form', className: 'Assassin', powerType: 'Feature', level: null },
  soulShadow: { name: 'Soul Shadow', className: 'Soul Thief', powerType: 'Attack', level: 11 },
  finalEnding: { name: 'Final Ending', className: 'Soul Thief', powerType: 'Attack', level: 20 },
  stalkingPhantom: { name: 'Stalking Phantom', className: 'Soul Thief', powerType: 'Utility', level: 12 },
  cloudOfDarkness: { name: 'Cloud of Darkness', className: 'Drow Racial', powerType: 'Utility', level: null },
  darkReaping: { name: 'Dark Reaping', className: 'Revenant', powerType: 'Utility', level: null },
  levitationDrow: { name: 'Levitation [Drow]', className: 'Drow Racial', powerType: 'Utility', level: 2 },
  shadowStorm: { name: 'Shadow Storm', className: 'Assassin', powerType: 'Attack', level: 1 },
  vanish: { name: 'Vanish', className: 'Assassin', powerType: 'Utility', level: 6 },
  aegis: { name: 'Aegis of Shielding', className: 'Swordmage', powerType: 'Feature', level: null },
  thunderclap: { name: 'Countering Thunderclap', className: 'Coronal Guard', powerType: 'Attack', level: 11 },
  dragonScales: { name: 'Dragon Scales', className: 'Coronal Guard', powerType: 'Utility', level: 12 },
  guardiansCounter: { name: "Guardian's Counter", className: 'Guardian', powerType: 'Attack', level: 1 },
  guardianUtility: { name: 'Defender of the Weak', className: 'Guardian', powerType: 'Utility', level: 2 },
  swordBurst: { name: 'Sword Burst', className: 'Swordmage', powerType: 'Attack', level: 1 },
  naturesMask: { name: "Nature's Mask", className: 'Hengeyokai', powerType: 'Utility', level: null },
};

test('path and own-race powers are grants; class picks, class-feature powers, another race\'s powers and leveled racial/theme utilities are picks', () => {
  // Qalifar Driik — Revenant Assassin, Soul Thief.
  for (const k of ['soulShadow', 'finalEnding', 'stalkingPhantom', 'darkReaping'] as const) {
    assert.equal(isGrantedPower(ROWS[k], QALIFAR), true, `${ROWS[k].name} is granted, not picked`);
  }
  for (const k of ['shroud', 'shadeForm', 'cloudOfDarkness', 'levitationDrow', 'shadowStorm', 'vanish'] as const) {
    assert.equal(isGrantedPower(ROWS[k], QALIFAR), false, `${ROWS[k].name} is a pick`);
  }
  // For a DROW, Cloud of Darkness is the race's own power ("Drow Racial" → drow) and Levitation [Drow] a pick.
  const DROW: GrantSources = { raceTheme: new Set(['drow']), pathDestiny: new Set() };
  assert.equal(isGrantedPower(ROWS.cloudOfDarkness, DROW), true);
  assert.equal(isGrantedPower(ROWS.levitationDrow, DROW), false);
  // Raelanthir Suril — Human Swordmage, Guardian theme, Coronal Guard.
  for (const k of ['thunderclap', 'dragonScales', 'guardiansCounter'] as const) {
    assert.equal(isGrantedPower(ROWS[k], RAELANTHIR), true, `${ROWS[k].name} is granted, not picked`);
  }
  for (const k of ['aegis', 'guardianUtility', 'swordBurst'] as const) {
    assert.equal(isGrantedPower(ROWS[k], RAELANTHIR), false, `${ROWS[k].name} is a pick`);
  }
  // A user's Hengeyokai (the case the earlier race skip was written for) still holds.
  assert.equal(isGrantedPower(ROWS.naturesMask, { raceTheme: new Set(['hengeyokai']), pathDestiny: new Set() }), true);
  // Another character's path is not this character's grant.
  assert.equal(isGrantedPower(ROWS.soulShadow, RAELANTHIR), false);
  assert.equal(isGrantedPower({ name: 'x', className: null, powerType: null, level: null }, QALIFAR), false);
});

// ── 2. Through the importer: parse → build, compendium stubbed to the reporter's rows ───────────────

const ENTRIES: Record<string, { internalId: string } & typeof ROWS[keyof typeof ROWS]> = {
  ID_FMP_POWER_9400: { internalId: 'ID_FMP_POWER_9400', ...ROWS.shroud },
  ID_FMP_POWER_9402: { internalId: 'ID_FMP_POWER_9402', ...ROWS.shadeForm },
  ID_FMP_POWER_9493: { internalId: 'ID_FMP_POWER_9493', ...ROWS.soulShadow },
  ID_FMP_POWER_2473: { internalId: 'ID_FMP_POWER_2473', ...ROWS.cloudOfDarkness },
  ID_FMP_POWER_8278: { internalId: 'ID_FMP_POWER_8278', ...ROWS.darkReaping },
  'ID_TIV_POWER_DRAGONMAGAZINE405_1-2': { internalId: 'ID_TIV_POWER_DRAGONMAGAZINE405_1-2', ...ROWS.levitationDrow },
  ID_FMP_POWER_9411: { internalId: 'ID_FMP_POWER_9411', ...ROWS.shadowStorm },
  ID_FMP_POWER_9430: { internalId: 'ID_FMP_POWER_9430', ...ROWS.vanish },
  ID_FMP_POWER_9420: { internalId: 'ID_FMP_POWER_9420', name: 'Echoing Threat', className: 'Assassin', powerType: 'Attack', level: 1 },
};

function fragment(): string {
  const power = (id: string, name: string) => `   <RulesElement name="${name.replace(/'/g, '&apos;')}" type="Power" internal-id="${id}" charelem="1" />`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<D20Character game-system="D&amp;D4E">
 <CharacterSheet>
  <Details><name>Qalifar Driik</name><Level>20</Level></Details>
  <AbilityScores>
   <Strength score="10" /><Constitution score="12" /><Dexterity score="20" />
   <Intelligence score="11" /><Wisdom score="13" /><Charisma score="16" />
  </AbilityScores>
  <RulesElementTally>
   <RulesElement name="20" type="Level" internal-id="ID_INTERNAL_LEVEL_20" charelem="8" />
   <RulesElement name="Revenant" type="Race" internal-id="ID_FMP_RACE_47" charelem="9" />
   <RulesElement name="Assassin" type="Class" internal-id="ID_FMP_CLASS_466" charelem="10" />
   <RulesElement name="Soul Thief" type="Paragon Path" internal-id="ID_FMP_PARAGON_PATH_469" charelem="11" />
${Object.values(ENTRIES).map(e => power(e.internalId, e.name)).join('\n')}
  </RulesElementTally>
 </CharacterSheet>
</D20Character>`;
}

test('the importer keeps path and own-race powers out of the slots and slots everything else', async () => {
  const realFetch = globalThis.fetch;
  (globalThis as { fetch: unknown }).fetch = async (url: string) => {
    const m = /\/api\/entries\/([^/?]+)/.exec(String(url));
    const e = m ? ENTRIES[decodeURIComponent(m[1])] : undefined;
    if (!e) return { ok: false, status: 404, json: async () => ({}) };
    return {
      ok: true, status: 200,
      json: async () => ({ entry: { id: `uuid-${e.internalId}`, internalId: e.internalId, name: e.name, className: e.className, powerType: e.powerType, powerUsage: e.powerType === 'Utility' ? 'Encounter' : e.name === 'Shade Form' ? 'Encounter' : 'At-Will', level: e.level, fields: {} } }),
    };
  };
  try {
    const parsed = parseDnd4eFile(fragment());
    const { payload, report } = await buildImportPayload(parsed);
    const slots = payload.selectedPowers as Record<string, { internalId: string; name: string }>;
    const picked = Object.values(slots).map(p => p.name).sort();
    // Soul Shadow (path) and Dark Reaping (own race) are the grants; everything else is slotted.
    assert.deepEqual(picked, ["Assassin's Shroud", 'Cloud of Darkness', 'Echoing Threat', 'Levitation [Drow]', 'Shade Form', 'Shadow Storm', 'Vanish']);
    assert.equal(Object.values(slots).some(p => p.internalId === 'ID_FMP_POWER_9493'), false);
    assert.equal(Object.values(slots).some(p => p.internalId === 'ID_FMP_POWER_8278'), false);
    // The grants counted as mapped (the file's power was understood, it is just not a pick) and never as unmapped.
    assert.equal(report.unmapped.filter(u => u.type === 'Power').length, 0);
  } finally {
    (globalThis as { fetch: unknown }).fetch = realFetch;
  }
});

// ── 3. The sheet: a grant that is ALSO a pick (class-feature powers; another race's power) shows one card ──

test('grantedNotAlsoSelected drops the grant when the same power sits in a slot, by entry id or internal id', () => {
  const granted = [{ id: 'ID_FMP_POWER_9400', name: "Assassin's Shroud" }, { id: 'ID_FMP_POWER_8278', name: 'Dark Reaping' }, { id: 'ID_FMP_POWER_2473', name: 'Cloud of Darkness' }];
  const selected = [
    { id: 'uuid-9400', internalId: 'ID_FMP_POWER_9400', name: "Assassin's Shroud" },
    { id: 'ID_FMP_POWER_2473', name: 'Cloud of Darkness' }, // an older save keyed by internal id alone
    { id: 'uuid-9411', internalId: 'ID_FMP_POWER_9411', name: 'Shadow Storm' },
  ];
  assert.deepEqual(grantedNotAlsoSelected(granted, selected).map(g => g.name), ['Dark Reaping']);
  assert.deepEqual(grantedNotAlsoSelected(granted, []).map(g => g.name), ["Assassin's Shroud", 'Dark Reaping', 'Cloud of Darkness']);
});
