/**
 * Defense/Initiative ability components track FINAL ability scores —
 * regression for tracker m0E7kju47FFxet8uZkc6: the Level-1
 * "+ABILITYMOD(x)" defense statadds are eager reads, and the Level 11/21
 * +1-to-alls (plus epic-destiny boosts and item raises) evaluate after the
 * capture, so every paragon/epic character's NADs ran low. Both pool
 * entries were stale — the sheet breakdown showed wrong values for the
 * winning AND the suppressed ability.
 *
 * refreshAbilityModBonuses rewrites tagged entries from final scores at
 * finalize. Neither existing net could see this: parity pins abilities to
 * CB's final scores before evaluation, and the L11 golden's all-default 10s
 * cross no modifier boundary. The golden L21_human_fighter_odd_scores
 * fixture covers the real-data path; this test pins the mechanism.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  createContext, computeDefenses, applyAbilityBonuses, refreshAbilityModBonuses,
  getStackedStatBreakdown, getStat,
} from '../../packages/shared/src/interpreter/context.js';
import { handleStatadd } from '../../packages/shared/src/interpreter/handlers/statadd.js';

const statadd = (attrs: Record<string, string>) =>
  ({ tag: 'statadd', attrs, children: [] }) as any;

function apply(ctx: any, node: any, source = 'Level 1') {
  const eff = handleStatadd(node, ctx, source);
  if (eff.type === 'stat_bonus') {
    const list = ctx.statBonuses.get(eff.stat) || [];
    list.push(eff.bonus);
    ctx.statBonuses.set(eff.stat, list);
    ctx.stats.set(eff.stat, (ctx.stats.get(eff.stat) ?? 0) + eff.bonus.value);
  }
  return eff;
}

/** Level-1-shaped context: Fort ability comps captured, THEN a Level-11-style
 *  +1-to-all lands, then the finalize fold + refresh run. */
