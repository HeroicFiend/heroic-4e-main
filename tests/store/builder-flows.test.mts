/**
 * Headless builder-store flow tests — the GLUE layer between user actions
 * and engine math, where 2026-07-29's leak class lived (slot routing,
 * level gating, implement selection). Runs the REAL pinia store + real
 * composables against golden-corpus interpreter data and recorded HTTP
 * fixtures (tests/store-harness/shim.mjs provides the browser runtime).
 *
 * Run: npm run test:store
 * Record new fixtures: RECORD_HTTP=1 npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const WIZARD = 'ID_FMP_CLASS_9';
const ARTIFICER = 'ID_FMP_CLASS_125';
const WINGED_HORDE_UUID = 'b63ac8aa-9381-4e94-8529-d5a1e8688947';
const MINDWARP = {
  id: 'd445a160-a635-402a-ae97-80ab21174fbb',
  internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_110',
  name: 'Mindwarp staff',
  weaponGroup: 'Staff',
  weaponProperties: 'Distant, Energized (psychic)',
  goldCost: 16,
};

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  return store;
}

const tick = () => new Promise(r => setTimeout(r, 50));

/** Poll until fn() is truthy (context resolution fetches are async). */
async function eventually<T>(fn: () => T, timeoutMs = 5000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return fn();
    await tick();
  }
}

test('FREEBEE grants: Artificer class delivers its four starting rituals + ritual book', async () => {
  const store = await freshStore();
  await store.setClass(ARTIFICER);
  store.recompute();
  const granted = [...store.grantedIds];
  for (const id of ['ID_FMP_RITUAL_1', 'ID_FMP_RITUAL_7', 'ID_FMP_RITUAL_9', 'ID_FMP_RITUAL_51', 'ID_FMP_GEAR_31']) {
    assert.ok(granted.includes(id), `expected FREEBEE grant ${id} in grantedIds`);
  }
});

test('ASI level gate: the +1 applies at the grant level, drops below it, returns above it', async () => {
  const store = await freshStore();
  await store.setClass(WIZARD);
  store.setLevel(4);
  const key = 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4';
  const intAt = () => store.totalAbilities?.Int ?? store.context.abilities?.Int;

  store.recompute();
  const base = intAt();
  await store.resolveChoice(key, 'Int');
  store.recompute();
  assert.equal(intAt(), base + 1, 'choice at level 4 applies +1 Int');

  store.setLevel(3);
  store.recompute();
  assert.equal(intAt(), base, 'dropping below the grant level removes the +1');
  assert.equal(store.resolvedChoices[key], 'Int', 'the stored choice survives the level drop');

  store.setLevel(8);
  store.recompute();
  assert.equal(intAt(), base + 1, 'raising the level back re-applies the +1');
});

test('payload migration: pre-v0.6.129 hybrid saves heal to the synthetic Hybrid class on load', async () => {
  const store = await freshStore();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1,
    classInternalId: 'ID_FMP_HYBRID_CLASS_441',
    baseAbilities: { Str: 10, Con: 10, Dex: 10, Int: 16, Wis: 10, Cha: 10 },
    resolvedChoices: {}, selectedPowers: {}, selectedFeats: [],
    selectedEquipment: [], acquiredRituals: [], trainedSkills: [],
  }, 'Heal Test');
  assert.ok(ok, 'restore succeeds');
  assert.equal(store.classInternalId, 'ID_INTERNAL_CLASS_HYBRID', 'class healed to the synthetic Hybrid');
  assert.equal(
    store.resolvedChoices['Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0'],
    'ID_FMP_HYBRID_CLASS_441',
    'the stored half became the first hybrid choice',
  );
});

