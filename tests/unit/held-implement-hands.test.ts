/**
 * Held implements and full hands (PH p.55-56; RC "Implements").
 *
 * A wand, orb, rod, staff, tome or totem is held; a holy symbol is worn and a
 * ki focus needs no hand. The Gear step says so under the implement slot when
 * both hands are already taken — tracker JNagvOPMcyKNtbqFJJdR,
 * where a wand sat beside a two-handed weapon without a word.
 *
 * The row shapes below are the ones prod actually returns: the mundane
 * implements are `category: 'gear'` with NO magicItemType and no group at all
 * ("Wand Implement", "Holy Symbol", "Totem", "Ki Focus"), the magic ones carry
 * `magicItemType`, and the superior ones carry their type as `weaponGroup`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  implementTypeOf, heldImplementType, heldImplementHandNote,
} from '../../packages/client/src/composables/equipmentSlot.js';

test('implementTypeOf reads prod row shapes', () => {
  // Mundane gear rows: the type lives only in the name.
  assert.equal(implementTypeOf({ name: 'Wand Implement' }), 'wand');
  assert.equal(implementTypeOf({ name: 'Staff Implement' }), 'staff');
  assert.equal(implementTypeOf({ name: 'Tome Implement' }), 'tome');
  assert.equal(implementTypeOf({ name: 'Rod Implement' }), 'rod');
  assert.equal(implementTypeOf({ name: 'Orb Implement' }), 'orb');
  assert.equal(implementTypeOf({ name: 'Totem' }), 'totem');
  assert.equal(implementTypeOf({ name: 'Holy Symbol' }), 'holy symbol');
  assert.equal(implementTypeOf({ name: 'Ki Focus' }), 'ki focus');

  // Magic rows carry it in magicItemType.
  assert.equal(implementTypeOf({ name: 'Wand of Cold +1', magicItemType: 'Wand' }), 'wand');
  assert.equal(implementTypeOf({ name: 'Magic Holy Symbol +1', magicItemType: 'Holy Symbol' }), 'holy symbol');
  assert.equal(implementTypeOf({ name: 'Staff of Divinity +1', magicItemType: 'Staff' }), 'staff');

  // Superior implements carry it as their Group (a user's Mindwarp staff).
  assert.equal(implementTypeOf({ name: 'Mindwarp staff', weaponGroup: 'Staff' }), 'staff');
  assert.equal(implementTypeOf({ name: 'Accurate Ki Focus', weaponGroup: 'Ki Focus' }), 'ki focus');

  // A quarterstaff is a Staff-group weapon (RC p.274) — held, like any staff.
  assert.equal(implementTypeOf({ name: 'Quarterstaff', weaponGroup: 'Staff' }), 'staff');

  // Not implements at all.
  assert.equal(implementTypeOf({ name: 'Longsword', weaponGroup: 'Heavy Blade' }), null);
  assert.equal(implementTypeOf({ name: 'Totemic Spear +1', magicItemType: 'Weapon' }), null);
  assert.equal(implementTypeOf({ name: 'Plate Armor', armorType: 'Plate' } as never), null);
  assert.equal(implementTypeOf(null), null);
});

test('held vs worn', () => {
  assert.equal(heldImplementType({ name: 'Wand Implement' }), 'wand');
  assert.equal(heldImplementType({ name: 'Totem' }), 'totem');
  // Worn — a holy symbol and a ki focus never ask for a hand.
  assert.equal(heldImplementType({ name: 'Holy Symbol' }), null);
  assert.equal(heldImplementType({ name: 'Magic Holy Symbol +1', magicItemType: 'Holy Symbol' }), null);
  assert.equal(heldImplementType({ name: 'Ki Focus' }), null);
  assert.equal(heldImplementType({ name: 'Accurate Ki Focus', weaponGroup: 'Ki Focus' }), null);
});

test('the note appears only when a held implement meets full hands', () => {
  const wand = { name: 'Wand of Cold +1', magicItemType: 'Wand' };
  const greatsword = { name: 'Greatsword' };
  const longsword = { name: 'Longsword' };
  const shield = { name: 'Heavy Shield' };
  const dagger = { name: 'Dagger' };

  // Two-handed weapon (or a versatile one gripped 2H, or a Small wielder's
  // versatile weapon — all of which reach here as mainTakesBothHands).
  const twoHanded = heldImplementHandNote(wand, { mainHand: greatsword, mainTakesBothHands: true });
  assert.match(String(twoHanded), /^A wand is held/);
  assert.match(String(twoHanded), /Greatsword takes both hands/);

  // Weapon + shield, and weapon + off-hand weapon.
  assert.match(String(heldImplementHandNote(wand, { mainHand: longsword, shield })), /Longsword and Heavy Shield fill both hands/);
  assert.match(String(heldImplementHandNote(wand, { mainHand: longsword, offHand: dagger })), /fill both hands/);

  // One hand still free — nothing to say.
  assert.equal(heldImplementHandNote(wand, { mainHand: longsword }), null);
  assert.equal(heldImplementHandNote(wand, {}), null);

  // Worn implements never get the note, however full the hands are.
  assert.equal(heldImplementHandNote({ name: 'Holy Symbol' }, { mainHand: greatsword, mainTakesBothHands: true }), null);
  assert.equal(heldImplementHandNote({ name: 'Ki Focus' }, { mainHand: longsword, shield }), null);

  // A weapon used as an implement (Swordmage/Bard weapliments) is not a held
  // implement TYPE — it is the weapon already in hand, so no note.
  assert.equal(heldImplementHandNote({ name: 'Songblade Longsword +2', weaponGroup: 'Light Blade' }, { mainHand: longsword, shield }), null);

  // Nothing in the implement slot.
  assert.equal(heldImplementHandNote(null, { mainHand: greatsword, mainTakesBothHands: true }), null);
});
