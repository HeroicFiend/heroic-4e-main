/**
 * .dnd4e import: a character wearing two rings arrives wearing two rings.
 *
 * (tracker jjIe4yyTe1rZL4Frjsds, 2026-10-04): an imported level-14
 * mage owned four rings and only the Ring 1 slot would take one. The
 * importer's slot claim knew one 'ring' slot — a file's second equipped
 * ring was imported as carried, and the builder's inventory Equip button
 * then kept landing it in Ring 1 over the one already worn (that half is
 * the Equipment step's own fix). AV: a character wears up to two rings.
 *
 * The fragment below is the file's shape, not the file's bytes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { parseDnd4eFile, buildImportPayload } from '../../packages/client/src/utils/importDnd4e.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

/** The equipment endpoint's row for a ring: what prod returns for
 *  "Ring of Retreat (paragon tier)" (itemSlot "Ring"), trimmed to the
 *  fields the importer reads. Every other resolve misses. */
const RINGS: Record<string, { id: string; internalId: string }> = {
  'Magician\'s Ring (paragon tier)': { id: '0f913ffd-ba50-4259-b7cc-efbc2633d9a1', internalId: 'ID_FMP_MAGIC_ITEM_3733' },
  'Ring of Retreat (paragon tier)': { id: 'acd0c51f-a028-4e98-b7f5-4fa20b43dda7', internalId: 'ID_FMP_MAGIC_ITEM_3751' },
  'Eladrin Ring of Passage (paragon tier)': { id: '97b699f1-0a9c-4ef5-b3f5-f27139c7b68b', internalId: 'ID_FMP_MAGIC_ITEM_4306' },
};
(globalThis as { fetch?: unknown }).fetch = async (input: unknown) => {
  const url = String(typeof input === 'string' ? input : (input as { url: string }).url);
  const m = url.match(/\/api\/builder\/equipment\?nameExact=([^&]+)/);
  const name = m ? decodeURIComponent(m[1]) : '';
  const ring = RINGS[name];
  if (!ring) return { ok: false, status: 404, json: async () => ({}) };
  return {
    ok: true, status: 200,
    json: async () => ({ items: [{ ...ring, category: 'item', name, magicItemType: 'Ring', itemSlot: 'Ring', goldCost: 21000 }], total: 1 }),
  };
};

function fragment(equipCounts: [number, number, number]): string {
  const [a, b, c] = equipCounts;
  return `<?xml version="1.0" encoding="UTF-8"?>
<D20Character game-system="D&amp;D4E">
 <CharacterSheet>
  <Details><name>Charlie</name><Level>14</Level></Details>
  <AbilityScores>
   <Strength score="8" /><Constitution score="12" /><Dexterity score="16" />
   <Intelligence score="18" /><Wisdom score="13" /><Charisma score="17" />
  </AbilityScores>
  <StatBlock></StatBlock>
  <RulesElementTally>
   <RulesElement name="1" type="Level" internal-id="ID_INTERNAL_LEVEL_1" charelem="8" />
  </RulesElementTally>
  <LootTally>
   <loot count="1" equip-count="${a}" >
    <RulesElement name="Magician's Ring (paragon tier)" type="Magic Item" internal-id="ID_FMP_MAGIC_ITEM_3733" charelem="100" />
   </loot>
   <loot count="1" equip-count="${b}" >
    <RulesElement name="Ring of Retreat (paragon tier)" type="Magic Item" internal-id="ID_FMP_MAGIC_ITEM_3751" charelem="101" />
   </loot>
   <loot count="1" equip-count="${c}" >
    <RulesElement name="Eladrin Ring of Passage (paragon tier)" type="Magic Item" internal-id="ID_FMP_MAGIC_ITEM_4306" charelem="102" />
   </loot>
  </LootTally>
 </CharacterSheet>
</D20Character>`;
}

type Row = { name: string; equippedSlot?: string };
const slotsOf = (rows: Row[]) => Object.fromEntries(rows.map(r => [r.name.replace(/ \(paragon tier\)$/, ''), r.equippedSlot ?? 'carried']));

test('two equipped rings land in Ring 1 and Ring 2; a third is carried', async () => {
  const { payload } = await buildImportPayload(parseDnd4eFile(fragment([1, 1, 1])));
  assert.deepEqual(slotsOf(payload.selectedEquipment as Row[]), {
    "Magician's Ring": 'ring',
    'Ring of Retreat': 'ring2',
    'Eladrin Ring of Passage': 'carried',
  });
});

test('a ring the file does not equip stays carried, and does not use up a ring slot', async () => {
  const { payload } = await buildImportPayload(parseDnd4eFile(fragment([0, 1, 1])));
  assert.deepEqual(slotsOf(payload.selectedEquipment as Row[]), {
    "Magician's Ring": 'carried',
    'Ring of Retreat': 'ring',
    'Eladrin Ring of Passage': 'ring2',
  });
});