test('implement selection: Mindwarp staff feeds Energized (psychic) from ANY wielded slot', async () => {
  const store = await freshStore();
  await store.setClass(WIZARD);
  store.recompute();

  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const powerMath = usePowerMath();

  const entryRes = await fetch(`/api/entries/${WINGED_HORDE_UUID}`);
  const wingedHorde = (await entryRes.json()).entry;
  const workup = () => powerMath.workupFor({
    id: wingedHorde.id, name: wingedHorde.name,
    keywords: wingedHorde.keywords,
    attackType: wingedHorde.fields['Attack Type'],
    fields: wingedHorde.fields,
  });

  const damageEventually = () => eventually(() => {
    const expr = workup().damage?.expression;
    return expr === '1d6+2' ? expr : null;
  }).then(v => v ?? workup().damage?.expression);

  // In the implement slot — the happy path.
  store.setSelectedEquipment([{ ...MINDWARP, equippedSlot: 'implement' }]);
  store.recompute();
  assert.equal(await damageEventually(), '1d6+2', 'implement slot: Energized +2 applies');

  // Off hand (the dual-implement redirect put it here for a user) with a plain
  // orb holding the implement slot — the superior implement must still win.
  store.setSelectedEquipment([
    { id: 'orb-1', internalId: 'ID_FMP_GEAR_60', name: 'Orb Implement', implementGroup: 'Orb', equippedSlot: 'implement' },
    { ...MINDWARP, equippedSlot: 'offHand' },
  ]);
  store.recompute();
  assert.equal(await damageEventually(), '1d6+2', 'off hand next to a plain orb: superior implement wins');

  // Main hand (the equip-from-inventory route before v0.6.135).
  store.setSelectedEquipment([{ ...MINDWARP, equippedSlot: 'mainHand' }]);
  store.recompute();
  assert.equal(await damageEventually(), '1d6+2', 'main hand: Energized +2 still applies');
});

// ── Advertise-ready flow matrix (2026-08-04): the class archetypes users
// actually build, verified structurally so a slot-schedule or defense
// regression in ANY of them fails loudly. ──

const SLAYER = 'ID_FMP_CLASS_716';
const PSION_CLASS = 'ID_FMP_CLASS_437';
const FIGHTER = 'ID_FMP_CLASS_3';

test('essentials (Slayer L5): no Daily attack slots — static schedules must stay dead', async () => {
  const store = await freshStore();
  await store.setClass(SLAYER);
  store.level = 5;
  store.recompute();
  const slots = await eventually(() => store.powerSlots.length > 0 ? store.powerSlots : null) ?? [];
  // RAW: an L5 Slayer picks exactly ONE power — the level-2 utility.
  // Attack powers are granted stances/basics, never slot picks; the old
  // static schedules wrongly gave Slayer daily slots (v0.6.05x fix).
  assert.equal(slots.length, 1, `Slayer L5 = exactly the L2 utility slot (got ${slots.length}: ${slots.map((s: { usage: string }) => s.usage).join(',')})`);
  assert.ok(/utility/i.test(slots[0].usage), `the one slot is a Utility (got ${slots[0].usage})`);
});

test('psionic (Psion L3): augmentation replaces encounter attacks with extra at-wills', async () => {
  const store = await freshStore();
  await store.setClass(PSION_CLASS);
  store.level = 3;
  store.recompute();
  const slots = await eventually(() => store.powerSlots.length > 0 ? store.powerSlots : null) ?? [];
  const encounterAttacks = slots.filter((s: { usage: string }) => /^encounter/i.test(s.usage));
  const atWills = slots.filter((s: { usage: string }) => /at-?will/i.test(s.usage));
  assert.equal(encounterAttacks.length, 0,
    `Psion must have no Encounter attack slots (power points instead), got ${encounterAttacks.length}`);
  assert.ok(atWills.length >= 3,
    `Psion L3 should have ≥3 At-Will slots (2 + L3 augmentation), got ${atWills.length}`);
});

