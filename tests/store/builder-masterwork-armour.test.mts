/**
 * Masterwork armour through the REAL builder store (PHB p.212).
 *
 * Magic armour on a plain base derived AC off the base armour's printed
 * bonus — "+6 Plate Armor" came out on plate's 8 rather than godplate's 14.
 * The printed rule is that the masterwork suit's cost is already inside the
 * magic armour's, so magic armour reaching a masterwork type's Minimum
 * Enhancement Value IS that type and uses its armour bonus.
 *
 * These build real characters, seat real retained armour rows (uuids,
 * internal ids, printed fields and rule nodes all copied from the read-only
 * compendium — ID_FMP_ARMOR_1..6, _12, _20 and ID_MMA_ARMOR_000001), and
 * read the AC the store derived plus the breakdown pool the sheet's popover
 * renders. No network: rows carry their own rawRules, so the store's
 * refreshEmptyRawRules never fires.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { getStackedStatBreakdown } from '../../packages/shared/src/interpreter/context.js';

const FIGHTER = 'ID_FMP_CLASS_3';
const ABILITIES = { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 10 };

type Any = any;

// The store asks /api/interpreter/item-sets for every equipped item, and no
// armour row has a recorded fixture — recording one would rewrite pinned
// fixture bytes. The store already treats that call as best-effort (it warns
// and carries on; item sets have nothing to do with armour bonuses), so the
// warning is captured rather than printed. Anything ELSE that warns is a
// real signal and is re-raised at the end of the run.
const swallowed: string[] = [];
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) { swallowed.push(line); return; }
  realWarn(...args);
};
process.on('exit', () => {
  console.warn = realWarn;
  for (const line of swallowed) {
    if (!line.includes('/api/interpreter/item-sets')) realWarn(line);
  }
});

/** A retained armour row, exactly as /api/interpreter/equipment-details
 *  returns it, plus the equippedSlot the picker assigns. */
interface ArmourRow {
  id: string; internalId: string; name: string;
  armorType: string; armorCategory: string; armorBonus?: number;
  checkPenalty?: number; speedPenalty?: number;
  rawRules: Array<{ tag: string; attrs: Record<string, string>; children?: unknown[] }>;
}

const statadd = (attrs: Record<string, string>) => ({ tag: 'statadd', attrs, children: [] });

/** The non-proficiency penalties every armour row carries, keyed to its own
 *  base category — retained verbatim. */
const nonProf = (category: string) => [
  statadd({ name: 'attack rolls', value: '-2', requires: `!Armor Proficiency (${category})` }),
  statadd({ name: 'Reflex Defense', value: '-2', requires: `!Armor Proficiency (${category})` }),
];

