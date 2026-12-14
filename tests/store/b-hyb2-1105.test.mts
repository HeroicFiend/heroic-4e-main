/**
 * 0.8.351 (B-HYB2 — OWED-1105 items 26 + 35): the hybrid executioner's poisons and Attack Finesse through the REAL
 * builder store and the delve seat (deriveCharacterSnapshot → loadHeroSources → buildHeroSetup), on prod-recorded data.
 *
 *  - Hybrid Poison Use 5 in a daily slot (Poison Use (Hybrid): "When you gain a daily attack power, you can instead opt
 *    to learn a poison recipe … For each daily attack power you forgo, you can prepare one poison per day"): the seat
 *    seats no empty daily, carries one vial of the recipe's poison, and the vial's card applies the poison to the
 *    weapon as a minor action with its effect riding the next hit. The sheet shows the pick as that poison.
 *  - The Executioner's own Poison Use goes through the same reader: two recipes known at 1st level, one vial a day.
 *  - Attack Finesse's tier damage reaches the seat as once-per-turn hit triggers (the hybrid's: basic attacks and
 *    assassin powers; the executioner's: any weapon attack), the paragon tier alone at 12th level.
 *  - The hybrid executioner's at-wills (Dragon 400, Guild Attacks (Hybrid): "you choose only two of the at-will attack
 *    powers associated with your guild"): its guild's two picks, and the other half's one at-will — no third select.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-hyb2-1105.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const HYBRID = 'ID_INTERNAL_CLASS_HYBRID';
const H_EXECUTIONER = 'ID_CDJ_HYBRID_CLASS_40001';
const H_FIGHTER = 'ID_FMP_HYBRID_CLASS_353';
const HUMAN = 'ID_FMP_RACE_7';
const BLOODROOT = 'ID_HOS_CLASS_FEATURE_BLOODROOT_RECIPE';
const GREENBLOOD = 'ID_HOS_CLASS_FEATURE_GREENBLOOD_RECIPE';
const POISON_USE_5 = { id: '3fb9acdd-4c76-4b93-9a81-f3df13c5d4f1', internalId: 'ID_CDJ_POWER_40006', name: 'Hybrid Poison Use 5', className: 'Assassin' };
const DAGGER = { internalId: 'ID_FMP_WEAPON_3', name: 'Dagger', quantity: 1 };

function hybrid(level: number, extra: Record<string, unknown> = {}, powers: Record<string, unknown> = {}) {
  return {
    version: 3, level, classInternalId: HYBRID, raceInternalId: HUMAN,
    baseAbilities: { Str: 14, Con: 12, Dex: 18, Int: 10, Wis: 10, Cha: 12 },
    resolvedChoices: {
      [`Hybrid Class:${HYBRID}:0`]: H_EXECUTIONER, [`Hybrid Class:${HYBRID}:1`]: H_FIGHTER,
      [`Race Ability Bonus:${HUMAN}`]: 'Dexterity',
      [`Class Feature:${H_EXECUTIONER}`]: 'ID_INTERNAL_CLASS_FEATURE_HYBRID_EXECUTIONER_FORTITUDE',
      'Class Feature:ID_CDJ_CLASS_FEATURE_40003': 'ID_FMP_CLASS_FEATURE_HYBRID_LEAGUE_OF_WHISPERS',
      ...extra,
    },
    trainedSkills: ['Stealth', 'Thievery', 'Athletics'], selectedFeats: [], selectedPowers: powers,
    selectedEquipment: [DAGGER], grantedEquipmentSeen: [],
  };
}

function executioner(level: number) {
  return {
    version: 3, level, classInternalId: 'ID_FMP_CLASS_811', raceInternalId: HUMAN,
    baseAbilities: { Str: 10, Con: 12, Dex: 18, Int: 10, Wis: 10, Cha: 14 },
    resolvedChoices: {
      [`Race Ability Bonus:${HUMAN}`]: 'Dexterity',
      'Class Feature:ID_INTERNAL_GRANTS_EXECUTIONER': 'ID_FMP_CLASS_FEATURE_3533',
      'Class Feature:ID_FMP_CLASS_FEATURE_3531': 'ID_FMP_CLASS_FEATURE_3531-1',
      'Class Feature:ID_FMP_CLASS_FEATURE_3534': 'ID_FMP_CLASS_FEATURE_3535',
      'Class Feature:ID_FMP_CLASS_FEATURE_3538:0': BLOODROOT,
      'Class Feature:ID_FMP_CLASS_FEATURE_3538:1': GREENBLOOD,
    },
    trainedSkills: ['Stealth', 'Thievery', 'Acrobatics', 'Bluff', 'Insight'], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [DAGGER], grantedEquipmentSeen: [],
  };
}

async function seatOf(payload: Any) {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const derived: Any = await deriveCharacterSnapshot(structuredClone(payload));
  assert.notEqual(derived.status, 'unresolved');
  const [details, sources] = await Promise.all([
    fetchPowerDetails(derived.payload, derived.stamp.grantedPowers),
    loadHeroSources(derived.payload, payload.level),
  ]);
  const built = buildHeroSetup({ name: 'X', level: payload.level, className: 'X', payload: derived.payload }, derived.stamp, details, { id: 's', characterId: 'c', uid: 'u', name: 'X' } as Any, sources);
  return { built, sources };
}

const finesse = (built: Any) => ((built.setup.triggers ?? []) as Any[]).filter(t => t.label === 'Attack Finesse');

test('hybrid executioner L5 with Hybrid Poison Use 5 → Bloodroot: no empty daily on the bar; one vial on the belt that rides the next hit', async () => {
  const { built, sources } = await seatOf(hybrid(5, { 'Class Feature:ID_CDJ_POWER_40006': BLOODROOT }, { 'Daily:1': POISON_USE_5 }));
  const names = built.setup.powers.map((p: Any) => p.name);
  assert.ok(!names.includes('Hybrid Poison Use 5'), names.join(', '));
  const vials = built.setup.powers.filter((p: Any) => /^Bloodroot Poison/.test(p.name));
  assert.equal(vials.length, 1, 'one card: the weapon application (the food-and-drink use is out of combat)');
  assert.equal(vials[0].action, 'minor');
  assert.equal(vials[0].usage.kind, 'consumable');
  assert.equal(vials[0].usage.charges, 1, 'one vial a day for the one daily forgone');
  const coat = vials[0].effect.find((e: Any) => e.kind === 'consume');
  assert.equal(coat.applyTo, 'weapon');
  assert.deepEqual(coat.riders.map((r: Any) => r.kind === 'damage' ? `${r.damage.flat} ${r.damage.type.join('')}` : r.condition), ['6 poison', 'dazed']);
  assert.deepEqual(sources.poison.inPlaceOfDaily.map((d: Any) => [d.powerName, d.recipeName]), [['Hybrid Poison Use 5', 'Bloodroot Poison Recipe']]);
  const lines = built.lines.filter((l: Any) => l.source === 'Hybrid Poison Use 5' || l.source === 'Poison Use');
  assert.ok(lines.some((l: Any) => l.verdict === 'automated' && /in place of a daily/.test(l.text)), JSON.stringify(lines));
  assert.ok(lines.some((l: Any) => l.verdict === 'automated' && /Prepared poisons on the belt: Bloodroot Poison/.test(l.text)));
  assert.ok(!built.lines.some((l: Any) => /restores nothing/.test(l.text ?? '')), 'no "restores nothing" note on a coating');
});

test('hybrid executioner L5: Attack Finesse seats three once-per-turn 1d8 triggers (basic melee, basic ranged, assassin powers) and its lines say so', async () => {
  const { built } = await seatOf(hybrid(5));
  const t = finesse(built);
  assert.equal(t.length, 3);
  assert.ok(t.every((x: Any) => x.then.extraDamage.dice === '1d8' && x.filter.oncePerTurn && x.feature === 'turnDamage:attack finesse'));
  assert.deepEqual(t.map((x: Any) => x.filter.basic ?? x.filter.powerClass?.join('')).sort(), ['assassin', 'melee', 'ranged']);
  const af = built.lines.filter((l: Any) => /^Attack Finesse/.test(l.source) && /extra damage|\+1d8/.test(l.text));
  assert.ok(af.length > 0 && af.every((l: Any) => l.verdict === 'automated'), JSON.stringify(af));
});

test('hybrid executioner L12: the paragon tier alone (2d8) — a level RANGE grant ("1-10") ends at its upper bound', async () => {
  const { built } = await seatOf(hybrid(12));
  const dice = [...new Set(finesse(built).map((x: Any) => x.then.extraDamage.dice))];
  assert.deepEqual(dice, ['2d8']);
});

test('Executioner L1 (Poison Use: two recipes, one vial a day) — the same reader: one Bloodroot vial, Greenblood named as known, Attack Finesse on any one-handed weapon attack', async () => {
  const { built, sources } = await seatOf(executioner(1));
  assert.deepEqual(sources.poison.carried, [{ name: 'Bloodroot Poison (heroic tier)', count: 1 }]);
  assert.deepEqual(sources.poison.notCarried, ['Greenblood Oil Recipe']);
  assert.equal(sources.poison.inPlaceOfDaily.length, 0);
  assert.ok(built.lines.some((l: Any) => l.verdict === 'noted' && /Greenblood Oil Recipe/.test(l.text)));
  const t = finesse(built);
  assert.equal(t.length, 1);
  assert.equal(t[0].filter.basic, undefined);
  assert.equal(t[0].filter.powerClass, undefined);
  assert.equal(t[0].filter.weaponOneHanded, true);
});

test('the sheet shows the Hybrid Poison Use 5 pick as the poison it makes (utils/poisonSheetCards)', async () => {
  const { poisonRecipePicks } = await import('../../packages/client/src/utils/assassinPoisons.js');
  const { poisonDailyCard } = await import('../../packages/client/src/utils/poisonSheetCards.js');
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  assert.ok(await store.restoreFromPayload(hybrid(5, { 'Class Feature:ID_CDJ_POWER_40006': BLOODROOT }, { 'Daily:1': POISON_USE_5 }), 'sheet', null), store.error);
  await sleep(1500);
  store.recompute();
  const picks = poisonRecipePicks([...store.choiceBundles, ...store.classBundle], store.resolvedChoices, new Set(['ID_CDJ_POWER_40006']));
  assert.deepEqual(picks.map((k: Any) => [k.providerId, k.recipeName, k.itemId, k.inPlaceOfDaily]), [['ID_CDJ_POWER_40006', 'Bloodroot Poison Recipe', 'ID_FMP_MAGIC_ITEM_10053', true]]);
  const res = await fetch('/api/builder/entry-details', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ['ID_FMP_MAGIC_ITEM_10053'] }) });
  const fields = ((await res.json()).entries ?? [])[0]?.fields;
  const card = poisonDailyCard({ id: POISON_USE_5.id, internalId: POISON_USE_5.internalId, name: 'Hybrid Poison Use 5', level: 5, className: 'Hybrid' }, picks[0], null, fields);
  assert.ok(card);
  assert.equal(card!.name, 'Hybrid Poison Use 5: Bloodroot Poison');
  assert.equal(card!.usage, 'Daily');
  assert.equal(card!.fields['Action Type'], 'Minor Action');
  assert.match(card!.fields['Effect'], /apply the poison to your melee weapon/i);
  assert.match(card!.fields['Effect'], /6 extra poison damage/);
  assert.doesNotMatch(card!.fields['Effect'], /drink/i, 'the food-and-drink use is not this card');
});

test('Dragon 400 at-wills: a Hybrid Executioner|Fighter has ONE at-will slot (the fighter half\'s) and its guild\'s two picks — no executioner at-will select', async () => {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  assert.ok(await store.restoreFromPayload(hybrid(1), 'atwills', null), store.error);
  await sleep(1500);
  store.recompute();
  const atWillSlots = store.powerSlots.filter((s: Any) => s.usage === 'At-Will');
  assert.equal(atWillSlots.length, 1);
  const powerSelects = store.pendingSelections.filter((s: Any) => s.selectionType === 'Power');
  assert.ok(!powerSelects.some((s: Any) => s.sourceEntryId === H_EXECUTIONER), 'the executioner half carries no at-will select');
  const guild = powerSelects.find((s: Any) => s.sourceEntryId === 'ID_FMP_CLASS_FEATURE_HYBRID_LEAGUE_OF_WHISPERS');
  assert.ok(guild, 'League of Whispers (Hybrid) asks for its powers');
  assert.equal(String(guild.category), 'ID_FMP_POWER_13796|ID_FMP_POWER_13797|ID_FMP_POWER_13798');
  assert.equal(Number(guild.count ?? guild.number), 2, 'two of the guild\'s three');
});

test('a user\'s shape: a Blackguard|Warlord with Dread Smite (filed "Paladin") among its encounter powers gets no "these are all Warlord" advisory; three warlord powers still do', async () => {
  const pw = (id: string, internalId: string, name: string, className: string) => ({ id, internalId, name, className });
  const DREAD = pw('e870e186-1758-4baa-a977-8065f8372ed6', 'ID_FMP_POWER_13815', 'Dread Smite', 'Paladin');
  const POWERFUL = pw('uuid-ID_FMP_POWER_10893', 'ID_FMP_POWER_10893', 'Powerful Warning', 'Warlord');
  const MARK = pw('uuid-ID_FMP_POWER_10942', 'ID_FMP_POWER_10942', 'On My Mark', 'Warlord');
  const OTHER = pw('uuid-ID_FMP_POWER_10944', 'ID_FMP_POWER_10944', 'Hold the Line', 'Warlord');
  const build = (powers: Record<string, unknown>) => ({
    version: 3, level: 7, classInternalId: HYBRID, raceInternalId: 'ID_FMP_RACE_53',
    baseAbilities: { Str: 16, Con: 12, Dex: 10, Int: 10, Wis: 11, Cha: 16 },
    resolvedChoices: { [`Hybrid Class:${HYBRID}:0`]: 'ID_CDJ_HYBRID_CLASS_40003', [`Hybrid Class:${HYBRID}:1`]: 'ID_FMP_HYBRID_CLASS_359' },
    trainedSkills: [], selectedEquipment: [], selectedFeats: [], selectedPowers: powers,
  });
  const advisories = async (powers: Record<string, unknown>) => {
    setActivePinia(createPinia());
    localStorage.clear();
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
    const store: Any = useBuilderV3Store();
    await store.init();
    assert.ok(await store.restoreFromPayload(build(powers), 'advisory', null), store.error);
    await sleep(1500);
    store.recompute();
    return (store.buildAdvisories as Array<{ id: string }>).map(a => a.id);
  };
  assert.ok(!(await advisories({ 'Encounter:0': POWERFUL, 'Encounter:1': DREAD, 'Encounter:2': MARK })).includes('hybrid-encounter-pairing'));
  assert.ok((await advisories({ 'Encounter:0': POWERFUL, 'Encounter:1': OTHER, 'Encounter:2': MARK })).includes('hybrid-encounter-pairing'));
});
