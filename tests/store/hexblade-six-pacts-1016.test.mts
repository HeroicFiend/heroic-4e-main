/**
 * 0.8.342 round 2 — all six pact weapons, through the REAL store and the real class data.
 *
 * Every pact-weapon class feature (Fey 3A, Infernal 3B, Star 3C, Fey Pact of the White Well 3D, Gloom 3731, Elemental
 * 4344) carries the same 39 bonus rows, keyed by its own weapon's base row W (a compare of the six rule lists finds
 * only the granted powers, the proficiency and the FREEBEE differ):
 *   W:attack|damage                       off-hand enhancement  +Offhand Implement Bonus   requires WearingPactBlade&WearingRod|Wand
 *   W,ID_FMP_CLASS_7:attack               Feat +1/+2/+3 (1/11/21) requires Rod/Wand Expertise or Implement Expertise
 *                                         (Rod/Wand) or Versatile Expertise (Rod/Wand) & WearingRod|Wand & WearingPactBlade
 *   W,ID_FMP_CLASS_7:damage               Feat +1/+2/+3 requires Implement Focus (Rod/Wand) & …
 *   W,ID_FMP_CLASS_7[,reflex|will]:attack Superior Implement +1 (Accurate rod/wand; Ashen/Dragontooth vs Reflex,
 *                                         Deathbone vs Will) requires its Superior Implement Training & Wearing<that implement>
 *   W,ID_FMP_CLASS_7[,Fire|Necrotic|Radiant|Lightning]:damage  Superior Implement +<that implement's value stat>
 *                                         (Ashen/Cinder/Deathbone/Defiant/Rowan; Dragontooth on any damage)
 * The expected numbers below are DERIVED FROM THOSE ROWS (the offline Character Builder is a desktop app on the
 * player's machine; it was not driven for this lane). Each case varies the implement so every branch is pinned: a
 * wand and a rod, a plain magic implement (no superior bonus at all), Accurate (+1 attack), Defiant (radiant damage),
 * Dragontooth (Reflex attack + damage), Deathbone (necrotic damage; its Will attack bonus NOT on an AC power), Rod
 * Expertise, Wand Expertise, Implement Expertise (Rod) and Implement Focus.
 *
 * The character: a level-15 Tiefling Hexblade, Cha 22 (+6), Con 20 (+5), Dex 15 (+2), Int 11 (+0); half level +7.
 * The pact weapons' equipment-details are served with migration 085's grant, as the migrated API serves them.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const HEXBLADE = 'ID_FMP_CLASS_793';
const TIEFLING = 'ID_FMP_RACE_8';

const MIGRATION = readFileSync(new URL('../../packages/db/migrations/085_pact_weapon_wearing_flag.sql', import.meta.url), 'utf8');
const MIGRATED_IDS = [...MIGRATION.matchAll(/^\s+'(ID_[A-Z0-9_]+)',?$/gm)].map(m => m[1]);
const MIGRATED_NODE = JSON.parse(/'\[(\{"tag":"grant".*?\})\]'::jsonb/.exec(MIGRATION)![1]);
const CLASS_BUNDLE = JSON.parse(readFileSync(new URL('../data/bundles/ID_FMP_CLASS_793.json', import.meta.url), 'utf8')).entries as Any[];

const st = (name: string, value: string, extra: Record<string, string> = {}) => ({ tag: 'statadd', attrs: { name, value, ...extra } });
const cat = (name: string) => ({ tag: 'grant', attrs: { name, type: 'Category' } });

// The implements, rules verbatim from the compendium rows (ids are production's entry ids).
const enchant = (id: string, internalId: string, name: string, n: number, kind: 'Rod' | 'Wand') => ({
  id, internalId, name, enhancement: n, compatibility: { type: kind },
  rawRules: [st('Offhand Implement Bonus', `+${n}`), cat(`Wearing${kind}`)],
});
const IMPLEMENTS = {
  accurateWand3: {
    id: 'eeaa042c-9a75-4b37-9b7f-f4b36329b70b', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_119', name: 'Accurate wand', weaponGroup: 'Wand', weaponProperties: 'Accurate',
    rawRules: [st('implement:attack(Accurate wand)', '+1', { type: 'Superior Implement', requires: 'Superior Implement Training (Accurate wand)' }), cat('WearingWand'), cat('WearingAccurateWand')],
    enchantment: enchant('709a5cc1-4c1c-4000-a226-5e1b37503b87', 'ID_FMP_MAGIC_ITEM_953', 'Magic Wand +3', 3, 'Wand'),
  },
  accurateRod3: {
    id: '55a39b55-0c52-4a9f-b18b-2efab2edfd6a', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_104', name: 'Accurate rod', weaponGroup: 'Rod', weaponProperties: 'Accurate',
    rawRules: [st('implement:attack(Accurate rod)', '+1', { type: 'Superior Implement', requires: 'Superior Implement Training (Accurate rod)' }), cat('WearingRod'), cat('WearingAccurateRod')],
    enchantment: { ...enchant('a8c4309c-ae98-4b2e-bfa8-3319d98e15bc', 'ID_FMP_MAGIC_ITEM_2877', 'Rod of the Infernal +3', 3, 'Rod') },
  },
  defiantRod2: {
    id: '4b6a23ce-69ed-4a71-8899-921c2af1c705', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_107', name: 'Defiant rod', weaponGroup: 'Rod', weaponProperties: 'Energized (radiant), Shielding',
    rawRules: [st('Defiant rod', '+2'), st('implement,Radiant:damage(Defiant rod)', '+Defiant rod', { type: 'Superior Implement', requires: 'Superior Implement Training (Defiant rod)' }),
      st('Defiant rod', '+1', { requires: 'Paragon Tier' }), st('Defiant rod', '+1', { requires: 'Epic Tier' }), cat('WearingRod'), cat('WearingDefiantRod')],
    enchantment: enchant('8e98e172-11b5-4f50-8cdd-7bd8ff4cc723', 'ID_FMP_MAGIC_ITEM_866', 'Magic Rod +2', 2, 'Rod'),
  },
  dragontoothWand2: {
    id: '0f26ff0c-506f-48f4-b82a-70444e618293', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_121', name: 'Dragontooth wand', weaponGroup: 'Wand', weaponProperties: 'Deadly, Unerring',
    rawRules: [st('Dragontooth wand', '+1'), st('Dragontooth wand', '+1', { requires: 'Paragon Tier' }), st('Dragontooth wand', '+1', { requires: 'Epic Tier' }),
      st('implement:damage(Dragontooth wand)', '+Dragontooth wand', { type: 'Superior Implement', requires: 'Superior Implement Training (Dragontooth wand)' }),
      st('implement,reflex:attack(Dragontooth wand)', '+1', { type: 'Superior Implement', requires: 'Superior Implement Training (Dragontooth wand)' }), cat('WearingWand'), cat('WearingDragontoothWand')],
    enchantment: enchant('7b4746bc-478f-40f7-b131-fee0f759b6ab', 'ID_FMP_MAGIC_ITEM_952', 'Magic Wand +2', 2, 'Wand'),
  },
  deathboneRod4: {
    id: '9c3880c8-cdde-40b2-9da0-e856ee3e8238', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_106', name: 'Deathbone rod', weaponGroup: 'Rod', weaponProperties: 'Energized (necrotic), Undeniable',
    rawRules: [st('Deathbone rod', '+2'), st('implement,Necrotic:damage(Deathbone rod)', '+Deathbone rod', { type: 'Superior Implement', requires: 'Superior Implement Training (Deathbone rod)' }),
      st('Deathbone rod', '+1', { requires: 'Paragon Tier' }), st('Deathbone rod', '+1', { requires: 'Epic Tier' }),
      st('implement,will:attack(Deathbone rod)', '+1', { type: 'Superior Implement', requires: 'Superior Implement Training (Deathbone rod)' }), cat('WearingRod'), cat('WearingDeathboneRod')],
    enchantment: enchant('113a73df-bcbf-4a2d-a746-648a0879cff5', 'ID_FMP_MAGIC_ITEM_868', 'Magic Rod +4', 4, 'Rod'),
  },
  rodImplement3: {
    id: '84f5b880-3693-4d7a-8d67-12eed0ab527c', internalId: 'ID_FMP_GEAR_12', name: 'Rod Implement', implementGroup: 'Rod',
    rawRules: [cat('WearingRod')],
    enchantment: enchant('d2e35b6e-df53-4b13-8671-3bc0da62c4c6', 'ID_FMP_MAGIC_ITEM_867', 'Magic Rod +3', 3, 'Rod'),
  },
};

const FEAT = {
  rodExpertise: { id: 'f-re', internalId: 'ID_FMP_FEAT_3522', name: 'Rod Expertise' },
  wandExpertise: { id: 'f-we', internalId: 'ID_FMP_FEAT_3157', name: 'Wand Expertise' },
  implementExpertiseRod: { id: 'f-ier', internalId: 'ID_INTERNAL_FEAT_IMPLEMENT_EXPERTISE_(ROD)', name: 'Implement Expertise (Rod)' },
  focusRod: { id: 'f-ifr', internalId: 'ID_INTERNAL_FEAT_IMPLEMENT_FOCUS_(ROD)', name: 'Implement Focus (Rod)' },
  focusWand: { id: 'f-ifw', internalId: 'ID_INTERNAL_FEAT_IMPLEMENT_FOCUS_(WAND)', name: 'Implement Focus (Wand)' },
  sitAccurateWand: { id: 'f-saw', internalId: 'ID_INTERNAL_FEAT_SUPERIOR_IMPLEMENT_TRAINING_(ACCURATE_WAND)', name: 'Superior Implement Training (Accurate wand)' },
  sitAccurateRod: { id: 'f-sar', internalId: 'ID_INTERNAL_FEAT_SUPERIOR_IMPLEMENT_TRAINING_(ACCURATE_ROD)', name: 'Superior Implement Training (Accurate rod)' },
  sitDefiantRod: { id: 'f-sdr', internalId: 'ID_INTERNAL_FEAT_SUPERIOR_IMPLEMENT_TRAINING_(DEFIANT_ROD)', name: 'Superior Implement Training (Defiant rod)' },
  sitDragontoothWand: { id: 'f-sdw', internalId: 'ID_INTERNAL_FEAT_SUPERIOR_IMPLEMENT_TRAINING_(DRAGONTOOTH_WAND)', name: 'Superior Implement Training (Dragontooth wand)' },
  sitDeathboneRod: { id: 'f-sbr', internalId: 'ID_INTERNAL_FEAT_SUPERIOR_IMPLEMENT_TRAINING_(DEATHBONE_ROD)', name: 'Superior Implement Training (Deathbone rod)' },
};

// The pacts' own at-will/encounter weapon-and-implement powers, fields verbatim from the compendium.
const power = (id: string, name: string, keywords: string[], usage: string, attack: string, hit: string) => ({
  id, name, keywords, attackType: 'Melee weapon', className: 'Warlock', usage, fields: { Attack: attack, Hit: hit },
});

interface PactCase {
  pact: string; packageId: string; feature: string; featureName: string; weaponId: string; reward: RegExp;
  blade: Any; implement: Any; feats: Any[]; power: Any;
  /** [term label pattern, value] — every term of the roll. */
  attack: Array<[RegExp, number]>; damage: Array<[RegExp, number]>; dice: string;
}