test('level-up diff (Wizard 1→4): the engine slot delta the A2 banner renders', async () => {
  // The level-up assistant diffs powerSlots between the saved and target
  // levels (BuilderPage.applyLevelUpDiff uses this exact key). PHB: a
  // wizard gains a L2 Utility and a L3 Encounter attack by level 4.
  const store = await freshStore();
  await store.setClass(WIZARD);
  store.recompute();
  await eventually(() => store.powerSlots.length > 0 ? true : null);
  const key = (s: { usage: string; slotLevel: number }) => `${s.usage}|${s.slotLevel}`;
  const before = new Map<string, number>();
  for (const s of store.powerSlots) before.set(key(s), (before.get(key(s)) ?? 0) + 1);

  store.setLevel(4);
  store.recompute();
  const gained: string[] = [];
  const after = new Map<string, number>();
  for (const s of store.powerSlots) after.set(key(s), (after.get(key(s)) ?? 0) + 1);
  for (const [k, n] of after) {
    if (n - (before.get(k) ?? 0) > 0) gained.push(k);
  }
  assert.ok(gained.some(k => /utility\|2/i.test(k)), `L2 utility in the diff (got ${gained.join(', ')})`);
  assert.ok(gained.some(k => /encounter.*\|3/i.test(k)), `L3 encounter in the diff (got ${gained.join(', ')})`);
  for (const [k, n] of before) {
    assert.ok((after.get(k) ?? 0) >= n, `no slot lost going up a level (${k})`);
  }
});

test('hybrid (Fighter|Wizard L1): synthetic hybrid class computes real defenses + slots', async () => {
  const store = await freshStore();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1,
    classInternalId: 'ID_INTERNAL_CLASS_HYBRID',
    baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 16, Wis: 10, Cha: 8 },
    resolvedChoices: {
      'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0': 'ID_FMP_HYBRID_CLASS_353', // Hybrid Fighter
      'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:1': 'ID_FMP_HYBRID_CLASS_360', // Hybrid Wizard
    },
    selectedPowers: {}, selectedFeats: [],
    selectedEquipment: [], acquiredRituals: [], trainedSkills: [],
  }, 'Hybrid Matrix');
  assert.ok(ok, 'restore succeeds');
  await eventually(() => store.hp > 10 ? true : null);
  assert.ok(store.hp > 10, `hybrid HP computed (got ${store.hp})`);
  assert.ok(store.defenses.fortitude > 10, `hybrid Fort computed (got ${store.defenses.fortitude})`);
  const atWills = store.powerSlots.filter((s: { usage: string }) => /at-?will/i.test(s.usage));
  assert.ok(atWills.length >= 2, `hybrid at-will slots present (got ${atWills.length})`);
});

test('epic (Fighter L30): slot schedule and vitals stay sane at the level cap', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  store.level = 30;
  Object.assign(store.baseAbilities, { Str: 18, Con: 14, Dex: 13, Int: 10, Wis: 12, Cha: 8 });
  store.recompute();
  await eventually(() => store.hp > 100 ? true : null);
  assert.ok(store.hp > 100, `L30 fighter HP > 100 (got ${store.hp})`);
  const usages = store.powerSlots.map((s: { usage: string }) => s.usage);
  assert.ok(usages.some(u => /daily/i.test(u)), 'L30 fighter has daily slots');
  assert.ok(usages.some(u => /utility/i.test(u)), 'L30 fighter has utility slots');
  assert.ok(store.powerSlots.length >= 10, `L30 slot count ≥ 10 (got ${store.powerSlots.length})`);
});

const CLERIC = 'ID_FMP_CLASS_2';
const BATTLE_PACT_ROD = {
  id: '41a2ed59-d453-4a3f-aaa0-eada3ebf600a',
  internalId: 'ID_FMP_MAGIC_ITEM_5733',
  name: 'Battle-Pact Rod +4',
  magicItemType: 'Rod',
  enhancement: 4,
};
const UNFORGETTABLE_CUDGEL = {
  id: '7dd39069-38c6-4144-90cd-56cd7dcd5488',
  internalId: 'ID_FMP_MAGIC_ITEM_6067',
  name: 'Unforgettable Cudgel +5',
  weaponGroup: 'Mace',
  enhancement: 5,
};

