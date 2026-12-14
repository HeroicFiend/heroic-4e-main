/**
 * 0.8.362 (7FwMjqsL — lane G's leftover: "the delve engine and the table quick math ignore the switch"): the reporter's
 * dagger carries Frost Weapon +1 ("All damage dealt by this weapon is cold damage") and a Siberys Shard of Merciless
 * Cold (+1 damage with cold attacks made with it). Lane G's Gear-step switch (`damageTypeSwitch` on the saved row) now
 * reaches the table's quick math (usePowerUsage) and the delve seat, on the road a sheet card's keywords already take to
 * the engine (VttPower → PcPowerInput):
 *  1. the save → the delve's own derivation keeps the switch on the row;
 *  2. the table's card for a weapon power is cold (keywords, Hit line) and its damage counts the shard's +1;
 *  3. the seated card deals cold damage — a monster's cold vulnerability meets it — and the shard's +1 is in the roll
 *     (baked or restored, once);
 *  4. switched off, nothing changes: untyped damage, no shard.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/damage-type-switch-seat-1129.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
const DAGGER = {
  id: '2d36cdee-d99c-4e20-8562-a5787efcb7e9', internalId: 'ID_FMP_WEAPON_3', name: 'Dagger', equippedSlot: 'mainHand',
  weaponGroup: 'Light Blade', handsRequired: 'One-Handed', weaponCategory: 'Simple Melee',
  enchantment: { id: '3f600593-c53d-493c-8562-b5f90c3a858e', internalId: 'ID_FMP_MAGIC_ITEM_693', name: 'Frost Weapon +1', enhancement: 1 },
  augment: {
    id: '41a9fa08-2a76-4e08-aef0-217454428c09', internalId: 'ID_FMP_MAGIC_ITEM_5329', name: 'Siberys Shard of Merciless Cold (heroic tier)',
    rawRules: [{ tag: 'statadd', attrs: { name: 'cold:damage(Siberys Shard of Merciless Cold (heroic tier))', value: '+1' } }],
  },
};
const realWarn = console.warn;
console.warn = (...args: unknown[]) => { if (!args.map(String).join(' ').includes('Failed to fetch item sets')) realWarn(...args); };

async function seated(switchOn: boolean): Promise<{ derived: Any; built: Any; mba: Any; card: Any }> {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(FIGHTER);
  store.setSelectedEquipment([structuredClone(DAGGER)]);
  store.recompute();
  if (switchOn) store.setDamageTypeSwitch(DAGGER.id, { type: 'cold' });
  const payload = JSON.parse(JSON.stringify(store.serializePayload()));
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(payload);
  assert.equal(derived.status, 'resolved', JSON.stringify({ ...derived, payload: undefined }).slice(0, 600));
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 1)]);
  const built: Any = buildHeroSetup({ name: 'Exo', level: 1, className: 'Fighter', payload: derived.payload }, derived.stamp, details,
    { id: 'seat-1', characterId: 'c1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' } as Any, sources);
  const mba = built.setup.powers.find((p: Any) => /^melee basic attack$/i.test(p.name));
  assert.ok(mba, built.setup.powers.map((p: Any) => p.name).join(', '));
  // The table's card: the same quick math over the same derived save.
  const { ref } = await import('vue');
  const { usePowerUsage } = await import('../../packages/client/src/composables/usePowerUsage.js');
  const u = usePowerUsage(ref(derived.payload), ref(details) as Any, ref(derived.stamp.abilities), ref(derived.stamp.grantedPowers),
    ref({ attackRiders: derived.stamp.attackRiders, proficiencies: derived.stamp.proficiencies }) as Any);
  const card = u.powers.value.find((p: Any) => /^melee basic attack$/i.test(p.name));
  return { derived, built, mba, card };
}

const hitDamage = (def: Any) => (def.hit ?? []).find((e: Any) => e.kind === 'damage')?.damage;
const shardMods = (built: Any, def: Any) => (built.setup.modifiers ?? []).filter((m: Any) => /Siberys/i.test(m.source ?? '') && m.applies === 'damage'
  && (!m.predicate || JSON.stringify(m.predicate).includes('cold') || JSON.stringify(m.predicate).includes(def.name.toLowerCase())));

test('switched to cold: the table card and the seated card deal cold damage, and the shard pays once', async () => {
  const { derived, built, mba, card } = await seated(true);
  const row = derived.payload.selectedEquipment.find((e: Any) => e.id === DAGGER.id);
  assert.deepEqual(row?.damageTypeSwitch, { type: 'cold' }, 'the delve\'s derivation keeps the switch on the row');
  // The table.
  assert.ok(card.keywords.includes('Cold'), JSON.stringify(card.keywords));
  assert.match(card.hitLine, /cold damage/);
  assert.equal(card.damageTypeSwitched, 'cold');
  const shardBaked = (card.bakedDamageRiders ?? []).find((r: Any) => /Siberys/.test(r.source));
  assert.ok(shardBaked, `baked: ${JSON.stringify(card.bakedDamageRiders)} riders: ${JSON.stringify(derived.stamp.attackRiders)}`);
  // The seat: cold damage, the shard once (restored at runtime and taken back out of the base, or baked).
  assert.deepEqual(hitDamage(mba)?.type, ['cold'], JSON.stringify(mba.hit));
  assert.ok(mba.keywords.some((k: string) => k.toLowerCase() === 'cold'));
  // The shard is taken out of the engine's base (it is restored as a runtime modifier keyed on cold), so the base die
  // is the unswitched card's; the cold keyword the card now carries is what lets the modifier apply (the roll below).
  const off = await seated(false);
  assert.equal(hitDamage(mba)?.dice, hitDamage(off.mba)?.dice);
  const shard = shardMods(built, mba);
  assert.equal(shard.length, 1, JSON.stringify(built.setup.modifiers));
  assert.match(JSON.stringify(shard[0].predicate), /"cold"/);
});

test('switched off: untyped, and the shard adds nothing', async () => {
  const { mba, card } = await seated(false);
  assert.ok(!card.keywords.includes('Cold'));
  assert.equal(card.damageTypeSwitched, undefined);
  assert.equal((card.bakedDamageRiders ?? []).find((r: Any) => /Siberys/.test(r.source)), undefined);
  assert.deepEqual(hitDamage(mba)?.type ?? [], []);
});

test('a monster vulnerable to cold takes the extra from the switched card, not from the unswitched one', async () => {
  const { encounter, monster, runner, ev } = await import('../../packages/shared/tests/combat/harness.ts');
  const hitOrc = async (switchOn: boolean) => {
    const { built, mba } = await seated(switchOn);
    const hero = { ...built.setup, pos: { x: 2, y: 2, elev: 0 } };
    const r = runner(encounter({ combatants: [hero, monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: -20,
      passives: { auras: [], resist: [], vulnerable: [{ type: 'cold', value: 5 }], immune: [], traits: [], triggers: [], features: [] } as Any })] }));
    r.start();
    r.untilTurn(hero.id);
    r.d20(19).die(4, 3);
    const events = r.do({ type: 'Attack', actorId: hero.id, powerId: mba.id, targetIds: ['orc'] });
    return ev(events, 'DamageApplied');
  };
  const cold = await hitOrc(true);
  const plain = await hitOrc(false);
  assert.equal(cold.intake.vulnerable, 5, JSON.stringify(cold));
  assert.equal(plain.intake.vulnerable, 0, JSON.stringify(plain));
  // 3 on the die + 1 (Frost Weapon +1) — and switched: + 1 (the shard, cold only) + 5 (vulnerable 5 cold).
  assert.equal(plain.amount, 4, JSON.stringify(plain));
  assert.equal(cold.amount, 10, JSON.stringify(cold));
});
