// 0.8.327: the save-time power rules the delve's seat reads (shared/rules/powerRules.ts). Bucket names and
// conditions are verbatim from the data: Marjam's Dream (5) and the Widow of Arach-Tinilith from migration 078,
// Power of Poison (ID_FMP_FEAT_1455) from its compendium rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  exportPowerRules, growAreaLine, retypeDamageText, retypeKeywords, stampedAreaGrowth, stampedBuckets, stampedDamageRetype,
} from '../../src/rules/powerRules.js';
import type { TypedBonus } from '../../src/rules/types.js';

const POISON = 'if you change the damage type to poison';
const bonus = (source: string, value: number, conditional: string | null = null, type = 'untyped'): TypedBonus =>
  ({ value, type: type as TypedBonus['type'], source, conditional });
const stats = new Map<string, TypedBonus[]>([
  ['Aegis of Assault,close:size', [bonus("Marjam's Dream (5)", 1)]],
  ['Aegis of Shielding,close:size', [bonus("Marjam's Dream (5)", 1)]],
  ['ID_FMP_FEAT_1455 association:damage', [bonus('Power of Poison', 3, POISON)]],
  ['divine:damage', [bonus('Widow of Arach-Tinilith', 0, POISON)]],
  // Not stamped: an ordinary damage bucket and a situational one that retypes nothing.
  ['weapon:damage', [bonus('Weapon Focus', 1, null, 'feat')]],
  ['fire:damage', [bonus('Astral Fire', 1, 'while bloodied')]],
]);
const rules = exportPowerRules(stats, id => (id === 'ID_FMP_CLASS_4' ? 'Cleric' : null),
  id => (id === 'ID_FMP_FEAT_1455' ? ['Overwhelming Strike', 'Enfeebling Strike', 'Grasping Shards', 'Righteous Brand'] : null))!;

test('the stamp keeps size buckets and retype bonuses only, with the association list it needs', () => {
  const keys = rules.buckets.map(b => b.key).sort();
  assert.deepEqual(keys, ['Aegis of Assault,close:size', 'Aegis of Shielding,close:size', 'ID_FMP_FEAT_1455 association:damage', 'divine:damage']);
  assert.deepEqual(rules.associations, { ID_FMP_FEAT_1455: ['Overwhelming Strike', 'Enfeebling Strike', 'Grasping Shards', 'Righteous Brand'] });
  // JSON round trip: the stamp is saved on the character document.
  assert.deepEqual(JSON.parse(JSON.stringify(rules)), rules);
  // 0.8.332 (2g9DDpLsIlWVkqyIcONY): Firestore refuses an array inside an array anywhere in the document
  // ("Nested arrays are not supported"), and the 0.8.327 stamp was `[key, bonuses[]]` pairs — a character with any of
  // these buckets could not be saved at all. Every bucket is an object now; nothing in the stamp nests an array.
  const nested = (v: unknown, inArray = false): boolean => Array.isArray(v)
    ? (inArray || v.some(x => nested(x, true)))
    : (!!v && typeof v === 'object' && Object.values(v as Record<string, unknown>).some(x => nested(x, false)));
  assert.equal(nested(rules), false);
  // A stamp written in the old pair shape (a local draft) still reads.
  const legacy = { ...rules, buckets: rules.buckets.map(b => [b.key, b.bonuses]) } as unknown as typeof rules;
  assert.deepEqual(stampedBuckets(legacy), rules.buckets);
  assert.equal(exportPowerRules(new Map([['weapon:damage', [bonus('Weapon Focus', 1)]]])), undefined);
});

test("Marjam's Dream (5): the aegis burst grows by 1; another close burst does not", () => {
  const aegis = { name: 'Aegis of Assault', keywords: ['Arcane', 'Teleportation'], attackType: 'Close burst 2', usage: 'At-Will' };
  assert.deepEqual(stampedAreaGrowth(rules, aegis), { by: 1, sources: ["Marjam's Dream (5)"] });
  assert.equal(growAreaLine('Close burst 2', 1), 'Close burst 3');
  assert.equal(stampedAreaGrowth(rules, { ...aegis, name: 'Thunderwave' }).by, 0);
  assert.equal(stampedAreaGrowth(undefined, aegis).by, 0);
});

test('Power of Poison: an associated power may deal poison damage, with the extra damage; others may not', () => {
  const brand = { name: 'Righteous Brand', keywords: ['Divine', 'Weapon'], attackType: 'Melee weapon', className: 'Cleric', usage: 'At-Will' };
  const r = stampedDamageRetype(rules, brand)!;
  assert.equal(r.to, 'poison');
  // Both sources name the switch; the Widow's +0 adds nothing.
  assert.deepEqual(r.extra, [{ source: 'Power of Poison', value: 3, type: 'untyped' }]);
  // A divine card Power of Poison does not name still gets the Widow's switch, with no extra damage.
  const flame = stampedDamageRetype(rules, { name: 'Sacred Flame', keywords: ['Divine', 'Implement', 'Radiant'], attackType: 'Ranged 5' })!;
  assert.equal(flame.to, 'poison');
  assert.deepEqual(flame.extra, []);
  // Neither an associated power nor divine: no switch.
  assert.equal(stampedDamageRetype(rules, { name: 'Magic Missile', keywords: ['Arcane', 'Force', 'Implement'], attackType: 'Ranged 20' }), null);
});

test('retyping the card text and keywords', () => {
  assert.equal(retypeDamageText('2d8 + Wisdom modifier radiant damage, and ongoing 5 fire damage (save ends).', 'poison'),
    '2d8 + Wisdom modifier poison damage, and ongoing 5 poison damage (save ends).');
  assert.equal(retypeDamageText('1[W] + Strength modifier damage.', 'poison'), '1[W] + Strength modifier poison damage.');
  assert.equal(retypeDamageText('Half damage.', 'poison'), 'Half damage.');
  assert.equal(retypeDamageText('3d6 + Charisma modifier fire and radiant damage.', 'poison'), '3d6 + Charisma modifier poison damage.');
  assert.deepEqual(retypeKeywords(['Divine', 'Implement', 'Radiant'], 'poison'), ['Divine', 'Implement', 'Poison']);
  assert.deepEqual(retypeKeywords(['Divine', 'Weapon'], 'poison'), ['Divine', 'Weapon', 'Poison']);
});