const W = (id: string, internalId: string, name: string, group: string, item: string, props?: string) => ({
  id, internalId, name, weaponCategory: 'Military Melee', weaponGroup: group, handsRequired: 'One-Handed',
  ...(props ? { weaponProperties: props } : {}), rawRules: [], equippedSlot: 'mainHand', acquiredFree: true, grantedBy: item, goldCost: 0,
});

const BASE_ATTACK: Array<[RegExp, number]> = [[/^Cha mod$/, 6], [/½ level/, 7]];

const CASES: PactCase[] = [
  {
    pact: 'Fey', packageId: 'ID_WOG_HEXBLADE_TRAIT_PACKAGE_1', feature: 'ID_WOG_HEXBLADE_CLASS_FEATURE_3A', featureName: 'Fey Pact Weapon',
    weaponId: 'ID_WOG_HEXBLADE_TRAIT_WEAPON_1', reward: /^Fey Pact Reward$/,
    blade: W('405a531d-1ce4-47e9-8e4d-27fbfb83ce19', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_1', "Blade of Winter's Mourning", 'Light Blade', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_1_ITEM'),
    implement: IMPLEMENTS.accurateWand3, feats: [FEAT.wandExpertise, FEAT.focusWand, FEAT.sitAccurateWand],
    power: power('ID_FMP_POWER_13670', 'Icy Skewer', ['Arcane', 'Cold', 'Implement', 'Weapon'], 'At-Will', 'Charisma vs. AC',
      "1[W] + Charisma modifier cold damage. You gain a +2 power bonus to all defenses against the target's attacks until the end of your next turn.\rLevel 21: 2[W] + Charisma modifier cold damage."),
    // Fey Pact Weapon: 1d10, proficiency +3. Wand Expertise +2 (11th), Accurate wand +1; the wand's +3.
    attack: [...BASE_ATTACK, [/proficiency/, 3], [/^Fey Pact Weapon \(off-hand enhancement\)$/, 3], [/^Fey Pact Weapon \(Feat\)$/, 2], [/^Fey Pact Weapon \(Superior Implement\)$/, 1]],
    // Fey Pact Reward = Dex +2, +2 at 5th, +2 at 15th = 6; Implement Focus (Wand) +2 (11th).
    damage: [[/^Cha mod$/, 6], [/^Fey Pact Reward$/, 6], [/^Fey Pact Weapon \(off-hand enhancement\)$/, 3], [/^Fey Pact Weapon \(Feat\)$/, 2]],
    dice: '1d10',
  },
  {
    pact: 'Infernal', packageId: 'ID_WOG_HEXBLADE_TRAIT_PACKAGE_2', feature: 'ID_WOG_HEXBLADE_CLASS_FEATURE_3B', featureName: 'Infernal Pact Weapon',
    weaponId: 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2', reward: /^Infernal Pact Reward$/,
    blade: W('66716610-e461-42cd-aa09-adf8df658538', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2', 'Blade of Annihilation', 'Heavy Blade', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2_ITEM'),
    implement: IMPLEMENTS.accurateRod3, feats: [FEAT.rodExpertise, FEAT.focusRod, FEAT.sitAccurateRod],
    power: power('ID_FMP_POWER_13680', 'Soul Eater', ['Arcane', 'Implement', 'Necrotic', 'Weapon'], 'At-Will', 'Charisma vs. AC',
      '1[W] + Charisma modifier necrotic damage, and you gain a +2 power bonus to your next attack roll against the target before the end of your next turn.\rLevel 21: 2[W] + Charisma modifier necrotic damage.'),
    attack: [...BASE_ATTACK, [/proficiency/, 2], [/^Infernal Pact Weapon \(off-hand enhancement\)$/, 3], [/^Infernal Pact Weapon \(Feat\)$/, 2], [/^Infernal Pact Weapon \(Superior Implement\)$/, 1]],
    // Infernal Pact Reward = Con +5, +2, +2 = 9.
    damage: [[/^Cha mod$/, 6], [/^Infernal Pact Reward$/, 9], [/^Infernal Pact Weapon \(off-hand enhancement\)$/, 3], [/^Infernal Pact Weapon \(Feat\)$/, 2]],
    dice: '1d12',
  },
  {
    pact: 'Star', packageId: 'ID_WOG_HEXBLADE_TRAIT_PACKAGE_3', feature: 'ID_WOG_HEXBLADE_CLASS_FEATURE_3C', featureName: 'Star Pact Weapon',
    weaponId: 'ID_WOG_HEXBLADE_TRAIT_WEAPON_3', reward: /^Star Pact Reward$/,
    blade: W('e9a31f2e-2f88-4192-98d8-71cadd22aecc', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_3', 'Starshadow Blade', 'Heavy Blade', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_3_ITEM'),
    implement: IMPLEMENTS.defiantRod2, feats: [FEAT.rodExpertise, FEAT.focusRod, FEAT.sitDefiantRod],
    power: power('ID_FMP_POWER_13722', 'Resplendent Blade', ['Arcane', 'Implement', 'Radiant', 'Weapon'], 'At-Will', 'Charisma vs. AC',
      '1[W] + Charisma modifier radiant damage, and one enemy adjacent to the target takes radiant damage equal to your Intelligence modifier.\rLevel 21: 2[W] + Charisma modifier radiant damage.'),
    // Star Pact Weapon: 1d10, +3. Defiant rod has no attack row — only its radiant damage (+2, +1 paragon = 3).
    attack: [...BASE_ATTACK, [/proficiency/, 3], [/^Star Pact Weapon \(off-hand enhancement\)$/, 2], [/^Star Pact Weapon \(Feat\)$/, 2]],
    // Star Pact Reward = Int +0, +2, +2 = 4.
    damage: [[/^Cha mod$/, 6], [/^Star Pact Reward$/, 4], [/^Star Pact Weapon \(off-hand enhancement\)$/, 2], [/^Star Pact Weapon \(Feat\)$/, 2], [/^Star Pact Weapon \(Superior Implement\)$/, 3]],
    dice: '1d10',
  },
  {
    pact: 'Fey Pact of the White Well', packageId: 'ID_WOG_HEXBLADE_TRAIT_PACKAGE_4', feature: 'ID_WOG_HEXBLADE_CLASS_FEATURE_3D', featureName: 'Fey Pact of the White Well Weapon',
    weaponId: 'ID_WOG_HEXBLADE_TRAIT_WEAPON_4', reward: /^Fey Pact of the White Well Reward$/,
    blade: W('93d9b772-5136-46a4-8b00-9cab134e8230', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_4', 'Sword of the White Well', 'Heavy Blade', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_4_ITEM'),
    implement: IMPLEMENTS.dragontoothWand2, feats: [FEAT.wandExpertise, FEAT.sitDragontoothWand],
    power: power('ID_FMP_POWER_13746', 'Moonfire Blade', ['Arcane', 'Implement', 'Radiant', 'Weapon'], 'At-Will', 'Charisma vs. Reflex',
      '1[W] + Charisma modifier radiant damage. If the target ends its next turn adjacent to you, it takes radiant damage equal to your Dexterity modifier.\rLevel 21: 2[W] + Charisma modifier radiant damage.'),
    // 1d12, +2. Dragontooth: +1 vs Reflex; damage +1, +1 paragon = 2. No Implement Focus taken: no feat damage.
    attack: [...BASE_ATTACK, [/proficiency/, 2], [/^Fey Pact of the White Well Weapon \(off-hand enhancement\)$/, 2], [/^Fey Pact of the White Well Weapon \(Feat\)$/, 2], [/^Fey Pact of the White Well Weapon \(Superior Implement\)$/, 1]],
    // White Well Reward = Dex +2, +2, +2 = 6.
    damage: [[/^Cha mod$/, 6], [/^Fey Pact of the White Well Reward$/, 6], [/^Fey Pact of the White Well Weapon \(off-hand enhancement\)$/, 2], [/^Fey Pact of the White Well Weapon \(Superior Implement\)$/, 2]],
    dice: '1d12',
  },
  {
    pact: 'Gloom', packageId: 'ID_FMP_TRAIT_PACKAGE_827', feature: 'ID_FMP_CLASS_FEATURE_3731', featureName: 'Gloom Pact Weapon',
    weaponId: 'ID_FMP_WEAPON_163', reward: /^Gloom Pact Reward/,
    blade: W('3cf02d26-64a8-4c30-b4c1-87d5dc020644', 'ID_FMP_WEAPON_163', 'Scourge of Exquisite Agony', 'Flail', 'ID_HOS_GLOOM_PACT_WEAPON_ITEM', 'Reach'),
    implement: IMPLEMENTS.deathboneRod4, feats: [FEAT.implementExpertiseRod, FEAT.focusRod, FEAT.sitDeathboneRod],
    power: power('ID_FMP_POWER_13963', 'Flesh Rend', ['Arcane', 'Implement', 'Necrotic', 'Shadow', 'Weapon'], 'At-Will', 'Charisma vs. AC',
      '1[W] + Charisma modifier necrotic damage, and you can slide the target 1 square. The target takes a -2 penalty to attack rolls until the start of your next turn.\r\tLevel 21: 2[W] + Charisma modifier necrotic damage.'),
    // Gloom Pact Weapon: 1d10, +2. Implement Expertise (Rod) +2. Deathbone's +1 is vs WILL — not on this AC power.
    attack: [...BASE_ATTACK, [/proficiency/, 2], [/^Gloom Pact Weapon \(off-hand enhancement\)$/, 4], [/^Gloom Pact Weapon \(Feat\)$/, 2]],
    // Gloom Pact Reward = Dex +2, +2, +2 = 6; Deathbone necrotic +2, +1 paragon = 3.
    damage: [[/^Cha mod$/, 6], [/^Gloom Pact Reward/, 6], [/^Gloom Pact Weapon \(off-hand enhancement\)$/, 4], [/^Gloom Pact Weapon \(Feat\)$/, 2], [/^Gloom Pact Weapon \(Superior Implement\)$/, 3]],
    dice: '1d10',
  },
  {
    pact: 'Elemental', packageId: 'ID_FMP_TRAIT_PACKAGE_957', feature: 'ID_FMP_CLASS_FEATURE_4344', featureName: 'Elemental Pact Weapon',
    weaponId: 'ID_FMP_WEAPON_171', reward: /^Elemental Pact Reward$/,
    blade: W('94208c92-c7f3-477f-8417-994e4819fae4', 'ID_FMP_WEAPON_171', 'Blade of Chaos', 'Heavy Blade', 'ID_TIV_HEXBLADE_TRAIT_WEAPON_BLADE_OF_CHAOS', 'High Crit'),
    implement: IMPLEMENTS.rodImplement3, feats: [FEAT.rodExpertise, FEAT.focusRod],
    power: power('ID_FMP_POWER_16259', 'Elemental Wrath', ['Arcane', 'Aura', 'Elemental', 'Implement', 'Varies', 'Weapon'], 'Encounter', 'Charisma vs. Reflex',
      "2[W] + Charisma modifier damage, and the target loses any resistance or immunity to this power's damage type until the end of your next turn.\r\tLevel 13: 3[W] + Charisma modifier damage.\r\tLevel 23: 4[W] + Charisma modifier damage."),
    // Blade of Chaos: 2d4, +3; 3[W] at 13th = 6d4. A plain magic rod: no superior-implement bonus.
    attack: [...BASE_ATTACK, [/proficiency/, 3], [/^Elemental Pact Weapon \(off-hand enhancement\)$/, 3], [/^Elemental Pact Weapon \(Feat\)$/, 2]],
    // Elemental Pact Reward = Con +5, +2, +2 = 9.
    damage: [[/^Cha mod$/, 6], [/^Elemental Pact Reward$/, 9], [/^Elemental Pact Weapon \(off-hand enhancement\)$/, 3], [/^Elemental Pact Weapon \(Feat\)$/, 2]],
    dice: '6d4',
  },
];

function hexblade(c: PactCase) {
  return {
    version: 3, level: 15, classInternalId: HEXBLADE, raceInternalId: TIEFLING,
    baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 10, Wis: 11, Cha: 16 },
    resolvedChoices: {
      'Race Ability Bonus:ID_FMP_RACE_8': 'Constitution',
      'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Cha', 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:1': 'Con',
      'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:0': 'Cha', 'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:1': 'Con',
      'Ability Increase (Level 14):ID_INTERNAL_LEVEL_14:0': 'Cha', 'Ability Increase (Level 14):ID_INTERNAL_LEVEL_14:1': 'Con',
      'Trait Package:ID_WOG_HEXBLADE_CLASS_FEATURE_0': c.packageId,
    },
    trainedSkills: [], selectedFeats: c.feats, selectedPowers: {},
    selectedEquipment: [c.blade, { ...c.implement, equippedSlot: 'implement', acquiredFree: true, goldCost: 0 }],
    grantedEquipmentSeen: [c.blade.grantedBy],
  };
}

