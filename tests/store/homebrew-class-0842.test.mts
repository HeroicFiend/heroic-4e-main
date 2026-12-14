/**
 * 0.8.342 (Discord #homebrew — a user's Scythe and Shroud classes, a user's Soulknife import and their copy of
 * the Warlock): a homebrew class showed up in the builder but offered no skills and no powers.
 *
 * Two roads in, both driven through the REAL builder store with the pack served by the harness stand-in for
 * Firestore (tests/store-harness/fakeFirebaseHomebrew.mjs):
 *
 * 1. "Start from an existing class": the editor's copy of the official Warlock (utils/classFork.ts) — the
 *    compendium's fields mapped onto the editor's, the Warlock's own rules kept minus what those fields produce, and
 *    the Warlock as `_ParentClass`.
 * 2. A CBLoader .part class (the Soulknife's shape, cut down): its skill pick names its own class id, which only the
 *    pack's AppendNodes on the official skills define; it grants an official feature (Psionic Augmentation); its
 *    build pick's options are pack entries that the pack's rules name by their original ids.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { DOMParser as XmlDOMParser } from '@xmldom/xmldom';
import { createPinia, setActivePinia } from 'pinia';

(globalThis as unknown as Record<string, unknown>).DOMParser = XmlDOMParser;
const settle = (ms = 900) => new Promise(r => setTimeout(r, ms));
const WARLOCK = 'ID_FMP_CLASS_7';

function servePacks(packs: Record<string, { name: string; entries: unknown[] }>) {
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: Object.fromEntries(Object.entries(packs).map(([id, p]) => [id, { pack: { name: p.name, ownerUid: 'u' }, entries: p.entries }])),
  };
}

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  return store;
}

async function settleStore(store: { recompute(): void }) {
  store.recompute();
  await settle();
  store.recompute();
}

const ENTRY_DEFAULTS = {
  level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
  className: null, displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
  shortDescription: null, printPrereqs: null, flavor: null, description: '', rulesText: null,
};

test('a copy of the official Warlock offers its skills, keeps its rules once, and lists Warlock powers', async () => {
  const { forkedClassFields, forkedClassRules } = await import('../../packages/client/src/utils/classFork.js');
  const { readFileSync } = await import('node:fs');
  const bundle = JSON.parse(readFileSync(new URL('../data/bundles/ID_FMP_CLASS_7.json', import.meta.url), 'utf8'));
  const root = (bundle.entries ?? bundle).find((e: { internalId: string }) => e.internalId === WARLOCK);
  // The Warlock's compendium fields, verbatim (/api/entries/ID_FMP_CLASS_7).
  const f = forkedClassFields({
    'Role': 'Striker. Your attack powers are highly damaging and often weaken or hamper the target in some way.',
    'Power Source': 'Arcane. You gain your magical power from a pact you forge with a powerful, supernatural force.',
    'Key Abilities': 'Charisma, Constitution, Intelligence',
    'Hit Points at 1st Level': '12+ Constitution Score',
    'Hit Points per Level Gained': '5',
    'Healing Surges': '6+ Constitution Modifier',
    'Bonus to Defense': '+1 Reflex, +1 Will',
    'Class Skills': 'Arcana (Int), Bluff (Cha), History (Int), Insight (Wis), Intimidate (Cha), Religion (Int), Streetwise (Cha), Thievery (Dex)',
    'Trained Skills': 'From the class skills list below, choose 4 trained skills at 1st level.',
  });
  assert.equal(f.skillChoices, '4');
  assert.equal(f.role, 'Striker');
  const rules = forkedClassRules(root.rules, WARLOCK);
  assert.deepEqual(rules.map((r: { tag: string; attrs: Record<string, string> }) => `${r.tag}:${r.attrs.name ?? r.attrs.type}`),
    ['grant:ID_INTERNAL_GRANTS_WARLOCK', 'select:Build'], 'the hit point, surge, defense and skill rows give way to the fields');

  servePacks({ packW: { name: 'My Classes', entries: [{
    ...ENTRY_DEFAULTS, id: 'warlockCopy', packId: 'packW', name: 'Warlock (copy)', category: 'class',
    fields: {
      'Role': f.role, 'Power Source': f.powerSource, 'Key Abilities': f.keyAbilities,
      'HP at 1st Level': f.hpAtFirst, 'HP per Level': f.hpPerLevel, 'Healing Surges per Day': f.healingSurges,
      'Defense Bonuses': f.defenseBonuses, 'Class Skills': f.classSkills, 'Skill Choices': f.skillChoices,
      '_ParentClass': WARLOCK, '_Parent Class Name': 'Warlock',
    },
    rules,
  }] } });
  const store = await freshStore();
  await store.setClass('homebrew:packW:warlockCopy');
  store.setLevel(1);
  await settleStore(store);

  assert.equal(store.powerQueryClassName, 'Warlock', 'the Powers step lists the Warlock list');
  assert.equal(store.powerQueryClassId, WARLOCK, '"$$CLASS" picks (the build) read the Warlock');
  const skills = store.pendingSelections.find((s: { selectionType: string }) => s.selectionType === 'Skill Training');
  assert.ok(skills, 'a class-skill pick is offered');
  assert.equal(skills.count ?? skills.number, 4);
  assert.equal(String(skills.category).split('|').length, 8, 'from the eight Warlock class skills');
  assert.equal(store.stats.get('Hit Points'), 22, 'hit points from the field: 12 + Constitution 10, counted once');
  assert.equal(store.stats.get('Healing Surges'), 6, 'surges from the field, counted once');
  assert.equal(store.pendingSelections.filter((s: { selectionType: string; category?: string }) =>
    s.selectionType === 'Power' && /at-will/i.test(s.category ?? '')).length <= 1, true, 'no synthesized second pair of at-will picks');
  assert.ok(store.grantedIds.has('ID_INTERNAL_GRANTS_WARLOCK'), "the Warlock's grants (pact, curse, proficiencies) apply");
  // The grants element lives in the scaffolding; the features IT grants do not — they are fetched and evaluated, so
  // the pact pick is offered exactly as for the official Warlock.
  assert.ok(store.pendingSelections.some((s: { selectionType: string; category?: string }) =>
    s.selectionType === 'Class Feature' && s.category === 'ID_FMP_CLASS_FEATURE_777'), 'the Eldritch Pact pick is offered');
});

const SMALL_PART = `<?xml version="1.0" encoding="UTF-8"?>
<D20Rules game-system="D&amp;D4E">
<AppendNodes name="Acrobatics" type="Skill Training" internal-id="ID_INTERNAL_SKILL_TRAINING_ACROBATICS" source="Core"><Category> ID_TST_CLASS_1 </Category></AppendNodes>
<AppendNodes name="Insight" type="Skill Training" internal-id="ID_INTERNAL_SKILL_TRAINING_INSIGHT" source="Core"><Category> ID_TST_CLASS_1 </Category></AppendNodes>
<AppendNodes name="Stealth" type="Skill Training" internal-id="ID_INTERNAL_SKILL_TRAINING_STEALTH" source="Core"><Category> ID_TST_CLASS_1 </Category></AppendNodes>
<RulesElement name="Testblade" type="Class" internal-id="ID_TST_CLASS_1" source="Test">
  <specific name="Class Skills"> Acrobatics (Dex), Insight (Wis), Stealth (Dex) </specific>
  <rules>
    <grant name="ID_INTERNAL_GRANTS_TESTBLADE" type="Grants"/>
    <statadd name="_LEVEL-ONE-HPS" value="+12"/>
    <statadd name="_PER-LEVEL-HPS" value="+5"/>
    <statadd name="Healing Surges" value="+7"/>
    <select type="Skill Training" number="2" Category="ID_TST_CLASS_1"/>
  </rules>
</RulesElement>
<RulesElement name="Testblade Grants" type="Grants" internal-id="ID_INTERNAL_GRANTS_TESTBLADE" source="Test">
  <rules>
    <grant name="ID_TST_CLASS_FEATURE_1" type="Class Feature" level="1"/>
    <grant name="ID_FMP_CLASS_FEATURE_1812" type="Class Feature" level="1"/>
  </rules>
</RulesElement>
<RulesElement name="Blade Style" type="Class Feature" internal-id="ID_TST_CLASS_FEATURE_1" source="Test">
  <rules><select type="Class Feature" number="1" Category="ID_TST_CLASS_FEATURE_1"/></rules>
</RulesElement>
<RulesElement name="Keen Edge" type="Class Feature" internal-id="ID_TST_CLASS_FEATURE_2" source="Test">
  <Category> ID_TST_CLASS_FEATURE_1 </Category>
  <rules><statadd name="Keen Edge Bonus" value="+2"/></rules>
</RulesElement>
<RulesElement name="Edge Strike" type="Power" internal-id="ID_TST_POWER_1" source="Test">
  <specific name="Power Usage"> At-Will </specific>
  <specific name="Class"> ID_TST_CLASS_1 </specific>
  <specific name="Level"> 1 </specific>
  <rules><statadd name="Edge Strike Rider" value="+1" requires="ID_TST_CLASS_FEATURE_2"/></rules>
</RulesElement>
</D20Rules>`;

test('an imported CBLoader class lists its skills, applies the official feature it grants, and takes its build', async () => {
  const { parsePartFileXml, buildImportPlan } = await import('../../packages/client/src/utils/partFile.js');
  const parsed = parsePartFileXml(SMALL_PART);
  const plan = buildImportPlan(parsed.elements, new Set(), new Set());
  const entries = plan.map((p, i) => ({ ...(p.draft as object), id: `t${i}`, packId: 'packT' })) as Array<{ id: string; category: string; fields?: Record<string, string> }>;
  const overlay = entries.find(e => e.category === 'overlay');
  assert.equal(overlay?.fields?.['_Overlay Category'], 'ID_TST_CLASS_1', 'the AppendNodes keeps the category it adds');
  servePacks({ packT: { name: 'Testblade', entries } });

  const store = await freshStore();
  const cls = entries.find(e => e.category === 'class')!;
  await store.setClass(`homebrew:packT:${cls.id}`);
  store.setLevel(3);
  await settleStore(store);

  const { homebrewSkillTrainingIdsInCategory } = await import('../../packages/client/src/utils/homebrewResolve.js');
  assert.deepEqual(homebrewSkillTrainingIdsInCategory('ID_TST_CLASS_1'),
    ['ID_INTERNAL_SKILL_TRAINING_ACROBATICS', 'ID_INTERNAL_SKILL_TRAINING_INSIGHT', 'ID_INTERNAL_SKILL_TRAINING_STEALTH'],
    'the Skills step finds the class skills the pack defines');

  assert.ok(store.context.appliedEntries.some((a: { entryId: string }) => a.entryId === 'ID_FMP_CLASS_FEATURE_1812'),
    "the official Psionic Augmentation the class grants is evaluated, not just recorded");
  assert.ok((store.stats.get('Power Points') ?? 0) > 0, 'and its power points arrive');

  const build = store.pendingSelections.find((s: { selectionType: string; sourceEntryId: string }) =>
    s.selectionType === 'Class Feature' && s.sourceEntryId === 'ID_TST_CLASS_FEATURE_1');
  assert.ok(build, 'the build pick is offered');
  await store.resolveChoice(build.key ?? `${build.selectionType}:${build.sourceEntryId}`, 'ID_TST_CLASS_FEATURE_2');
  await settleStore(store);
  assert.equal(store.stats.get('Keen Edge Bonus'), 2, 'the build chosen by its original id applies');
});
