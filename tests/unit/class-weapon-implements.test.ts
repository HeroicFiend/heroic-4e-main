/**
 * Class-prose weapliments (tracker yV7mv0eb): Swordmage blades and
 * Sorcerer daggers count as implements per their class CARDS, which carry
 * no machine rules. resolveWeapliments promotes wielded weapons of the
 * listed groups so implement powers keep the weapon's enhancement.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, resolveWeapliments } from '../../packages/shared/src/interpreter/index.js';

function ctxWith(className: string, mainHand: Record<string, unknown>) {
  const ctx = createContext(1);
  ctx.className = className;
  (ctx.equipment as any).mainHand = mainHand;
  return ctx;
}

test('swordmage: wielded heavy blade promotes to the implement slot with its enhancement', () => {
  const ctx = ctxWith('Swordmage', {
    name: 'Longsword + Sunblade +2', weaponGroups: ['heavy blade'], enhancementBonus: 2,
  });
  resolveWeapliments(ctx);
  const impl = (ctx.equipment as any).implement;
  assert.ok(impl, 'implement populated');
  assert.equal(impl.name, 'Longsword + Sunblade +2');
  assert.equal(impl.enhancementBonus, 2);
  assert.deepEqual(impl.implementTypes, ['heavy blade']);
});

test('hybrid swordmage names still match', () => {
  const ctx = ctxWith('Hybrid Swordmage', { name: 'Dagger', weaponGroups: ['light blade'], enhancementBonus: 1 });
  resolveWeapliments(ctx);
  assert.ok((ctx.equipment as any).implement);
});

// 0.8.361 (nMG2SnXc): a real dagger's group is Light Blade — the weapon's own name is what the class names.
test('sorcerer: a dagger as the builder equips it (group Light Blade, base name Dagger) is the implement', () => {
  const dag = ctxWith('Sorcerer', { name: 'Frost Dagger +1', baseName: 'Dagger', weaponGroups: ['light blade'], enhancementBonus: 1 } as any);
  resolveWeapliments(dag);
  assert.equal((dag.equipment as any).implement?.name, 'Frost Dagger +1');
  const parry = ctxWith('Sorcerer', { name: 'Parrying Dagger', baseName: 'Parrying Dagger', weaponGroups: ['light blade'] } as any);
  resolveWeapliments(parry);
  assert.equal((parry.equipment as any).implement, undefined);
});

test('sorcerer: dagger promotes, longsword does not', () => {
  const dag = ctxWith('Sorcerer', { name: 'Dagger +3', weaponGroups: ['light blade', 'dagger'], enhancementBonus: 3 });
  resolveWeapliments(dag);
  assert.equal((dag.equipment as any).implement?.enhancementBonus, 3);
  const sword = ctxWith('Sorcerer', { name: 'Longsword', weaponGroups: ['heavy blade'], enhancementBonus: 1 });
  resolveWeapliments(sword);
  assert.equal((sword.equipment as any).implement, undefined);
});

test('non-listed class: blades stay weapons only', () => {
  const ctx = ctxWith('Fighter', { name: 'Longsword +2', weaponGroups: ['heavy blade'], enhancementBonus: 2 });
  resolveWeapliments(ctx);
  assert.equal((ctx.equipment as any).implement, undefined);
});

test('a real implement in the slot is never displaced', () => {
  const ctx = ctxWith('Swordmage', { name: 'Longsword', weaponGroups: ['heavy blade'], enhancementBonus: 0 });
  (ctx.equipment as any).implement = { name: 'Wand +1', implementType: 'wand', enhancementBonus: 1 };
  resolveWeapliments(ctx);
  assert.equal((ctx.equipment as any).implement.name, 'Wand +1');
});
