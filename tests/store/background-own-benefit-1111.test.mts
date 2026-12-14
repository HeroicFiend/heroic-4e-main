/**
 * 0.8.358 — 7hTjsLRhOf0zEe8O6MVZ "Adventurer's Scion background choices wrong?": "The reroll monster
 * checks option isn't given as a choice. If you don't choose a benefit, though, builder thinks you still need to
 * make a choice."
 *
 * Eight backgrounds carry associated skills AND a printed benefit of their own (Dragon 371's seven, and Urban
 * Shaman). The printed benefit is an option of the same select as the skills; taking it answers the open choice,
 * applies what the benefit's element carries (Accursed Lineage: +2 Diplomacy and Intimidate with undead), and
 * replaces a skill pick — one benefit, as the book says.
 *
 * Run: npm run test:store   (fixtures recorded from prod with RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const HUMAN = 'ID_FMP_RACE_7';
const WIZARD = 'ID_FMP_CLASS_9';
const ADVENTURERS_SCION = 'ID_FMP_BACKGROUND_164';
const SCION_BENEFIT = "ID_INTERNAL_BACKGROUND_CHOICE_ADVENTURER'S_SCION_BENEFIT";
const ACCURSED_LINEAGE = 'ID_FMP_BACKGROUND_163';
const ACCURSED_BENEFIT = 'ID_INTERNAL_BACKGROUND_CHOICE_ACCURSED_LINEAGE_BENEFIT';
const KEY = 'Background Choice:ID_INTERNAL_INTERNAL_BACKGROUND_BENEFIT';

const settle = async (store: Any) => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 50)); store.recompute(); };

async function hero() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const { usePendingSelections } = await import('../../packages/client/src/composables/usePendingSelections.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setRace(HUMAN);
  await store.setClass(WIZARD);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  const pending = usePendingSelections();
  const open = () => pending.pendingItems.value.some((p: Any) => p.selectionType === 'Background Choice');
  return { store, open };
}

test('Adventurer\'s Scion: the printed benefit is a pick, and taking it answers the open choice', async () => {
  const { store, open } = await hero();
  await store.setBackground(ADVENTURERS_SCION);
  await settle(store);
  assert.ok([...store.grantedIds].some((id: string) => id.startsWith('ID_INTERNAL_BACKGROUND_ASSOCIATION_')), 'the background has associated skills');
  assert.equal(open(), true, 'nothing picked yet: the benefit is open');

  await store.setBackgroundBenefit('own', SCION_BENEFIT);
  await settle(store);
  assert.equal(store.resolvedChoices[KEY], SCION_BENEFIT);
  assert.equal(open(), false, 'the printed benefit answers it');
  assert.ok(!Object.keys(store.resolvedChoices).some((k: string) => k.startsWith('Background Skill:')));

  // One benefit: a skill pick replaces the printed one, and the other way round.
  await store.setBackgroundBenefit('bonus', 'Arcana');
  await settle(store);
  assert.equal(store.resolvedChoices[KEY], undefined);
  assert.equal(store.resolvedChoices['Background Skill:Arcana'], 'bonus');
  assert.equal(open(), false);
  await store.setBackgroundBenefit('own', SCION_BENEFIT);
  await settle(store);
  assert.equal(store.resolvedChoices['Background Skill:Arcana'], undefined);
  assert.equal(store.resolvedChoices[KEY], SCION_BENEFIT);

  // Cleared: open again. A saved character keeps the pick through a save and a load.
  const saved = store.serializePayload();
  await store.setBackgroundBenefit(null);
  await settle(store);
  assert.equal(open(), true);
  await store.restoreFromPayload(saved);
  await settle(store);
  assert.equal(store.resolvedChoices[KEY], SCION_BENEFIT);
  assert.equal(open(), false);

  // Another background: the pick does not follow.
  await store.setBackground(ACCURSED_LINEAGE);
  await settle(store);
  assert.equal(store.resolvedChoices[KEY], undefined);
});

test('Accursed Lineage: the printed benefit applies what its element carries, and only while it is the pick', async () => {
  const { store, open } = await hero();
  await store.setBackground(ACCURSED_LINEAGE);
  await settle(store);
  // A bonus with words after it ("when interacting with undead creatures") stays out of the flat total and sits in
  // the stat's pool, where the sheet's reminders read it.
  const conditional = () => JSON.stringify(['Diplomacy Misc', 'Intimidate Misc'].map(s => (store.context.statBonuses.get(s) ?? []).map((b: Any) => `${b.value} ${b.conditional ?? ''}`)));
  const before = conditional();
  assert.ok(!/undead/i.test(before), 'nothing about undead before the pick');

  await store.setBackgroundBenefit('own', ACCURSED_BENEFIT);
  await settle(store);
  assert.equal(open(), false);
  assert.match(conditional(), /when interacting with undead creatures/i);

  await store.setBackgroundBenefit('class', 'History');
  await settle(store);
  assert.ok(!/undead/i.test(conditional()), 'a skill pick takes the printed benefit away');
  assert.equal(store.resolvedChoices['Background Skill:History'], 'class');
  assert.equal(store.resolvedChoices[KEY], undefined);
});

test('a language taken as the benefit closes the open choice (it stayed open)', async () => {
  const { store, open } = await hero();
  await store.setBackground('ID_FMP_BACKGROUND_747'); // Shifter - Baldur's Gate: History, and Elven
  await settle(store);
  const lang = [...store.grantedIds].find((id: string) => id.startsWith('ID_INTERNAL_BACKGROUND_ASSOCIATION_') && store.nameMap[id] === 'Elven');
  assert.ok(lang, 'the background has an associated language');
  assert.equal(open(), true);
  await store.setBackgroundBenefit('lang', lang);
  await settle(store);
  assert.equal(open(), false);
});

// ─────────────────── a background with nothing else to pick: the printed benefit IS its benefit ───────────────────
//
// The survey behind the ticket (89 backgrounds have a "<background> Benefit" element; 81 of them have no associated
// skills): for 27, the background element we evaluate carried less than the printed benefit, or none of it. The
// element is recorded as the pick when the background is chosen, and its rules apply — minus what the background
// element already gives.

const DURPAR = 'ID_FMP_BACKGROUND_11';
const CALIMSHAN = 'ID_FMP_BACKGROUND_6';
const AKANUL = 'ID_FMP_BACKGROUND_3';
const IMPILTUR = 'ID_FMP_BACKGROUND_17';
const AUSPICIOUS_BIRTH = 'ID_FMP_BACKGROUND_54';
const GRITTY_SERGEANT = 'ID_FMP_BACKGROUND_49';
const NOBLE_SCION = 'ID_FMP_BACKGROUND_50';
const AGLAROND = 'ID_FMP_BACKGROUND_2';
const AMONG_ANOTHER_RACE = 'ID_FMP_BACKGROUND_88';

test('Durpar, Calimshan, Akanûl: what the printed benefit gives is applied once, at every tier', async () => {
  const { store, open } = await hero();
  const stat = (name: string) => store.context.stats.get(name) ?? 0;
  const perception = stat('Perception Misc');

  await store.setBackground(DURPAR); // "You gain a +2 bonus to all Perception checks." — nothing was applied
  await settle(store);
  assert.equal(store.resolvedChoices[KEY], 'ID_INTERNAL_BACKGROUND_CHOICE_DURPAR_BENEFIT');
  assert.equal(stat('Perception Misc'), perception + 2);
  assert.equal(open(), false, 'nothing to pick');

  await store.setBackground(AGLAROND); // already whole on the background element: nothing is added a second time
  await settle(store);
  assert.equal(stat('Perception Misc'), perception + 1);
  assert.equal(store.languages.filter((n: string) => n === 'Elven').length, 1);

  // "Resist 4 fire … At 11th level, your resistance improves to 7. At 21st level, it improves to 10."
  await store.setBackground(CALIMSHAN);
  await settle(store);
  assert.equal(stat('resist:fire'), 4);
  store.setLevel(11); await settle(store);
  assert.equal(stat('resist:fire'), 7);
  store.setLevel(21); await settle(store);
  assert.equal(stat('resist:fire'), 10);

  // Akanûl was given by a special case in the store; the element gives it now and the special case stands aside.
  await store.setBackground(AKANUL);
  await settle(store);
  assert.deepEqual(['cold', 'fire', 'thunder'].map(t => stat(`resist:${t}`)), [5, 5, 5]);
  store.setLevel(1); await settle(store);
  assert.deepEqual(['cold', 'fire', 'thunder'].map(t => stat(`resist:${t}`)), [2, 2, 2]);
  // A save that does not carry the pick (the headless seat reads it as it is) keeps the special case.
  const { [KEY]: _dropped, ...rest } = store.resolvedChoices;
  store.resolvedChoices = rest;
  store.recompute();
  assert.deepEqual(['cold', 'fire', 'thunder'].map(t => stat(`resist:${t}`)), [2, 2, 2]);
});

test('starting hit points count the score the benefit names when it is higher (Impiltur: Wisdom), never both', async () => {
  const { store } = await hero();
  store.baseAbilities = { Str: 10, Con: 12, Dex: 10, Int: 16, Wis: 15, Cha: 8 };
  await store.setBackground('');
  await settle(store);
  const plain = store.hp;
  const { Con, Wis, Int } = store.context.abilities;
  assert.ok(Wis > Con && Int > Wis);

  await store.setBackground(IMPILTUR);
  await settle(store);
  assert.equal(store.hp, plain - Con + Wis, 'Wisdom in place of Constitution');

  await store.setBackground(AUSPICIOUS_BIRTH); // the highest score, whichever it is
  await settle(store);
  assert.equal(store.hp, plain - Con + Int);
  const { [KEY]: _dropped, ...rest } = store.resolvedChoices; // an older save: the two backgrounds' special case
  store.resolvedChoices = rest;
  store.recompute();
  assert.equal(store.hp, plain - Con + Int);

  await store.setBackground(DURPAR);
  await settle(store);
  assert.equal(store.hp, plain);
});

test('the benefit\'s own picks are asked for on the Details step (Gritty Sergeant\'s weapon, Noble Scion\'s skill)', async () => {
  const { store } = await hero();
  const { usePendingSelections } = await import('../../packages/client/src/composables/usePendingSelections.js');
  const pending = usePendingSelections();
  const asked = (type: string) => pending.pendingItems.value.filter((p: Any) => p.selectionType === type).map((p: Any) => ({ source: p.sourceEntryId, step: pending.stepForPending(p).id }));
  const initiative = store.context.stats.get('Initiative Misc') ?? 0;

  await store.setBackground(GRITTY_SERGEANT);
  await settle(store);
  assert.equal(store.context.stats.get('Initiative Misc') ?? 0, initiative + 1);
  assert.deepEqual(asked('Proficiency'), [{ source: 'ID_INTERNAL_BACKGROUND_CHOICE_GRITTY_SERGEANT_BENEFIT', step: 'details' }]);
  assert.ok(store.backgroundBundle.some((e: Any) => e.internalId === 'ID_INTERNAL_BACKGROUND_CHOICE_GRITTY_SERGEANT_BENEFIT'), 'the Details step looks in the background\'s bundle');
  // The weapon chosen IS a proficiency (the element has no rules; holding it is the proficiency).
  assert.ok(!store.proficiencies.includes('Weapon Proficiency (Longsword)'), 'a wizard is not proficient with a longsword');
  await store.resolveChoice('Proficiency:ID_INTERNAL_BACKGROUND_CHOICE_GRITTY_SERGEANT_BENEFIT', 'ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(LONGSWORD)');
  await settle(store);
  assert.ok(store.proficiencies.includes('Weapon Proficiency (Longsword)'), store.proficiencies.join(', '));
  assert.deepEqual(asked('Proficiency'), []);

  await store.setBackground(NOBLE_SCION);
  await settle(store);
  assert.equal(store.context.stats.get('Initiative Misc') ?? 0, initiative, 'the sergeant\'s benefit went with the background');
  assert.ok(!store.proficiencies.includes('Weapon Proficiency (Longsword)'), 'and its weapon');
  assert.deepEqual(asked('Background Choice'), [{ source: 'ID_INTERNAL_BACKGROUND_CHOICE_NOBLE_SCION_BENEFIT', step: 'details' }]);
  const arcana = store.context.stats.get('Arcana Misc') ?? 0;
  await store.resolveChoice('Background Choice:ID_INTERNAL_BACKGROUND_CHOICE_NOBLE_SCION_BENEFIT', 'ID_INTERNAL_BACKGROUND_CHOICE_ARCANA');
  await settle(store);
  assert.equal(store.context.stats.get('Arcana Misc') ?? 0, arcana + 2);
  assert.deepEqual(asked('Background Choice'), []);

  // Changing the background takes the knowledge skill with it.
  await store.setBackground(DURPAR);
  await settle(store);
  assert.equal(store.context.stats.get('Arcana Misc') ?? 0, arcana);
  assert.ok(!Object.keys(store.resolvedChoices).some((k: string) => /NOBLE_SCION/.test(k)));
});

test('"Birth - Among Another Race" asks which race (it asked on no tab), then offers that race\'s skills', async () => {
  const { store, open } = await hero();
  const { usePendingSelections } = await import('../../packages/client/src/composables/usePendingSelections.js');
  const { BACKGROUND_CHOICE_TYPES } = await import('../../packages/client/src/utils/choiceTypes.js');
  const pending = usePendingSelections();
  assert.ok(BACKGROUND_CHOICE_TYPES.includes('Background Choice') && BACKGROUND_CHOICE_TYPES.includes('Proficiency'));

  await store.setBackground(AMONG_ANOTHER_RACE);
  await settle(store);
  const race = pending.pendingItems.value.find((p: Any) => p.selectionType === 'Background Choice' && p.sourceEntryId === AMONG_ANOTHER_RACE);
  assert.ok(race, 'the race is an open pick');
  assert.equal(pending.stepForPending(race).id, 'details');

  await store.resolveChoice(`Background Choice:${AMONG_ANOTHER_RACE}`, 'ID_INTERNAL_BACKGROUND_CHOICE_AMONG_ANOTHER_RACE_(DROW)');
  await settle(store);
  const skills = [...store.grantedIds].filter((id: string) => id.startsWith('ID_INTERNAL_BACKGROUND_ASSOCIATION_')).map((id: string) => store.nameMap[id]).sort();
  assert.deepEqual(skills, ['Intimidate', 'Stealth']);
  assert.equal(open(), true, 'now there is a benefit to choose');
  await store.setBackgroundBenefit('bonus', 'Stealth');
  await settle(store);
  assert.equal(pending.pendingItems.value.filter((p: Any) => p.selectionType === 'Background Choice').length, 0);
});

// 0.8.359 — owed since 0.8.358: "the fourth failed death save for Former Gladiator and Wandering Mercenary is still
// yours to count by hand". The benefit raises 'Death Saves Count' (3 at level 1) to 4; the sheet's stamp carries the
// count when it is not three, and the delve's seat reads it (heroSetup → the `fourDeathSaves` trait).
test('Former Gladiator: four failed death saves — the count is stamped for the delve, and only when it is not three', async () => {
  const { store } = await hero();
  assert.equal(store.cachedStatsSnapshot().deathSavesToDie, undefined, 'three is not stamped');
  await store.setBackground('ID_FMP_BACKGROUND_57');
  await settle(store);
  assert.match(String(store.resolvedChoices[KEY] ?? ''), /FORMER_GLADIATOR_BENEFIT$/, 'the benefit is the recorded pick');
  assert.equal(store.stats.get('Death Saves Count'), 4);
  assert.equal(store.cachedStatsSnapshot().deathSavesToDie, 4);
});
