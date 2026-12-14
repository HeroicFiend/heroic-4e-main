/**
 * .dnd4e import: zero-quantity loot, and the custom statistics CB can only
 * express as a named <Stat> reached by statlink.
 *
 * Both gaps come from one file (tracker p1lc6o7wfzVrbMKETuCe): a
 * level-16 Swordmage carrying the CBLoader item "Rae's Aegis Potion Pack".
 * Heroic4e showed Reflex 29 against the Character Builder's 31, and listed
 * the pack twice — once from an inventory row the file marks count="0".
 *
 * The fragment below is that file's shape, not that file's bytes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { needsFiles } from './helpers/needs-files.ts';
import {
  canonicalizeCustomBonusStat,
} from '../../packages/shared/src/rules/itemProperties.ts';
import {
  createContext, pushTypedStatBonus, getStackedStatBreakdown,
} from '../../packages/shared/src/interpreter/context.ts';
import {
  parseDnd4eFile, buildImportPayload, statAddRequirementMet,
} from '../../packages/client/src/utils/importDnd4e.ts';

// The importer reads an XML DOM; node has none. xmldom is what the parity
// harness already uses on the same files.
(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
// Every resolve misses, so nothing needs the compendium: an unresolvable
// homebrew item is exactly the case under test.
(globalThis as { fetch?: unknown }).fetch = async () => ({ ok: false, status: 404 });

/** The file's own Reflex total, and the parts CB credits to content our
 *  compendium carries (so the interpreter re-derives them):
 *  10 base + 8 half level + 6 Int + 1 racial + 1 feat + 3 enhancement. */
const CB_REFLEX = 31;
const DERIVED_REFLEX_PARTS = 10 + 8 + 6 + 1 + 1 + 3;

