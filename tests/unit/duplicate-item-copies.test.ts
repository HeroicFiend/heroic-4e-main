/**
 * A second copy of the same item reaches the delve with its card.
 *
 * Duplicate equipped copies carry an instance-suffixed store id
 * ("<entry-uuid>#2") so twin weapons can coexist, and a compound magic item
 * composed onto a base the character already owns as a plain copy gets one
 * too. `loadHeroSources` sent those raw ids to `/api/builder/entry-details`,
 * whose id filter only admits a bare uuid or `ID_` — so the suffixed id was
 * never even REQUESTED. The copy arrived with `fields: {}` and a "no
 * compendium card found — its property and power are not in this Start"
 * warning while its twin, holding the unsuffixed id, was fine: an off-hand
 * short sword with no properties, no item power and no enhancement text.
 *
 * The catalogue id does the lookup now; the row keeps its own suffixed
 * identity, which is what the equip slots and the implement pick key on.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { loadHeroSources } from '../../packages/client/src/proving/heroSetup.ts';

const SHORTSWORD = '11111111-1111-4111-8111-111111111111';
const LONGSWORD = '22222222-2222-4222-8222-222222222222';
const AEGIS = '33333333-3333-4333-8333-333333333333';

const CARDS: Record<string, Record<string, unknown>> = {
  [SHORTSWORD]: {
    id: SHORTSWORD, internalId: 'ID_FMP_WEAPON_24', name: 'Short sword +1', category: 'item', level: 2,
    fields: { Group: 'Light Blade', Damage: '1d6', Properties: 'Off-Hand', Enhancement: '+1 attack rolls and damage rolls', 'Proficiency Bonus': '3' },
    description: '', keywords: [], enhancement: 1,
  },
  [LONGSWORD]: {
    id: LONGSWORD, internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', category: 'weapon', level: null,
    fields: { Group: 'Heavy Blade', Damage: '1d8', Properties: 'Versatile', 'Proficiency Bonus': '3', 'Hands Required': 'One-Handed' },
    description: '', keywords: [], enhancement: null,
  },
  [AEGIS]: {
    id: AEGIS, internalId: 'ID_FMP_MAGIC_ITEM_AEGIS', name: 'Aegis Blade +3', category: 'item', level: 13,
    fields: { Weapon: 'Heavy Blade', Enhancement: '+3 attack rolls and damage rolls', Critical: '+3d6 damage', Property: 'Your aegis of assault teleport is a free action.' },
    description: '', keywords: [], enhancement: 3,
  },
};

/** The entry-details route, offline. Records what was asked for. */
function transport() {
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init: { body?: string } = {}) => {
    const u = String(url);
    const ids: string[] = JSON.parse(init.body ?? '{}').ids ?? [];
    if (u.endsWith('/api/builder/entry-details')) {
      asked.push(...ids);
      return new Response(JSON.stringify({ entries: ids.flatMap(id => (CARDS[id] ? [CARDS[id]] : [])) }));
    }
    if (u.endsWith('/api/builder/resolve-ids')) return new Response(JSON.stringify({ entries: [] }));
    return new Response(JSON.stringify({ entries: [] }));
  }) as typeof fetch;
  return { asked, restore: () => { globalThis.fetch = original; } };
}

async function sources(selectedEquipment: Array<Record<string, unknown>>) {
  const t = transport();
  try {
    return { out: await loadHeroSources({ version: 3, level: 12, selectedEquipment }, 12), asked: t.asked };
  } finally { t.restore(); }
}

describe('a duplicate equipped copy keeps its compendium card', () => {
  it('two identical +1 short swords both carry their properties into the seat', async () => {
    const { out, asked } = await sources([
      { id: SHORTSWORD, name: 'Short sword +1', equippedSlot: 'mainHand', enhancement: 1 },
      { id: `${SHORTSWORD}#2`, name: 'Short sword +1', equippedSlot: 'offHand', enhancement: 1 },
    ]);
    assert.equal(out.items.length, 2, 'both copies are seated');
    for (const it of out.items) {
      assert.equal(it.fields.Group, 'Light Blade', `${it.id} lost its card`);
      assert.equal(it.fields.Properties, 'Off-Hand');
      assert.match(it.fields.Enhancement, /\+1/);
      assert.equal(it.level, 2, 'and its level');
    }
    // Row identity is untouched: the off-hand copy is still a distinct row.
    assert.deepEqual(out.items.map(i => i.id), [SHORTSWORD, `${SHORTSWORD}#2`]);
    assert.deepEqual(out.items.map(i => i.slot), ['mainHand', 'offHand']);
    assert.equal((out.warnings ?? []).some(w => /no compendium card found/.test(w)), false,
      `saw ${JSON.stringify(out.warnings)}`);
    // The suffix never reaches the route — its id filter would drop it.
    assert.equal(asked.some(id => id.includes('#')), false, `asked ${JSON.stringify(asked)}`);
  });

  it('a compound composed onto an already-owned base resolves both cards', async () => {
    const { out } = await sources([
      { id: LONGSWORD, name: 'Longsword', equippedSlot: 'offHand' },
      {
        id: `${LONGSWORD}#2`, name: 'Longsword', equippedSlot: 'mainHand',
        enchantment: { id: `${AEGIS}#2`, internalId: 'ID_FMP_MAGIC_ITEM_AEGIS', name: 'Aegis Blade +3', enhancement: 3 },
      },
    ]);
    const composed = out.items.find(i => i.id === `${LONGSWORD}#2`);
    assert.ok(composed, 'the composed copy is seated');
    assert.equal(composed.fields.Group, 'Heavy Blade', 'the base card resolved');
    assert.equal(composed.enchantment?.name, 'Aegis Blade +3');
    assert.match(composed.enchantment?.fields.Property ?? '', /aegis of assault/,
      'the enchantment card resolved through its suffixed id too');
    assert.equal(composed.enchantment?.fields.Critical, '+3d6 damage');
    assert.equal((out.warnings ?? []).some(w => /no compendium card found/.test(w)), false,
      `saw ${JSON.stringify(out.warnings)}`);
  });

  it('an id the compendium really does not know is still warned about', async () => {
    const { out } = await sources([
      { id: '44444444-4444-4444-8444-444444444444#3', name: 'Ghost Blade', equippedSlot: 'mainHand' },
    ]);
    assert.ok((out.warnings ?? []).some(w => /Ghost Blade: no compendium card found/.test(w)),
      `an unknown row must still say so; saw ${JSON.stringify(out.warnings)}`);
  });
});