const ARMOURS: Record<string, ArmourRow> = {
  cloth: {
    id: '77a766d3-74ce-40c3-86ee-908e49961cff', internalId: 'ID_FMP_ARMOR_1',
    name: 'Cloth Armor (Basic Clothing)', armorType: 'Light', armorCategory: 'Cloth',
    rawRules: [statadd({ name: 'Armor Class', type: 'Armor', value: '0' }), ...nonProf('Cloth')],
  },
  leather: {
    id: 'fb68aabd-39bc-4be6-b516-3722a65215cc', internalId: 'ID_FMP_ARMOR_2',
    name: 'Leather Armor', armorType: 'Light', armorCategory: 'Leather', armorBonus: 2,
    rawRules: [statadd({ name: 'Armor Class', type: 'Armor', value: '2' }), ...nonProf('Leather')],
  },
  hide: {
    id: 'e92abca7-75b6-4853-8115-848fccc0fbf4', internalId: 'ID_FMP_ARMOR_3',
    name: 'Hide Armor', armorType: 'Light', armorCategory: 'Hide', armorBonus: 3, checkPenalty: -1,
    rawRules: [
      statadd({ name: 'Armor Class', type: 'Armor', value: '3' }),
      statadd({ name: 'Armor Penalty', type: 'Hide', value: '-1' }), ...nonProf('Hide'),
    ],
  },
  chain: {
    id: '9e47a6e0-07d2-487f-88f2-14b8d919030f', internalId: 'ID_FMP_ARMOR_4',
    name: 'Chainmail', armorType: 'Heavy', armorCategory: 'Chain', armorBonus: 6,
    checkPenalty: -1, speedPenalty: -1,
    rawRules: [
      statadd({ name: 'Armor Class', type: 'Armor', value: '6' }),
      statadd({ name: 'Armor Penalty', type: 'Chain', value: '-1' }),
      statadd({ name: 'Speed', type: 'Armor', value: '-1' }), ...nonProf('Chainmail'),
    ],
  },
  plate: {
    id: '63f2c82f-2e00-4f53-954d-8a2508ad13ec', internalId: 'ID_FMP_ARMOR_6',
    name: 'Plate Armor', armorType: 'Heavy', armorCategory: 'Plate', armorBonus: 8,
    checkPenalty: -2, speedPenalty: -1,
    rawRules: [
      statadd({ name: 'Armor Class', type: 'Armor', value: '8' }),
      statadd({ name: 'Armor Penalty', type: 'Plate', value: '-2' }),
      statadd({ name: 'Speed', type: 'Armor', value: '-1' }), ...nonProf('Plate'),
    ],
  },
  feyleather: {
    id: 'eaf07131-aefe-4f92-83da-60c0e3da8c8c', internalId: 'ID_FMP_ARMOR_12',
    name: 'Feyleather Armor', armorType: 'Light', armorCategory: 'Leather', armorBonus: 3,
    rawRules: [statadd({ name: 'Armor Class', type: 'Armor', value: '3' }), ...nonProf('Leather')],
  },
  warplate: {
    id: '51fd5644-eb19-42e7-90c0-b1042e20d242', internalId: 'ID_FMP_ARMOR_20',
    name: 'Warplate Armor', armorType: 'Heavy', armorCategory: 'Plate', armorBonus: 11,
    checkPenalty: -2, speedPenalty: -1,
    rawRules: [
      statadd({ name: 'Armor Class', type: 'Armor', value: '11' }),
      statadd({ name: 'Armor Penalty', type: 'Plate', value: '-2' }),
      statadd({ name: 'Speed', type: 'Armor', value: '-1' }), ...nonProf('Plate'),
    ],
  },
  // Mordenkainen's variant: its own Armor Category, no printed masterwork
  // ladder above it. Must never be upgraded into the leather ladder.
  studdedLeather: {
    id: '6cd9dbb0-2bd3-461b-ba39-809218f140ed', internalId: 'ID_MMA_ARMOR_000001',
    name: 'Studded Leather', armorType: 'Light', armorCategory: 'Studded Leather', armorBonus: 3,
    rawRules: [statadd({ name: 'Armor Class', type: 'Armor', value: '3' })],
  },
  // OFF-LADDER MASTERWORKS. Both print Armor Category Leather and Armor
  // Bonus 2 — identical to plain leather — so a (category, armorBonus) match
  // alone promotes them onto the PHB ladder they were never on. Both also
  // carry an Armor-typed Reflex statadd of their own, which goes on firing
  // under whatever name the AC breakdown shows.
  drowmesh: {
    id: 'de744ad5-886c-41bb-a227-3727d2a20ce9', internalId: 'ID_FMP_ARMOR_26',
    name: 'Drowmesh', armorType: 'Light', armorCategory: 'Leather', armorBonus: 2,
    rawRules: [
      statadd({ name: 'Reflex Defense', type: 'Armor', value: '+1' }),
      statadd({ name: 'Armor Class', type: 'Armor', value: '2' }), ...nonProf('Leather'),
    ],
  },
  inixLeather: {
    id: 'd2dc792b-50ef-47ff-bf4e-757120f5afc6', internalId: 'ID_FMP_ARMOR_70',
    name: 'Inix Leather Armor', armorType: 'Light', armorCategory: 'Leather', armorBonus: 2,
    rawRules: [
      statadd({ name: 'Reflex Defense', type: 'Armor', value: '+1' }),
      statadd({ name: 'Armor Class', type: 'Armor', value: '2' }), ...nonProf('Leather'),
    ],
  },
  // Plate/AC 8, identical to plain plate — the worst of the collisions: six
  // points of AC at +6, and it would have been renamed "Godplate".
  rimefirePlate: {
    id: '1d9caaac-bc1a-4e00-a9f5-928f12d970a9', internalId: 'ID_FMP_ARMOR_44',
    name: 'Rimefire Plate Armor', armorType: 'Heavy', armorCategory: 'Plate', armorBonus: 8,
    checkPenalty: -2, speedPenalty: -1,
    rawRules: [
      statadd({ name: 'Armor Class', type: 'Armor', value: '8' }),
      statadd({ name: 'Armor Penalty', type: 'Plate', value: '-2' }),
      statadd({ name: 'Speed', type: 'Armor', value: '-1' }), ...nonProf('Plate'),
    ],
  },
};