function serveMigratedPactWeapons() {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const res = await inner(input, init);
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('/api/interpreter/equipment-details') || !res.ok) return res;
    const body = await res.json();
    for (const it of body.items ?? []) {
      if (MIGRATED_IDS.includes(it.internalId) && !(it.rawRules ?? []).some((n: Any) => n.attrs?.name === 'WearingPactBlade')) {
        it.rawRules = [...(it.rawRules ?? []), MIGRATED_NODE];
      }
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = inner; } };
}

const tick = () => new Promise(r => setTimeout(r, 50));
async function eventually<T>(fn: () => T, timeoutMs = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return fn();
    await tick();
  }
}

const termsOf = (terms: Any[]) => terms.map(t => `${t.value > 0 ? '+' : ''}${t.value} ${t.label}`).join(', ');
const sum = (rows: Array<[RegExp, number]>) => rows.reduce((s, [, v]) => s + v, 0);

/** The terms of the roll, exactly: every expected term once, nothing else. */
function assertTerms(actual: Any[], expected: Array<[RegExp, number]>, what: string) {
  const left = [...actual];
  for (const [re, value] of expected) {
    const i = left.findIndex(t => re.test(t.label) && t.value === value);
    assert.ok(i >= 0, `${what}: no ${re} ${value} in ${termsOf(actual)}`);
    left.splice(i, 1);
  }
  assert.deepEqual(left.map(t => `${t.value} ${t.label}`), [], `${what}: unexpected terms`);
}