test('W5 weapliment fields: Battle-Pact Rod fights as a mace; Unforgettable Cudgel is a Divine-only holy symbol', async () => {
  // WeaponEquiv "mace:weapon": a rod alone in the main hand synthesizes
  // standard mace stats so weapon powers and basics work through it.
  const store = await freshStore();
  await store.setClass(FIGHTER);
  store.recompute();
  const dRes = await fetch('/api/interpreter/equipment-details', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [BATTLE_PACT_ROD.id, UNFORGETTABLE_CUDGEL.id] }),
  });
  const details = new Map<string, any>(((await dRes.json()).items ?? []).map((i: any) => [i.id, i]));
  store.setSelectedEquipment([{ ...BATTLE_PACT_ROD, rawRules: details.get(BATTLE_PACT_ROD.id)?.rawRules, equippedSlot: 'mainHand' }]);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const pm = usePowerMath();
  await eventually(() => pm.weapon.value?.damageDice === '1d8' ? true : null);
  assert.equal(pm.weapon.value?.damageDice, '1d8',
    `rod as mace deals 1d8 (got ${JSON.stringify(pm.weapon.value)})`);
  assert.ok(pm.weapon.value?.groups.includes('mace'), 'synthesized weapon is in the mace group');

  // _PowerstatKeywords "holy symbol implement" requires=Divine: a Cleric can
  // channel through the cudgel; on the Martial Fighter the gate holds.
  const cudgelRules = details.get(UNFORGETTABLE_CUDGEL.id)?.rawRules;
  const cleric = await freshStore();
  await cleric.setClass(CLERIC);
  cleric.setSelectedEquipment([{ ...UNFORGETTABLE_CUDGEL, rawRules: cudgelRules, equippedSlot: 'mainHand' }]);
  cleric.recompute();
  await eventually(() => cleric.context.equipment?.mainHand?.implementTypes?.includes('holy symbol') ? true : null);
  assert.ok(cleric.context.equipment?.mainHand?.implementTypes?.includes('holy symbol'),
    `Divine wielder: cudgel gains the holy symbol implement type (got ${JSON.stringify(cleric.context.equipment?.mainHand?.implementTypes)})`);

  store.setSelectedEquipment([{ ...UNFORGETTABLE_CUDGEL, rawRules: cudgelRules, equippedSlot: 'mainHand' }]);
  store.recompute();
  await tick();
  assert.ok(!store.context.equipment?.mainHand?.implementTypes?.includes('holy symbol'),
    'Martial wielder: requires=Divine keeps the holy symbol type off');
});

test('racial class-skill adds (W5 UniversalClassSkill): Satyr makes Bluff a class skill', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  await store.setRace('ID_FMP_RACE_62'); // Satyr — Sly Words racial trait
  store.recompute();
  await eventually(() => store.universalClassSkills.has('Bluff') ? true : null);
  assert.ok(store.universalClassSkills.has('Bluff'),
    `Sly Words must surface Bluff as a class skill (got ${[...store.universalClassSkills].join(',') || 'none'})`);
});

test('Sweep C regression: Dragonborn Dragon Breath emits its Ability + Element choices', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  await store.setRace('ID_FMP_RACE_1'); // Dragonborn
  store.recompute();
  // The breath power arrives via the Dragonborn Subrace choice's bundle —
  // resolve it (Standard) the way InlineChoices would.
  const sub = await eventually(() =>
    store.pendingSelections.find((s: { category?: string }) => s.category === 'Dragonborn Subrace') ?? null);
  assert.ok(sub, `Dragonborn Subrace choice pending (got ${JSON.stringify(store.pendingSelections.map((s: { category?: string }) => s.category))})`);
  const optRes = await fetch(`/api/interpreter/category-options/${encodeURIComponent('Dragonborn Subrace')}`);
  const opts = (await optRes.json()).options ?? [];
  const standard = opts.find((o: { name: string }) => /standard/i.test(o.name)) ?? opts[0];
  assert.ok(standard, 'subrace options resolve');
  await store.resolveChoice(`${sub.selectionType}:${sub.sourceEntryId}`, standard.internalId);
  store.recompute();

  // …then Dragon Breath is itself an option of the Racial Power choice.
  const rp = await eventually(() =>
    store.pendingSelections.find((s: { category?: string }) => s.category === 'Dragonborn Racial Power') ?? null);
  assert.ok(rp, 'Dragonborn Racial Power choice pending');
  const rpRes = await fetch(`/api/interpreter/category-options/${encodeURIComponent('Dragonborn Racial Power')}`);
  const rpOpts = (await rpRes.json()).options ?? [];
  const breath = rpOpts.find((o: { name: string }) => /dragon breath/i.test(o.name));
  assert.ok(breath, `Dragon Breath among racial power options (got ${JSON.stringify(rpOpts.map((o: { name: string }) => o.name))})`);
  await store.resolveChoice(`${rp.selectionType}:${rp.sourceEntryId}`, breath.internalId);
  store.recompute();

  const cats = () => store.pendingSelections.map((s: { category?: string }) => s.category ?? '');
  await eventually(() => cats().some(c => /Ability Choice/i.test(c)) ? true : null);
  assert.ok(cats().some(c => /Dragon Breath.*Ability Choice/i.test(c)),
    `Dragon Breath ability choice pending (got ${JSON.stringify(cats())})`);
  assert.ok(cats().some(c => /Dragon Breath.*Element Choice/i.test(c)),
    `Dragon Breath element choice pending (got ${JSON.stringify(cats())})`);
});

