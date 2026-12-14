/**
 * 0.8.349 lane B-RULES (qewUw6Zj0nWbsbU5zYrm) — the half-elf's Dilettante power through the REAL store.
 *
 * A level-1 Half-Elf Bard (the reporter's build, trimmed to the rules: race, class, choices, feats, powers and the
 * worn gear — no names) whose Dilettante pick is Chilling Cloud (ID_FMP_POWER_7406, a wizard at-will: "Intelligence vs.
 * Fortitude", "Intelligence modifier cold damage"), with Adept Dilettante (ID_FMP_FEAT_2871: Con, Wis or Cha on its
 * attack and damage rolls) and Battle Song Expertise (ID_FMP_FEAT_3740: +1 to implement attacks with a wand).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules-dilettante-1103.test.mts
 *      (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const PAYLOAD: Any = {
 "version": 3,
 "level": 1,
 "raceInternalId": "ID_FMP_RACE_6",
 "classInternalId": "ID_FMP_CLASS_104",
 "baseAbilities": {
  "Str": 8,
  "Cha": 16,
  "Con": 16,
  "Int": 12,
  "Wis": 10,
  "Dex": 12
 },
 "resolvedChoices": {
  "Class Feature:ID_INTERNAL_GRANTS_BARD": "ID_FMP_CLASS_FEATURE_4139",
  "Power:ID_FMP_RACIAL_TRAIT_643": "ID_FMP_POWER_7406",
  "Racial Trait:ID_FMP_RACIAL_TRAIT_3482": "ID_FMP_RACIAL_TRAIT_643",
  "Language:ID_FMP_RACE_6": "ID_FMP_LANGUAGE_2",
  "Background Skill:Arcana": "bonus",
  "Class Feature:ID_FMP_CLASS_FEATURE_4139:1": "ID_FMP_CLASS_FEATURE_4143",
  "Class Feature:ID_FMP_CLASS_FEATURE_4139:0": "ID_FMP_CLASS_FEATURE_4140",
  "Class Feature:ID_FMP_CLASS_FEATURE_700": "ID_FMP_CLASS_FEATURE_1124",
  "Race Ability Bonus:ID_FMP_RACE_6": "Charisma"
 },
 "trainedSkills": [
  "Bluff",
  "Diplomacy",
  "Religion",
  "Streetwise"
 ],
 "selectedPowers": {
  "At-Will:0": {
   "name": "Misdirected Mark",
   "id": "a0ad4cc1-979d-4c23-af16-dd5b400755eb",
   "className": "Bard",
   "internalId": "ID_FMP_POWER_2365"
  },
  "At-Will:1": {
   "className": "Bard",
   "id": "f437106a-e776-4d11-a849-962aee3d6a87",
   "name": "Vicious Mockery",
   "internalId": "ID_FMP_POWER_2780"
  },
  "Encounter:0": {
   "internalId": "ID_FMP_POWER_6608",
   "name": "Thunder's Calling",
   "className": "Bard",
   "id": "9ad1495a-ce24-4d63-827a-f90424fbb02b"
  },
  "Daily:0": {
   "id": "9f48bef5-6095-4f56-9a67-f7eb38ca6e30",
   "internalId": "ID_FMP_POWER_4989",
   "className": "Bard",
   "name": "Stirring Shout"
  }
 },
 "selectedFeats": [
  {
   "name": "Battle Song Expertise",
   "internalId": "ID_FMP_FEAT_3740",
   "id": "6fdc8c18-b88f-415e-869d-6e8e1d7dfa5f"
  },
  {
   "id": "7893f67b-25c4-4eca-95cf-99445ead51ab",
   "name": "Skill Focus (Arcana)",
   "internalId": "ID_INTERNAL_FEAT_SKILL_FOCUS_(ARCANA)"
  },
  {
   "internalId": "ID_INTERNAL_FEAT_SKILL_FOCUS_(DIPLOMACY)",
   "name": "Skill Focus (Diplomacy)",
   "id": "ca18181d-f220-42ce-a77e-46bc35aded12"
  },
  {
   "internalId": "ID_FMP_FEAT_2871",
   "name": "Adept Dilettante",
   "id": "955cca68-6bb2-466b-810a-c6445e29c3c3"
  }
 ],
 "classBaseKeyAbilities": "Charisma, Intelligence, Constitution",
 "buildKeyAbilities": "",
 "alignment": "Good",
 "backgroundName": "ID_FMP_BACKGROUND_160",
 "selectedEquipment": [
  {
   "itemSlot": "Body",
   "name": "Chainmail",
   "weaponCategory": null,
   "armorCategory": "Chain",
   "internalId": "ID_FMP_ARMOR_4",
   "equippedSlot": "armor",
   "isDoubleWeapon": false,
   "shieldBonus": null,
   "checkPenalty": -1,
   "speedPenalty": -1,
   "armorType": "Heavy",
   "implementGroup": null,
   "rawRules": [
    {
     "attrs": {
      "name": "Armor Class",
      "value": "6",
      "type": "Armor"
     },
     "tag": "statadd"
    },
    {
     "attrs": {
      "value": "-1",
      "name": "Armor Penalty",
      "type": "Chain"
     },
     "tag": "statadd"
    },
    {
     "tag": "statadd",
     "attrs": {
      "value": "-1",
      "name": "Speed",
      "type": "Armor"
     }
    },
    {
     "tag": "statadd",
     "attrs": {
      "requires": "!Armor Proficiency (Chainmail)",
      "value": "-2",
      "name": "attack rolls"
     }
    },
    {
     "attrs": {
      "requires": "!Armor Proficiency (Chainmail)",
      "name": "Reflex Defense",
      "value": "-2"
     },
     "tag": "statadd"
    },
    {
     "tag": "statadd",
     "attrs": {
      "name": "Armor Class",
      "type": "Misc",
      "requires": "Companion Class",
      "value": "-6"
     }
    }
   ],
   "handsRequired": null,
   "weaponGroup": null,
   "goldCost": 40,
   "id": "9e47a6e0-07d2-487f-88f2-14b8d919030f",
   "armorBonus": 6,
   "enhancement": null,
   "weaponProperties": null
  },
  {
   "enhancement": null,
   "itemSlot": "Off-hand",
   "handsRequired": null,
   "armorType": null,
   "name": "Wand Implement",
   "implementGroup": null,
   "internalId": "ID_FMP_GEAR_14",
   "weaponGroup": null,
   "weaponProperties": null,
   "rawRules": [
    {
     "tag": "grant",
     "attrs": {
      "name": "WearingWand",
      "type": "Category"
     }
    }
   ],
   "goldCost": 7,
   "armorCategory": null,
   "id": "1795ad32-9c60-4078-8be5-5d97a6e31f5e",
   "armorBonus": null,
   "isDoubleWeapon": false,
   "shieldBonus": null,
   "equippedSlot": "implement",
   "weaponCategory": null
  },
  {
   "armorCategory": "Light Shields",
   "implementGroup": null,
   "weaponGroup": null,
   "name": "Light Shield",
   "itemSlot": "Off-hand",
   "enhancement": null,
   "internalId": "ID_FMP_ARMOR_7",
   "armorType": "Shield",
   "goldCost": 5,
   "armorBonus": null,
   "handsRequired": null,
   "rawRules": [
    {
     "tag": "statadd",
     "attrs": {
      "value": "+1",
      "name": "Light Shield Defense Bonus"
     }
    },
    {
     "tag": "statadd",
     "attrs": {
      "type": "Shield",
      "name": "Armor Class",
      "value": "+Light Shield Defense Bonus",
      "requires": "Shield Proficiency (Light)"
     }
    },
    {
     "attrs": {
      "requires": "Shield Proficiency (Light)",
      "type": "Shield",
      "value": "+Light Shield Defense Bonus",
      "name": "Reflex Defense"
     },
     "tag": "statadd"
    },
    {
     "tag": "statadd",
     "attrs": {
      "type": "Shield Contribution",
      "name": "Shield Bonus",
      "value": "1"
     }
    },
    {
     "attrs": {
      "type": "Light Shield Defense Bonus",
      "name": "Light Shield Defense Bonus",
      "requires": "Companion Class",
      "value": "-1"
     },
     "tag": "statadd"
    }
   ],
   "weaponCategory": null,
   "weaponProperties": null,
   "id": "3e2dcdc2-13f1-4cc8-b9af-e209cd7d2a74",
   "equippedSlot": "shield",
   "shieldBonus": 1,
   "isDoubleWeapon": false
  }
 ]
};

/** Chilling Cloud as prod serves it (d7f89158-3311-4f2c-b670-d32b95b7332c). */
const CHILLING_CLOUD = {
  id: 'ID_FMP_POWER_7406', name: 'Chilling Cloud', keywords: ['Arcane', 'Cold', 'Evocation', 'Implement'],
  attackType: 'Area burst 1 within 10 squares', className: 'Wizard', usage: 'At-Will',
  fields: {
    Attack: 'Intelligence vs. Fortitude', Hit: 'Intelligence modifier cold damage.', Keywords: 'Arcane, Cold, Evocation, Implement',
    'Power Usage': 'At-Will', 'Attack Type': 'Area burst 1 within 10 squares', Class: 'ID_FMP_CLASS_9',
  },
};

