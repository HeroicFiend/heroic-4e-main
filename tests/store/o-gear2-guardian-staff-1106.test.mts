/**
 * 0.8.353 (O-GEAR2 — the O-WEAPONS leftover "the Guardian staff's bonus is baked at Start; swapping the staff keeps it").
 *
 * The real delve path, end to end: the builder store's rows → deriveCharacterSnapshot → the seat (buildHeroSetup, which
 * builds its cards through usePowerUsage) → the engine. 0.8.351's "verified end to end" fed the SHEET's workup (powerMath)
 * into the delve card; the delve's own card for Force Orb through a Guardian staff at 5th level is 2d8+Int (no Energized,
 * which usePowerUsage never adds and the builder keeps out of the stamped riders). So the bonus was not baked at all.
 * Now the seat lays it as a modifier on implement attacks THROUGH the staff (shared superiorImplement.ts), and the engine
 * applies it — and drops it when another implement is drawn mid-fight.
 *
 * Prod ids (search, Nov 6): Guardian staff 6bc11f74-14f0-421f-8420-6467a201412e (ID_FMP_SUPERIOR_IMPLEMENT_109),
 * Superior Implement Training (Guardian staff) aebaf55b-4df3-408d-a459-b50dff9a2312, Force Orb e8602cbb-…
 * (ID_FMP_POWER_465), Wizard ID_FMP_CLASS_9, Human ID_FMP_RACE_7.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;

const GUARDIAN = {
  id: '6bc11f74-14f0-421f-8420-6467a201412e', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_109', name: 'Guardian staff',
  weaponGroup: 'Staff', itemSlot: 'Off-hand', weaponProperties: 'Energized (force), Shielding', goldCost: 13, rawRules: [],
  equippedSlot: 'implement',
};

function wizard(feat: boolean) {
  return {
    version: 3, level: 5, classInternalId: 'ID_FMP_CLASS_9', raceInternalId: 'ID_FMP_RACE_7',
    baseAbilities: { Str: 10, Con: 12, Dex: 14, Int: 18, Wis: 10, Cha: 10 },
    resolvedChoices: { 'Race Ability Bonus:ID_FMP_RACE_7': 'Intelligence', 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Int', 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:1': 'Con' },
    trainedSkills: ['Arcana', 'History', 'Insight', 'Religion'],
    selectedFeats: feat ? [{ internalId: 'ID_INTERNAL_FEAT_SUPERIOR_IMPLEMENT_TRAINING_(GUARDIAN_STAFF)', id: 'aebaf55b-4df3-408d-a459-b50dff9a2312', name: 'Superior Implement Training (Guardian staff)' }] : [],
    selectedPowers: { 'Encounter:0': { id: 'e8602cbb-f9c5-426f-88ee-1389f4aff45a', internalId: 'ID_FMP_POWER_465', name: 'Force Orb' } },
    selectedEquipment: [GUARDIAN],
  };
}

async function seat(feat: boolean) {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(wizard(feat));
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 5)]);
  return buildHeroSetup({ name: 'Wiz', level: 5, className: 'Wizard', payload: derived.payload }, derived.stamp, details, { id: 'wiz', characterId: 'c1', uid: 'u1', name: 'Wiz' } as Any, sources);
}

test('the seat lays Energized (force) as a modifier gated on the Guardian staff in hand — only with the training feat', async () => {
  const built: Any = await seat(true);
  assert.equal(built.setup.implement?.name, 'Guardian staff');
  const orb = built.setup.powers.find((p: Any) => p.name === 'Force Orb');
  assert.ok(orb, built.setup.powers.map((p: Any) => p.name).join(', '));
  const energized = (built.setup.modifiers ?? []).find((m: Any) => /Energized force/.test(m.source));
  assert.ok(energized, JSON.stringify((built.setup.modifiers ?? []).map((m: Any) => m.source)));
  assert.equal(energized.value, 2);
  assert.deepEqual(energized.predicate, { kind: 'and', all: [{ kind: 'implement' }, { kind: 'implementName', any: ['Guardian staff'] }, { kind: 'keyword', any: ['force'] }] });
  const without: Any = await seat(false);
  assert.equal((without.setup.modifiers ?? []).some((m: Any) => /Energized/.test(m.source)), false, 'no training, no property');
});

test('the delve hit: Force Orb through the staff rolls the Energized +2 (a damage term of its own)', async () => {
  const built: Any = await seat(true);
  const { encounter, monster, runner, evs } = await import('../../packages/shared/tests/combat/harness.js');
  const orb = built.setup.powers.find((p: Any) => p.name === 'Force Orb');
  const r = runner(encounter({ combatants: [
    { ...built.setup, id: 'wiz', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, controller: 'host' } as Any,
    monster('orc', { pos: { x: 6, y: 2, elev: 0 }, level: 5, maxHp: 300, initiativeBonus: 0 }),
  ] }));
  r.start(); r.untilTurn('wiz');
  const dmg = (ev: Any[]) => evs(ev, 'DamageApplied').filter((d: Any) => d.targetId === 'orc')[0]?.amount ?? 0;
  const roll = (ev: Any[]) => evs(ev, 'RollMade').find((x: Any) => x.kind === 'damage');
  r.d20(19); r.die(8, 4, 4); r.die(8, 4, 4, 4, 4);
  const ev = r.do({ type: 'UsePower', actorId: 'wiz', powerId: orb.id, targetIds: ['orc'] } as Any);
  const base = dmg(ev);
  // The seat's own card is the usePowerUsage expression, which never carried the staff's property (the finding) …
  assert.equal(orb.hit[0].damage.dice, '2d8+5', 'Int 20: +5, no Energized in the card');
  // … and the engine adds it as a damage bonus of its own: 2d8 (8) + 5 + 2.
  const bonus = evs(ev, 'RollMade').find((x: Any) => x.kind === 'damageBonus');
  assert.deepEqual(bonus?.breakdown, [{ label: 'Guardian staff (Energized force)', value: 2, type: 'untyped' }]);
  assert.equal(base, 8 + 5 + 2);
  // The swap itself (to an orb and back) is walked in packages/shared/tests/combat/o-gear2-1106.test.ts with the same modifier.
});

// ── The ranged weapon card's range line on every sheet view (useSheetPowerCards — Classic, Dense, Responsive, print) ──

test('the sheet composable reads the main hand\'s printed range; Crossbow Savant makes the card read "Ranged weapon, range 20/40"', async () => {
  const { createPinia, setActivePinia } = await import('pinia');
  const { effectScope } = await import('vue');
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass('ID_FMP_CLASS_3');
  const CROSSBOW = { id: 'caec7d38-a79e-40ed-bb9b-ecdff81bb3ce', internalId: 'ID_FMP_WEAPON_38', name: 'Crossbow', weaponGroup: 'Crossbow', handsRequired: 'Two-Handed', weaponProperties: 'Load Minor', equippedSlot: 'mainHand' };
  store.setSelectedEquipment([CROSSBOW]);
  store.recompute();
  const { useSheetPowerCards } = await import('../../packages/client/src/composables/useSheetPowerCards.js');
  const { rangeLineWithFeatures } = await import('../../packages/client/src/utils/weaponRangeFlags.js');
  const scope = effectScope();
  const cards: Any = scope.run(() => useSheetPowerCards({ manualLoad: true }))!;
  try {
    // The page's entry details (what loadEntryDetails fetches for an equipped row): the crossbow's own Range field.
    cards.entryDetailMap.value = new Map([[CROSSBOW.id, { fields: { Range: '15/30', Group: 'Crossbow' }, description: '', sourceBook: null, enhancement: null, goldCost: 25, category: 'weapon' }]]);
    const held = cards.heldRangedWeapon();
    assert.deepEqual(held, { name: 'Crossbow', range: '15/30', groups: ['Crossbow'] });
    const SAVANT = { name: 'Crossbow Savant', text: 'You add 5 squares to the normal range of any crossbow you wield and 10 squares to the long range. Treat a hand crossbow as an off-hand weapon, and treat any crossbow that has the load minor property as having the load free property instead.' };
    assert.equal(rangeLineWithFeatures('Ranged weapon', held, [SAVANT]), 'Ranged weapon, range 20/40 (Crossbow Savant)');
    assert.equal(rangeLineWithFeatures('Ranged weapon', held, []), 'Ranged weapon', 'nothing changes the range: the card as printed');
  } finally { scope.stop(); }
});