test('W5 WeaponEquiv named form: Feral Armor arms an empty-handed character with its claws', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  store.recompute();
  const dRes = await fetch('/api/interpreter/equipment-details', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: ['30496308-bd9e-423e-9828-cd2fd0d0cb82'] }),
  });
  const feral = ((await dRes.json()).items ?? [])[0];
  store.setSelectedEquipment([{
    id: '30496308-bd9e-423e-9828-cd2fd0d0cb82', internalId: feral?.internalId ?? 'ID_FMP_MAGIC_ITEM_FERAL2',
    name: 'Feral Armor +2', magicItemType: 'Armor', enhancement: 2,
    rawRules: feral?.rawRules, equippedSlot: 'armor',
  }]);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const pm = usePowerMath();
  await eventually(() => pm.weapon.value?.damageDice === '1d8' ? true : null);
  assert.equal(pm.weapon.value?.damageDice, '1d8',
    `claw context synthesized (got ${JSON.stringify(pm.weapon.value)})`);
  assert.ok(pm.weapon.value?.groups.includes('light blade'), 'claw is a light blade');
  assert.equal(pm.weapon.value?.enhancement, 2, "armor's enhancement rides the claw");
});

test('W4 regression: conditional save bonuses stay out of the flat stat but reach the pool', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  store.recompute();
  const before = store.stats.get('Saving Throws') ?? 0;
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle('ID_FMP_FEAT_543'); // Opportune Reflexes: +2 vs ongoing damage
  await store.setSelectedFeats([{ id: 'f0', internalId: 'ID_FMP_FEAT_543', name: 'Opportune Reflexes' }]);
  store.recompute();
  const after = store.stats.get('Saving Throws') ?? 0;
  assert.equal(after, before,
    `conditional save bonus leaked into the flat stat (before ${before}, after ${after}) — the VTT applies that to EVERY save`);
  const pool = store.context.statBonuses.get('Saving Throws') ?? [];
  assert.ok(pool.some((b: { value: number; conditional: string | null }) => b.value === 2 && /ongoing damage/i.test(b.conditional ?? '')),
    'the conditional bonus still lives in the pool for the sheet reminder line');
});

test('W4 batch 4: authored conditional reminders reach the pool, never the totals', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  store.recompute();
  const acBefore = store.defenses.ac;
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle('ID_FMP_FEAT_7'); // Lost in the Crowd (migration 041)
  await store.setSelectedFeats([{ id: 'f0', internalId: 'ID_FMP_FEAT_7', name: 'Lost in the Crowd' }]);
  store.recompute();
  assert.equal(store.defenses.ac, acBefore, 'conditional +2 AC must not fold into the AC total');
  const pool = store.context.statBonuses.get('AC') ?? [];
  assert.ok(pool.some((b: { value: number; conditional: string | null }) =>
    b.value === 2 && /adjacent to at least two/i.test(b.conditional ?? '')),
    `the reminder lives in the AC pool for the defense-notes line (pool: ${JSON.stringify(pool.map((b: any) => b.conditional))})`);
});

