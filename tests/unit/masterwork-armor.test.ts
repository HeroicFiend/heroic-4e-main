/**
 * Masterwork armor — the automatic upgrade by enhancement bonus (PHB p.212).
 *
 * The builder derived AC off the plain base armor's printed bonus no matter
 * how good the magic armor was: "+6 Plate Armor" came out on plate's 8
 * instead of godplate's 14. The printed rule is that the masterwork suit's
 * cost is already inside the magic armor's, so magic armor that reaches a
 * masterwork type's Minimum Enhancement Value IS that type.
 *
 * Table and thresholds read from the retained compendium rows
 * (ID_FMP_ARMOR_1..6 mundane, ID_FMP_ARMOR_10..21 masterwork; Player's
 * Handbook; Armor Category / Armor Bonus / Minimum Enhancement Bonus /
 * Check / Speed).
 *
 * The upgrade moves a suit ALONG the ladder it is printed on and never ONTO
 * a ladder it was never on — 38 masterwork rows from Adventurer's Vault and
 * Dark Sun share a category AND an armor bonus with a PHB base or rung, so
 * matching on those two fields alone relabelled a Drowmesh as a Starleather.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  MASTERWORK_ARMOR_LADDERS,
  masterworkLadderFor,
  resolveMasterworkArmor,
} from '../../packages/shared/src/rules/masterworkArmor.js';
import { createContext, computeDefenses, applyEquipmentBonuses, getStackedStatBreakdown } from '../../packages/shared/src/interpreter/context.js';

const baseIdFor = (category: string) => masterworkLadderFor(category)!.baseInternalId;

// ── the printed table ────────────────────────────────────────────────────

test('ladder matches the retained PHB rows, row for row', () => {
  const flat = MASTERWORK_ARMOR_LADDERS.flatMap(l => [
    `${l.category}|base|${l.baseInternalId}|${l.baseArmorBonus}`,
    ...l.rungs.map(r => `${l.category}|${r.name}|${r.internalId}|+${r.minEnhancement}|${r.armorBonus}`),
  ]);
  assert.deepEqual(flat, [
    'cloth|base|ID_FMP_ARMOR_1|0',
    'cloth|Feyweave|ID_FMP_ARMOR_10|+4|1',
    'cloth|Starweave|ID_FMP_ARMOR_11|+6|2',
    'leather|base|ID_FMP_ARMOR_2|2',
    'leather|Feyleather|ID_FMP_ARMOR_12|+4|3',
    'leather|Starleather|ID_FMP_ARMOR_13|+6|4',
    'hide|base|ID_FMP_ARMOR_3|3',
    'hide|Darkhide|ID_FMP_ARMOR_14|+4|4',
    'hide|Elderhide|ID_FMP_ARMOR_15|+6|5',
    'chain|base|ID_FMP_ARMOR_4|6',
    'chain|Forgemail|ID_FMP_ARMOR_16|+4|9',
    'chain|Spiritmail|ID_FMP_ARMOR_17|+6|12',
    'scale|base|ID_FMP_ARMOR_5|7',
    'scale|Wyrmscale|ID_FMP_ARMOR_18|+4|10',
    'scale|Elderscale|ID_FMP_ARMOR_19|+6|13',
    'plate|base|ID_FMP_ARMOR_6|8',
    'plate|Warplate|ID_FMP_ARMOR_20|+4|11',
    'plate|Godplate|ID_FMP_ARMOR_21|+6|14',
  ]);
});

test('no masterwork rung changes check penalty or speed penalty', () => {
  // Printed Check/Speed are identical to the base on every PHB rung, so the
  // upgrade never touches skills or movement — asserted, not assumed.
  for (const ladder of MASTERWORK_ARMOR_LADDERS) {
    for (const rung of ladder.rungs) {
      assert.equal(rung.checkPenalty, ladder.baseCheckPenalty, `${rung.name} check`);
      assert.equal(rung.speedPenalty, ladder.baseSpeedPenalty, `${rung.name} speed`);
    }
  }
});

test('category lookup: Armor Category spellings and the Chainmail alias', () => {
  assert.equal(masterworkLadderFor('Leather')?.category, 'leather');
  assert.equal(masterworkLadderFor('chain')?.category, 'chain');
  assert.equal(masterworkLadderFor('Chainmail')?.category, 'chain');
  assert.equal(masterworkLadderFor('Light Shields'), null);
  assert.equal(masterworkLadderFor('Studded Leather'), null);
  assert.equal(masterworkLadderFor(undefined), null);
});

// ── the thresholds ───────────────────────────────────────────────────────

test('the PHB ladder starts at +4 — a +3 suit is NOT upgraded', () => {
  // The guessed table had Feyleather at +3. The printed row says +4, and the
  // Player's Handbook prints no +3 rung on any family at all.
  for (const ladder of MASTERWORK_ARMOR_LADDERS) {
    for (const enh of [1, 2, 3]) {
      assert.equal(
        resolveMasterworkArmor({
          internalId: ladder.baseInternalId, category: ladder.category,
          armorBonus: ladder.baseArmorBonus, enhancement: enh,
        }),
        null,
        `${ladder.category} +${enh}`,
      );
    }
  }
});

test('+4 and +5 land on the +4 rung; +6 reaches the top', () => {
  const at = (category: string, armorBonus: number, enhancement: number) =>
    resolveMasterworkArmor({
      internalId: baseIdFor(category), category, armorBonus, enhancement,
    })?.name ?? null;

  assert.equal(at('leather', 2, 4), 'Feyleather');
  assert.equal(at('leather', 2, 5), 'Feyleather'); // no +5 rung in the PHB
  assert.equal(at('leather', 2, 6), 'Starleather');

  assert.equal(at('plate', 8, 4), 'Warplate');
  assert.equal(at('plate', 8, 6), 'Godplate');
  assert.equal(at('chain', 6, 6), 'Spiritmail');
  assert.equal(at('scale', 7, 6), 'Elderscale');
  assert.equal(at('hide', 3, 6), 'Elderhide');
  assert.equal(at('cloth', 0, 6), 'Starweave');
});

test('the player\'s own masterwork pick is kept, never upgraded twice', () => {
  // Picked Feyleather (ID_FMP_ARMOR_12, AC 3) directly, then enchanted it. At
  // +3/+4/+5 the best rung IS Feyleather, so nothing changes and nothing
  // double-applies.
  for (const enh of [3, 4, 5]) {
    assert.equal(
      resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_12', category: 'leather', armorBonus: 3, enhancement: enh }),
      null,
      `Feyleather +${enh}`,
    );
  }
  // At +6 the same suit legitimately climbs its OWN ladder to Starleather.
  assert.equal(
    resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_12', category: 'leather', armorBonus: 3, enhancement: 6 })?.name,
    'Starleather');
  // Already Starleather: the top of the ladder, nothing above it.
  assert.equal(
    resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_13', category: 'leather', armorBonus: 4, enhancement: 6 }),
    null);
  // Warplate +6 becomes Godplate; Godplate +6 stays Godplate.
  assert.equal(
    resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_20', category: 'plate', armorBonus: 11, enhancement: 6 })?.name,
    'Godplate');
  assert.equal(
    resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_21', category: 'plate', armorBonus: 14, enhancement: 6 }),
    null);
});

// ── off-ladder masterworks: the collision the ids exist to stop ──────────

test('an off-ladder masterwork is never relabelled as a PHB one', () => {
  // These rows share a category AND an armor bonus with a PHB base or rung,
  // so a (category, armorBonus) match alone would silently promote them.
  // Each is a distinct armor with its own printed benefit.
  const collisions: Array<[string, string, string, number]> = [
    // internalId,          name,             category,  printed AC
    ['ID_FMP_ARMOR_26', 'Drowmesh', 'leather', 2],           // AV, +1 Reflex
    ['ID_FMP_ARMOR_70', 'Inix Leather', 'leather', 2],       // Dark Sun, +1 Reflex
    ['ID_FMP_ARMOR_27', 'Snakeskin', 'leather', 2],          // AV, +2 Reflex
    ['ID_FMP_ARMOR_72', 'Jhakarskin', 'leather', 2],         // Dark Sun
    ['ID_FMP_ARMOR_28', 'Anathema', 'leather', 3],           // AV, collides with Feyleather
    ['ID_FMP_ARMOR_44', 'Rimefire Plate', 'plate', 8],       // AV, collides with plain plate
    ['ID_FMP_ARMOR_96', 'Baazrag Bone', 'plate', 8],         // Dark Sun
    ['ID_FMP_ARMOR_99', 'Chathrang Shell', 'plate', 11],     // Dark Sun, collides with Warplate
    ['ID_FMP_ARMOR_30', 'Earthhide', 'hide', 3],             // AV, +1 Fortitude
    ['ID_FMP_ARMOR_22', 'Githweave', 'cloth', 0],            // AV
    ['ID_FMP_ARMOR_84', 'Obsidianmail', 'chain', 9],         // Dark Sun, collides with Forgemail
    ['ID_FMP_ARMOR_91', 'Inix Shell', 'scale', 10],          // Dark Sun, collides with Wyrmscale
  ];
  for (const [internalId, name, category, armorBonus] of collisions) {
    for (const enhancement of [2, 3, 4, 5, 6]) {
      assert.equal(
        resolveMasterworkArmor({ internalId, category, armorBonus, enhancement }),
        null,
        `${name} at +${enhancement} must stay ${name}`,
      );
    }
  }
});

test('armor that is not on any ladder is left alone', () => {
  // A base-less magic armor row ("Magic Armor +4", Armor: "Any") carries no
  // Armor Bonus and only deriveArmorCategory's LIGHT proxy ('leather'). It is
  // on no ladder and must not be handed Feyleather's 3.
  assert.equal(resolveMasterworkArmor({ internalId: 'ID_FMP_MAGIC_ITEM_615', category: 'leather', armorBonus: null, enhancement: 6 }), null);
  assert.equal(resolveMasterworkArmor({ internalId: 'ID_FMP_MAGIC_ITEM_615', category: 'chain', armorBonus: null, enhancement: 6 }), null);
  // Homebrew leather is on no printed ladder either.
  assert.equal(resolveMasterworkArmor({ internalId: 'homebrew:leather', category: 'leather', armorBonus: 2, enhancement: 6 }), null);
  // No id at all (a legacy row that lost it) upgrades nothing.
  assert.equal(resolveMasterworkArmor({ category: 'plate', armorBonus: 8, enhancement: 6 }), null);
});

test('a ladder row whose armor bonus was patched off the ladder is left alone', () => {
  // Right id, wrong printed AC — a data patch or homebrew override. The
  // ladder no longer describes this suit, so it does not ride it.
  assert.equal(resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_2', category: 'leather', armorBonus: 5, enhancement: 6 }), null);
  // Cloth's printed row carries no Armor Bonus field at all, and cloth's base
  // IS 0, so a null there is a real cloth base and DOES upgrade.
  assert.equal(resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_1', category: 'cloth', armorBonus: null, enhancement: 6 })?.name, 'Starweave');
});

test('no ladder, no enhancement, no upgrade', () => {
  assert.equal(resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_8', category: 'Heavy Shields', armorBonus: 2, enhancement: 6 }), null);
  assert.equal(resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_6', category: 'plate', armorBonus: 8, enhancement: 0 }), null);
  assert.equal(resolveMasterworkArmor({ internalId: 'ID_FMP_ARMOR_6', category: 'plate', armorBonus: 8, enhancement: null }), null);
});

// ── the AC composition ───────────────────────────────────────────────────

function acWith(armor: Record<string, unknown> | null) {
  const ctx = createContext(30);
  ctx.abilities = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
  ctx.equipment = {
    armor, shield: null, mainHand: null, offHand: null, implement: null,
  } as never;
  applyEquipmentBonuses(ctx);
  return {
    ac: computeDefenses(ctx).ac,
    parts: getStackedStatBreakdown(ctx, 'AC').active.map(b => `${b.source}|${b.type}|${b.value}`),
  };
}

const suit = (
  internalId: string, name: string, armorType: string,
  armorBonus: number | undefined, enhancementBonus: number,
) => ({ internalId, name, itemSlot: 'armor', armorType, armorBonus, enhancementBonus });

test('AC composition: +6 plate derives off godplate, with a named breakdown term', () => {
  const before = acWith(suit('ID_FMP_ARMOR_6', 'Plate Armor', 'plate', 8, 0));
  assert.equal(before.ac, 8);
  assert.deepEqual(before.parts, ['Plate Armor|armor|8']);

  const after = acWith(suit('ID_FMP_ARMOR_6', 'Plate Armor', 'plate', 8, 6));
  assert.equal(after.ac, 20); // godplate 14 + enhancement 6
  assert.deepEqual(after.parts, ['Godplate (masterwork)|armor|14', 'Plate Armor|enhancement|6']);
});

test('AC composition: one armor-typed term, never two', () => {
  // 'armor'-typed bonuses take-the-highest, so adding the upgrade ALONGSIDE
  // the base would be silently suppressed. The upgraded term replaces it.
  const { parts } = acWith(suit('ID_FMP_ARMOR_2', 'Leather Armor', 'leather', 2, 6));
  assert.equal(parts.filter(p => p.includes('|armor|')).length, 1);
  assert.deepEqual(parts, ['Starleather (masterwork)|armor|4', 'Leather Armor|enhancement|6']);
});

test('AC composition: +3 leather stays leather, +2 chain stays chainmail', () => {
  const leather3 = acWith(suit('ID_FMP_ARMOR_2', 'Leather Armor', 'leather', 2, 3));
  assert.equal(leather3.ac, 5); // 2 + 3, unchanged by masterwork
  assert.deepEqual(leather3.parts, ['Leather Armor|armor|2', 'Leather Armor|enhancement|3']);

  const chain2 = acWith(suit('ID_FMP_ARMOR_4', 'Chainmail', 'chain', 6, 2));
  assert.equal(chain2.ac, 8); // 6 + 2
  assert.deepEqual(chain2.parts, ['Chainmail|armor|6', 'Chainmail|enhancement|2']);
});

test('AC composition: an explicitly-picked Feyleather at +3 is not double-counted', () => {
  const { ac, parts } = acWith(suit('ID_FMP_ARMOR_12', 'Feyleather Armor', 'leather', 3, 3));
  assert.equal(ac, 6); // feyleather 3 + enhancement 3
  assert.deepEqual(parts, ['Feyleather Armor|armor|3', 'Feyleather Armor|enhancement|3']);
});

test('AC composition: an off-ladder masterwork keeps its own name and AC', () => {
  // Drowmesh at +6 was silently becoming "Starleather (masterwork)" AC 4 —
  // 2 points of AC nobody printed, under a name that hid the Drowmesh while
  // its own +1 Reflex went on firing.
  const { ac, parts } = acWith(suit('ID_FMP_ARMOR_26', 'Drowmesh', 'leather', 2, 6));
  assert.equal(ac, 8); // drowmesh 2 + enhancement 6
  assert.deepEqual(parts, ['Drowmesh|armor|2', 'Drowmesh|enhancement|6']);

  // Rimefire Plate is Plate/AC 8, exactly like plain plate — the worst of the
  // collisions, six points of AC at +6.
  const rimefire = acWith(suit('ID_FMP_ARMOR_44', 'Rimefire Plate Armor', 'plate', 8, 6));
  assert.equal(rimefire.ac, 14); // 8 + 6, NOT godplate's 14 + 6
  assert.deepEqual(rimefire.parts, ['Rimefire Plate Armor|armor|8', 'Rimefire Plate Armor|enhancement|6']);
});

test('AC composition: masterwork keeps the armor category for light/heavy checks', () => {
  // armorType is the Armor CATEGORY, and the masterwork row prints the same
  // one — upgrading must not turn leather into something heavy.
  const ctx = createContext(30);
  ctx.abilities = { Str: 10, Con: 10, Dex: 18, Int: 10, Wis: 10, Cha: 10 };
  ctx.equipment = {
    armor: suit('ID_FMP_ARMOR_2', 'Leather Armor', 'leather', 2, 6),
    shield: null, mainHand: null, offHand: null, implement: null,
  } as never;
  applyEquipmentBonuses(ctx);
  assert.equal((ctx.equipment.armor as { armorType: string }).armorType, 'leather');
});
