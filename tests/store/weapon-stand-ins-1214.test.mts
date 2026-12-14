/**
 * 0.8.369 (zscinBIK — a user's rogue with Versatile Duelist, a broadsword in hand and a dagger carried: the powers
 * "flag an equipment error with the broadsword equipped and calculate attack and damage using the character's dagger
 * instead"). Through the real store, the builder's power math (usePowerMath) and the sheet's power cards:
 *  1. the feat's proficiency reaches the sheet: the broadsword is worked out with its +2 (the feat grants "One-Handed
 *     Military Heavy Blade", which grants Weapon Proficiency (Broadsword));
 *  2. Riposte Strike ("You must be wielding a light blade") is worked out with the broadsword in hand, through the feat —
 *     not the carried dagger — and its card shows no equipment warning;
 *  3. without the feat (what the user's rogue got before): the carried dagger, and the warning.
 * The feat's bundle, its printed text and the two weapons' cards are served here (the production rows of Dec 14, trimmed
 * to what is read), so the golden corpus is not touched.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/weapon-stand-ins-1214.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const ROGUE = 'ID_FMP_CLASS_6';
const VD_ID = 'ID_FMP_FEAT_2078';
const VD_SENTENCE = 'If a rogue power requires you to wield a light blade, you can use that power with a one-handed heavy blade and can also deal your Sneak Attack damage while using a one-handed heavy blade with that power.';
const VD_BUNDLE = [
  { internalId: VD_ID, name: 'Versatile Duelist', elementType: 'Feat', rules: [
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_ONE-HANDED_MILITARY_HEAVY_BLADE', type: 'Proficiency' } },
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_INTERNAL_VERSATILE_DUELIST', type: 'Internal' } },
  ] },
  { internalId: 'ID_INTERNAL_INTERNAL_VERSATILE_DUELIST', name: 'Versatile Duelist', elementType: 'Internal', rules: [] },
  { internalId: 'ID_INTERNAL_PROFICIENCY_ONE-HANDED_MILITARY_HEAVY_BLADE', name: 'One-Handed Military Heavy Blade', elementType: 'Proficiency', rules: [
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(SCIMITAR)', type: 'Proficiency' } },
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(LONGSWORD)', type: 'Proficiency' } },
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(BROADSWORD)', type: 'Proficiency' } },
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(KHOPESH)', type: 'Proficiency' } },
  ] },
  ...['Broadsword', 'Khopesh', 'Longsword', 'Scimitar'].map(w => ({ internalId: `ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(${w.toUpperCase()})`, name: `Weapon Proficiency (${w})`, elementType: 'Proficiency', rules: [] })),
];
const CARDS: Record<string, Record<string, string>> = {
  'b9d2c6a0-1111-4c1e-9d2e-000000000049': { Group: 'Heavy Blade', Damage: '1d10', Properties: 'Versatile', 'Hands Required': 'One-Handed', 'Weapon Category': 'Military Melee', 'Proficiency Bonus': '2' },
  'b9d2c6a0-2222-4c1e-9d2e-000000000003': { Group: 'Light Blade', Damage: '1d4', Properties: 'Light Thrown, Off-hand', Range: '5/10', 'Hands Required': 'One-Handed', 'Weapon Category': 'Simple Melee', 'Proficiency Bonus': '3' },
};
const BROADSWORD = { id: 'b9d2c6a0-1111-4c1e-9d2e-000000000049', internalId: 'ID_FMP_WEAPON_49', name: 'Broadsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed', weaponCategory: 'Military Melee' };
const DAGGER = { id: 'b9d2c6a0-2222-4c1e-9d2e-000000000003', internalId: 'ID_FMP_WEAPON_3', name: 'Dagger', weaponGroup: 'Light Blade', handsRequired: 'One-Handed', weaponCategory: 'Simple Melee' };
const RIPOSTE_FIELDS = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon',
  Class: ROGUE, Display: 'Rogue Attack 1', Target: 'One creature', Attack: 'Dexterity vs. AC',
  Hit: '1[W] + Dexterity modifier damage.', Requirement: 'You must be wielding a light blade.',
};
const RIPOSTE_SHEET = { id: 'riposte', name: 'Riposte Strike', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon',
  keywords: ['Martial', 'Weapon'], displayText: 'Rogue Attack 1', className: 'Rogue', powerClass: 'Rogue' };

// The harness replays the golden corpus; the feat and the two weapon cards (asked for by the rows' ids) are answered here
// first.
const harnessFetch = globalThis.fetch;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (input: Any, init?: Any) => {
  const u = new URL(typeof input === 'string' ? input : input.url, 'https://heroic4e.com');
  if (u.pathname === `/api/interpreter/entry-bundle/${VD_ID}`) return json({ entries: VD_BUNDLE, count: VD_BUNDLE.length });
  if (u.pathname === '/api/interpreter/entry-bundles') {
    const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
    if (ids.includes(VD_ID)) {
      const rest = ids.filter(id => id !== VD_ID);
      const inner: Any = rest.length ? await (await harnessFetch(input, { ...init, body: JSON.stringify({ ids: rest }) })).json() : { entries: [] };
      const entries = [...(inner.entries ?? []), ...VD_BUNDLE];
      return json({ entries, count: entries.length });
    }
  }
  const card = /^\/api\/entries\/([^/]+)$/.exec(u.pathname);
  if (card && CARDS[card[1]]) return json({ entry: { internalId: card[1], fields: CARDS[card[1]] } });
  if (u.pathname === '/api/builder/entry-details' && (init?.method ?? 'GET').toUpperCase() === 'POST') {
    const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
    return json({ entries: ids.filter(id => id === VD_ID).map(id => ({ id, internalId: id, name: 'Versatile Duelist', category: 'feat', description: `You gain proficiency with all one-handed, military heavy blades. ${VD_SENTENCE}` })) });
  }
  return harnessFetch(input, init);
}) as typeof fetch;

const realWarn = console.warn;
console.warn = (...args: unknown[]) => { const s = args.map(String).join(' '); if (!s.includes('Failed to fetch item sets') && !s.includes('onMounted is called')) realWarn(...args); };

const tick = () => new Promise(r => setTimeout(r, 50));

async function setup(withFeat: boolean): Promise<{ store: Any; pm: Any; cards: Any; stop: () => void }> {
  setActivePinia(createPinia());
  localStorage.clear();
  const { clearFeatureTextCache } = await import('../../packages/client/src/utils/weaponStandInsLoad.js');
  clearFeatureTextCache();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(ROGUE);
  if (withFeat) await store.setSelectedFeats([{ id: 'f-vd', internalId: VD_ID, name: 'Versatile Duelist' }]);
  store.setSelectedEquipment([structuredClone(BROADSWORD), structuredClone(DAGGER)]);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const { useSheetPowerCards } = await import('../../packages/client/src/composables/useSheetPowerCards.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  const cards: Any = scope.run(() => useSheetPowerCards());
  for (let i = 0; i < 100 && !(pm.weapon.value?.damageDice && pm.carriedWeapons.value.length && cards.powerMath.weapon.value?.damageDice && cards.powerMath.carriedWeapons.value.length
    && (!withFeat || (pm.weaponStandIns.value.length && cards.powerMath.weaponStandIns.value.length))); i++) await tick();
  cards.powerDetailMap.value = new Map([['riposte', { fields: RIPOSTE_FIELDS, keywords: ['Martial', 'Weapon'] }]]);
  return { store, pm, cards, stop: () => scope.stop() };
}
const req = { keywords: ['Martial', 'Weapon'], attackType: 'Melee weapon', requirement: RIPOSTE_FIELDS.Requirement, className: 'Rogue', display: 'Rogue Attack 1' };

test('with Versatile Duelist: proficient with the broadsword, and the rogue power is worked out with it — no warning', async () => {
  const { store, pm, cards, stop } = await setup(true);
  try {
    assert.ok((store.proficiencies as string[]).some(p => /Weapon Proficiency \(Broadsword\)/i.test(p)), JSON.stringify(store.proficiencies));
    assert.equal(pm.weapon.value.baseName ?? pm.weapon.value.name, 'Broadsword');
    assert.equal(pm.weapon.value.proficiencyBonus, 2);
    assert.equal(pm.weapon.value.proficient, true);
    assert.deepEqual(pm.weaponStandIns.value.map((s: Any) => s.source), ['Versatile Duelist']);
    const pick = pm.requiredWeaponFor(req);
    assert.ok(pick && 'held' in pick, JSON.stringify(pick));
    assert.equal(pick.via, 'Versatile Duelist');
    const card = cards.buildPowerCard(RIPOSTE_SHEET);
    assert.equal(card.requirementUnmet, false, 'no equipment warning');
    const line = card.extraLines.find((l: Any) => l.key === 'required-weapon');
    assert.match(line?.text ?? '', /Broadsword in hand, which meets the Requirement through Versatile Duelist/);
  } finally { stop(); }
});

test('without the feat (what the user\'s rogue got): the carried dagger, and the equipment warning', async () => {
  const { pm, cards, stop } = await setup(false);
  try {
    assert.equal(pm.weapon.value.proficient, false, 'a rogue is not proficient with a broadsword on its own');
    const pick = pm.requiredWeaponFor(req);
    assert.ok(pick && 'ctx' in pick, JSON.stringify(pick));
    assert.equal(pick.carried, true);
    assert.equal(pick.ctx.baseName ?? pick.ctx.name, 'Dagger');
    const card = cards.buildPowerCard(RIPOSTE_SHEET);
    assert.equal(card.requirementUnmet, true);
  } finally { stop(); }
});