function fragment(level: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<D20Character game-system="D&amp;D4E">
 <CharacterSheet>
  <Details>
   <name>Raelanthir Suril</name>
   <Level>${level}</Level>
  </Details>
  <AbilityScores>
   <Strength score="11" /><Constitution score="13" /><Dexterity score="12" />
   <Intelligence score="20" /><Wisdom score="11" /><Charisma score="10" />
  </AbilityScores>
  <StatBlock>
   <Stat value="${CB_REFLEX}" >
    <alias name="Reflex Defense" />
    <alias name="Reflex" />
    <statadd Level="1" value="10" charelem="8" />
    <statadd Level="1" value="1" statlink="HALF-LEVEL" charelem="8" />
    <statadd type="Ability" Level="1" value="1" statlink="Intelligence" abilmod="true" charelem="8" />
    <statadd type="Racial" Level="1" value="1" charelem="19" />
    <statadd type="Feat" Level="11" value="1" charelem="21" />
    <statadd type="Enhancement" Level="16" value="3" charelem="900" />
    <statadd type="item" Level="16" value="1" statlink="Rae's Aegis Potion Pack Reflex" charelem="31682160" />
   </Stat>
   <Stat value="28" >
    <alias name="Fortitude Defense" />
    <alias name="Fortitude" />
    <statadd Level="1" value="10" charelem="8" />
    <statadd Level="1" value="1" statlink="HALF-LEVEL" charelem="8" />
    <statadd type="Feat" Level="14" value="1" statlink="Improved Defenses" charelem="20" />
   </Stat>
   <Stat value="24" >
    <alias name="Will Defense" />
    <alias name="Will" />
    <statadd Level="1" value="10" charelem="8" />
    <statadd type="item" Level="16" value="1" statlink="Rae's Missing Statistic" charelem="31682161" />
   </Stat>
   <Stat value="8" >
    <alias name="HALF-LEVEL" />
    <statadd Level="2" value="8" charelem="8" />
   </Stat>
   <Stat value="20" ><alias name="Intelligence" /></Stat>
   <Stat value="3" >
    <alias name="Improved Defenses" />
    <statadd Level="14" value="1" charelem="20" />
    <statadd Level="14" requires="Paragon Tier" value="1" charelem="20" />
    <statadd Level="14" requires="Epic Tier" value="1" charelem="20" />
   </Stat>
   <Stat value="2" >
    <alias name="Rae's Aegis Potion Pack Reflex" />
    <statadd Level="16" value="1" charelem="31682160" />
    <statadd Level="16" requires="Paragon Tier" value="1" charelem="31682160" />
    <statadd Level="16" requires="Epic Tier" value="1" charelem="31682160" />
   </Stat>
  </StatBlock>
  <RulesElementTally>
   <RulesElement name="1" type="Level" internal-id="ID_INTERNAL_LEVEL_1" charelem="8" />
   <RulesElement name="Eladrin Will" type="Racial Trait" internal-id="ID_FMP_RACIAL_TRAIT_646" charelem="19" />
   <RulesElement name="Improved Defenses" type="Feat" internal-id="ID_FMP_FEAT_3143" charelem="20" />
   <RulesElement name="Paragon Defenses" type="Feat" internal-id="ID_FMP_FEAT_530" charelem="21" />
  </RulesElementTally>
  <LootTally>
   <loot count="0" equip-count="0" >
    <RulesElement name="Rae's Aegis Potion Pack +2" type="Magic Item" internal-id="id-cpg-magic-item-raes-aegis-potion-pack-plus2" charelem="31682159" />
   </loot>
   <loot count="1" equip-count="1" >
    <RulesElement name="Rae's Aegis Potion Pack" type="Magic Item" internal-id="id-cpg-magic-item-raes-aegis-potion-pack" charelem="31682160" />
   </loot>
   <loot count="1" equip-count="0" >
    <RulesElement name="Backpack" type="Gear" internal-id="ID_FMP_GEAR_5" charelem="400" />
   </loot>
  </LootTally>
 </CharacterSheet>
</D20Character>`;
}

// ── 1. Zero-quantity inventory ──────────────────────────────────────────

test('a count="0" inventory record never becomes owned gear', async () => {
  const parsed = parseDnd4eFile(fragment(16));

  // The loot groups the builder reads: the two owned rows only.
  assert.deepEqual(
    parsed.loot.map(g => g.elements.map(e => e.name).join('+')),
    ["Rae's Aegis Potion Pack", 'Backpack'],
  );
  assert.deepEqual(parsed.zeroCountLoot, ["Rae's Aegis Potion Pack +2"]);
  // …and out of the flat element list too, so the legacy path and the
  // "not imported" report can't resurrect it.
  assert.equal(parsed.elements.filter(e => /Potion Pack/.test(e.name)).length, 1);

  const { payload, report } = await buildImportPayload(parsed);
  const gear = payload.selectedEquipment as Array<{ name: string }>;
  assert.deepEqual(gear.map(g => g.name), ["Rae's Aegis Potion Pack", 'Backpack']);
  assert.equal(gear.filter(g => /\+2$/.test(g.name)).length, 0);
  // Dropped, but said out loud.
  assert.ok(
    report.warnings.some(w => w.includes('quantity 0') && w.includes("Rae's Aegis Potion Pack +2")),
    `no quantity-0 note in: ${JSON.stringify(report.warnings)}`,
  );
});

test('an absent or unreadable count still means one', () => {
  const xml = fragment(16)
    .replace('<loot count="1" equip-count="1" >', '<loot equip-count="1" >')
    .replace('<loot count="1" equip-count="0" >', '<loot count="" equip-count="0" >');
  const parsed = parseDnd4eFile(xml);
  assert.equal(parsed.loot.length, 2);
  assert.deepEqual(parsed.zeroCountLoot, ["Rae's Aegis Potion Pack +2"]);
});

// ── 2. Custom statlinks ─────────────────────────────────────────────────

test('requires= is read as a tier or a level, and never guessed', () => {
  assert.equal(statAddRequirementMet(null, 16), true);
  assert.equal(statAddRequirementMet('', 16), true);
  assert.equal(statAddRequirementMet('Heroic Tier', 1), true);
  assert.equal(statAddRequirementMet('Paragon Tier', 10), false);
  assert.equal(statAddRequirementMet('Paragon Tier', 11), true);
  assert.equal(statAddRequirementMet('Epic Tier', 20), false);
  assert.equal(statAddRequirementMet('Epic Tier', 21), true);
  assert.equal(statAddRequirementMet('Level 11', 11), true);
  assert.equal(statAddRequirementMet('21', 16), false);
  // Anything we cannot verify is never counted.
  assert.equal(statAddRequirementMet('!Armor Proficiency (Hide)', 16), null);
  assert.equal(statAddRequirementMet('Wielding a heavy blade', 16), null);
});

test("the report's own fragment: +2 item to Reflex at 16, and Reflex reaches 31", async () => {
  const parsed = parseDnd4eFile(fragment(16));
  const links = parsed.linkedStats;
  assert.equal(links.length, 1, `expected one carried link, got ${JSON.stringify(links)}`);
  assert.deepEqual(links[0], {
    stat: 'Reflex',
    source: "Rae's Aegis Potion Pack Reflex",
    value: 2,                       // +1 base, +1 at paragon; epic not reached
    type: 'item',                   // the file's lowercase 'item'
    ownerInternalId: 'id-cpg-magic-item-raes-aegis-potion-pack',
    ownerName: "Rae's Aegis Potion Pack",
  });

  const { payload } = await buildImportPayload(parsed);
  const bonuses = payload.customBonuses as Array<{ stat: string; value: number; source: string; type: string }>;
  assert.deepEqual(bonuses, [{
    stat: 'Reflex', value: 2, source: "Rae's Aegis Potion Pack Reflex", type: 'item',
  }]);

  // The whole point: the carried bonus is exactly the gap between what the
  // interpreter derives from compendium content and CB's own total.
  assert.equal(DERIVED_REFLEX_PARTS + bonuses[0].value, CB_REFLEX);
});

test('the tier steps re-derive at other levels (8 → +1, 22 → +3)', () => {
  assert.equal(parseDnd4eFile(fragment(8)).linkedStats[0].value, 1);
  assert.equal(parseDnd4eFile(fragment(16)).linkedStats[0].value, 2);
  assert.equal(parseDnd4eFile(fragment(22)).linkedStats[0].value, 3);
});

test('a statlink with no matching <Stat> applies nothing and says so', async () => {
  const parsed = parseDnd4eFile(fragment(16));
  assert.deepEqual(parsed.danglingStatLinks, [{ stat: 'Will', link: "Rae's Missing Statistic" }]);
  assert.equal(parsed.linkedStats.filter(l => l.stat === 'Will').length, 0);

  const { payload, report } = await buildImportPayload(parsed);
  const bonuses = payload.customBonuses as Array<{ stat: string }>;
  assert.equal(bonuses.filter(b => b.stat === 'Will').length, 0);
  assert.ok(
    report.warnings.some(w => w.includes("Rae's Missing Statistic") && w.includes('never defines')),
    `no dangling-link note in: ${JSON.stringify(report.warnings)}`,
  );
});

test('links credited to compendium content are left to the interpreter', () => {
  // Improved Defenses (ID_FMP_FEAT_3143) contributes +3 to Fortitude through
  // the SAME named-<Stat> shape. Carrying it too would double the feat.
  const parsed = parseDnd4eFile(fragment(16));
  assert.equal(parsed.linkedStats.filter(l => l.stat === 'Fortitude').length, 0);
  // Half level and the ability mod ride the same mechanism; neither is ours
  // to import either.
  assert.equal(parsed.linkedStats.some(l => l.source === 'HALF-LEVEL'), false);
  assert.equal(parsed.linkedStats.some(l => l.source === 'Intelligence'), false);
});

test('a homebrew element that DID resolve is left to its own rules', async () => {
  const parsed = parseDnd4eFile(fragment(16));
  // Stand in for the equipment endpoint knowing the pack: once the row
  // resolves, its rules are the interpreter's job, not CB's arithmetic.
  const { payload } = await buildImportPayload({
    ...parsed,
    loot: parsed.loot.map(g => ({ ...g })),
  });
  assert.equal((payload.customBonuses as unknown[]).length, 1); // control: unresolved

  (globalThis as { fetch?: unknown }).fetch = async (url: string) =>
    /nameExact=Rae/.test(String(url))
      ? { ok: true, json: async () => ({ items: [{ id: 'e1', internalId: 'id-cpg-magic-item-raes-aegis-potion-pack', name: "Rae's Aegis Potion Pack" }] }) }
      : { ok: false, status: 404 };
  try {
    const resolved = await buildImportPayload(parseDnd4eFile(fragment(16)));
    assert.deepEqual(resolved.payload.customBonuses, []);
  } finally {
    (globalThis as { fetch?: unknown }).fetch = async () => ({ ok: false, status: 404 });
  }
});

// ── 3. The bonus survives recompute and shows its source ────────────────

test('the carried bonus lands in the Reflex breakdown as an item bonus', async () => {
  const { payload } = await buildImportPayload(parseDnd4eFile(fragment(16)));
  const [b] = payload.customBonuses as Array<{ stat: string; value: number; source: string; type: string }>;

  // Exactly what builder-v3's recompute does with every custom bonus.
  const ctx = createContext(16);
  const stat = canonicalizeCustomBonusStat(b.stat)!;
  assert.equal(stat, 'Reflex Defense');
  pushTypedStatBonus(ctx, stat, { value: 3, type: 'enhancement', source: 'Aegis Blade +3' });
  pushTypedStatBonus(ctx, stat, { value: b.value, type: b.type as 'item', source: b.source });

  const bd = getStackedStatBreakdown(ctx, stat);
  assert.equal(bd.total, 5);  // item and enhancement stack
  const mine = bd.active.find(x => x.source === "Rae's Aegis Potion Pack Reflex");
  assert.ok(mine, `no source line in ${JSON.stringify(bd.active)}`);
  assert.equal(mine.type, 'item');
  assert.equal(mine.value, 2);
});

test('the store restores imported custom bonuses (payload key is wired)', () => {
  const store = readFileSync(
    new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
  assert.ok(store.includes('customBonuses.value = payload.customBonuses || [];'),
    'restoreFromPayload no longer reads payload.customBonuses');
  assert.ok(/customBonuses:\s*\[\.\.\.customBonuses\.value\]/.test(store),
    'save() no longer serializes customBonuses');
});

// ── 4. The real corpus must not move ────────────────────────────────────

test('no real .dnd4e export carries a link we would double-count', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../parity/files');
  const files = readdirSync(dir).filter(f => f.endsWith('.dnd4e'));
  assert.ok(files.length >= 7, 'parity corpus shrank');
  for (const f of files) {
    const parsed = parseDnd4eFile(readFileSync(path.join(dir, f), 'utf8'));
    assert.deepEqual(parsed.linkedStats, [], `${f} would gain a custom bonus`);
    assert.deepEqual(parsed.danglingStatLinks, [], `${f} has an unresolvable statlink`);
    // Every one of these characters owns gear; none of it is quantity 0.
    assert.ok(parsed.loot.length > 0 || parsed.elements.length > 0, `${f} parsed empty`);
  }
});

// ── 5. CB's own edit wrapper ────────────────────────────────────────────
// A house-ruled feat swap is exported as <UserEdit><RulesElement
// internal-id="ID_USER_EDIT_N">…the real element…</RulesElement></UserEdit>
// (kaeltor12.dnd4e:3806 wraps "Weapon Proficiency (Greatbow)"). The wrapper
// lives outside RulesElementTally, so no other part of the importer sees it:
// a statlink crediting the wrapper read as unknown house content and carried
// an official feat a second time.

/** kaeltor12's wrapper shape, with the wrapped element's id as the variable. */
function wrapperFragment(innerId: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<D20Character game-system="D&amp;D4E">
 <CharacterSheet>
  <Details><name>Swapped</name><Level>16</Level></Details>
  <StatBlock>
   <Stat value="20" >
    <alias name="Reflex Defense" />
    <alias name="Reflex" />
    <statadd Level="1" value="10" charelem="8" />
    <statadd type="Feat" Level="11" value="1" statlink="Greatbow Precision" charelem="278" />
   </Stat>
   <Stat value="4" >
    <alias name="Greatbow Precision" />
    <statadd Level="11" value="2" charelem="278" />
    <statadd Level="11" requires="Paragon Tier" value="2" charelem="278" />
   </Stat>
  </StatBlock>
  <RulesElementTally>
   <RulesElement name="1" type="Level" internal-id="ID_INTERNAL_LEVEL_1" charelem="8" />
  </RulesElementTally>
  <Level>
   <UserEdit>
    <RulesElement name="" type="" internal-id="ID_USER_EDIT_5" charelem="278" legality="rules-legal" >
     <RulesElement name="Weapon Proficiency (Greatbow)" type="Feat" internal-id="${innerId}" charelem="180" legality="houserule" >
      <RulesElement name="Weapon Proficiency (Greatbow)" type="Proficiency" internal-id="ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(GREATBOW)" charelem="181" legality="rules-legal" />
     </RulesElement>
    </RulesElement>
   <rules>
  <select type="Feat" />
   </rules>
   </UserEdit>
  </Level>
 </CharacterSheet>
</D20Character>`;
}

