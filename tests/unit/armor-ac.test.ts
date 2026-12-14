/**
 * Light-armor AC ability mod — regression for tracker DAhf2IHpD3bGvgHLrIu6:
 * magic armor entries ("Magic Armor +1") carry no Armor Type/Category, so
 * the wearing="armor:light" check failed and NEITHER Dex nor Int reached
 * AC. Untyped armor now counts as light, and the higher of Dex/Int wins.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createContext, computeDefenses } from '../../packages/shared/src/interpreter/context.js';
import { handleStatadd } from '../../packages/shared/src/interpreter/handlers/statadd.js';
import { checkWearing } from '../../packages/shared/src/interpreter/requires-checker.js';

function ctxWith(abilities: Record<string, number>, armorType: string | undefined) {
  const ctx = createContext(1);
  ctx.abilities = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10, ...abilities };
  ctx.equipment = {
    armor: { internalId: 'x', name: 'Test Armor', itemSlot: 'armor', armorType, armorBonus: 2 },
    shield: null, mainHand: null, offHand: null, implement: null,
  } as any;
  return ctx;
}

// The two Level-1 statadds exactly as combined.dnd40.xml has them.
const acStatadd = (ability: string) => ({
  tag: 'statadd',
  attrs: { name: 'AC', value: `+ABILITYMOD(${ability})`, type: 'Ability', wearing: 'armor:light' },
  children: [],
}) as any;

function applyAcAdds(ctx: any) {
  for (const ab of ['dex', 'int']) {
    const eff = handleStatadd(acStatadd(ab), ctx, 'Level 1');
    if (eff.type === 'stat_bonus') {
      const list = ctx.statBonuses.get(eff.stat) || [];
      list.push(eff.bonus);
      ctx.statBonuses.set(eff.stat, list);
      ctx.stats.set(eff.stat, (ctx.stats.get(eff.stat) ?? 0) + eff.bonus.value);
    }
  }
}

test('typed light armor (leather): Int wins when higher', () => {
  const ctx = ctxWith({ Int: 16, Dex: 10 }, 'leather');
  applyAcAdds(ctx);
  assert.equal(computeDefenses(ctx).ac, 3); // Int mod +3, Dex +0 suppressed
});

test('UNTYPED armor (magic armor entry): counts as light, Int still applies', () => {
  const ctx = ctxWith({ Int: 18, Dex: 12 }, undefined);
  applyAcAdds(ctx);
  assert.equal(computeDefenses(ctx).ac, 4); // Int +4 beats Dex +1
});

test('untyped armor: Dex wins when higher (no regression the other way)', () => {
  const ctx = ctxWith({ Int: 10, Dex: 16 }, undefined);
  applyAcAdds(ctx);
  assert.equal(computeDefenses(ctx).ac, 3);
});

test('heavy armor still gets no ability mod', () => {
  const ctx = ctxWith({ Int: 18, Dex: 16 }, 'plate');
  applyAcAdds(ctx);
  assert.equal(computeDefenses(ctx).ac, 0); // wearing:armor:light fails
});

// ── revalidateWearingConditions identity — a user's reopen ─────────────
// The real Level-1 entry carries SIX AC ability statadds: dex/int wearing
// light, wis/cha wearing "zen" armor, str/con wearing "chi" armor. Removal
// of a failed bonus used to match by (value, type, source) — all six share
// type and source, so with Int mod == Wis mod, removing the unwearable
// wis/zen bonus deleted the valid int/light bonus instead (Deva hybrid,
// leather, Int 18 / Wis 18 → AC lost its +4).
import { revalidateWearingConditions } from '../../packages/shared/src/interpreter/context.js';

const acStataddWearing = (ability: string, wearing: string) => ({
  tag: 'statadd',
  attrs: { name: 'AC', value: `+ABILITYMOD(${ability})`, type: 'Ability', wearing },
  children: [],
}) as any;

test('equal Int/Wis mods: zen-armor removal must not eat the light-armor Int bonus', () => {
  // Mirror the real pipeline: Level entries evaluate BEFORE equipment
  // exists, so the empty-equipment guard lets every wearing-conditional
  // statadd accumulate; armor is equipped afterwards; revalidation then
  // removes the ones that no longer pass.
  const ctx = createContext(5);
  ctx.abilities = { Str: 10, Con: 10, Dex: 8, Int: 18, Wis: 18, Cha: 10 };
  ctx.equipment = { armor: null, shield: null, mainHand: null, offHand: null, implement: null } as any;

  const effects: any[] = [];
  for (const [ab, wearing] of [
    ['dex', 'armor:light'], ['int', 'armor:light'],
    ['wis', 'armor:zen'], ['cha', 'armor:zen'],
    ['str', 'armor:chi'], ['con', 'armor:chi'],
  ] as const) {
    const eff = handleStatadd(acStataddWearing(ab, wearing), ctx, '1');
    if (eff.type === 'stat_bonus') {
      const list = ctx.statBonuses.get(eff.stat) || [];
      list.push(eff.bonus);
      ctx.statBonuses.set(eff.stat, list);
      ctx.stats.set(eff.stat, (ctx.stats.get(eff.stat) ?? 0) + eff.bonus.value);
      effects.push(eff);
    }
  }
  // Six ability statadds accumulated (Wis +4 collides with Int +4)
  assert.equal(effects.length, 6);
  (ctx.appliedEntries as any[]).push({ internalId: 'ID_INTERNAL_LEVEL_1', name: '1', effects });

  // NOW equip leather and revalidate — zen/chi fail, light passes.
  (ctx.equipment as any).armor = { internalId: 'x', name: 'Leather Armor', itemSlot: 'armor', armorType: 'leather', armorBonus: 2 };
  revalidateWearingConditions(ctx);

  // zen + chi bonuses removed; dex (-1) and int (+4) survive; Int wins.
  const remaining = (ctx.statBonuses.get('AC') ?? []) as any[];
  assert.deepEqual(
    remaining.map(b => `${b.value}|${b.conditional}`).sort(),
    ['-1|wearing:armor:light', '4|wearing:armor:light'],
  );
  assert.equal(computeDefenses(ctx).ac, 4);
});

test('checkWearing: untyped armor is light, not heavy', () => {
  const light = ctxWith({}, undefined);
  assert.equal(checkWearing('armor:light', light), true);
  assert.equal(checkWearing('armor:heavy', light), false);
  const plate = ctxWith({}, 'plate');
  assert.equal(checkWearing('armor:light', plate), false);
  assert.equal(checkWearing('armor:heavy', plate), true);
});