test('W4 batch 5: conditional SKILL reminders reach the pool, never the skill totals', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  store.recompute();
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle('ID_FMP_FEAT_941'); // Bloodthirsty Mien (migration 045): +5 Intimidate on crit
  await store.setSelectedFeats([{ id: 'f0', internalId: 'ID_FMP_FEAT_941', name: 'Bloodthirsty Mien' }]);
  store.recompute();
  const pool = [
    ...(store.context.statBonuses.get('Intimidate') ?? []),
    ...(store.context.statBonuses.get('Intimidate Misc') ?? []),
  ];
  assert.ok(pool.some((b: { value: number; conditional: string | null }) =>
    b.value === 5 && /critical hit/i.test(b.conditional ?? '')),
    `the conditional Intimidate bonus lives in the pool for the skills reminder line (pool: ${JSON.stringify(pool.map((b: any) => b.conditional))})`);
});

test('W4 batch 5: :damage rider textstring lands in the reminder bucket', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  store.recompute();
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle('ID_FMP_FEAT_1913'); // Violent Reminder (migration 045)
  await store.setSelectedFeats([{ id: 'f0', internalId: 'ID_FMP_FEAT_1913', name: 'Violent Reminder' }]);
  store.recompute();
  const all = JSON.stringify([...(store.context.textProperties?.entries?.() ?? [])]);
  assert.ok(/Violent Reminder/.test(all),
    `the :damage reminder is present in textProperties (got keys: ${all.slice(0, 200)})`);
});