test('a statlink credited to a UserEdit-wrapped official feat is not carried', async () => {
  const parsed = parseDnd4eFile(wrapperFragment('ID_INTERNAL_FEAT_WEAPON_PROFICIENCY_(GREATBOW)'));
  assert.deepEqual(parsed.linkedStats, [],
    'the wrapper was read as house content and the feat would double');
  const { payload } = await buildImportPayload(parsed);
  assert.deepEqual(payload.customBonuses, []);
});

test('the wrapper is read through, not blanket-skipped: house content inside still carries', async () => {
  // Same shape, same wrapper id — only the element INSIDE it changes.
  const parsed = parseDnd4eFile(wrapperFragment('id-cpg-feat-house-greatbow'));
  assert.equal(parsed.linkedStats.length, 1);
  assert.equal(parsed.linkedStats[0].value, 4);           // +2, +2 more at paragon
  assert.equal(parsed.linkedStats[0].type, 'feat');
  assert.equal(parsed.linkedStats[0].ownerInternalId, 'id-cpg-feat-house-greatbow');
  assert.equal(parsed.linkedStats[0].ownerName, 'Weapon Proficiency (Greatbow)');
  const { payload } = await buildImportPayload(parsed);
  assert.equal((payload.customBonuses as unknown[]).length, 1);
});

