/**
 * 0.8.331 (tracker 9DJlZWDuf3OkeeuvJrzI): "staff and dagger are both implement categories as well as
 * weapons (including their own types of superior implements). they should be selectable as implement categories
 * for versatile expertise."
 *
 * Versatile Expertise (PHB3, ID_FMP_FEAT_2785) is two selects: Category "Versatile Expertise Weapon Group" (16 rows,
 * Staff among them, rule "Staff group:attack") and Category "Versatile Expertise Implement" (8 rows matched on the
 * text tag). Migration 079 authors two implement rows on the sibling shape — "staff implement:attack" and
 * "dagger implement:attack" — and the readers learn that a dagger held as the implement IS a dagger implement:
 * its type column says only "light blade", so the item's own name ("Dagger", "Incendiary dagger") answers.
 *
 * Run: node --import tsx --test tests/unit/versatile-expertise-implement-picks.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  exportAttackRiders, implementTypesNamedBy, riderApplies, stackRiders,
  type RiderWield, type RiderPowerCtx,
} from '../../packages/shared/src/rules/attackRiders.js';
import { bucketApplies, type PowerInfo, type WeaponContext } from '../../packages/shared/src/powerMath.js';
import type { TypedBonus } from '../../packages/shared/src/rules/types.js';

const sql = readFileSync(new URL('../../packages/db/migrations/079_versatile_expertise_staff_dagger_implements.sql', import.meta.url), 'utf8');

// ── 1. The two lists ──────────────────────────────────────────────────────────────────────────────────

test('migration 079: two implement-list rows, tagged as the implement select reads them, on the sibling buckets', () => {
  assert.match(sql, /'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_\(STAFF_IMPLEMENT\)', 'Versatile Expertise \(Staff Implement\)',\s*'staff implement:attack'/);
  assert.match(sql, /'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_\(DAGGER\)', 'Versatile Expertise \(Dagger\)',\s*'dagger implement:attack'/);
  // The implement select's category text — the weapon-group select is untouched, so Staff stays there too.
  assert.match(sql, /ARRAY\['Versatile Expertise Implement'\]/);
  assert.doesNotMatch(sql, /VERSATILE_EXPERTISE_WEAPON_GROUP'\]/);
  assert.doesNotMatch(sql, /UPDATE raw_elements/, 'the existing (Staff) weapon-group row keeps its rule');
  // +1 / +2 at 11th / +3 at 21st, typed Feat — the printed scaling, as the eight siblings carry it.
  assert.match(sql, /'value', '\+1'\)\)/);
  assert.match(sql, /'value', '\+2', 'requires', '11 level'\)/);
  assert.match(sql, /'value', '\+3', 'requires', '21 level'\)/);
  // Idempotent on both tables.
  assert.equal((sql.match(/WHERE NOT EXISTS \(SELECT 1 FROM (raw_elements r|entries e) WHERE \w\.internal_id = v\.internal_id\)/g) ?? []).length, 2);
  assert.match(sql, /^BEGIN;$/m);
  assert.match(sql, /^COMMIT;$/m);
});

// ── 2. The name reading ───────────────────────────────────────────────────────────────────────────────

test('implementTypesNamedBy: the last words of the name, never a word inside it', () => {
  assert.deepEqual(implementTypesNamedBy('Dagger'), ['dagger']);
  assert.deepEqual(implementTypesNamedBy('Incendiary dagger'), ['dagger']);
  assert.deepEqual(implementTypesNamedBy('Accurate staff'), ['staff']);
  assert.deepEqual(implementTypesNamedBy('Staff Implement'), ['staff']);
  assert.deepEqual(implementTypesNamedBy('Iron Wand +2'), ['wand']);
  assert.deepEqual(implementTypesNamedBy('Holy Symbol'), ['holy symbol']);
  assert.deepEqual(implementTypesNamedBy('Staff of Ruin +1'), [], 'a magic staff carries its type in Magic Item Type');
  assert.deepEqual(implementTypesNamedBy('Longsword'), []);
  assert.deepEqual(implementTypesNamedBy(null), []);
});

// ── 3. The stamp (save) ───────────────────────────────────────────────────────────────────────────────

const bonus = (source: string, value = 1): TypedBonus => ({ value, type: 'feat', source, conditional: null } as TypedBonus);
const stamp = (bucket: string, source: string, weapon: RiderWield | null, implement: RiderWield | null) =>
  exportAttackRiders(new Map([[bucket, [bonus(source)]]]), weapon, implement);

const dagger = (isImplement: boolean, name = 'dagger'): RiderWield => ({
  groups: ['light blade'], name, handsRequired: 'One-handed', properties: ['light thrown', 'off-hand'],
  implementTypes: [], isImplement,
});
const quarterstaff = (isImplement: boolean): RiderWield => ({
  groups: ['staff'], name: 'quarterstaff', handsRequired: 'Two-handed', properties: [], implementTypes: [], isImplement,
});
const longsword: RiderWield = { groups: ['heavy blade'], name: 'longsword', handsRequired: 'One-handed', properties: [], implementTypes: [] };

test('stamp: "dagger implement" stamps off a dagger (or a superior dagger) held as the implement', () => {
  for (const name of ['dagger', 'incendiary dagger']) {
    const r = stamp('dagger implement:attack', 'Versatile Expertise (Dagger)', null, dagger(true, name));
    assert.equal(r.length, 1, name);
    assert.deepEqual(r[0].it, ['dagger']);
    assert.equal(r[0].requires, 'implement');
  }
});

test('stamp: nothing for a dagger swung as a weapon, nor for a longsword', () => {
  // 0.8.349: an unheld scope stamps as `uh` (kept for a swap) and applies only where the reader knows a dagger implement is in hand.
  for (const r of [...stamp('dagger implement:attack', 'Versatile Expertise (Dagger)', dagger(false), null),
    ...stamp('dagger implement:attack', 'Versatile Expertise (Dagger)', longsword, { ...longsword, isImplement: true })]) {
    assert.equal(r.uh, 1);
    assert.equal(riderApplies(r, implementPower(null)), false, 'unknown implement: off');
    assert.equal(riderApplies(r, implementPower(['orb'])), false, 'an orb: off');
  }
});

test('stamp: "staff implement" (the implement pick) and "Staff group" (the weapon pick) both stamp off a quarterstaff', () => {
  const impl = stamp('staff implement:attack', 'Versatile Expertise (Staff Implement)', null, quarterstaff(true));
  assert.equal(impl.length, 1);
  assert.deepEqual(impl[0].it, ['staff']);
  const wpn = stamp('Staff group:attack', 'Versatile Expertise (Staff)', quarterstaff(false), null);
  assert.equal(wpn.length, 1);
  assert.deepEqual(wpn[0].wg, ['staff']);
});

// ── 4. The engine-less reader (delve card) ───────────────────────────────────────────────────────────

const implementPower = (implementTypes: string[] | null, weaponGroups: string[] | null = null): RiderPowerCtx => ({
  keywords: ['arcane', 'implement'], attackType: 'ranged', usage: 'at-will', className: 'sorcerer',
  name: 'chaos bolt', defense: 'will', hitLine: null, implementTypes, weaponGroups,
});

test('riderApplies: the dagger rider pays a dagger implement attack, not a wand or a longsword', () => {
  const [r] = stamp('dagger implement:attack', 'Versatile Expertise (Dagger)', null, dagger(true));
  assert.equal(stackRiders([r], implementPower(['light blade', 'dagger']), 'attack').total, 1);
  assert.equal(riderApplies(r, implementPower(['wand'])), false);
  assert.equal(riderApplies(r, implementPower(['heavy blade'])), false, 'a longsword implement');
});

test('riderApplies: the staff implement rider pays a staff implement attack, not an orb', () => {
  const [r] = stamp('staff implement:attack', 'Versatile Expertise (Staff Implement)', null, quarterstaff(true));
  assert.equal(stackRiders([r], implementPower(['staff']), 'attack').total, 1);
  assert.equal(riderApplies(r, implementPower(['orb'])), false);
});

// ── 5. The sheet (bucketApplies) ──────────────────────────────────────────────────────────────────────

const sheetPower: PowerInfo = {
  name: 'Chaos Bolt', keywords: ['arcane', 'implement'], attackLine: 'Charisma vs. Will', hitLine: '1d10 + Charisma modifier psychic damage',
  attackType: 'ranged', className: 'Sorcerer', usage: 'at-will',
};
const implCtx = (name: string, groups: string[], implementTypes: string[]): WeaponContext => ({
  name, baseName: name, groups, proficiencyBonus: 0, proficient: true, damageDice: '', enhancement: 0,
  isImplement: true, implementTypes,
});

test('bucketApplies: "dagger implement" matches a dagger implement by its name; "staff implement" a staff; neither a longsword', () => {
  // usePowerMath types a weapon-shaped implement from its Group: the dagger reads ['light blade'].
  assert.equal(bucketApplies(['dagger implement'], sheetPower, implCtx('Dagger', ['light blade'], ['light blade'])), true);
  assert.equal(bucketApplies(['dagger implement'], sheetPower, implCtx('Incendiary dagger', ['light blade'], ['light blade'])), true);
  assert.equal(bucketApplies(['staff implement'], sheetPower, implCtx('Quarterstaff', ['staff'], ['staff'])), true);
  assert.equal(bucketApplies(['dagger implement'], sheetPower, implCtx('Longsword', ['heavy blade'], ['heavy blade'])), false);
  assert.equal(bucketApplies(['dagger implement'], sheetPower, implCtx('Wand', [], ['wand'])), false);
  // A dagger used as a WEAPON is no implement.
  const swung: WeaponContext = { ...implCtx('Dagger', ['light blade'], []), isImplement: false };
  assert.equal(bucketApplies(['dagger implement'], { ...sheetPower, keywords: ['weapon'] }, swung), false);
});
