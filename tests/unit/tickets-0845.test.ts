/**
 * 0.8.345 — the Oct 17–19 tracker batch, the interpreter and server halves.
 *
 *   IZdJpQNqP3IjXe9gHflw  inherent bonuses never reached masterwork armor
 *   zseqlZRf0FILnC7bxjMM  Staff of Defense's +1 AC on a quarterstaff held as the weapon
 *   PgKT7q2vypFXucd6Ufid  "Leader role" met only when the leader class was the FIRST hybrid half
 *
 * Run: node --import tsx --test tests/unit/tickets-0845.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, applyEquipmentBonuses, getStackedStatBreakdown } from '../../packages/shared/src/interpreter/context.js';
import { checkWearing } from '../../packages/shared/src/interpreter/requires-checker.js';
import { evaluatePrereqs } from '../../packages/shared/src/interpreter/prereqs.js';
import { inherentBonusesAt } from '../../packages/shared/src/rules/inherentBonuses.js';
import { checkFeatEligibility } from '../../packages/server/src/services/builder.ts';

type Any = any;

// ── inherent bonuses: the two printed tracks ────────────────────────────

test('inherent bonuses: +1/+2/… at the printed levels (DMG2 p.138)', () => {
  const at = (lv: number) => inherentBonusesAt(lv);
  assert.deepEqual(at(1), { attack: 0, defense: 0 });
  assert.deepEqual(at(2), { attack: 1, defense: 0 });
  assert.deepEqual(at(4), { attack: 1, defense: 1 });
  assert.deepEqual(at(9), { attack: 2, defense: 2 });
  assert.deepEqual(at(19), { attack: 4, defense: 4 });
  assert.deepEqual(at(29), { attack: 6, defense: 6 });
  assert.deepEqual(at(30), { attack: 6, defense: 6 });
});

/** A level-N context wearing one suit, with the inherent defense track set as the builder sets it. */
function wearing(level: number, armor: Record<string, unknown>, inherent: boolean) {
  const ctx = createContext(level);
  ctx.equipment.armor = { itemSlot: 'armor', ...armor } as Any;
  if (inherent) ctx.inherentArmorEnhancement = inherentBonusesAt(level).defense;
  applyEquipmentBonuses(ctx);
  return getStackedStatBreakdown(ctx, 'AC').active.filter((b: Any) => b.type === 'armor').map((b: Any) => `${b.source}|${b.value}`);
}

const HIDE = { internalId: 'ID_FMP_ARMOR_3', name: 'Hide Armor', armorType: 'hide', armorBonus: 3 };
const PLATE = { internalId: 'ID_FMP_ARMOR_6', name: 'Plate Armor', armorType: 'plate', armorBonus: 8 };

test('inherent bonuses ON: plain hide is Darkhide at 19th (+4 track) and Elderhide at 29th (+6 track)', () => {
  assert.deepEqual(wearing(18, HIDE, true), ['Hide Armor|3'], 'the +3 track reaches no rung');
  assert.deepEqual(wearing(19, HIDE, true), ['Darkhide (masterwork)|4']);
  assert.deepEqual(wearing(29, HIDE, true), ['Elderhide (masterwork)|5']);
  assert.deepEqual(wearing(29, PLATE, true), ['Godplate (masterwork)|14']);
});

test('inherent bonuses OFF: the same suits stay plain (nothing changes for everyone else)', () => {
  assert.deepEqual(wearing(19, HIDE, false), ['Hide Armor|3']);
  assert.deepEqual(wearing(29, PLATE, false), ['Plate Armor|8']);
});

test('a magic suit above the track keeps its own rung; the player\'s own masterwork pick is never upgraded twice', () => {
  // +6 hide at 19th: Elderhide by the suit's own enhancement, not Darkhide by the track.
  assert.deepEqual(wearing(19, { ...HIDE, enhancementBonus: 6 }, true), ['Elderhide (masterwork)|5']);
  // Picked Darkhide (ID_FMP_ARMOR_14, AC 4) at 19th under the +4 track: stays Darkhide.
  assert.deepEqual(wearing(19, { internalId: 'ID_FMP_ARMOR_14', name: 'Darkhide Armor', armorType: 'hide', armorBonus: 4 }, true), ['Darkhide Armor|4']);
});

// ── a staff in the weapon hand is the staff implement wielded ───────────