test('the real corpus wrapper resolves to its official feat', needsFiles('tests/parity/files/kaeltor12.dnd4e'), () => {
  // kaeltor12 carries one UserEdit; nothing links to it today, so this pins
  // the read-through against the file's own bytes rather than a fragment.
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../parity/files');
  const xml = readFileSync(path.join(dir, 'kaeltor12.dnd4e'), 'utf8');
  assert.ok(xml.includes('internal-id="ID_USER_EDIT_5"'), 'the wrapper left the corpus');
  const probe = xml.replace(
    '<StatBlock>',
    `<StatBlock>
     <Stat value="3" ><alias name="Wrapper Probe" /><statadd Level="1" value="3" charelem="278" /></Stat>`)
    .replace(
      '<alias name="Reflex Defense" />',
      `<alias name="Reflex Defense" /><statadd type="Feat" Level="1" value="1" statlink="Wrapper Probe" charelem="278" />`);
  assert.deepEqual(parseDnd4eFile(probe).linkedStats, []);
});

// ── 6. Elements the file names but never ids ────────────────────────────

/** An older export that writes its Race name-only (no internal-id), with a
 *  defence contribution attributed to it. */
const NAME_ONLY_RACE = `<?xml version="1.0" encoding="UTF-8"?>
<D20Character game-system="D&amp;D4E">
 <CharacterSheet>
  <Details><name>No Ids</name><Level>16</Level></Details>
  <StatBlock>
   <Stat value="12" >
    <alias name="Reflex Defense" />
    <alias name="Reflex" />
    <statadd Level="1" value="10" charelem="8" />
    <statadd type="Racial" Level="1" value="1" statlink="Eladrin Reflexes" charelem="500" />
   </Stat>
   <Stat value="2" ><alias name="Eladrin Reflexes" /><statadd Level="1" value="2" charelem="500" /></Stat>
  </StatBlock>
  <RulesElementTally>
   <RulesElement name="1" type="Level" internal-id="ID_INTERNAL_LEVEL_1" charelem="8" />
   <RulesElement name="Eladrin" type="Race" charelem="500" />
  </RulesElementTally>
 </CharacterSheet>
</D20Character>`;