function buildFort(str: number, con: number, bumpAll: number) {
  const ctx = createContext(11);
  ctx.abilities = { Str: str, Con: con, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
  // Level 1's Fortitude ability pair, exactly as combined.dnd40.xml has them.
  apply(ctx, statadd({ name: 'Fortitude Defense', value: '+ABILITYMOD(str)', type: 'Ability' }));
  apply(ctx, statadd({ name: 'Fortitude Defense', value: '+ABILITYMOD(con)', type: 'Ability' }));
  // Later levels bump abilities (the 11/21 idiom writes to the raw stats).
  for (const ab of ['Strength', 'Constitution']) {
    for (let i = 0; i < bumpAll; i++) apply(ctx, statadd({ name: ab, value: '+1' }), `Level ${11 + i * 10}`);
  }
  applyAbilityBonuses(ctx); // finalize fold: scores now carry the bumps
  return ctx;
}

test('stale capture: without refresh, Fort misses the 11/21 bump (the bug)', () => {
  const ctx = buildFort(17, 14, 1); // Str 17→18: mod +3→+4
  assert.equal(ctx.abilities.Str, 18); // scores DID move…
  assert.equal(computeDefenses(ctx).fortitude, 3); // …but the defense didn't
});

test('refresh rewrites winner AND suppressed entry from final scores', () => {
  const ctx = buildFort(17, 14, 1); // → Str 18 (+4), Con 15 (+2)
  refreshAbilityModBonuses(ctx);
  assert.equal(computeDefenses(ctx).fortitude, 4);
  const bd = getStackedStatBreakdown(ctx, 'Fortitude Defense');
  assert.deepEqual(
    [...bd.active, ...bd.suppressed].map(b => b.value).sort((a, b) => b - a),
    [4, 2], // A user's complaint covered both: the overridden ability too
  );
  // Raw sum stays in step with the pool (dual-write invariant).
  assert.equal(getStat(ctx, 'Fortitude Defense'), 4 + 2);
});

test('idempotent: refreshing twice changes nothing', () => {
  const ctx = buildFort(17, 14, 2);
  refreshAbilityModBonuses(ctx);
  const once = computeDefenses(ctx).fortitude;
  const rawOnce = getStat(ctx, 'Fortitude Defense');
  refreshAbilityModBonuses(ctx);
  assert.equal(computeDefenses(ctx).fortitude, once);
  assert.equal(getStat(ctx, 'Fortitude Defense'), rawOnce);
});

test('no bumps → no change (heroic tier unaffected)', () => {
  const ctx = buildFort(17, 14, 0);
  const before = computeDefenses(ctx).fortitude;
  refreshAbilityModBonuses(ctx);
  assert.equal(computeDefenses(ctx).fortitude, before);
  assert.equal(before, 3);
});

test('Initiative pool entry refreshes too (same eager idiom)', () => {
  const ctx = createContext(11);
  ctx.abilities = { Str: 10, Con: 10, Dex: 13, Int: 10, Wis: 10, Cha: 10 };
  apply(ctx, statadd({ name: 'Initiative', value: '+ABILITYMOD(dex)', type: 'Ability' }));
  apply(ctx, statadd({ name: 'Dexterity', value: '+1' }), 'Level 11');
  applyAbilityBonuses(ctx); // Dex 14 → mod +2
  refreshAbilityModBonuses(ctx);
  assert.equal(getStat(ctx, 'Initiative'), 2);
});

test('Healing Surges Con-mod entry refreshes (surges/day = base + CURRENT Con mod)', () => {
  const ctx = createContext(21);
  ctx.abilities = { Str: 10, Con: 14, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
  apply(ctx, statadd({ name: 'Healing Surges', value: '+9' })); // fighter base
  apply(ctx, statadd({ name: 'Healing Surges', value: '+ABILITYMOD(Constitution)', type: 'Level 1' }));
  apply(ctx, statadd({ name: 'Constitution', value: '+1' }), 'Level 11');
  apply(ctx, statadd({ name: 'Constitution', value: '+1' }), 'Level 21');
  applyAbilityBonuses(ctx); // Con 16 → mod +3
  assert.equal(getStat(ctx, 'Healing Surges'), 11); // stale capture (+2)
  refreshAbilityModBonuses(ctx);
  assert.equal(getStat(ctx, 'Healing Surges'), 12);
});

test('HALFMOD stays eager (clamps apply to the source value, not a delta)', () => {
  const ctx = createContext(11);
  ctx.abilities = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 16, Cha: 10 };
  const eff = apply(ctx, statadd({ name: 'Will Defense', value: '+HALFMOD(wis)', type: 'Ability' }));
  assert.equal((eff as any).bonus.abilityRef, undefined); // untagged by design
});

test('non-reconciled targets are untagged (buckets/custom stats keep deferral)', () => {
  const ctx = createContext(11);
  ctx.abilities = { Str: 16, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
  const eff = handleStatadd(
    statadd({ name: 'Sorcerous Power', value: '+ABILITYMOD(str)' }), ctx, 'Dragon Magic');
  assert.equal((eff as any).bonus.abilityRef, undefined);
  assert.equal((eff as any).statRefName, 'Strength modifier'); // deferral path intact
});

test('a SUBTRACTED Con mod keeps its minus (Vampire: 2 surges whatever the Con — Gt4Cjwz1G5IBGKistBng)', () => {
  // Heroes of Shadow Vampire: "Healing Surges per Day: 2". The class
  // rules cancel the Level 1 Con share: "2 Healing Surges;
  // -ABILITYMOD(Constitution) Healing Surges". The rewrite used to set every
  // tagged entry to +mod, so Sorin (Con 14) had 2 + 2 + 2 = 6.
  const ctx = createContext(5);
  ctx.abilities = { Str: 10, Con: 14, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
  apply(ctx, statadd({ name: 'Healing Surges', value: '+ABILITYMOD(Constitution)', type: 'Level 1' }));
  apply(ctx, statadd({ name: 'Healing Surges', value: '2' }), 'Vampire');
  const neg = apply(ctx, statadd({ name: 'Healing Surges', value: '-ABILITYMOD(Constitution)' }), 'Vampire');
  assert.equal((neg as any).bonus.abilityRefNegated, true);
  applyAbilityBonuses(ctx);
  refreshAbilityModBonuses(ctx);
  assert.equal(getStat(ctx, 'Healing Surges'), 2);
  // A later Con raise moves both entries and the cancel still holds.
  apply(ctx, statadd({ name: 'Constitution', value: '+2' }), 'Level 11');
  applyAbilityBonuses(ctx);
  refreshAbilityModBonuses(ctx);
  assert.equal(getStat(ctx, 'Healing Surges'), 2);
});