/** Seat a level-30 fighter wearing one armour row at a given enhancement.
 *  `how` picks the two ways the builder carries enhancement: the item's own
 *  field, or an attached enchantment on a mundane base. */
async function wearing(
  key: keyof typeof ARMOURS,
  enhancement: number,
  how: 'field' | 'enchantment' = 'field',
) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();

  const base = ARMOURS[key];
  const row: Any = { ...base, equippedSlot: 'armor' };
  if (enhancement > 0) {
    if (how === 'field') row.enhancement = enhancement;
    else {
      row.enchantment = {
        id: `ench-${enhancement}`, internalId: `ID_FMP_MAGIC_ITEM_MAGIC_ARMOR_${enhancement}`,
        name: `Magic Armor +${enhancement}`, enhancement, rawRules: [],
      };
    }
  }

  const ok = await store.restoreFromPayload({
    version: 3, level: 30, classInternalId: FIGHTER,
    baseAbilities: { ...ABILITIES },
    resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [row],
  }, `masterwork ${key} +${enhancement}`, null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

/** The armour-typed AC terms the sheet's popover renders, "source|value". */
const armourTerms = (store: Any) =>
  getStackedStatBreakdown(store.context, 'AC').active
    .filter((b: Any) => b.type === 'armor')
    .map((b: Any) => `${b.source}|${b.value}`);

const acOf = (store: Any) => store.context ? getStackedStatBreakdown(store.context, 'AC').total : null;

// ── the brief's five cases ───────────────────────────────────────────────

test('+3 Leather is NOT Feyleather — the printed minimum is +4', async () => {
  // The guessed table put Feyleather at +3. ID_FMP_ARMOR_12 prints
  // "Minimum Enhancement Value: +4", and the PHB has no +3 rung at all.
  const plain = await wearing('leather', 0);
  const enchanted = await wearing('leather', 3);
  assert.deepEqual(armourTerms(plain), ['Leather Armor|2']);
  assert.deepEqual(armourTerms(enchanted), ['Leather Armor|2'],
    'a +3 suit still shows plain leather in the breakdown');
  assert.equal(acOf(enchanted) - acOf(plain), 3, 'the +3 is enhancement only, no armour change');
});

test('+4 Leather becomes Feyleather; +5 stays on the same rung', async () => {
  const four = await wearing('leather', 4);
  assert.deepEqual(armourTerms(four), ['Feyleather (masterwork)|3']);
  const five = await wearing('leather', 5);
  assert.deepEqual(armourTerms(five), ['Feyleather (masterwork)|3'],
    'the PHB prints no +5 leather rung, so +5 sits on Feyleather');
});

test('+5 Leather is NOT Starleather — Starleather\'s printed minimum is +6', async () => {
  const five = await wearing('leather', 5);
  const six = await wearing('leather', 6);
  assert.deepEqual(armourTerms(five), ['Feyleather (masterwork)|3']);
  assert.deepEqual(armourTerms(six), ['Starleather (masterwork)|4']);
});

test('+6 Plate becomes Godplate — six points of AC the builder was missing', async () => {
  const plain = await wearing('plate', 0);
  const six = await wearing('plate', 6);
  assert.deepEqual(armourTerms(plain), ['Plate Armor|8']);
  assert.deepEqual(armourTerms(six), ['Godplate (masterwork)|14']);
  // 8 -> 14 armour, plus the +6 enhancement that was always there.
  assert.equal(acOf(six) - acOf(plain), 12, 'AC gains 6 of armour and 6 of enhancement');
  // +4 plate is Warplate, the rung below.
  const four = await wearing('plate', 4);
  assert.deepEqual(armourTerms(four), ['Warplate (masterwork)|11']);
});

test('+2 Chain gets no upgrade — below the ladder', async () => {
  const two = await wearing('chain', 2);
  assert.deepEqual(armourTerms(two), ['Chainmail|6']);
  const six = await wearing('chain', 6);
  assert.deepEqual(armourTerms(six), ['Spiritmail (masterwork)|12']);
});

test('a character who picked Feyleather and enchanted it +3 is not upgraded twice', async () => {
  const picked = await wearing('feyleather', 3);
  assert.deepEqual(armourTerms(picked), ['Feyleather Armor|3'],
    'the row the player chose keeps its own name and its own single armour term');
  assert.equal(armourTerms(picked).length, 1, 'exactly one armour-typed AC term');
  // Same suit at +4: still Feyleather, still one term, still 3.
  const four = await wearing('feyleather', 4);
  assert.deepEqual(armourTerms(four), ['Feyleather Armor|3']);
  // At +6 it legitimately climbs to Starleather.
  const six = await wearing('feyleather', 6);
  assert.deepEqual(armourTerms(six), ['Starleather (masterwork)|4']);
  // Warplate picked directly and enchanted +4 stays Warplate.
  const warplate = await wearing('warplate', 4);
  assert.deepEqual(armourTerms(warplate), ['Warplate Armor|11']);
});

// ── the other families, and the guards ───────────────────────────────────

test('every family climbs its own printed ladder at +6', async () => {
  const cases: Array<[keyof typeof ARMOURS, string]> = [
    ['cloth', 'Starweave (masterwork)|2'],
    ['leather', 'Starleather (masterwork)|4'],
    ['hide', 'Elderhide (masterwork)|5'],
    ['chain', 'Spiritmail (masterwork)|12'],
    ['plate', 'Godplate (masterwork)|14'],
  ];
  for (const [key, expected] of cases) {
    const store = await wearing(key, 6);
    assert.deepEqual(armourTerms(store), [expected], `${key} at +6`);
  }
});

test('the enchantment path reaches the same rung as the enhancement field', async () => {
  // The builder's own compose model is base + magic-armour template, so the
  // enhancement arrives on the enchantment rather than the item.
  const viaField = await wearing('plate', 6, 'field');
  const viaEnchantment = await wearing('plate', 6, 'enchantment');
  assert.deepEqual(armourTerms(viaEnchantment), armourTerms(viaField));
  assert.deepEqual(armourTerms(viaEnchantment), ['Godplate (masterwork)|14']);
});

test('Drowmesh +4 stays Drowmesh, keeps its +1 Reflex, and shows AC 2 + 4', async () => {
  // Drowmesh (ID_FMP_ARMOR_26, Adventurer's Vault) prints Leather / AC 2 —
  // identical to plain leather — with a Minimum Enhancement Value of +3 and
  // its own "+1 Reflex". Matching on category and armour bonus alone
  // relabelled it "Feyleather (masterwork)" AC 3 and handed it a point of AC
  // nobody printed, while the Reflex bonus went on firing under a name the
  // reader could no longer see.
  const plain = await wearing('drowmesh', 0);
  const four = await wearing('drowmesh', 4);
  assert.deepEqual(armourTerms(plain), ['Drowmesh|2']);
  assert.deepEqual(armourTerms(four), ['Drowmesh|2'], 'still Drowmesh, still AC 2');
  assert.equal(acOf(four) - acOf(plain), 4, 'the +4 is enhancement only');

  // Its own Armor-typed Reflex statadd still lands, and still says Drowmesh.
  const reflex = getStackedStatBreakdown(four.context, 'Reflex Defense').active
    .filter((b: Any) => b.type === 'armor')
    .map((b: Any) => `${b.source}|${b.value}`);
  // The item-rule evaluator labels its own statadds "<item> (<type>)".
  assert.deepEqual(reflex, ['Drowmesh (Armor)|1'], 'the +1 Reflex survives and is attributed to Drowmesh');
});

test('Inix Leather +6 stays Inix; Rimefire Plate +6 never becomes Godplate', async () => {
  const inix = await wearing('inixLeather', 6);
  assert.deepEqual(armourTerms(inix), ['Inix Leather Armor|2']);

  // Plate / AC 8, exactly like plain plate: the largest collision in the
  // corpus, six points of AC at +6.
  const rimefire = await wearing('rimefirePlate', 6);
  const plate = await wearing('plate', 6);
  assert.deepEqual(armourTerms(rimefire), ['Rimefire Plate Armor|8']);
  assert.deepEqual(armourTerms(plate), ['Godplate (masterwork)|14'],
    'plain plate still climbs — the guard is on identity, not on the number');
  assert.equal(acOf(plate) - acOf(rimefire), 6, 'the two differ by exactly godplate\'s six points');
});

test('the upgrade moves a suit along its OWN ladder, never onto another', async () => {
  // Plain leather -> Feyleather (base to rung) and Feyleather -> Starleather
  // (rung to rung) are both moves along the PHB leather ladder, and both
  // still happen. Drowmesh is not on that ladder at any enhancement.
  assert.deepEqual(armourTerms(await wearing('leather', 4)), ['Feyleather (masterwork)|3']);
  assert.deepEqual(armourTerms(await wearing('feyleather', 6)), ['Starleather (masterwork)|4']);
  for (const enh of [2, 3, 4, 5, 6]) {
    assert.deepEqual(armourTerms(await wearing('drowmesh', enh)), ['Drowmesh|2'], `Drowmesh at +${enh}`);
  }
});

test('Studded Leather has no printed ladder, so it is never upgraded', async () => {
  const six = await wearing('studdedLeather', 6);
  assert.deepEqual(armourTerms(six), ['Studded Leather|3'],
    'a Mordenkainen\'s variant is its own Armor Category with no masterwork rows above it');
});

test('the upgrade changes AC only — check penalty and speed are untouched', async () => {
  // Godplate prints the same Check -2 / Speed -1 as plate, so nothing the
  // armour penalty feeds may move when the suit climbs the ladder.
  const plain = await wearing('plate', 0);
  const six = await wearing('plate', 6);
  assert.equal(six.speed, plain.speed, 'speed unchanged by the masterwork upgrade');
  const acp = (store: Any) => store.selectedEquipmentList[0].checkPenalty ?? 0;
  assert.equal(acp(six), acp(plain), 'armour check penalty unchanged');
});

test('light armour keeps its ability mod to AC after the upgrade', async () => {
  // armorType is the Armor CATEGORY and the masterwork row prints the same
  // one, so leather must stay light — losing that would cost far more AC
  // than the upgrade grants.
  const six = await wearing('leather', 6);
  const equipped = six.context.equipment.armor;
  assert.equal(equipped.armorType, 'leather', 'still leather, still light');
});
