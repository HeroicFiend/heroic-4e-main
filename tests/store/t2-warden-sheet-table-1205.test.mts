/**
 * 0.8.363 (lane T2, item 2 — "the +6 that should be +7"): lane P's browser probe showed a user's warforged warden (a
 * warhammer, Bludgeon Expertise) with "1d20+6 vs AC" on every card at the campaign table, where +7 was expected.
 *
 * Which number is right, from the printed feats and the sheet's own numbers:
 *   Strength 16 + 2 (warforged) = 18 → +4; warhammer proficiency +2; half of level 1 = 0; Bludgeon Expertise "+1 feat
 *   bonus to weapon attack rolls that you make with a hammer or a mace" (heroic tier) → +7. The sheet (usePowerMath, the
 *   builder store's own stats) says +7; the table's card (usePowerUsage), fed the stamp a real save writes
 *   (deriveCharacterSnapshot → cachedStats.attackRiders carries the feat's hammer and mace riders) says +7 for every
 *   card. The table was right.
 *
 * The +6 was the probe's own seed: it wrote `cachedStats` by hand (abilities, defenses, grantedPowers) with a current
 * stampVersion and NO attackRiders, so the table — which reads the feat's bonus from the stamp, as the delve's seat does
 * — had no expertise to add, and a current stampVersion stopped the table's own re-derivation (utils/refreshStamp). The
 * last test pins that: the same character with the hand seed's stamp reads +6.
 *
 * This compares the sheet and the table for the character across EVERY card it has (the Effect-first Roots of Stone's
 * nested attack included, the way the sheet works it out — utils/stageAttack). The build is the reporter's choices
 * (class, race, ability scores, feats, powers, the three items the character wields; no background, deity, notes or gold).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/t2-warden-sheet-table-1205.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope, ref } from 'vue';

type Any = any;
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets') || line.includes('[stamp]')) return;
  realWarn(...args);
};
const tick = () => new Promise(r => setTimeout(r, 50));

const PAYLOAD: Any = {
 "version": 3,
 "level": 1,
 "classInternalId": "ID_FMP_CLASS_134",
 "raceInternalId": "ID_FMP_RACE_28",
 "themeName": "ID_FMP_THEME_851",
 "baseAbilities": {
  "Str": 16,
  "Wis": 12,
  "Int": 8,
  "Dex": 12,
  "Con": 16,
  "Cha": 10
 },
 "resolvedChoices": {
  "Race Ability Bonus:ID_FMP_RACE_28": "Strength",
  "Class Feature:ID_FMP_CLASS_FEATURE_1281": "ID_FMP_CLASS_FEATURE_1317"
 },
 "classBaseKeyAbilities": "Strength, Constitution, Wisdom",
 "trainedSkills": [
  "Endurance",
  "Perception",
  "Heal"
 ],
 "selectedFeats": [
  {
   "id": "b52881f1-d2f7-43ec-9953-e2ac9dd84266",
   "name": "Mark of Warding",
   "internalId": "ID_FMP_FEAT_1398"
  },
  {
   "name": "Bludgeon Expertise",
   "internalId": "ID_FMP_FEAT_3123",
   "id": "75ff49b7-f2cc-4ff9-8370-3b275419ae31"
  }
 ],
 "selectedPowers": {
  "At-Will:0": {
   "id": "0999ce0a-c884-4c71-a3c4-c5a6aed557ce",
   "className": "Warden",
   "name": "Weight of Earth",
   "internalId": "ID_FMP_POWER_5098"
  },
  "At-Will:1": {
   "className": "Warden",
   "name": "Thorn Strike",
   "internalId": "ID_FMP_POWER_5097",
   "id": "9f0e6065-5361-4ce3-9feb-0fea92d0d822"
  },
  "Daily:0": {
   "name": "Form of Winter's Herald",
   "id": "14a202e0-5a3f-417a-9fe8-1adf9e994372",
   "className": "Warden",
   "internalId": "ID_FMP_POWER_5106"
  },
  "Encounter:0": {
   "id": "cdb09c4a-fb4f-4474-b17c-e8270c5ebf10",
   "internalId": "ID_FMP_POWER_9819",
   "className": "Warden",
   "name": "Roots of Stone"
  }
 },
 "earnedFeatSlots": 2,
 "bonusFeatSlots": 1,
 "earnedPowerSlots": {
  "Daily": 1,
  "Encounter": 1,
  "At-Will": 2
 },
 "campaignSetting": "nentir",
 "campaignWorlds": [
  "nentir"
 ],
 "selectedEquipment": [
  {
   "isDoubleWeapon": false,
   "weaponProperties": null,
   "armorCategory": "Hide",
   "weaponGroup": null,
   "implementGroup": null,
   "enhancement": null,
   "propertyEffects": [],
   "compatibilityBase": {
    "weaponProperties": "",
    "name": "Hide Armor",
    "armorCategory": "Hide",
    "internalId": "ID_FMP_ARMOR_3",
    "sourceEntryId": "e92abca7-75b6-4853-8115-848fccc0fbf4",
    "armorType": "Light"
   },
   "itemSlot": "Body",
   "handsRequired": null,
   "armorType": "Light",
   "rawRules": [
    {
     "tag": "statadd",
     "attrs": {
      "name": "Armor Class",
      "value": "3",
      "type": "Armor"
     }
    },
    {
     "tag": "statadd",
     "attrs": {
      "type": "Hide",
      "value": "-1",
      "name": "Armor Penalty"
     }
    },
    {
     "attrs": {
      "value": "-2",
      "requires": "!Armor Proficiency (Hide)",
      "name": "attack rolls"
     },
     "tag": "statadd"
    },
    {
     "tag": "statadd",
     "attrs": {
      "name": "Reflex Defense",
      "requires": "!Armor Proficiency (Hide)",
      "value": "-2"
     }
    },
    {
     "tag": "statadd",
     "attrs": {
      "type": "Misc",
      "requires": "Companion Class",
      "value": "-3",
      "name": "Armor Class"
     }
    }
   ],
   "weaponCategory": null,
   "internalId": "ID_FMP_ARMOR_3",
   "shieldBonus": null,
   "goldCost": 30,
   "name": "Hide Armor",
   "equippedSlot": "armor",
   "armorBonus": 3,
   "id": "e92abca7-75b6-4853-8115-848fccc0fbf4",
   "checkPenalty": -1
  },
  {
   "itemSlot": "One-hand",
   "equippedSlot": "mainHand",
   "weaponCategory": "Military Melee",
   "rawRules": [],
   "internalId": "ID_FMP_WEAPON_16",
   "armorCategory": null,
   "compatibilityBase": {
    "sourceEntryId": "e4dd2fdf-7bab-43e6-8f1d-3806fb3532e5",
    "weaponGroup": "Hammer",
    "handsRequired": "One-Handed",
    "weaponCategory": "Military Melee",
    "name": "Warhammer",
    "internalId": "ID_FMP_WEAPON_16",
    "weaponProperties": "Versatile"
   },
   "implementGroup": null,
   "shieldBonus": null,
   "isDoubleWeapon": false,
   "weaponProperties": "Versatile",
   "handsRequired": "One-Handed",
   "name": "Warhammer",
   "id": "e4dd2fdf-7bab-43e6-8f1d-3806fb3532e5",
   "armorBonus": null,
   "enhancement": null,
   "weaponGroup": "Hammer",
   "goldCost": 15,
   "propertyEffects": [],
   "armorType": null
  },
  {
   "weaponGroup": null,
   "id": "f7eff563-0fe8-480b-9cf0-7c96433d0f91",
   "compatibilityBase": {
    "armorType": "Shield",
    "name": "Heavy Shield",
    "weaponProperties": "",
    "armorCategory": "Heavy Shields",
    "internalId": "ID_FMP_ARMOR_8",
    "sourceEntryId": "f7eff563-0fe8-480b-9cf0-7c96433d0f91"
   },
   "enhancement": null,
   "armorType": "Shield",
   "propertyEffects": [],
   "name": "Heavy Shield",
   "goldCost": 10,
   "internalId": "ID_FMP_ARMOR_8",
   "weaponProperties": null,
   "itemSlot": "Off-hand",
   "isDoubleWeapon": false,
   "rawRules": [
    {
     "attrs": {
      "name": "Heavy Shield Defense Bonus",
      "value": "+2"
     },
     "tag": "statadd"
    },
    {
     "tag": "statadd",
     "attrs": {
      "name": "Armor Class",
      "value": "+Heavy Shield Defense Bonus",
      "type": "Shield",
      "requires": "Shield Proficiency (Heavy)"
     }
    },
    {
     "tag": "statadd",
     "attrs": {
      "name": "Reflex Defense",
      "requires": "Shield Proficiency (Heavy)",
      "type": "Shield",
      "value": "+Heavy Shield Defense Bonus"
     }
    },
    {
     "tag": "statadd",
     "attrs": {
      "value": "2",
      "name": "Shield Bonus",
      "type": "Shield Contribution"
     }
    },
    {
     "attrs": {
      "type": "Heavy Shields",
      "value": "-2",
      "name": "Armor Penalty"
     },
     "tag": "statadd"
    },
    {
     "tag": "statadd",
     "attrs": {
      "value": "-2",
      "name": "Heavy Shield Defense Bonus",
      "type": "Heavy Shield Defense Bonus",
      "requires": "Companion Class"
     }
    }
   ],
   "checkPenalty": -2,
   "implementGroup": null,
   "shieldBonus": 2,
   "handsRequired": null,
   "equippedSlot": "shield",
   "weaponCategory": null,
   "armorCategory": "Heavy Shields",
   "armorBonus": null
  }
 ]
};

/** The sheet's number for one card: the workup the sheet's card prints (useSheetPowerCards computedLines; an
 *  effect-first card's nested attack as stageComputedLines works it out). */