const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

async function seat(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload(JSON.parse(JSON.stringify(payload)), 'b-rules dilettante', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

async function powerMath() {
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm = scope.run(() => usePowerMath())!;
  return { pm, stop: () => scope.stop() };
}

test('sheet: the Dilettante pick is an Encounter power, and Adept Dilettante puts Con on its attack AND damage', async () => {
  const store = await seat(PAYLOAD);
  assert.equal(store.powerUsageOverrides.get('id_fmp_power_7406'), 'Encounter');
  assert.equal(store.powerUsageOverrides.get('chilling cloud'), 'Encounter');
  const { pm, stop } = await powerMath();
  try {
    for (let i = 0; i < 40 && !pm.implement.value; i++) await new Promise(r => setTimeout(r, 50));
    const wu = pm.workupFor(CHILLING_CLOUD);
    // Con 18 (+4) beats Int 12 (+1); Battle Song Expertise's +1 with the wand reaches the borrowed power.
    assert.equal(wu.attack?.ability, 'Con', JSON.stringify(wu.attack));
    assert.equal(wu.attack?.total, 5, JSON.stringify(wu.attack));
    assert.ok(wu.attack?.terms.some((t: Any) => /Battle Song Expertise/.test(t.label) && t.value === 1), JSON.stringify(wu.attack?.terms));
    assert.equal(wu.damage?.expression, '4', JSON.stringify(wu.damage));
  } finally { stop(); }
});

test('table and delve: the stamp carries the usage and the abilities; the bar card reads Encounter, +5, 4 damage', async () => {
  const store = await seat(PAYLOAD);
  const stamp = store.cachedStatsSnapshot();
  assert.equal(stamp.powerUsages?.['id_fmp_power_7406'], 'Encounter');
  assert.deepEqual(stamp.powerAbilities?.['id_fmp_power_7406'], ['Constitution', 'Wisdom', 'Charisma']);
  const { ref } = await import('vue');
  const { usePowerUsage, savedBuildPowerModifications, withStampedPowerUsages } = await import('../../packages/client/src/composables/usePowerUsage.js');
  const build = ref(JSON.parse(JSON.stringify(PAYLOAD)));
  const details = ref(new Map([['ID_FMP_POWER_7406', { fields: CHILLING_CLOUD.fields }]]));
  // VttPage's playerPowerModifications — the delve seat builds the same rows from its bundles (heroSetup).
  const mods = ref(withStampedPowerUsages(savedBuildPowerModifications(build.value), stamp.powerUsages, stamp.powerAbilities));
  const pu = usePowerUsage(build, details as Any, ref(stamp.abilities), ref(stamp.grantedPowers),
    ref({ attackRiders: stamp.attackRiders, proficiencies: stamp.proficiencies, keyAbilityChannels: stamp.keyAbilityChannels }), undefined, mods as Any);
  const cc: Any = pu.powers.value.find((p: Any) => p.name === 'Chilling Cloud');
  assert.ok(cc, 'on the bar');
  assert.equal(cc.usage, 'encounter');
  assert.equal(cc.computedAttackBonus, 5);
  assert.equal(cc.computedDamageExpression, '4');
});