test("healer cleric channels: Lore Wis, Healer's Implement, and Healer's Armor all fold into Healing Word", async () => {
  const store = await freshStore();
  await store.setClass(CLERIC);
  Object.assign(store.baseAbilities, { Wis: 20 });
  store.recompute();
  // Healer's Lore is a class-feature choice (vs Battle Cleric's Lore) —
  // resolve it the way InlineChoices would.
  const loreSel = await eventually(() =>
    store.pendingSelections.find((s: { category?: string }) => (s.category ?? '').includes('ID_FMP_CLASS_FEATURE_395')) ?? null);
  if (loreSel) {
    await store.resolveChoice(`${loreSel.selectionType}:${loreSel.sourceEntryId}`, 'ID_FMP_CLASS_FEATURE_395');
    store.recompute();
  }
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle('ID_FMP_FEAT_1531'); // Healer's Implement (migration 042)
  await store.setSelectedFeats([{ id: 'f0', internalId: 'ID_FMP_FEAT_1531', name: "Healer's Implement" }]);
  const dRes = await fetch('/api/interpreter/equipment-details', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    // Healer's Armor +6, Symbol of the Holy Nimbus +6
    body: JSON.stringify({ ids: ['9de0f015-93b3-47d4-9c74-5e0c0af390fa', '8b5beb6d-f9cd-46fb-bd9d-eb6032325f41'] }),
  });
  const items = new Map<string, any>(((await dRes.json()).items ?? []).map((i: any) => [i.id, i]));
  const armor = items.get('9de0f015-93b3-47d4-9c74-5e0c0af390fa');
  const nimbus = items.get('8b5beb6d-f9cd-46fb-bd9d-eb6032325f41');
  store.setSelectedEquipment([
    { id: 'sym1', internalId: 'ID_FMP_MAGIC_ITEM_6363', name: 'Symbol of the Holy Nimbus +6', implementGroup: 'Holy Symbol', enhancement: 6, rawRules: nimbus?.rawRules, equippedSlot: 'implement' },
    { id: 'arm1', internalId: 'ID_FMP_MAGIC_ITEM_5701', name: "Healer's Armor +6", magicItemType: 'Armor', enhancement: 6, rawRules: armor?.rawRules, equippedSlot: 'armor' },
  ]);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const pm = usePowerMath();
  const healingWord = {
    name: 'Healing Word', className: 'Cleric', keywords: ['divine', 'healing'], usage: 'Encounter',
    text: 'The target can spend a healing surge and regain additional hit points.',
  };
  const res = await eventually(() => {
    const h = pm.healingFor(healingWord);
    return h.fold.length >= 3 ? h : null;
  }) ?? pm.healingFor(healingWord);
  const bySource = Object.fromEntries(res.fold.map((f: { source: string; value: number }) => [f.source, f.value]));
  const wisMod = Math.floor(((store.totalAbilities?.Wis ?? 10) - 10) / 2);
  assert.ok(Object.keys(bySource).some(s => /Healer's Lore/i.test(s)) || res.fold.some((f: any) => f.value === wisMod && /lore/i.test(f.source)),
    `Healer's Lore Wis fold present (folds: ${JSON.stringify(res.fold)})`);
  assert.ok(res.fold.some((f: { source: string; value: number }) => /Healer's Implement/i.test(f.source) && f.value === 6),
    `Healer's Implement +6 fold present (folds: ${JSON.stringify(res.fold)})`);
  assert.ok(res.fold.some((f: { source: string; value: number }) => /Healer's Armor/i.test(f.source) && f.value === 6),
    `Healer's Armor +6 folds on a verified surge power (folds: ${JSON.stringify(res.fold)})`);
  assert.ok(res.reminders.some((r: { text: string }) => /Holy Nimbus/i.test(r.text) && /temporary hit points/i.test(r.text)),
    `Symbol of the Holy Nimbus temp-hp rider reminds on Healing Word (reminders: ${JSON.stringify(res.reminders)})`);
});

test('Warforged embedded components: slots granted, stored weapons stay out of the wield math', async () => {
  const store = await freshStore();
  await store.setClass(FIGHTER);
  await store.setRace('ID_FMP_RACE_28'); // Warforged
  store.recompute();
  const { embeddedSlotCount } = await import('../../packages/shared/src/rules/embedding.js');
  await eventually(() => embeddedSlotCount(store.stats, store.grantedIds) === 2 ? true : null);
  assert.equal(embeddedSlotCount(store.stats, store.grantedIds), 2,
    'Living Construct grants two embedded arms via CAN_USE_COMPONENTS');
  // A dagger stored in an arm must NOT fall back into the empty main hand.
  store.setSelectedEquipment([
    { id: 'dag1', internalId: 'ID_FMP_WEAPON_2', name: 'Dagger', weaponGroup: 'Light Blade', weaponProperties: 'Light Thrown, Off-Hand', equippedSlot: 'embedded1' },
  ]);
  store.recompute();
  assert.equal(store.context.equipment?.mainHand, undefined,
    'stored weapon does not claim the main hand');
  assert.equal(store.context.equipment?.embedded?.length, 1, 'stored weapon lands in embedded[]');
  // Non-warforged: no slots.
  const human = await freshStore();
  await human.setClass(FIGHTER);
  human.recompute();
  assert.equal(embeddedSlotCount(human.stats, human.grantedIds), 0, 'no component grant, no slots');
});

// ── Update 1 S11 — builder and homebrew ──────────────────────────────────────

const ABBATHOR = 'ID_FMP_DEITY_14';
const OTHER_DEITY = 'ID_FMP_DEITY_1';

test('E5 (YZILRPsz): a level-30 psion offers its at-will swaps — the three at-will slots pick at 23, 27 and 17', async () => {
  const store = await freshStore();
  await store.setClass(PSION_CLASS);
  store.setLevel(30);
  store.recompute();
  const atWills = store.powerSlots.filter(s => s.usage === 'At-Will');
  assert.equal(atWills.length, 3, 'two augmented at-wills at 1 and the Augment Powers pick at 3');
  const offers = store.powerReplacements.filter(r => /at-will/i.test(r.powerswap)).map(r => r.level).sort((a, b) => (a ?? 0) - (b ?? 0));
  assert.deepEqual(offers, [7, 13, 17, 23, 27], 'the Augment Powers replace nodes are read with their levels');
  const eff = atWills.map((_, i) => store.slotEffectiveLevel('At-Will', i)).sort((a, b) => a - b);
  assert.deepEqual(eff, [17, 23, 27], 'each swap lands on the lowest at-will in turn');
  assert.equal(store.powerReplacements.some(r => /encounter/i.test(r.powerswap)), false, 'a psion has no encounter swaps');
});

test('E5: the same psion at level 7 picks one at-will at 7 and keeps the other two at 1 and 3', async () => {
  const store = await freshStore();
  await store.setClass(PSION_CLASS);
  store.setLevel(7);
  store.recompute();
  const eff = store.powerSlots.filter(s => s.usage === 'At-Will').map((_, i) => store.slotEffectiveLevel('At-Will', i)).sort((a, b) => a - b);
  assert.deepEqual(eff, [1, 3, 7]);
});

test('E7 (qvFrqQnr): the primary deity can be changed to another, and the old primary is not left as "also worships"', async () => {
  const store = await freshStore();
  await store.setDeity(ABBATHOR);
  assert.equal(store.deityName, ABBATHOR);
  store.toggleAdditionalDeity(OTHER_DEITY);
  assert.deepEqual(store.additionalDeityIds, [OTHER_DEITY], 'a second deity is also worshipped');
  // Make the second one primary: it leaves the "also worships" list.
  await store.setDeity(OTHER_DEITY);
  assert.equal(store.deityName, OTHER_DEITY);
  assert.deepEqual(store.additionalDeityIds, [], 'a deity is never both primary and also worshipped');
  await store.setDeity(null);
  assert.equal(store.deityName, '');
});

test('E1 (lIaMPYTE): an equipped item with a Power line puts its card under Powers → Item, with the item\'s own usage and effect', async () => {
  const store = await freshStore();
  await store.setClass('ID_FMP_CLASS_3');
  store.setSelectedEquipment([{
    id: '6777f6e9-544f-428a-ae7d-3467876a3483', internalId: 'ID_FMP_MAGIC_ITEM_3181',
    name: 'Bracers of Archery (heroic tier)', equippedSlot: 'arms', magicItemType: 'Arms Slot Item',
  }]);
  store.recompute();
  const { useSheetData } = await import('../../packages/client/src/composables/useSheetData.js');
  const sheet = useSheetData();
  const item = await eventually(() => sheet.powersByUsage.value['Item']?.[0]);
  assert.ok(item, 'the Bracers\' daily is a card in the Item group');
  assert.equal(item.name, 'Bracers of Archery (heroic tier)');
  assert.equal(item.usage, 'Daily');
  assert.equal(item.fields?.['Action Type'], 'Minor Action');
  assert.match(item.fields?.Effect ?? '', /ignore cover|bow|crossbow/i);
  // 0.8.351 (O-ITEMS): the campaign table's key for the same daily (utils/itemPowerCards `carriedItemPowers`), so a use
  // marked on either one is the other's too and both read the live doc's mark back after a reload.
  assert.equal(item.id, 'item:6777f6e9-544f-428a-ae7d-3467876a3483:0');
  // The flat power list carries it too (the sheet's card loader reads its fields inline, no fetch).
  assert.ok(sheet.powers.value.some(p => p.id === item.id && p.fields));
  // An unequipped item grants nothing.
  store.setSelectedEquipment([{ id: '6777f6e9-544f-428a-ae7d-3467876a3483', internalId: 'ID_FMP_MAGIC_ITEM_3181', name: 'Bracers of Archery (heroic tier)', magicItemType: 'Arms Slot Item' }]);
  await tick();
  assert.equal(sheet.powersByUsage.value['Item'], undefined);
});


test('fixed theme language grants appear once and disappear when the theme is removed', async () => {
  const store = await freshStore();
  // Minimal grant chain verified against the live Earthforger bundle, 2026-09-08.
  store.nameMap = { ...store.nameMap, ID_FMP_LANGUAGE_6: 'Primordial' };
  store.themeName = 'ID_FMP_THEME_944';
  store.themeBundle = [
    { internalId: 'ID_FMP_THEME_944', name: 'Earthforger', rules: [
      { tag: 'grant', attrs: { name: 'ID_FMP_CLASS_FEATURE_4286', type: 'Class Feature' } },
    ] },
    { internalId: 'ID_FMP_CLASS_FEATURE_4286', name: 'Earthforger Starting Feature', rules: [
      { tag: 'grant', attrs: { name: 'ID_FMP_LANGUAGE_6', type: 'Language' } },
    ] },
    { internalId: 'ID_FMP_LANGUAGE_6', name: 'Primordial', elementType: 'Language', rules: [] },
  ];
  store.recompute();
  assert.equal(store.languages.filter(n => n === 'Primordial').length, 1);
  store.recompute();
  assert.equal(store.languages.filter(n => n === 'Primordial').length, 1);
  store.themeBundle = [];
  store.recompute();
  assert.ok(!store.languages.includes('Primordial'));
});