function sheetBonus(pm: Any, loneStageAttack: Any, p: { id: string; name: string }, fields: Record<string, string>): number | null {
  const keywords = (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const base = { id: p.id, name: p.name, keywords, attackType: fields['Attack Type'] ?? null, className: fields.Class ?? null, usage: fields['Power Usage'] ?? null };
  const stage = !(fields.Attack ?? fields['Primary Attack']) ? loneStageAttack(fields) : null;
  const wu = pm.workupFor({ ...base, fields: stage ? { ...fields, Attack: stage.attack, ...(stage.hit ? { Hit: stage.hit } : {}) } : fields });
  return wu?.attack?.total ?? null;
}

async function setup() {
  (globalThis as Any).__APP_VERSION__ = '0.8.363';
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  assert.equal(await store.restoreFromPayload(structuredClone(PAYLOAD), '', null), true, store.error);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  for (let i = 0; i < 100 && !pm.weapon.value; i++) await tick();
  assert.equal(pm.weapon.value?.name, 'Warhammer', 'the sheet works the cards out with the warhammer');
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const derived: Any = await deriveCharacterSnapshot(structuredClone(PAYLOAD));
  assert.equal(derived.status, 'resolved', JSON.stringify(derived.reasons ?? null));
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const details: Map<string, Any> = await fetchPowerDetails(derived.payload, derived.stamp.grantedPowers);
  const { loneStageAttack } = await import('../../packages/client/src/utils/stageAttack.js');
  return { pm, scope, derived, details, loneStageAttack };
}

test("a user's warden: the table's attack bonus is the sheet's on every card (+7 with the warhammer)", async () => {
  const { pm, scope, derived, details, loneStageAttack } = await setup();
  const stamp = derived.stamp;
  assert.ok((stamp.attackRiders ?? []).some((r: Any) => /Bludgeon Expertise/.test(r.src) && r.t === 'attack' && (r.wg ?? []).includes('hammer')),
    `the saved stamp carries Bludgeon Expertise's hammer rider: ${JSON.stringify(stamp.attackRiders)}`);
  const { usePowerUsage } = await import('../../packages/client/src/composables/usePowerUsage.js');
  // The table's own call shape for these arguments (VttPage: playerBuild, powerDetailMap, playerAbilities,
  // playerGrantedPowers, playerStamp).
  const table: Any = usePowerUsage(ref(derived.payload), ref(details), ref(stamp.abilities), ref(stamp.grantedPowers),
    ref({ attackRiders: stamp.attackRiders, inherentEnhancement: stamp.inherentEnhancement, proficiencies: stamp.proficiencies, implementInternalId: stamp.implementInternalId }));
  const rows: string[] = [];
  let compared = 0;
  for (const p of table.powers.value as Any[]) {
    // A synthesized card (the basic attacks every hero has) carries its own printed lines.
    const fields = details.get(p.id)?.fields ?? { Keywords: (p.keywords ?? []).join(', '), 'Attack Type': p.attackType ?? '', ...(p.attackLine ? { Attack: p.attackLine } : {}), ...(p.hitLine ? { Hit: p.hitLine } : {}) };
    const sheet = sheetBonus(pm, loneStageAttack, p, fields);
    rows.push(`${p.name}: sheet ${sheet ?? '-'} table ${p.computedAttackBonus ?? '-'}`);
    if (sheet == null && p.computedAttackBonus == null) continue;
    compared++;
    assert.equal(p.computedAttackBonus, sheet, `${p.name}: the table and the sheet disagree\n${rows.join('\n')}`);
  }
  scope.stop();
  const byName = (n: string) => (table.powers.value as Any[]).find(p => p.name === n)?.computedAttackBonus;
  for (const n of ['Weight of Earth', 'Thorn Strike', "Warden's Fury", "Form of Winter's Herald Attack", 'Roots of Stone']) {
    assert.equal(byName(n), 7, `${n}: Str 4 + proficiency 2 + Bludgeon Expertise 1\n${rows.join('\n')}`);
  }
  assert.ok(compared >= 6, `every attack card compared (${compared}):\n${rows.join('\n')}`);
});

test("the probe's hand-made stamp (no attack riders) is what read +6", async () => {
  const { scope, derived, details } = await setup();
  scope.stop();
  const { usePowerUsage } = await import('../../packages/client/src/composables/usePowerUsage.js');
  // lane P's p-table-probe seed: abilities, defenses and grantedPowers typed in, stampVersion current, no attackRiders.
  const seeded: Any = usePowerUsage(ref(derived.payload), ref(details), ref({ Str: 18, Con: 18, Dex: 12, Int: 8, Wis: 12, Cha: 10 }),
    ref(derived.stamp.grantedPowers), ref(undefined));
  const wo = (seeded.powers.value as Any[]).find(p => p.name === 'Weight of Earth');
  assert.equal(wo?.computedAttackBonus, 6, 'without the stamp\'s riders the feat is missing — the probe\'s +6');
});