test('a Race matched by name counts as resolved, so its statlink is not carried', async () => {
  const parsed = parseDnd4eFile(NAME_ONLY_RACE);
  // The file gives the element no id at all, so the id test cannot answer.
  assert.equal(parsed.linkedStats.length, 1);
  assert.equal(parsed.linkedStats[0].ownerInternalId, '');
  assert.equal(parsed.linkedStats[0].ownerName, 'Eladrin');

  // Nothing resolves → nothing to re-derive from → carried, as before.
  assert.equal(((await buildImportPayload(parsed)).payload.customBonuses as unknown[]).length, 1);

  // The name matches an official race → the interpreter replays it, so the
  // contribution is its rules' job and must not ride along too.
  (globalThis as { fetch?: unknown }).fetch = async (url: string) => {
    const u = String(url);
    if (/\/api\/search\?q=Eladrin/.test(u)) {
      return { ok: true, json: async () => ({ items: [{ entry: { name: 'Eladrin', internalId: 'ID_FMP_RACE_3' } }] }) };
    }
    if (/\/api\/entries\/ID_FMP_RACE_3/.test(u)) {
      return { ok: true, json: async () => ({ entry: { id: 'u1', internalId: 'ID_FMP_RACE_3', name: 'Eladrin' } }) };
    }
    return { ok: false, status: 404 };
  };
  try {
    const { payload, report } = await buildImportPayload(parseDnd4eFile(NAME_ONLY_RACE));
    assert.equal(payload.raceInternalId, 'ID_FMP_RACE_3');
    assert.deepEqual(payload.customBonuses, []);
    assert.ok(report.warnings.some(w => w.includes('carried no id — matched by name')));
  } finally {
    (globalThis as { fetch?: unknown }).fetch = async () => ({ ok: false, status: 404 });
  }
});
