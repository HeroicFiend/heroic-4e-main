/**
 * 0.8.330 — (tracker rJqIsB7grMtwmtbq7qkT, L15 adventurer): "Although my character has
 * the Oceanstrider Boots equipped, his speed has not increased by 1."
 *
 * Traced: the seat's speed is the derived stamp's (heroSetup.ts `stamp.speed`), and the stamp's — the SHEET's — was 6
 * with the boots on. The boots' rule node `Speed, item, +1` was filtered out of the equipped-item evaluation (only the
 * armor's speed penalty was meant), and the Property's parsed twin ("Gain a +1 item bonus to speed.") defaults OFF
 * because the item already carries a coded rule for the stat. Neither channel counted it.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
const HUMAN = 'ID_FMP_RACE_7';

// Copied from /api/interpreter/equipment-details (2026-10-02), Property shortened to its first sentence.
const BOOTS = {
  id: '18bdc8e7-41d1-405b-814a-8b31c6498a85', internalId: 'ID_FMP_MAGIC_ITEM_3341', name: 'Oceanstrider Boots (paragon tier)',
  category: 'item', magicItemType: 'Feet Slot Item', itemSlot: 'Feet', level: 14, weaponGroup: null, weaponProperties: null,
  handsRequired: null, weaponCategory: null, proficiencyBonus: null, armorType: null, armorCategory: null, armorWorn: null,
  armorBonus: null, shieldBonus: null, checkPenalty: null, speedPenalty: null, enhancement: null, implementGroup: null,
  implementEquiv: null, implementFor: null, goldCost: 21000, property: 'Gain a +1 item bonus to speed.', alternateSlot: null,
  rawRules: [{ tag: 'statadd', attrs: { name: 'Speed', type: 'item', value: '+1' } }],
  isDoubleWeapon: false, doubleSecondary: null,
};
// A situational speed rule (the shape Riding Boots, Quicksilver Armor and Tigerclaw Gauntlets carry): a reminder.
const SITUATIONAL = {
  ...BOOTS, id: 'probe-situational-boots', internalId: 'PROBE_SITUATIONAL_BOOTS', name: 'Probe Situational Boots',
  property: 'Gain a +1 item bonus to speed when charging.',
  rawRules: [{ tag: 'statadd', attrs: { name: 'Speed', type: 'item', value: '+1', condition: 'when charging' } }],
};
const DETAILS = new Map<string, Any>([[BOOTS.id, BOOTS], [SITUATIONAL.id, SITUATIONAL]]);

function serveDetails() {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    const path = new URL(url, 'https://heroic4e.com').pathname;
    if (path === '/api/interpreter/equipment-details') {
      const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
      return new Response(JSON.stringify({ items: ids.map(id => DETAILS.get(id)).filter(Boolean) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (path === '/api/interpreter/item-sets') {
      return new Response(JSON.stringify({ membership: {}, sets: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return inner(input, init);
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = inner; } };
}

const human = (rows: Any[]) => ({
  version: 3, level: 15, classInternalId: FIGHTER, raceInternalId: HUMAN,
  baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 10 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: rows,
});
const worn = (d: Any) => ({ id: d.id, internalId: d.internalId, name: d.name, equippedSlot: 'feet', acquiredFree: true });

test('Oceanstrider Boots: the derived sheet counts the +1 item bonus to speed, and the delve seat carries it', async () => {
  const net = serveDetails();
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const { buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
    const bare: Any = await deriveCharacterSnapshot(human([]));
    const shod: Any = await deriveCharacterSnapshot(human([worn(BOOTS)]));
    assert.equal(shod.status, 'resolved', JSON.stringify(shod.reasons));
    assert.equal(bare.stamp.speed, 6, 'a human walks 6');
    assert.equal(shod.stamp.speed, 7, 'the boots add their +1 item bonus (was 6)');
    // The Property's parsed twin stays OFF (the rule node is the one that counts), so nothing is counted twice.
    const fx = (shod.payload.selectedEquipment as Any[])[0].propertyEffects as Any[];
    assert.equal(fx.find(e => e.stat === 'Speed')?.enabled, false);
    const seat = { id: 'tok-xix', characterId: 'c1', ownerUid: 'u1', pos: { x: 1, y: 1, elev: 0 }, controller: 'host' as const };
    const built = buildHeroSetup({ name: 'Xix', level: 15, className: 'Fighter', payload: shod.payload }, shod.stamp, new Map(), seat);
    assert.equal(built.setup.speed, 7, 'the seated hero walks 7');
  } finally { net.restore(); }
});

test('a situational item speed rule ("when charging") stays a reminder — the sheet speed does not move', async () => {
  const net = serveDetails();
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const shod: Any = await deriveCharacterSnapshot(human([worn(SITUATIONAL)]));
    assert.equal(shod.status, 'resolved', JSON.stringify(shod.reasons));
    assert.equal(shod.stamp.speed, 6);
  } finally { net.restore(); }
});