const QUARTERSTAFF = { internalId: 'ID_FMP_WEAPON_10', name: 'Quarterstaff', itemSlot: 'mainHand', weaponGroups: ['staff'], implementType: 'staff', isTwoHanded: true };

test('wearing:implement:staff — met by a staff weapliment in the main hand (Staff of Defense)', () => {
  const ctx = createContext(1);
  ctx.equipment.mainHand = { ...QUARTERSTAFF } as Any;
  assert.equal(checkWearing('implement:staff', ctx), true);
  assert.equal(checkWearing('implement:wand', ctx), false);
  // The conditional bonus itself: Staff of Defense's `statadd AC +1 wearing="implement:staff"`.
  ctx.statBonuses.set('AC', [{ value: 1, type: 'untyped', source: 'Staff of Defense', conditional: 'wearing:implement:staff' } as Any]);
  assert.equal(getStackedStatBreakdown(ctx, 'AC').total, 1);
});

test('wearing:implement:staff — a plain weapon in hand with no implement type does not count', () => {
  const ctx = createContext(1);
  ctx.equipment.mainHand = { internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', itemSlot: 'mainHand', weaponGroups: ['heavy blade'] } as Any;
  assert.equal(checkWearing('implement:staff', ctx), false);
  ctx.statBonuses.set('AC', [{ value: 1, type: 'untyped', source: 'Staff of Defense', conditional: 'wearing:implement:staff' } as Any]);
  assert.equal(getStackedStatBreakdown(ctx, 'AC').total, 0);
});

test('wearing:implement:staff — the implement slot still counts, and an off-hand staff too', () => {
  const slot = createContext(1);
  slot.equipment.implement = { internalId: 'ID_FMP_GEAR_X', name: 'Staff', itemSlot: 'implement', implementType: 'staff' } as Any;
  assert.equal(checkWearing('implement:staff', slot), true);
  const off = createContext(1);
  off.equipment.mainHand = { internalId: 'ID_FMP_WEAPON_1', name: 'Dagger', itemSlot: 'mainHand', weaponGroups: ['light blade'] } as Any;
  off.equipment.offHand = { ...QUARTERSTAFF, itemSlot: 'offHand' } as Any;
  assert.equal(checkWearing('implement:staff', off), true);
});

// ── "leader role": every role granted counts ────────────────────────────

test('client prereqs: "Leader role" is met by a granted Leader role whichever hybrid half granted it', () => {
  const both = createContext(11);
  both.grantedNames.add('Defender'); both.grantedNames.add('Leader');
  const r = evaluatePrereqs('Warforged, leader role', both);
  const clause = r.clauses.find(c => /leader role/i.test(c.text));
  assert.ok(clause); assert.equal(clause!.met, true); assert.equal(clause!.confidence, 'met');

  const defenderOnly = createContext(11);
  defenderOnly.grantedNames.add('Defender');
  const no = evaluatePrereqs('Leader role, must worship Erathis', defenderOnly);
  assert.equal(no.eligible, false);
  assert.equal(no.clauses.find(c => /leader role/i.test(c.text))!.confidence, 'unmet');

  // No role granted at all (an older homebrew class): unknown, never a block — as before.
  const none = createContext(11);
  const unk = evaluatePrereqs('Leader role', none);
  assert.equal(unk.clauses[0].confidence, 'unknown');
  assert.equal(unk.eligible, true);
});

test('server prereqs: a comma-joined classRole meets the clause on any of its roles', () => {
  const hybrid = checkFeatEligibility('Warforged, leader role', null, 11, { classRole: 'Defender,Leader', raceName: 'Warforged' } as Any);
  assert.equal(hybrid.eligible, true, `note: ${hybrid.note}`);
  const reversed = checkFeatEligibility('Warforged, leader role', null, 11, { classRole: 'Leader,Defender', raceName: 'Warforged' } as Any);
  assert.equal(reversed.eligible, true, `note: ${reversed.note}`);
  const single = checkFeatEligibility('Warforged, leader role', null, 11, { classRole: 'Leader', raceName: 'Warforged' } as Any);
  assert.equal(single.eligible, true, `note: ${single.note}`);
  const fighter = checkFeatEligibility('Warforged, leader role', null, 11, { classRole: 'Defender', raceName: 'Warforged' } as Any);
  assert.equal(fighter.eligible, false);
  assert.match(fighter.note ?? '', /leader role/i);
});