for (const c of CASES) {
  test(`${c.pact} pact: the pact weapon carries the implement's enhancement, the feats and the superior implement, as its feature's rows say`, async () => {
    // The feature's own rows name this pact's weapon (the expectations above are read off them).
    const feature = CLASS_BUNDLE.find(e => e.internalId === c.feature);
    assert.equal(feature?.name, c.featureName);
    const names = new Set((feature.rules as Any[]).filter(r => r.tag === 'statadd').map(r => r.attrs.name));
    for (const key of [`${c.weaponId}:attack`, `${c.weaponId}:damage`, `${c.weaponId},ID_FMP_CLASS_7:attack`, `${c.weaponId},ID_FMP_CLASS_7:damage`]) {
      assert.ok(names.has(key), `${c.feature} carries ${key}`);
    }
    assert.ok(MIGRATED_IDS.includes(c.weaponId), 'migration 085 flags this pact weapon');

    const net = serveMigratedPactWeapons();
    try {
      setActivePinia(createPinia());
      localStorage.clear();
      const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
      const store: Any = useBuilderV3Store();
      await store.init();
      assert.ok(await store.restoreFromPayload(structuredClone(hexblade(c)), c.pact, null), store.error ?? 'restore failed');
      await eventually(() => (store.selectedEquipmentList.find((e: Any) => e.internalId === c.weaponId)?.rawRules ?? []).length > 0);
      store.recompute();
      assert.ok(store.context.grantedIds.has(c.feature), `${c.featureName} is granted`);
      assert.ok(store.context.grantedNames.has('WearingPactBlade'), 'the pact weapon is in hand');

      const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
      const scope = effectScope();
      const pm: Any = scope.run(() => usePowerMath())!;
      try {
        await eventually(() => pm.weapon.value?.name === c.blade.name && pm.weapon.value?.damageDice ? true : null);
        const wu = pm.workupFor(c.power);
        assertTerms(wu.attack?.terms ?? [], c.attack, `${c.power.name} attack`);
        assert.equal(wu.attack?.total, sum(c.attack));
        assertTerms(wu.damage?.terms ?? [], c.damage, `${c.power.name} damage`);
        assert.equal(wu.damage?.expression, `${c.dice}+${sum(c.damage)}`);
      } finally { scope.stop(); }

      // The save stamp the delve seat reads carries the same pact bonuses, off the weapon hand.
      const stamp = store.cachedStatsSnapshot();
      const riders = (stamp.attackRiders as Any[]).filter(r => r.src.startsWith(c.featureName));
      assert.ok(riders.length > 0 && riders.every(r => r.w === 'weapon'), JSON.stringify(riders));
      const best = (t: string, re: RegExp) => riders.filter(r => r.t === t && re.test(r.src)).reduce((m, r) => Math.max(m, r.v), 0);
      for (const [re, v] of c.attack.filter(([re]) => re.source.includes('Pact Weapon'))) {
        // A typed rider can be stamped wider than one power (the Superior Implement's Reflex/Will scope rides the
        // rider's `defense`); the value is what the card adds.
        assert.equal(best('attack', new RegExp(re.source.replace(/^\^|\$$/g, ''))), v, `${re} rider`);
      }
    } finally { net.restore(); }
  });
}
